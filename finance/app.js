/* Finance app: reads and writes the finance workbook stored in Dropbox. */
(function () {
  'use strict';
  const FM = window.FinanceModel, XW = window.XlsxWrite;
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  const fmt = n => (Math.round(n) === 0 ? '–' : nf.format(Math.round(n)));
  const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '–');

  // ---------- storage ----------
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('fin.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { localStorage.setItem('fin.' + k, JSON.stringify(v)); },
    del(k) { localStorage.removeItem('fin.' + k); },
  };
  const REDIRECT = location.origin + location.pathname;

  // ---------- Dropbox (OAuth 2 PKCE, no server needed) ----------
  const DBX = {
    appKey: () => LS.get('appKey', ''),
    connected: () => !!LS.get('tokens', null),
    /** Home-screen (standalone) apps on iPhone cannot receive the redirect back, so they use the copy-code flow. */
    standalone: () => window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches),
    async authorize(useCode) {
      const key = DBX.appKey();
      if (!key) throw new Error('Enter your Dropbox app key first');
      const bytes = crypto.getRandomValues(new Uint8Array(48));
      const verifier = b64url(bytes);
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
      LS.set('pkce', verifier);
      const q = new URLSearchParams({
        client_id: key, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256',
        token_access_type: 'offline', scope: 'files.metadata.read files.content.read files.content.write',
      });
      if (!useCode) q.set('redirect_uri', REDIRECT);
      const url = 'https://www.dropbox.com/oauth2/authorize?' + q;
      if (!useCode) location.href = url;
      return url;
    },
    async exchange(code, withRedirect) {
      const body = { code: code.trim(), grant_type: 'authorization_code', client_id: DBX.appKey(), code_verifier: LS.get('pkce', '') };
      if (withRedirect) body.redirect_uri = REDIRECT;
      const res = await fetch('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body: new URLSearchParams(body) });
      const j = await res.json();
      if (!res.ok) throw new Error('Dropbox sign-in failed: ' + (j.error_description || j.error || res.status) + '. Tap Connect again for a fresh code.');
      LS.set('tokens', { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in - 60) * 1000 });
      LS.del('pkce');
      return true;
    },
    async handleRedirect() {
      const p = new URLSearchParams(location.search);
      if (!p.has('code') && !p.has('error')) return false;
      history.replaceState(null, '', REDIRECT);
      if (p.has('error')) throw new Error('Dropbox sign-in cancelled: ' + (p.get('error_description') || p.get('error')));
      return DBX.exchange(p.get('code'), true);
    },
    async token(force) {
      const t = LS.get('tokens', null);
      if (!t) throw new Error('Not connected to Dropbox');
      if (!force && t.exp > Date.now()) return t.access;
      const res = await fetch('https://api.dropboxapi.com/oauth2/token', {
        method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: DBX.appKey() }),
      });
      const j = await res.json();
      if (!res.ok) { if (j.error === 'invalid_grant') LS.del('tokens'); throw new Error('Dropbox session expired – reconnect in Settings'); }
      t.access = j.access_token; t.exp = Date.now() + (j.expires_in - 60) * 1000;
      LS.set('tokens', t);
      return t.access;
    },
    async call(url, init, retried) {
      init.headers = Object.assign({}, init.headers, { Authorization: 'Bearer ' + (await DBX.token(retried)) });
      const res = await fetch(url, init);
      if (res.status === 401 && !retried) return DBX.call(url, init, true);
      if (!res.ok) {
        const text = await res.text();
        let summary = text;
        try { summary = JSON.parse(text).error_summary || text; } catch (e) { /* plain text */ }
        const err = new Error('Dropbox: ' + summary);
        err.status = res.status; err.summary = summary;
        throw err;
      }
      return res;
    },
    async rpc(endpoint, body) {
      const res = await DBX.call('https://api.dropboxapi.com/2/' + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return res.json();
    },
    async download(path) {
      const res = await DBX.call('https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { 'Dropbox-API-Arg': apiArg({ path }) } });
      return new Uint8Array(await res.arrayBuffer());
    },
    async upload(path, data, rev) {
      try {
        const res = await DBX.call('https://content.dropboxapi.com/2/files/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': apiArg({ path, mode: { '.tag': 'update', update: rev }, autorename: false, mute: false, strict_conflict: true }) },
          body: data,
        });
        return res.json();
      } catch (e) {
        if (e.status === 409 && /conflict/.test(e.summary || '')) e.conflict = true;
        throw e;
      }
    },
  };
  function b64url(bytes) { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function apiArg(o) { return JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')); }

  // ---------- state ----------
  const state = {
    model: LS.get('model', null),
    meta: LS.get('meta', null),
    pending: LS.get('pending', []),
    month: null,
    view: 'dash',
    bmode: 'month', period: null,
    busy: false,
    error: null,
  };
  const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  /** Model with not-yet-synced entries included, so totals update immediately. */
  function effective() {
    const m = state.model;
    if (!m) return null;
    const extra = state.pending.filter(p => !p.kind || p.kind === 'actual').map(p => ({ id: p.id, date: p.date, category: p.category, line: p.line, amount: p.amount, account: p.account, desc: p.desc, override: p.override, month: p.override || p.date.slice(0, 7), pending: true }));
    const inputs = applyInputs(m.inputs || [], state.pending);
    const edits = state.pending.filter(p => p.kind === 'rowEdit');
    const patch = (list, target) => {
      const out = [];
      for (const e of list) {
        const ed = edits.filter(x => x.target === target && x.row === e.excelRow).pop();
        if (!ed) { out.push(e); continue; }
        if (ed.after) out.push(Object.assign({}, e, ed.after, { month: ed.after.override || ed.after.date.slice(0, 7), edited: true }));
      }
      return out;
    };
    let incomeLog = m.incomeLog;
    if (incomeLog) {
      const pend = state.pending.filter(p => p.kind === 'income').map(p => Object.assign({}, p, { month: p.override || p.date.slice(0, 7), pending: true }));
      incomeLog = Object.assign({}, incomeLog, { entries: patch(incomeLog.entries, 'income').concat(pend) });
    }
    let transfers = m.transfers;
    if (transfers) {
      const pend = state.pending.filter(p => p.kind === 'transfer').map(p => Object.assign({}, p, { month: p.date.slice(0, 7), pending: true }));
      const accounts = transfers.accounts.slice();
      pend.forEach(p => [p.from, p.to].forEach(n => { if (/^loan to /i.test(n) && !accounts.some(a => a.name.toLowerCase() === n.toLowerCase())) accounts.push({ name: n, type: 'Money lent', opening: 0 }); }));
      transfers = Object.assign({}, transfers, { entries: patch(transfers.entries, 'transfer').concat(pend), accounts });
    }
    return Object.assign({}, m, { actuals: patch(m.actuals, 'actual').concat(extra), inputs, incomeLog, transfers });
  }
  /** Copy of the input rows with pending edits applied (in order). */
  function applyInputs(inputs, pending) {
    const out = inputs.map(i => Object.assign({}, i, { values: Object.assign({}, i.values), pendingAt: {} }));
    for (const p of pending) {
      if (p.kind !== 'input') continue;
      const inp = out.find(i => i.key === p.key);
      if (!inp) continue;
      inp.values[p.month] = p.mode === 'add' ? (inp.values[p.month] || 0) + p.value : p.value;
      inp.pendingAt[p.month] = true;
    }
    return out;
  }
  function defaultMonth(m) {
    const cur = todayISO().slice(0, 7);
    if (m.months.includes(cur)) return cur;
    return cur < m.months[0] ? m.months[0] : m.months[m.months.length - 1];
  }
  function elapsedShare(month) {
    const cur = todayISO().slice(0, 7);
    if (month < cur) return 1;
    if (month > cur) return 0;
    const d = new Date(); const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return d.getDate() / days;
  }

  // ---------- loading & syncing ----------
  function setStatus(text) { $('#status').innerHTML = text; }
  function statusIdle() {
    if (!DBX.connected()) return setStatus('Not connected – open Settings');
    if (!LS.get('path', '')) return setStatus('Choose your workbook in Settings');
    const t = LS.get('loadedAt', null);
    const p = state.pending.length ? ' · ' + state.pending.length + ' waiting to sync' : '';
    setStatus(t ? 'Synced ' + new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + p : 'Connected' + p);
  }

  async function fetchWorkbook() {
    const path = LS.get('path', '');
    const meta = await DBX.rpc('files/get_metadata', { path });
    const data = await DBX.download('rev:' + meta.rev);
    const wb = XLSX.read(data, { type: 'array', cellDates: true, sheetStubs: true });
    return { meta, data, model: FM.parse(XLSX, wb) };
  }

  function buildRow(model, p, rowNum) {
    const c = model.actualsSheet.cols;
    const [y, mo, d] = p.date.split('-').map(Number);
    const cells = {};
    cells[c.date] = XW.toSerial(y, mo, d);
    cells[c.category] = p.category;
    cells[c.line] = p.line;
    cells[c.amount] = p.amount;
    if (c.account) cells[c.account] = p.account;
    if (c.desc) cells[c.desc] = p.desc || '';
    if (p.override && c.override) { const [oy, om] = p.override.split('-').map(Number); cells[c.override] = XW.toSerial(oy, om, 1); }
    else if (c.override && p.clearOverride) cells[c.override] = null;
    // Written only where the workbook has no formula in that cell:
    const bm = (p.override || p.date.slice(0, 7)).split('-').map(Number);
    if (c.month) cells[c.month] = XW.toSerial(bm[0], bm[1], 1);
    if (c.owner) { const line = model.lines.find(l => l.category === p.category && l.line === p.line); cells[c.owner] = line ? String(line.owner || '') : ''; }
    return { row: rowNum, cells };
  }

  async function sync(opts) {
    opts = opts || {};
    if (state.busy) return;
    if (!DBX.connected() || !LS.get('path', '')) { statusIdle(); return; }
    state.busy = true; state.error = null;
    setStatus('<span class="spin"></span> ' + (state.pending.length ? 'Saving to Excel…' : 'Loading workbook…'));
    try {
      for (let attempt = 0; ; attempt++) {
        const { meta, data, model } = await fetchWorkbook();
        const batch = state.pending.slice();
        if (!batch.length) { commitModel(model, meta); break; }
        const sheet = model.actualsSheet;
        const actuals = batch.filter(p => !p.kind || p.kind === 'actual'), edits = batch.filter(p => p.kind === 'input'), incomes = batch.filter(p => p.kind === 'income');
        const rowEdits = batch.filter(p => p.kind === 'rowEdit'), moves = batch.filter(p => p.kind === 'transfer');
        if (moves.length && !model.transfers) throw new Error('The workbook has no Transfers tab yet – rebuild it with the updated generator');
        if (incomes.length && !model.incomeLog) throw new Error('The workbook has no Income Log tab yet – rebuild it with the updated generator');
        const softCols = [sheet.cols.month, sheet.cols.owner].filter(Boolean);
        const ops = actuals.map((p, i) => Object.assign(buildRow(model, p, sheet.nextRow + i), { sheet: sheet.name, softCols }));
        if (incomes.length) {
          const il = model.incomeLog, c = il.cols;
          incomes.forEach((p, i) => {
            const [y, mo, d] = p.date.split('-').map(Number);
            const cells = { [c.date]: XW.toSerial(y, mo, d), [c.type]: p.type, [c.amount]: p.amount };
            if (c.source) cells[c.source] = p.source || '';
            if (c.account) cells[c.account] = p.account || '';
            if (c.desc) cells[c.desc] = p.desc || '';
            if (p.override && c.override) { const [oy, om] = p.override.split('-').map(Number); cells[c.override] = XW.toSerial(oy, om, 1); }
            ops.push({ sheet: il.name, row: il.nextRow + i, cells });
          });
        }
        if (moves.length) {
          const tr = model.transfers, c = tr.cols, known = tr.accounts.map(a => a.name), free = tr.slotRows.slice();
          const settle = n => {   // a person not in the workbook's list yet takes the next free list row
            if (!/^loan to /i.test(n)) return n;
            const hit = known.find(k => k.toLowerCase() === n.toLowerCase());
            if (hit) return hit;
            if (!free.length || !tr.listCol) throw new Error('No free row left for a new person in the Transfers list – add "' + n + '" in Excel');
            ops.push({ sheet: tr.name, row: free.shift(), cells: { [tr.listCol]: n } });
            known.push(n);
            return n;
          };
          moves.forEach((p, i) => {
            const [y, mo, d] = p.date.split('-').map(Number);
            const cells = { [c.date]: XW.toSerial(y, mo, d), [c.from]: settle(p.from), [c.to]: settle(p.to), [c.amount]: p.amount };
            if (c.desc) cells[c.desc] = p.desc || '';
            ops.push({ sheet: tr.name, row: tr.nextRow + i, cells });
          });
        }
        // Input edits: add/replace against the values just read from Dropbox.
        const current = applyInputs(model.inputs || [], []);
        for (const p of edits) {
          const inp = current.find(i => i.key === p.key);
          if (!inp || !inp.cols[p.month]) throw new Error('Could not find "' + (p.label || p.key) + '" for ' + FM.monthLabel(p.month) + ' in the workbook');
          if (inp.locked[p.month]) throw new Error('"' + inp.label + '" for ' + FM.monthLabel(p.month) + ' is a formula in Excel – change it there');
          const v = p.mode === 'add' ? (inp.values[p.month] || 0) + p.value : p.value;
          inp.values[p.month] = v;
          ops.push({ sheet: inp.sheet, row: inp.row, cells: { [inp.cols[p.month]]: v }, styleCols: Object.values(inp.cols) });
        }
        // Edits and deletions of rows already in Excel. The row must still hold what the app showed, else it is left alone.
        const stale = [];
        for (const p of rowEdits) {
          const isInc = p.target === 'income';
          if (p.target === 'transfer') {
            const tr = model.transfers, cur = tr && tr.entries.find(e => e.excelRow === p.row), b = p.before;
            if (!cur || cur.date !== b.date || Math.round(cur.amount) !== Math.round(b.amount) || cur.from !== b.from || cur.to !== b.to) { stale.push(p); continue; }
            const c = tr.cols, cells = {};
            if (p.after) {
              const a = p.after, [y, mo, d] = a.date.split('-').map(Number);
              cells[c.date] = XW.toSerial(y, mo, d); cells[c.from] = a.from; cells[c.to] = a.to; cells[c.amount] = a.amount;
              if (c.desc) cells[c.desc] = a.desc || '';
            } else ['date', 'from', 'to', 'amount', 'desc'].forEach(k => { if (c[k]) cells[c[k]] = null; });
            ops.push({ sheet: tr.name, row: p.row, cells });
            continue;
          }
          if (isInc && !model.incomeLog) { stale.push(p); continue; }
          const list = isInc ? model.incomeLog.entries : model.actuals;
          const cur = list.find(e => e.excelRow === p.row);
          const b = p.before;
          if (!cur || cur.date !== b.date || Math.round(cur.amount) !== Math.round(b.amount) || (isInc ? cur.type !== b.type : cur.line !== b.line)) { stale.push(p); continue; }
          if (isInc) {
            const c = model.incomeLog.cols, cells = {};
            if (p.after) {
              const a = p.after, [y, mo, d] = a.date.split('-').map(Number);
              cells[c.date] = XW.toSerial(y, mo, d); cells[c.type] = a.type; cells[c.amount] = a.amount;
              if (c.source) cells[c.source] = a.source || ''; if (c.account) cells[c.account] = a.account || ''; if (c.desc) cells[c.desc] = a.desc || '';
              if (c.override) { if (a.override) { const [oy, om] = a.override.split('-').map(Number); cells[c.override] = XW.toSerial(oy, om, 1); } else cells[c.override] = null; }
            } else ['date', 'type', 'source', 'amount', 'account', 'desc', 'override'].forEach(k => { if (c[k]) cells[c[k]] = null; });
            ops.push({ sheet: model.incomeLog.name, row: p.row, cells });
          } else {
            const softCols = [sheet.cols.month, sheet.cols.owner].filter(Boolean);
            if (p.after) ops.push(Object.assign(buildRow(model, Object.assign({}, p.after, { clearOverride: true }), p.row), { sheet: sheet.name, softCols }));
            else {
              const c = sheet.cols, cells = {};
              ['date', 'category', 'line', 'amount', 'account', 'desc', 'override', 'month', 'owner'].forEach(k => { if (c[k]) cells[c[k]] = null; });
              ops.push({ sheet: sheet.name, row: p.row, cells, softCols });
            }
          }
        }
        if (stale.length) {
          const ids0 = new Set(stale.map(p => p.id));
          state.pending = state.pending.filter(p => !ids0.has(p.id)); LS.set('pending', state.pending);
          state.error = (stale.length === 1 ? 'An edit was' : stale.length + ' edits were') + ' not saved: the row changed in Excel since the app loaded it. Check the entry and try again.';
          if (stale.length === batch.length) { commitModel(model, meta); break; }
        }
        const res = await XW.writeCells(JSZip, data, ops);
        let up;
        try { up = await DBX.upload(meta.path_display || LS.get('path'), res.data, meta.rev); }
        catch (e) { if (e.conflict && attempt < 2) continue; throw e; }
        const ids = new Set(batch.map(p => p.id));
        state.pending = state.pending.filter(p => !ids.has(p.id));
        LS.set('pending', state.pending);
        const after = FM.parse(XLSX, XLSX.read(res.data, { type: 'array', cellDates: true, sheetStubs: true }));
        commitModel(after, up);
        const parts = [];
        if (actuals.length === 1) parts.push('Actuals Log row ' + sheet.nextRow);
        else if (actuals.length) parts.push(actuals.length + ' actuals (rows ' + sheet.nextRow + '–' + (sheet.nextRow + actuals.length - 1) + ')');
        if (incomes.length) parts.push(incomes.length === 1 ? 'Income Log row ' + model.incomeLog.nextRow : incomes.length + ' income entries');
        if (moves.length) parts.push(moves.length === 1 ? 'Transfers row ' + model.transfers.nextRow : moves.length + ' transfers');
        if (edits.length) parts.push(edits.length === 1 ? edits[0].label + ' ' + FM.monthLabel(edits[0].month) : edits.length + ' figures updated');
        const okEdits = rowEdits.filter(p => !stale.includes(p));
        if (okEdits.length) parts.push(okEdits.length === 1 ? (okEdits[0].after ? 'row ' + okEdits[0].row + ' changed' : 'row ' + okEdits[0].row + ' deleted') : okEdits.length + ' rows changed');
        toast('Saved to Excel – ' + parts.join(', '));
        break;
      }
    } catch (e) {
      console.error(e);
      $('#toast').classList.remove('show');
      const offline = navigator.onLine === false || e instanceof TypeError;
      state.error = offline
        ? "Can't reach Dropbox right now." + (state.pending.length ? ' Your entries are kept on this device and will be saved to Excel automatically when you are back online.' : '')
        : e.message + (state.pending.length ? ' – entries are kept on this device; tap Sync now to retry.' : '');
    } finally {
      state.busy = false;
      render();
    }
  }
  function commitModel(model, meta) {
    state.model = model; state.meta = { rev: meta.rev, name: meta.name };
    LS.set('model', model); LS.set('meta', state.meta); LS.set('loadedAt', Date.now());
    if (!state.month || !model.months.includes(state.month)) state.month = defaultMonth(model);
  }

  // ---------- rendering ----------
  function monthChips(el) {
    const m = state.model;
    const has = new Set(effective().actuals.map(a => a.month));
    el.innerHTML = m.months.map(k => '<button class="chip' + (k === state.month ? ' on' : '') + (has.has(k) ? ' has' : '') + '" title="' + (has.has(k) ? 'Has logged spending' : 'Planned figures only') + '" role="tab" aria-selected="' + (k === state.month) + '" data-m="' + k + '">' + FM.monthLabel(k) + '</button>').join('');
    const on = el.querySelector('.on');
    if (on) requestAnimationFrame(() => { // centre the chosen month sideways only; never scroll the page
      const r = on.getBoundingClientRect(), b = el.getBoundingClientRect();
      el.scrollLeft += (r.left - b.left) - (b.width - r.width) / 2;
    });
  }
  function meter(actual, plan, pace, paceWarn) {
    if (!plan) return '';
    const r = actual / plan;
    // Warning colour only for whole-month totals (opts.paceWarn); single lines are often paid in one go.
    const cls = r > 1 ? 'crit' : (paceWarn && pace != null && pace < 1 && r < 1 && r > pace + 0.15 ? 'warn' : '');
    const marker = pace != null && pace > 0 && pace < 1 ? '<b style="left:' + (pace * 100).toFixed(1) + '%" title="Share of month elapsed"></b>' : '';
    return '<div class="meter" role="img" aria-label="' + pct(actual, plan) + ' of plan used"><i class="' + cls + '" style="width:' + Math.min(r * 100, 100).toFixed(1) + '%"></i>' + marker + '</div>';
  }
  function statusTag(actual, plan, pace) {
    if (!plan && actual) return '<span class="tag over">&#9650; No plan</span>';
    if (actual > plan) return '<span class="tag over">&#9650; Over ' + fmt(actual - plan) + '</span>';
    if (plan && actual === plan) return '<span class="tag ok">&#10003; Fully used</span>';
    return '';
  }

  function renderDash() {
    const m = effective(), mon = state.month, s = FM.summarise(m, mon), pace = elapsedShare(mon);
    monthChips($('#dashMonths'));
    const avail = m.cash.available && m.cash.available[mon];
    const closing = m.cash.closingPlan && m.cash.closingPlan[mon];
    const remaining = s.plan - s.actual;
    const tiles = [
      ['Funds available', fmt(avail || 0), payback(m, mon) ? 'incl. ' + fmt(payback(m, mon)) + ' expected paybacks' : 'from Income & Cash Flow'],
      ['Planned spend', fmt(s.plan), FM.monthLabel(mon) + ' budget'],
      ['Actual spend', fmt(s.actual), pct(s.actual, s.plan) + ' of plan used'],
      ['Remaining budget', '<span class="' + (remaining < 0 ? 'neg' : '') + '">' + (remaining < 0 ? '−' + fmt(-remaining) : fmt(remaining)) + '</span>', remaining < 0 ? 'over budget' : 'left to spend'],
      ['Closing balance (plan)', fmt(closing || 0), 'cash at month end'],
      cashTile(m, mon),
    ];
    let h = (mon === todayISO().slice(0, 7) ? reminderHtml(m) : '') + statusHtml(m, mon);
    h += '<div class="tiles" style="margin-top:12px">' + tiles.map(t => '<div class="tile"><div class="k">' + t[0] + '</div><div class="v">' + t[1] + '</div><div class="d">' + t[2] + '</div></div>').join('') + '</div>';
    h += cashCheckCard(m, mon) + comingUpHtml(m);
    h += '<div class="card"><h2>Plan used</h2><div class="row"><span>' + fmt(s.actual) + ' of ' + fmt(s.plan) + '</span><span class="n">' + pct(s.actual, s.plan) + '</span></div>' + meter(s.actual, s.plan, pace, true) + '<div class="muted">Bar = spend vs plan · tick = share of month elapsed</div></div>';

    h += forecastHtml(m, mon, s, closing);
    h += homeHtml(m, mon);
    h += '<div class="card"><h2>Spend by category</h2>';
    h += s.categories.map(c => '<div class="item"><div class="row"><span class="lbl">' + esc(c.category) + '<small>' + esc(c.cls) + '</small></span><span class="n">' + fmt(c.actual) + ' <span class="muted">/ ' + fmt(c.plan) + '</span></span></div>' + meter(c.actual, c.plan, pace) + statusTag(c.actual, c.plan, pace) + '</div>').join('') || '<div class="muted">No plan for this month.</div>';
    h += '</div>';

    h += '<div class="card"><h2>Plan by class</h2><table><thead><tr><th>Class</th><th>Plan</th><th>Actual</th><th>Left</th></tr></thead><tbody>';
    h += s.classes.map(c => '<tr><td>' + esc(c.cls) + ' <span class="muted">' + pct(c.actual, c.plan) + '</span></td><td>' + fmt(c.plan) + '</td><td>' + fmt(c.actual) + '</td><td class="' + (c.plan - c.actual < 0 ? 'neg' : '') + '">' + (c.plan - c.actual < 0 ? '−' + fmt(c.actual - c.plan) : fmt(c.plan - c.actual)) + '</td></tr>').join('');
    h += '</tbody></table></div>';

    const over = [];
    s.categories.forEach(c => c.lines.forEach(l => { if (l.actual > l.plan) over.push(l); }));
    over.sort((a, b) => (b.actual - b.plan) - (a.actual - a.plan));
    if (over.length) {
      h += '<div class="card"><h2>Lines over plan</h2>' + over.map(l => '<div class="item"><div class="row"><span>' + esc(l.line) + ' <span class="muted">' + esc(l.category) + '</span></span><span class="n neg">+' + fmt(l.actual - l.plan) + '</span></div><div class="muted">' + fmt(l.actual) + ' vs ' + (l.plan ? fmt(l.plan) : 'no plan') + '</div></div>').join('') + '</div>';
    }
    h += '<p class="muted">Plan and actual are computed live from Budget Plan and Actuals Log. Funds and closing balance are read from the workbook as last calculated in Excel.</p>';
    $('#dashBody').innerHTML = h;
  }

  /** Is this month real or still a plan? Spending, income and balances each have their own status. */
  function monthStatus(m, mon) {
    const spend = m.actuals.filter(a => a.month === mon);
    const inc = (m.incomeLog ? m.incomeLog.entries.filter(e => e.month === mon).length : 0);
    const incInput = (m.inputs || []).find(i => i.key === 'inc:actual');
    const incomeOk = inc > 0 || !!(incInput && incInput.values[mon]);
    const balOk = (m.inputs || []).some(i => i.group === 'balances' && i.values[mon]);
    return { spend: spend.length, incomeOk, inc, balOk };
  }
  function statusHtml(m, mon) {
    const st = monthStatus(m, mon), cur = todayISO().slice(0, 7);
    if (!st.spend && !st.incomeOk && !st.balOk) {
      return '<div class="banner plan"><strong>' + FM.monthLabel(mon) + ' is a plan.</strong> ' + (mon > cur ? 'Nothing has happened yet, so every figure below is the planned one.' : 'Nothing is logged for this month, so every figure below is the planned one.') + '</div>';
    }
    const pill = (ok, yes, no) => '<span class="pill ' + (ok ? 'ok' : 'no') + '">' + (ok ? '&#10003; ' + yes : '&#9675; ' + no) + '</span>';
    return '<div class="pills">' + pill(st.spend, st.spend + ' spending entries', 'no spending logged') + pill(st.incomeOk, 'income logged', 'income still planned') + pill(st.balOk, 'balances entered', 'no balances') + '</div>';
  }

  /** Where the current month will end if every planned item is still paid. */
  function forecastHtml(m, mon, s, closingPlan) {
    const pace = elapsedShare(mon);
    if (!(pace > 0 && pace < 1) || !s.plan) return '';
    const d = new Date(), daysIn = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), daysLeft = daysIn - d.getDate() + 1;
    let projected = 0, flexLeft = 0; const unpaid = [];
    s.categories.forEach(c => c.lines.forEach(l => {
      projected += Math.max(l.actual, l.plan);
      if (l.plan > 0 && !l.actual) unpaid.push(l);
      else if (l.actual < l.plan) flexLeft += l.plan - l.actual;
    }));
    unpaid.sort((a, b) => b.plan - a.plan);
    const unpaidSum = unpaid.reduce((t, l) => t + l.plan, 0), over = projected - s.plan;
    let h = '<div class="card"><h2>Month-end forecast</h2>';
    h += '<div class="row"><span>Projected spend</span><strong class="n">' + fmt(projected) + '</strong></div>';
    h += '<div class="row muted"><span>vs plan ' + fmt(s.plan) + '</span><span class="n ' + (over > 0 ? 'neg' : 'pos') + '">' + (over > 0 ? 'over by ' + fmt(over) : 'on plan') + '</span></div>';
    if (closingPlan != null && closingPlan !== 0) {
      const proj = closingPlan - Math.max(0, over);
      h += '<div class="item" style="margin-top:8px"><div class="row"><span>Projected closing balance</span><strong class="n ' + (proj < 0 ? 'neg' : '') + '">' + fmt(proj) + '</strong></div><div class="row muted"><span>plan ' + fmt(closingPlan) + '</span><span>' + (over > 0 ? 'less the overspend' : '') + '</span></div></div>';
    }
    h += '<div class="item"><div class="row"><span>Still to pay <span class="muted">(' + unpaid.length + ' planned items)</span></span><span class="n">' + fmt(unpaidSum) + '</span></div>' +
      unpaid.slice(0, 5).map(l => '<div class="row muted"><span>' + esc(l.line) + '</span><span class="n">' + fmt(l.plan) + '</span></div>').join('') + (unpaid.length > 5 ? '<div class="muted">+ ' + (unpaid.length - 5) + ' more</div>' : '') + '</div>';
    h += '<div class="item"><div class="row"><span>Day-to-day budget left</span><span class="n">' + fmt(flexLeft) + '</span></div><div class="row muted"><span>' + daysLeft + ' days left</span><span class="n">≈ ' + fmt(Math.floor(flexLeft / daysLeft)) + ' a day</span></div></div>';
    h += '<div class="muted" style="margin-top:6px">Assumes each line ends at its plan, or at what you have already spent if that is more.</div></div>';
    return h;
  }

  /** Progress of the house build: spent vs the whole plan, by line, with the next planned payments. */
  function homeHtml(m, mon) {
    const cat = m.categories.find(c => /construct/i.test(c));
    if (!cat) return '';
    const lines = m.lines.filter(l => l.category === cat);
    const total = lines.reduce((t, l) => t + m.months.reduce((u, k) => u + (l.plan[k] || 0), 0), 0);
    if (!total) return '';
    const cur = todayISO().slice(0, 7);
    const toDate = lines.reduce((t, l) => t + m.months.filter(k => k <= cur).reduce((u, k) => u + (l.plan[k] || 0), 0), 0);
    const acts = m.actuals.filter(a => a.category === cat);
    const spent = acts.reduce((t, a) => t + a.amount, 0);
    const byLine = lines.map(l => ({ line: l.line, plan: m.months.reduce((u, k) => u + (l.plan[k] || 0), 0), spent: acts.filter(a => a.line === l.line).reduce((t, a) => t + a.amount, 0) }));
    const next = [];
    m.months.filter(k => k > cur).forEach(k => lines.forEach(l => { if ((l.plan[k] || 0) >= 1000000) next.push({ k, line: l.line, v: l.plan[k] }); }));
    const gap = spent - toDate;
    let h = '<div class="card"><h2>' + esc(cat) + ' project</h2>';
    h += '<div class="row"><span>' + fmt(spent) + ' <span class="muted">of ' + fmt(total) + '</span></span><span class="n">' + pct(spent, total) + '</span></div>' + meter(spent, total, toDate / total);
    h += '<div class="row muted"><span>Planned by now ' + fmt(toDate) + '</span><span class="n ' + (gap > 0 ? 'neg' : '') + '">' + (gap === 0 ? 'on plan' : gap > 0 ? fmt(gap) + ' ahead of plan' : fmt(-gap) + ' behind plan') + '</span></div>';
    h += byLine.map(l => '<div class="item"><div class="row"><span>' + esc(l.line) + '</span><span class="n">' + fmt(l.spent) + ' <span class="muted">/ ' + fmt(l.plan) + '</span></span></div>' + meter(l.spent, l.plan) + '</div>').join('');
    if (next.length) h += '<div class="item"><div class="muted" style="margin-bottom:4px">Next stage payments</div>' + next.slice(0, 4).map(n => '<div class="row"><span>' + FM.monthLabel(n.k) + ' · ' + esc(n.line) + '</span><span class="n">' + fmt(n.v) + '</span></div>').join('') + '</div>';
    h += '<div class="muted" style="margin-top:6px">Whole plan ' + FM.monthLabel(m.months[0]) + '–' + FM.monthLabel(m.months[m.months.length - 1]) + '. Tick = share planned to be spent by now.</div></div>';
    return h;
  }

  /** Small plan-vs-actual chart for one category across every month in the workbook. */
  function trendHtml(m, cat, sel) {
    const selSet = new Set(Array.isArray(sel) ? sel : [sel]), cur = todayISO().slice(0, 7);
    const rows = m.months.map(k => ({
      k, plan: m.lines.filter(l => l.category === cat).reduce((t, l) => t + (l.plan[k] || 0), 0),
      act: m.actuals.filter(a => a.category === cat && a.month === k).reduce((t, a) => t + a.amount, 0),
      real: k <= cur,
    }));
    const max = Math.max(1, ...rows.map(r => Math.max(r.plan, r.act)));
    const done = rows.filter(r => r.real && (r.act || r.plan));
    const avgA = done.length ? done.reduce((t, r) => t + r.act, 0) / done.length : 0, avgP = done.length ? done.reduce((t, r) => t + r.plan, 0) / done.length : 0;
    const bars = rows.map(r => '<div class="tcol' + (selSet.has(r.k) ? ' sel' : '') + '" title="' + FM.monthLabel(r.k) + ': plan ' + fmt(r.plan) + (r.real ? ', actual ' + fmt(r.act) : '') + '"><i class="p" style="height:' + (r.plan / max * 100).toFixed(1) + '%"></i>' + (r.real ? '<i class="a' + (r.act > r.plan ? ' over' : '') + '" style="height:' + (r.act / max * 100).toFixed(1) + '%"></i>' : '') + '</div>').join('');
    const axis = rows.map(r => '<span' + (selSet.has(r.k) ? ' class="sel"' : '') + '>' + FM.monthLabel(r.k).slice(0, 1) + '</span>').join('');
    return '<div class="trend"><div class="tbars">' + bars + '</div><div class="taxis">' + axis + '</div>' +
      '<div class="row muted" style="font-size:12px"><span><i class="lg p"></i>plan <i class="lg a"></i>actual</span><span>' + (done.length ? 'avg ' + fmt(Math.round(avgA)) + ' vs plan ' + fmt(Math.round(avgP)) + ' a month' : 'no months yet') + '</span></div></div>';
  }

  /** "Nothing logged" nudge: shown when no spending was entered yesterday or today. */
  function reminderHtml(m) {
    const today = todayISO();
    if (!m.months.includes(today.slice(0, 7)) || LS.get('remindAck', '') === today) return '';
    const dates = m.actuals.map(a => a.date).filter(d => d && d <= today).sort();
    if (!dates.length) return '';
    const last = dates[dates.length - 1];
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yISO = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
    if (last >= yISO) return '';
    const days = Math.round((new Date(today + 'T00:00') - new Date(last + 'T00:00')) / 86400000);
    const lastL = new Date(last + 'T00:00').toLocaleDateString([], { day: 'numeric', month: 'short' });
    return '<div class="banner remind"><strong>Nothing logged since ' + lastL + '</strong> (' + days + ' days). Add what you spent so the budget stays accurate.' +
      '<div class="two" style="margin-top:8px"><button class="secondary" type="button" data-goto="add">Add now</button><button class="secondary" type="button" data-remind-ack>Nothing spent</button></div></div>';
  }

  /** Planned paybacks for a month (Transfers tab). Part of funds available, never income. */
  /** Every month with a planned payback, whatever month is selected. */
  function paybackRows(tr) {
    const ks = Object.keys(tr.paybacks || {}).filter(k => tr.paybacks[k].plan || tr.paybacks[k].received).sort();
    return ks.map(k => '<div class="row muted"><span>Expected back in ' + FM.monthLabel(k) + '</span><span class="n">' + fmt(tr.paybacks[k].plan) +
      ' · received ' + fmt(tr.paybacks[k].received) + '</span></div>').join('');
  }
  const help = t => '<details class="help"><summary>What is this?</summary><div class="muted">' + t + '</div></details>';
  const OPEN0 = { balances: true };
  /** A card that folds: title and headline figure stay visible, the body opens on tap. */
  function sec(key, title, head, body, tag, attrs) {
    const open = Object.assign({}, OPEN0, LS.get('open', {}))[key];
    return '<' + (tag || 'div') + ' class="card sec"' + (attrs || '') + '><details data-sec="' + key + '"' + (open ? ' open' : '') + '><summary><h2>' + title + '</h2><span class="n">' + (head || '') + '</span><span class="chev">&#8250;</span></summary>' + body + '</details></' + (tag || 'div') + '>';
  }
  /** Bank balances against the closing balance Excel computed. Zero difference = every shilling is explained. */
  function cashCheckCard(m, mon) {
    const closing = m.cash.closingActual && m.cash.closingActual[mon];
    const bals = (m.inputs || []).filter(i => i.group === 'balances');
    if (!closing || !bals.some(b => b.values[mon])) return '';
    const total = bals.reduce((t, b) => t + (b.values[mon] || 0), 0), diff = Math.round(total - closing);
    return '<div class="card check ' + (diff ? 'bad' : 'good') + '" data-goto="cash" role="button" tabindex="0"><div class="row"><strong>' + (diff ? 'Cash does not match' : '&#10003; Cash reconciled') + '</strong><strong class="n ' + (diff ? 'neg' : 'pos') + '">' + (diff ? signed(diff) : '0') + '</strong></div>' +
      '<div class="row muted"><span>In accounts ' + fmt(total) + '</span><span>computed ' + fmt(closing) + '</span></div></div>';
  }
  /** Money movements planned for this month and the next ones: paybacks, savings and big project payments. */
  function comingUpHtml(m) {
    const cur = todayISO().slice(0, 7), items = [], tr = m.transfers;
    const months = m.months.filter(k => k >= cur);
    months.forEach(k => {
      const pb = tr && tr.paybacks[k] ? Math.max(0, (tr.paybacks[k].plan || 0) - (tr.paybacks[k].received || 0)) : 0;
      if (pb) items.push({ k, label: 'Payback expected', v: pb, cls: 'pos', sign: '+' });
      const from = (m.cash.fromSavings && m.cash.fromSavings[k] || 0) - (tr && tr.paybacks[k] ? tr.paybacks[k].plan || 0 : 0);
      // A month's savings movement is left out once a transfer of that kind is logged in the month.
      const done = (a, b) => !!tr && tr.entries.some(e => e.month === k && FM.accountType(tr, e.from) === a && FM.accountType(tr, e.to) === b);
      if (from > 0 && !done('Savings', 'Cash')) items.push({ k, label: 'From savings', v: from, cls: 'pos', sign: '+' });
      const to = m.cash.toSavings && m.cash.toSavings[k] || 0;
      if (to > 0 && !done('Cash', 'Savings')) items.push({ k, label: 'To savings', v: to, cls: '', sign: '' });
    });
    const cat = m.categories.find(c => /construct/i.test(c));
    if (cat) months.filter(k => k > cur).forEach(k => m.lines.filter(l => l.category === cat).forEach(l => { if ((l.plan[k] || 0) >= 1000000) items.push({ k, label: l.line, v: l.plan[k], cls: '', sign: '' }); }));
    if (!items.length) return '';
    items.sort((a, b) => a.k.localeCompare(b.k));
    return '<div class="card"><h2>Coming up</h2>' + items.slice(0, 6).map(i => '<div class="row"><span>' + FM.monthLabel(i.k) + ' · ' + esc(i.label) + '</span><span class="n ' + i.cls + '">' + i.sign + fmt(i.v) + '</span></div>').join('') +
      help('Planned money movements from the workbook: expected paybacks (Transfers tab), transfers from and to savings (Income &amp; Cash Flow; hidden once a transfer of that kind is logged in the month) and project payments of 1,000,000 or more (Budget Plan).') + '</div>';
  }
  function payback(m, mon) { const p = m.transfers && m.transfers.paybacks[mon]; return p ? p.plan || 0 : 0; }
  function cashTile(m, mon) {
    const bals = (m.inputs || []).filter(i => i.group === 'balances');
    const entered = bals.filter(b => b.values[mon]);
    if (!entered.length) return ['Cash in accounts', '–', 'no balances entered for ' + FM.monthLabel(mon)];
    const total = bals.reduce((s, b) => s + (b.values[mon] || 0), 0);
    return ['Cash in accounts', fmt(total), bals.map(b => b.label).join(' + ')];
  }

  /** Report periods like the workbook's Reports tab: stub before the report year, Q1-Q4, H1, H2, FY. */
  function periods(m) {
    const ry = m.months[m.months.length - 1].slice(0, 4), yy = ry.slice(2), out = [];
    const inYear = (a, b) => m.months.filter(k => k.slice(0, 4) === ry && +k.slice(5) >= a && +k.slice(5) <= b);
    const stub = m.months.filter(k => k.slice(0, 4) < ry);
    if (stub.length) out.push({ id: 'stub', label: FM.monthLabel(stub[0]) + (stub.length > 1 ? '–' + FM.monthLabel(stub[stub.length - 1]) : ''), months: stub });
    [1, 2, 3, 4].forEach(q => out.push({ id: 'Q' + q, label: 'Q' + q + '-' + yy, months: inYear(q * 3 - 2, q * 3) }));
    out.push({ id: 'H1', label: 'H1-' + yy, months: inYear(1, 6) }, { id: 'H2', label: 'H2-' + yy, months: inYear(7, 12) }, { id: 'FY', label: 'FY-' + ry, months: inYear(1, 12) });
    return out.filter(p => p.months.length);
  }
  function currentPeriod(m) {
    const ps = periods(m);
    let p = ps.find(x => x.id === state.period);
    if (!p) p = ps.find(x => x.id.startsWith('Q') && x.months.includes(state.month)) || ps.find(x => x.months.includes(state.month)) || ps[0];
    state.period = p.id;
    return { p, ps };
  }
  function renderBudget() {
    const m = effective();
    $('#bmode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.bmode === state.bmode));
    let mon, label, pace;
    if (state.bmode === 'period') {
      const { p, ps } = currentPeriod(m);
      $('#budgetMonths').innerHTML = ps.map(x => '<button class="chip' + (x.id === p.id ? ' on' : '') + '" data-period="' + x.id + '">' + esc(x.label) + '</button>').join('');
      mon = p.months; label = p.label + (p.months.length > 1 ? ' <span class="muted">(' + FM.monthLabel(p.months[0]) + '–' + FM.monthLabel(p.months[p.months.length - 1]) + ')</span>' : '');
      pace = p.months.reduce((t, k) => t + elapsedShare(k), 0) / p.months.length;
    } else {
      mon = state.month; label = FM.monthLabel(mon); pace = elapsedShare(mon);
      monthChips($('#budgetMonths'));
    }
    const s = FM.summarise(m, mon);
    let h = '<div class="card"><div class="row"><strong>Total ' + label + '</strong><span class="n">' + fmt(s.actual) + ' <span class="muted">/ ' + fmt(s.plan) + '</span></span></div>' + meter(s.actual, s.plan, pace, true) + '<div class="row muted"><span>Remaining</span><span class="n ' + (s.plan - s.actual < 0 ? 'neg' : '') + '">' + fmt(s.plan - s.actual) + '</span></div></div>';
    h += s.categories.map(c => {
      const lines = c.lines.map(l => '<div class="item"><div class="row"><span>' + esc(l.line) + '</span><span class="n">' + fmt(l.actual) + ' <span class="muted">/ ' + fmt(l.plan) + '</span></span></div>' + meter(l.actual, l.plan, pace) + '<div class="row"><span>' + statusTag(l.actual, l.plan, pace) + '</span><span class="muted n">' + (l.plan - l.actual < 0 ? 'over by ' + fmt(l.actual - l.plan) : fmt(l.plan - l.actual) + ' left') + '</span></div></div>').join('');
      return '<details class="card"><summary><div class="row"><span class="lbl"><strong>' + esc(c.category) + '</strong><small>' + esc(c.cls) + ' · ' + c.lines.length + (c.lines.length === 1 ? ' line' : ' lines') + '</small></span><span class="n">' + fmt(c.actual) + ' <span class="muted">/ ' + fmt(c.plan) + '</span></span></div>' + meter(c.actual, c.plan, pace) + statusTag(c.actual, c.plan, pace) + '</summary>' + trendHtml(m, c.category, mon) + '<div class="lines">' + lines + '</div></details>';
    }).join('');
    $('#budgetBody').innerHTML = h;
  }

  function renderSavings() {
    const m = state.model, mon = state.month;
    monthChips($('#savingsMonths'));
    const tot = m.savingsTotal || {};
    const idx = m.months.indexOf(mon), prev = idx > 0 ? m.months[idx - 1] : null;
    const delta = prev != null && tot[prev] != null ? (tot[mon] || 0) - tot[prev] : null;
    const owed = (m.debts || []).reduce((t, d) => t + (d.remaining > 0 ? d.remaining : 0), 0);
    let h = '<div class="tiles" style="margin-top:12px"><div class="tile" style="grid-column:1/-1"><div class="k">Total savings · ' + FM.monthLabel(mon) + '</div><div class="v">' + fmt(tot[mon] || 0) + '</div><div class="d">' + (delta == null ? 'month-end balance' : '<span class="' + (delta < 0 ? 'neg' : 'pos') + '">' + (delta < 0 ? '▼ ' : '▲ ') + fmt(Math.abs(delta)) + '</span> vs ' + FM.monthLabel(prev)) + '</div></div>' +
      ((m.debts || []).length ? '<div class="tile" style="grid-column:1/-1"><div class="k">Debts still owed</div><div class="v' + (owed ? ' neg' : '') + '">' + fmt(owed) + '</div><div class="d">' + (owed ? 'after payments logged · details below' : 'all debts cleared') + '</div></div>' : '') + '</div>';
    const vals = m.months.map(k => tot[k] || 0), max = Math.max.apply(null, vals.concat([1]));
    h += '<div class="card"><h2>Total savings by month</h2><div class="bars" role="img" aria-label="Total savings by month">' + m.months.map((k, i) => '<div class="' + (k === mon ? 'cur' : '') + '" style="height:' + (vals[i] / max * 100).toFixed(1) + '%" title="' + FM.monthLabel(k) + ': ' + fmt(vals[i]) + '"></div>').join('') + '</div><div class="axis">' + m.months.map(k => '<span>' + FM.monthLabel(k).slice(0, 3) + '</span>').join('') + '</div></div>';
    h += '<div class="card"><h2>Savings pots</h2>' + (m.savings.map(p => {
      const v = p.values[mon] || 0, pv = prev ? p.values[prev] || 0 : null;
      return '<div class="item"><div class="row"><span>' + esc(p.name) + '</span><span class="n">' + fmt(v) + '</span></div><div class="row muted"><span>' + esc(p.held) + '</span><span>' + (pv == null ? '' : (v - pv >= 0 ? '+' : '−') + fmt(Math.abs(v - pv))) + '</span></div></div>';
    }).join('') || '<div class="muted">No savings summary found.</div>') + '</div>';
    const lent = FM.lentSummary(effective().transfers);
    if (lent.people.length) {
      h += '<div class="card"><h2>Money lent</h2><div class="row"><span>Still owed to you</span><strong class="n">' + fmt(lent.total) + '</strong></div>' +
        lent.people.map(p => '<div class="item"><div class="row"><span>' + esc(p.name.replace(/^loan to /i, '')) + '</span><span class="n">' + (p.owed > 0 ? fmt(p.owed) : '<span class="tag ok">&#10003; Paid back</span>') + '</span></div><div class="row muted"><span>lent ' + fmt(p.opening + p.lent) + '</span><span>paid back ' + fmt(p.back) + '</span></div></div>').join('') +
        paybackRows(effective().transfers) + '<div class="muted" style="margin-top:6px">Opening owed + lent − paid back, from the Transfers tab. Not part of total savings above.</div></div>';
    }
    const openDebts = m.debts.filter(d => d.remaining > 0), paidOff = m.debts.length - openDebts.length;
    if (m.debts.length) {
      h += '<div class="card"><h2>Debts</h2>' + (openDebts.length ? '' : '<div class="muted">No open debts.</div>') + openDebts.map(d => '<div class="item"><div class="row"><span>' + esc(d.name) + ' <span class="muted">' + esc(d.lender) + '</span></span><span class="n">' + (d.remaining > 0 ? fmt(d.remaining) : '<span class="tag ok">&#10003; Cleared</span>') + '</span></div>' + (d.notes ? '<div class="muted">' + esc(d.notes) + '</div>' : '') + '</div>').join('') + (paidOff ? '<div class="muted" style="margin-top:6px">' + paidOff + ' paid-off debt' + (paidOff > 1 ? 's' : '') + ' hidden.</div>' : '') + '</div>';
    }
    h += '<p class="muted">Savings figures are the workbook\'s month-end balances (actual where entered, otherwise plan) as last calculated in Excel.</p>';
    $('#savingsBody').innerHTML = h;
  }

  // ---------- cash: balances, Timiza, income ----------
  function inputRow(inp, mon) {
    const cur = inp.values[mon] || 0, locked = inp.locked[mon], pend = inp.pendingAt && inp.pendingAt[mon];
    const ph = inp.add ? '+ amount' : 'new value';
    return '<div class="item"><div class="row"><label for="in-' + esc(inp.key) + '" style="margin:0;color:var(--ink);font-size:15px">' + esc(inp.label) + '</label><span class="n">' + fmt(cur) + (pend ? ' <span class="muted">(waiting)</span>' : '') + '</span></div>' +
      (locked ? '<div class="muted">' + (/^tim:(dep|wd)$/.test(inp.key) && state.model.transfers ? 'Filled from the Transfers log. Add a transfer under Add instead.' : 'Calculated by a formula in Excel for ' + FM.monthLabel(mon) + '.') + '</div>'
        : '<input id="in-' + esc(inp.key) + '" class="num" data-key="' + esc(inp.key) + '" inputmode="decimal" placeholder="' + ph + '" style="margin-top:6px">') + inflowHint(inp, mon) + '</div>';
  }
  /** The workbook uses actual inflows INSTEAD of the plan once anything is entered, so explain that and offer the plan figure. */
  function inflowHint(inp, mon) {
    if (inp.key !== 'inc:actual' || inp.locked[mon]) return '';
    const plan = state.model.cash.inflowsPlan && state.model.cash.inflowsPlan[mon];
    if (!plan) return '';
    return '<div class="hint">Enter the month\'s <strong>total</strong> received (salary + loan + other). Once this has a value, Excel uses it instead of the planned inflows of <strong>' + fmt(plan) + '</strong>.' +
      (inp.values[mon] ? '' : '<div style="margin-top:6px"><button type="button" class="secondary" data-fill="' + plan + '" data-for="in-inc:actual">Fill with plan (' + fmt(plan) + ')</button></div>') + '</div>';
  }
  function renderCash() {
    const m = effective(), mon = state.month, inputs = m.inputs || [], ml = FM.monthLabel(mon);
    monthChips($('#cashMonths'));
    const g = k => inputs.filter(i => i.group === k);
    const order = { 'tim:stmt': 0, 'tim:dep': 1, 'tim:wd': 2, 'inc:actual': 0, 'inc:saccos': 1, 'inc:other': 2, 'inc:loan': 3 };
    const bals = g('balances'), tim = g('timiza').sort((a, b) => order[a.key] - order[b.key]), inc = g('income').sort((a, b) => order[a.key] - order[b.key]);
    const today = new Date().toLocaleDateString([], { day: 'numeric', month: 'short' });
    let h = '';
    if (bals.length) {
      const total = bals.reduce((s, b) => s + (b.values[mon] || 0), 0);
      const diff = m.cash.diff && m.cash.diff[mon];
      h += sec('balances', 'Account balances', fmt(total),
        help('Type today\'s balance (' + today + '). It replaces the figure for ' + ml + ', so the last one you enter becomes the month-end balance.') +
        bals.map(b => inputRow(b, mon)).join('') +
        '<div class="item"><div class="row"><strong>Total cash</strong><strong class="n">' + fmt(total) + '</strong></div>' +
        (diff ? '<div class="row muted"><span>Unexplained difference (last Excel calc)</span><span class="n ' + (diff ? 'neg' : '') + '">' + fmt(diff) + '</span></div>' : '') + '</div>' +
        cashCheck(m, mon) +
        '<button class="primary" type="submit">Save balances</button>', 'form', ' data-group="balances"');
    }
    const il = m.incomeLog;
    if (il) {
      const mine = il.entries.filter(e => e.month === mon);
      const logged = mine.reduce((t, e) => t + e.amount, 0);
      const plan = m.cash.inflowsPlan && m.cash.inflowsPlan[mon];
      h += sec('income', 'Income', fmt(logged),
        '<div class="row"><span>Logged this month</span><strong class="n">' + fmt(logged) + '</strong></div>' +
        (plan ? '<div class="row muted"><span>Planned inflows</span><span class="n">' + fmt(plan) + '</span></div>' + meter(logged, plan, null) : '') +
        '<button class="secondary wide" type="button" data-add="income">Add income</button>' +
        (mine.length ? '<div style="margin-top:8px">' + mine.slice().reverse().map(e => entryHtml(e, !!e.pending)).join('') + '</div>' : '<div class="muted" style="margin-top:8px">Nothing logged for ' + ml + ' yet.</div>'));
    }
    h += transfersHtml(m, mon);
    if (tim.length) {
      const growth = m.timiza && m.timiza.growth && m.timiza.growth[mon];
      const stmt = tim.find(t => t.key === 'tim:stmt');
      h += sec('timiza', 'Timiza Funds', stmt && stmt.values[mon] ? fmt(stmt.values[mon]) : '',
        help('Enter the month-end statement balance from the Zan app. ' + (m.transfers ? 'Deposits and withdrawals come from the Transfers log.' : 'Deposits and withdrawals are added to the month total.')) +
        tim.map(b => inputRow(b, mon)).join('') +
        (growth ? '<div class="item"><div class="row muted"><span>Growth (interest) – Excel</span><span class="n">' + fmt(growth) + '</span></div></div>' : '') +
        replaceToggle('timiza') + '<button class="primary" type="submit">Save Timiza</button>', 'form', ' data-group="timiza"');
    }
    const incShown = il ? inc.filter(i => i.key !== 'inc:actual') : inc;
    if (incShown.length) {
      h += sec('incplan', (il ? 'Saccos interest & income plan' : 'Income plan'), '',
        help('Received amounts are added to the month total. Plan figures replace the value.') +
        incShown.map(b => inputRow(b, mon)).join('') + replaceToggle('income') + '<button class="primary" type="submit">' + (il ? 'Save' : 'Save income') + '</button>', 'form', ' data-group="income"');
    }
    if (!h) h = '<div class="card muted">No balance, Timiza or income rows were found in the workbook.</div>';
    $('#cashBody').innerHTML = h;
  }
  const signed = v => (v < 0 ? '−' + fmt(-v) : fmt(v));
  /** The workbook's ACTUAL block for the month: how the computed closing balance is built. */
  function cashCheck(m, mon) {
    const c = m.cash, v = k => (c[k] && c[k][mon]) || 0;
    if (!c.closingActual || !v('closingActual')) return '';
    const row = (l, x) => '<div class="row muted"><span>' + l + '</span><span class="n">' + signed(x) + '</span></div>';
    return '<div class="item"><div class="row"><span>Closing balance (computed)</span><span class="n">' + fmt(v('closingActual')) + '</span></div>' +
      (c.transfersNet ? row('Transfers in / out of cash', v('transfersNet')) : '') + (c.paidOther ? row('Paid in another month', v('paidOther')) : '') + (c.recvOther ? row('Received in another month', v('recvOther')) : '') +
      help('As last calculated in Excel. Total cash should equal the computed closing balance.') + '</div>';
  }
  function transfersHtml(m, mon) {
    const tr = m.transfers;
    if (!tr) return '';
    const mine = tr.entries.filter(e => e.month === mon || (mon === m.months[0] && e.month < mon)).slice().reverse();   // rows dated before the first month show under it
    const lent = FM.lentSummary(tr);
    let b = '';
    if (lent.people.length) b += '<div class="item"><div class="row"><span>Money lent, still owed to you</span><strong class="n">' + fmt(lent.total) + '</strong></div>' +
      lent.people.filter(p => p.owed).map(p => '<div class="row muted" style="align-items:center"><span>' + esc(p.name.replace(/^loan to /i, '')) + ' · ' + signed(p.owed) + '</span>' +
        (p.owed > 0 ? '<button class="secondary small" type="button" data-payback="' + esc(p.name) + '" data-owed="' + p.owed + '">Paid back</button>' : '') + '</div>').join('') +
      paybackRows(tr) + '</div>';
    b += '<button class="secondary wide" type="button" data-add="transfer">Add transfer</button>' +
      (mine.length ? '<div style="margin-top:8px">' + mine.map(e => entryHtml(Object.assign({ kind: 'transfer', what: FM.transferKind(tr, e) }, e), !!e.pending)).join('') + '</div>' : '<div class="muted" style="margin-top:8px">No transfers in ' + FM.monthLabel(mon) + '.</div>') +
      help('Money moved, not spent: to or from savings, between accounts, lent to someone or paid back. Never spending or income. Tap a row to change or delete it.');
    return sec('transfers', 'Transfers', lent.total ? 'owed ' + fmt(lent.total) : (mine.length ? String(mine.length) : ''), b);
  }
  function incomeFormHtml(m, mon) {
    const il = m.incomeLog;
    if (!il) return '<div class="card muted">The workbook has no Income Log tab.</div>';
    const plan = m.cash.inflowsPlan && m.cash.inflowsPlan[mon];
    return '<form class="card" id="incomeForm" autocomplete="off"><h2>New income</h2>' +
      '<label for="iAmount">Amount (TZS)</label><input id="iAmount" class="amount" inputmode="numeric" placeholder="0">' +
      '<div class="two"><div><label for="iDate">Date</label><input id="iDate" type="date" value="' + todayISO() + '"></div>' +
      '<div><label for="iType">Type</label><select id="iType">' + il.types.map(t => '<option>' + esc(t) + '</option>').join('') + '</select></div></div>' +
      '<label for="iSource">Source / payer</label><input id="iSource" placeholder="e.g. JRAR salary, rent, consulting">' +
      '<div class="two"><div><label for="iAccount">Account</label><select id="iAccount">' + m.accounts.map(a => '<option>' + esc(a) + '</option>').join('') + '</select></div>' +
      '<div><label for="iOverride">Budget month</label><select id="iOverride"><option value="">Same as date</option>' + m.months.map(k => '<option value="' + k + '">' + FM.monthLabel(k) + '</option>').join('') + '</select></div></div>' +
      '<label for="iDesc">Description</label><input id="iDesc" placeholder="Optional">' +
      '<button class="primary" type="submit">Save income</button>' +
      help('Log every income as it arrives – salary included. Money paid back by someone you lent to is a transfer, not income. The month\'s total becomes “Actual new inflows received”' + (plan ? '; until the first entry, Excel uses the plan.' : '.')) + '</form>';
  }
  function transferFormHtml(m) {
    const tr = m.transfers;
    if (!tr) return '<div class="card muted">The workbook has no Transfers tab.</div>';
    const names = tr.accounts.map(a => a.name), opt = (list, sel) => list.map(n => '<option' + (n === sel ? ' selected' : '') + '>' + esc(n) + '</option>').join('');
    const cash = tr.accounts.filter(a => a.type === 'Cash').map(a => a.name), pots = tr.accounts.filter(a => a.type === 'Savings').map(a => a.name);
    return '<form class="card" id="transferForm" autocomplete="off"><h2>New transfer</h2>' +
      '<label for="tAmount">Amount (TZS)</label><input id="tAmount" class="amount" inputmode="numeric" placeholder="0">' +
      '<div class="two"><div><label for="tFrom">From</label><select id="tFrom">' + opt(names, cash[0]) + '</select></div>' +
      '<div><label for="tTo">To</label><select id="tTo">' + opt(names, pots[pots.length - 1] || names[1]) + '<option value="__new">New person…</option></select></div></div>' +
      '<div id="tWhoBox" hidden><label for="tWho">Person\'s name</label><input id="tWho" placeholder="Name"></div>' +
      '<div class="two"><div><label for="tDate">Date</label><input id="tDate" type="date" value="' + todayISO() + '"></div>' +
      '<div><label for="tDesc">Description</label><input id="tDesc" placeholder="Optional"></div></div>' +
      '<button class="primary" type="submit">Save transfer</button>' +
      help('Lending: From your account, To the person. A payback is the reverse. School costs paid straight from CRDB01, and Saccos or Expats contributions, are spending: log them under Spend.') + '</form>';
  }
  /** Replace a box's content but keep what was typed in it (a sync can finish while a form is half filled). */
  function keepVals(el, html) {
    const vals = {};
    el.querySelectorAll('input[id], select[id]').forEach(x => { vals[x.id] = x.value; });
    el.innerHTML = html;
    Object.keys(vals).forEach(id => { const x = el.querySelector('#' + id); if (!x) return; if (x.tagName === 'SELECT' && ![...x.options].some(o => o.value === vals[id])) return; x.value = vals[id]; });
    const to = el.querySelector('#tTo'); if (to) el.querySelector('#tWhoBox').hidden = to.value !== '__new';
  }
  function renderAdd() {
    const m = effective(), mode = state.amode || 'spend';
    document.querySelectorAll('#amode [data-amode]').forEach(b => b.classList.toggle('on', b.dataset.amode === mode));
    $('#addSpend').hidden = mode !== 'spend'; $('#addIncome').hidden = mode !== 'income'; $('#addTransfer').hidden = mode !== 'transfer';
    keepVals($('#addIncome'), incomeFormHtml(m, state.month));
    keepVals($('#addTransfer'), transferFormHtml(m));
  }
  function goAdd(mode) { state.amode = mode; show('add'); renderAdd(); document.querySelector('main').scrollTop = 0; }
  function submitTransfer() {
    const tr = effective().transfers, amount = parseNum($('#tAmount').value), from = $('#tFrom').value;
    let to = $('#tTo').value;
    if (to === '__new') {
      const n = $('#tWho').value.trim().replace(/^loan to\s+/i, '');
      if (!n) { toast('Type the person\'s name'); return; }
      to = 'Loan to ' + n;
      const hit = tr.accounts.find(a => a.name.toLowerCase() === to.toLowerCase());
      if (hit) to = hit.name;
    }
    const date = $('#tDate').value;
    if (!date || !(amount > 0)) { toast('Fill in amount and date'); return; }
    if (from === to) { toast('From and To are the same'); return; }
    if (FM.accountType(tr, from) === 'Cash' && FM.accountType(tr, to) === 'Budget line') { toast(to + ' has a budget line – log it under Add'); return; }
    state.pending.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind: 'transfer', date, from, to, amount, desc: $('#tDesc').value.trim() });
    LS.set('pending', state.pending);
    $('#tAmount').value = ''; $('#tDesc').value = ''; $('#tWho').value = '';
    render();
    toast('Saving…');
    sync();
  }
  function replaceToggle(group) {
    return '<label style="display:flex;gap:8px;align-items:center;color:var(--ink2)"><input type="checkbox" data-replace="' + group + '" style="width:auto"> Replace the totals instead of adding</label>';
  }
  function parseNum(str) {
    const t = String(str).replace(/[^\d.\-]/g, '');
    if (!t || t === '-' || t === '.') return null;
    const n = +t;
    return isFinite(n) ? n : null;
  }
  function submitCash(form) {
    const mon = state.month, inputs = state.model.inputs || [];
    const replace = form.querySelector('[data-replace]') && form.querySelector('[data-replace]').checked;
    const items = [];
    let cancelled = false;
    form.querySelectorAll('input.num').forEach(el => {
      const v = parseNum(el.value);
      if (v == null) return;
      const inp = inputs.find(i => i.key === el.dataset.key);
      if (!inp) return;
      const mode = el.dataset.mode === 'set' ? 'set' : (inp.add && !replace ? 'add' : 'set');
      if (inp.key === 'inc:actual') {
        const plan = state.model.cash.inflowsPlan && state.model.cash.inflowsPlan[mon];
        const cur = effective().inputs.find(i => i.key === inp.key).values[mon] || 0;
        const total = mode === 'add' ? cur + v : v;
        if (plan && !cur && total < plan * 0.9 && !confirm('This is the first income recorded for ' + FM.monthLabel(mon) + '.\n\nExcel will treat ' + nf.format(total) + ' as the month\'s TOTAL inflows (salary + loan + other) instead of the planned ' + nf.format(plan) + ', so the actual closing balance will drop.\n\nSave anyway?')) { cancelled = true; return; }
      }
      items.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind: 'input', key: inp.key, label: inp.label, month: mon, value: v, mode });
    });
    if (cancelled) return;
    if (!items.length) { toast('Type at least one amount'); return; }
    state.pending.push(...items);
    LS.set('pending', state.pending);
    render();
    toast('Saving…');
    sync();
  }

  function submitIncome() {
    const amount = parseNum($('#iAmount').value);
    const entry = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind: 'income', date: $('#iDate').value, type: $('#iType').value,
      source: $('#iSource').value.trim(), amount, account: $('#iAccount').value, desc: $('#iDesc').value.trim(), override: $('#iOverride').value || null };
    if (!entry.date || !entry.type || !(amount > 0)) { toast('Fill in amount, date and type'); return; }
    const mon = entry.override || entry.date.slice(0, 7), m = effective();
    const logged = m.incomeLog.entries.filter(e => e.month === mon).reduce((t, e) => t + e.amount, 0);
    const plan = m.cash.inflowsPlan && m.cash.inflowsPlan[mon];
    if (plan && !logged && amount < plan * 0.9 && !confirm('This is the first income logged for ' + FM.monthLabel(mon) + '.\n\nFrom now on Excel uses only the Income Log total (' + nf.format(amount) + ') as the month\'s inflows instead of the planned ' + nf.format(plan) + ' – so log the salary and other income for ' + FM.monthLabel(mon) + ' too.\n\nSave this entry?')) return;
    state.pending.push(entry);
    LS.set('pending', state.pending);
    $('#iAmount').value = ''; $('#iSource').value = ''; $('#iDesc').value = '';
    render();
    toast('Saving…');
    sync();
  }

  // ---------- add form ----------
  function fillForm() {
    const m = state.model;
    const catSel = $('#fCategory'), cur = catSel.value;
    const closedF = closedLines(m);
    const cats = m.categories.filter(c => m.lines.some(l => l.category === c && !closedF.has(l.line)));
    catSel.innerHTML = '<option value="">Choose…</option>' + cats.map(c => '<option>' + esc(c) + '</option>').join('');
    if (cats.includes(cur)) catSel.value = cur;
    const acc = $('#fAccount'), curA = acc.value || LS.get('lastAccount', '');
    acc.innerHTML = m.accounts.map(a => '<option>' + esc(a) + '</option>').join('');
    if (m.accounts.includes(curA)) acc.value = curA;
    if (!$('#fDate').value) $('#fDate').value = todayISO();
    const ov = $('#fOverride'), curO = ov.value;
    ov.innerHTML = '<option value="">Same as date</option>' + m.months.map(k => '<option value="' + k + '">' + FM.monthLabel(k) + '</option>').join('');
    ov.value = curO;
    fillLines();
  }
  function fillLines() {
    const m = state.model, cat = $('#fCategory').value, sel = $('#fLine'), cur = sel.value;
    const closed = closedLines(m);
    const lines = [...new Set(m.lines.filter(l => l.category === cat && !closed.has(l.line)).map(l => l.line))];
    sel.innerHTML = '<option value="">' + (cat ? 'Choose…' : 'Pick a category first') + '</option>' + lines.map(l => '<option>' + esc(l) + '</option>').join('');
    if (lines.includes(cur)) sel.value = cur;
    lineHint();
  }
  function entryMonth() { return $('#fOverride').value || ($('#fDate').value || todayISO()).slice(0, 7); }
  function lineHint() {
    const cat = $('#fCategory').value, line = $('#fLine').value, el = $('#lineHint');
    if (!cat || !line) { el.hidden = true; return; }
    const mon = entryMonth(), s = FM.summarise(effective(), mon);
    const c = s.categories.find(x => x.category === cat), l = c && c.lines.find(x => x.line === line);
    const plan = l ? l.plan : 0, actual = l ? l.actual : 0, amt = parseAmount();
    const after = plan - actual - amt;
    el.hidden = false;
    el.innerHTML = '<div class="row"><span>' + FM.monthLabel(mon) + ' plan</span><span class="n">' + fmt(plan) + '</span></div><div class="row"><span>Spent so far</span><span class="n">' + fmt(actual) + '</span></div><div class="row"><strong>Left after this</strong><strong class="n ' + (after < 0 ? 'neg' : '') + '">' + (after < 0 ? '−' + fmt(-after) : fmt(after)) + '</strong></div>';
  }
  function parseAmount() { return +String($('#fAmount').value).replace(/[^\d.]/g, '') || 0; }

  /** One-tap budget lines: the lines you log most often in the last 90 days. */
  /** Budget lines of debts that are paid off (Debt Tracker remaining = 0): hidden from data entry. */
  function closedLines(m) { return new Set((m.debts || []).filter(d => d.owed > 0 && !(d.remaining > 0)).map(d => d.name)); }
  function renderQuick() {
    const m = state.model, closed = closedLines(m), since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10), cnt = {};
    m.actuals.forEach(a => { if (a.date >= since && a.line && !closed.has(a.line) && m.lines.some(l => l.category === a.category && l.line === a.line)) { const k = a.category + '\u0000' + a.line; cnt[k] = (cnt[k] || 0) + 1; } });
    const top = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).slice(0, 8);
    $('#quickCard').hidden = !top.length;
    $('#quick').innerHTML = top.map(k => { const [c, l] = k.split('\u0000'); return '<button type="button" class="chip" data-qc="' + esc(c) + '" data-ql="' + esc(l) + '">' + esc(l) + '</button>'; }).join('');
  }
  function quickPick(cat, line) {
    $('#fCategory').value = cat; fillLines(); $('#fLine').value = line;
    const last = state.model.actuals.filter(a => a.category === cat && a.line === line && a.account).sort((a, b) => (b.date || '').localeCompare(a.date || '')).shift();
    if (last && state.model.accounts.includes(last.account)) $('#fAccount').value = last.account;
    lineHint();
    $('#fAmount').focus();
    $('#addForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderRecent() {
    const m = state.model;
    const pend = state.pending.slice().reverse();
    $('#pendingCard').hidden = !pend.length;
    $('#pendingList').innerHTML = pend.map(p => entryHtml(p, true)).join('');
    const e = effective(), q = (state.rq || '').trim().toLowerCase(), f = state.rf || 'all';
    $('#recentFilters').querySelectorAll('[data-rf]').forEach(b => b.classList.toggle('on', b.dataset.rf === f));
    let list = [];
    if (f !== 'income') list = list.concat(e.actuals.filter(a => !a.pending));
    if (f === 'income' || ((f === 'all' || f === 'month' || f === 'last') && (q || f !== 'all'))) list = list.concat(e.incomeLog ? e.incomeLog.entries.filter(x => !x.pending) : []);
    const cur = todayISO().slice(0, 7), dt = new Date(); dt.setDate(1); dt.setMonth(dt.getMonth() - 1);
    const last = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0');
    if (f === 'month') list = list.filter(a => a.month === cur);
    if (f === 'last') list = list.filter(a => a.month === last);
    if (q) {
      const words = q.split(/\s+/);
      list = list.filter(a => {
        const hay = [a.line, a.category, a.desc, a.account, a.type, a.source, a.date, a.date && new Date(a.date + 'T00:00').toLocaleDateString([], { day: 'numeric', month: 'short' }), String(a.amount), fmt(a.amount)].join(' ').toLowerCase();
        return words.every(w => hay.includes(w));
      });
    }
    list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.excelRow || 0) - (a.excelRow || 0));
    const filtered = q || f !== 'all', shown = list.slice(0, filtered ? 100 : 15);
    const spendSum = list.filter(a => a.line !== undefined).reduce((t, a) => t + a.amount, 0), incSum = list.filter(a => a.line === undefined).reduce((t, a) => t + a.amount, 0);
    $('#recentTitle').textContent = filtered ? 'Entries' : 'Recent entries';
    $('#recentSum').innerHTML = filtered ? list.length + (list.length === 1 ? ' match' : ' matches') + (spendSum ? ' · spent <strong>' + fmt(spendSum) + '</strong>' : '') + (incSum ? ' · income <strong class="pos">' + fmt(incSum) + '</strong>' : '') + (list.length > shown.length ? ' · showing ' + shown.length : '') : 'Tap an entry to change or delete it.';
    $('#recentList').innerHTML = shown.map(a => entryHtml(a, false)).join('') || '<div class="muted" style="padding:10px 0">' + (filtered ? 'Nothing matches.' : 'No entries yet.') + '</div>';
  }
  function editAttr(a, pending) {
    if (pending) return a.id ? ' data-edit="p:' + a.id + '" role="button" tabindex="0"' : '';
    if (!a.excelRow) return '';
    return ' data-edit="' + (a.line === undefined ? 'i' : 'a') + ':' + a.excelRow + '" role="button" tabindex="0"';
  }
  function entryHtml(a, pending) {
    const ed = editAttr(a, pending), tail = pending ? 'waiting ›' : (a.edited ? 'edit waiting ›' : (a.excelRow ? 'row ' + a.excelRow + ' ›' : ''));
    if (a.kind === 'income' || (!pending && a.type !== undefined && a.line === undefined)) {
      const d = a.date ? new Date(a.date + 'T00:00').toLocaleDateString([], { day: '2-digit', month: 'short' }) : '';
      return '<div class="item entry"' + ed + '><div class="row"><span>' + esc(a.source || a.type) + '</span><span class="n pos">+' + fmt(a.amount) + '</span></div><div class="row muted"><span>' + d + ' · ' + esc(a.type) + (a.desc ? ' · ' + esc(a.desc) : '') + (a.override ? ' · for ' + FM.monthLabel(a.override) : '') + '</span><span style="white-space:nowrap">' + tail + '</span></div></div>';
    }
    if (a.kind === 'transfer') {
      const d = a.date ? new Date(a.date + 'T00:00').toLocaleDateString([], { day: '2-digit', month: 'short' }) : '';
      const what = a.what || FM.transferKind(effective().transfers, a);
      const ted = pending ? ed : (a.excelRow ? ' data-edit="t:' + a.excelRow + '" role="button" tabindex="0"' : '');
      return '<div class="item entry"' + ted + '><div class="row"><span>' + esc(what) + '</span><span class="n">' + fmt(a.amount) + '</span></div><div class="row muted"><span>' + d + ' · ' + esc(a.from) + ' → ' + esc(a.to) + (a.desc ? ' · ' + esc(a.desc) : '') + '</span><span style="white-space:nowrap">' + (pending ? 'waiting ›' : (a.edited ? 'edit waiting ›' : 'row ' + a.excelRow + ' ›')) + '</span></div></div>';
    }
    if (a.kind === 'rowEdit') return '<div class="item entry"' + ed + '><div class="row"><span>' + (a.after ? 'Change' : 'Delete') + ' ' + LOGNAME[a.target] + ' row ' + a.row + '</span><span class="n">' + fmt((a.after || a.before).amount) + '</span></div><div class="row muted"><span>' + esc(a.before.line || a.before.source || a.before.type || (a.before.from ? a.before.from + ' → ' + a.before.to : '')) + '</span><span>waiting ›</span></div></div>';
    if (a.kind === 'input') return '<div class="item entry"' + ed + '><div class="row"><span>' + esc(a.label) + '</span><span class="n">' + (a.mode === 'add' ? '+' : '') + fmt(a.value) + '</span></div><div class="row muted"><span>' + FM.monthLabel(a.month) + (a.mode === 'add' ? ' · added to total' : ' · replaces value') + '</span><span>waiting</span></div></div>';
    const d = a.date ? new Date(a.date + 'T00:00').toLocaleDateString([], { day: '2-digit', month: 'short' }) : '';
    return '<div class="item entry"' + ed + '><div class="row"><span>' + esc(a.line) + '</span><span class="n">' + fmt(a.amount) + '</span></div><div class="row muted"><span>' + d + ' · ' + esc(a.category) + (a.desc ? ' · ' + esc(a.desc) : '') + '</span><span style="white-space:nowrap">' + tail + '</span></div></div>';
  }

  // ---------- edit / delete ----------
  let editing = null;
  const LOGNAME = { actual: 'Actuals Log', income: 'Income Log', transfer: 'Transfers' };
  function openEdit(ref) {
    const [t, key] = [ref.slice(0, 1), ref.slice(2)], m = effective(), base = state.model;
    let kind, entry, pendingItem = null;
    if (t === 'p') {
      pendingItem = state.pending.find(p => p.id === key);
      if (!pendingItem) return;
      if (pendingItem.kind === 'input' || pendingItem.kind === 'rowEdit' || pendingItem.kind === 'transfer') { editing = { pendingItem, kind: 'queue' }; }
      else { kind = pendingItem.kind === 'income' ? 'income' : 'actual'; entry = pendingItem; }
    } else {
      kind = t === 'i' ? 'income' : t === 't' ? 'transfer' : 'actual';
      const list = kind === 'income' ? (m.incomeLog ? m.incomeLog.entries : []) : kind === 'transfer' ? (m.transfers ? m.transfers.entries : []) : m.actuals;
      entry = list.find(e => e.excelRow === +key && !e.pending);
      if (!entry) return;
    }
    const f = $('#editFields');
    if (editing && editing.kind === 'queue') {
      $('#editTitle').textContent = 'Waiting to sync';
      f.innerHTML = '<div class="muted">This change has not reached Excel yet. You can remove it from the queue.</div>';
      $('#editSave').hidden = true; $('#editDelete').textContent = 'Remove from queue';
      $('#editSheet').classList.add('on'); return;
    }
    const orig = t === 'p' ? null : base && (kind === 'income' ? base.incomeLog.entries : kind === 'transfer' ? base.transfers.entries : base.actuals).find(e => e.excelRow === +key);
    editing = { kind, pendingItem, row: t === 'p' ? null : +key, before: orig ? { date: orig.date, amount: orig.amount, line: orig.line, category: orig.category, type: orig.type, source: orig.source, from: orig.from, to: orig.to } : null };
    const monthOpts = sel => '<option value="">Same as date</option>' + base.months.map(k => '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + FM.monthLabel(k) + '</option>').join('');
    const acctOpts = sel => base.accounts.concat(sel && !base.accounts.includes(sel) ? [sel] : []).map(a => '<option' + (a === sel ? ' selected' : '') + '>' + esc(a) + '</option>').join('');
    let h = '<label for="eAmount">Amount (TZS)</label><input id="eAmount" class="amount" inputmode="numeric" value="' + nf.format(entry.amount || 0) + '">' +
      (kind === 'transfer' ? '<label for="eDate">Date</label><input id="eDate" type="date" value="' + esc(entry.date || '') + '">'
        : '<div class="two"><div><label for="eDate">Date</label><input id="eDate" type="date" value="' + esc(entry.date || '') + '"></div><div><label for="eAccount">Account</label><select id="eAccount">' + acctOpts(entry.account) + '</select></div></div>');
    if (kind === 'transfer') {
      const names = m.transfers.accounts.map(a => a.name), o = sel => names.concat(sel && !names.includes(sel) ? [sel] : []).map(n => '<option' + (n === sel ? ' selected' : '') + '>' + esc(n) + '</option>').join('');
      h += '<div class="two"><div><label for="eFrom">From</label><select id="eFrom">' + o(entry.from) + '</select></div><div><label for="eTo">To</label><select id="eTo">' + o(entry.to) + '</select></div></div>';
    } else if (kind === 'actual') {
      const cats = base.categories.filter(c => base.lines.some(l => l.category === c));
      h += '<label for="eCategory">Category</label><select id="eCategory">' + cats.map(c => '<option' + (c === entry.category ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select>' +
        '<label for="eLine">Budget line</label><select id="eLine"></select>';
    } else {
      h += '<div class="two"><div><label for="eType">Type</label><select id="eType">' + base.incomeLog.types.map(x => '<option' + (x === entry.type ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select></div>' +
        '<div><label for="eSource">Source / payer</label><input id="eSource" value="' + esc(entry.source || '') + '"></div></div>';
    }
    h += '<label for="eDesc">Description</label><input id="eDesc" value="' + esc(entry.desc || '') + '">' +
      (kind === 'transfer' ? '' : '<label for="eOverride">Budget month</label><select id="eOverride">' + monthOpts(entry.override || '') + '</select>');
    f.innerHTML = h;
    if (kind === 'actual') { editLines(entry.line); $('#eCategory').onchange = () => editLines(''); }
    $('#eAmount').oninput = e => { const n = parseNum(e.target.value); e.target.value = n ? nf.format(Math.floor(n)) : ''; };
    $('#editTitle').textContent = t === 'p' ? 'Edit entry (not synced yet)' : 'Edit ' + LOGNAME[kind] + ' row ' + key;
    $('#editSave').hidden = false; $('#editDelete').textContent = t === 'p' ? 'Remove entry' : 'Delete entry';
    $('#editSheet').classList.add('on');
  }
  function editLines(cur) {
    const cat = $('#eCategory').value, lines = [...new Set(state.model.lines.filter(l => l.category === cat).map(l => l.line))];
    if (cur && !lines.includes(cur)) lines.unshift(cur);
    $('#eLine').innerHTML = lines.map(l => '<option' + (l === cur ? ' selected' : '') + '>' + esc(l) + '</option>').join('');
  }
  function closeEdit() { $('#editSheet').classList.remove('on'); editing = null; }
  function queue(item) { state.pending.push(item); LS.set('pending', state.pending); closeEdit(); render(); toast('Saving…'); sync(); }
  function editValues() {
    if (editing.kind === 'transfer') return { date: $('#eDate').value, amount: parseNum($('#eAmount').value), from: $('#eFrom').value, to: $('#eTo').value, desc: $('#eDesc').value.trim() };
    const a = { date: $('#eDate').value, amount: parseNum($('#eAmount').value), account: $('#eAccount').value, desc: $('#eDesc').value.trim(), override: $('#eOverride').value || null };
    if (editing.kind === 'actual') { a.category = $('#eCategory').value; a.line = $('#eLine').value; }
    else { a.type = $('#eType').value; a.source = $('#eSource').value.trim(); }
    return a;
  }
  $('#editSave').onclick = () => {
    if (!editing || editing.kind === 'queue') return;
    const a = editValues();
    if (editing.kind === 'transfer') {
      if (!a.date || !(a.amount > 0)) { toast('Fill in amount and date'); return; }
      if (a.from === a.to) { toast('From and To are the same'); return; }
    } else if (!a.date || !(a.amount > 0) || (editing.kind === 'actual' ? !a.line : !a.type)) { toast('Fill in amount, date and ' + (editing.kind === 'actual' ? 'budget line' : 'type')); return; }
    if (editing.pendingItem) { Object.assign(editing.pendingItem, a); LS.set('pending', state.pending); closeEdit(); render(); toast('Entry updated'); if (!state.busy) sync(); return; }
    // replace an earlier queued edit of the same row
    state.pending = state.pending.filter(p => !(p.kind === 'rowEdit' && p.target === editing.kind && p.row === editing.row));
    queue({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind: 'rowEdit', target: editing.kind, row: editing.row, before: editing.before, after: a });
  };
  $('#editDelete').onclick = () => {
    if (!editing) return;
    if (editing.pendingItem) {
      if (!confirm('Remove this entry before it reaches Excel?')) return;
      state.pending = state.pending.filter(p => p !== editing.pendingItem); LS.set('pending', state.pending); closeEdit(); render(); toast('Removed'); return;
    }
    if (!confirm('Delete ' + LOGNAME[editing.kind] + ' row ' + editing.row + ' from the workbook?\n\nThe row is cleared in Excel (it stays as an empty row until the next rebuild).')) return;
    state.pending = state.pending.filter(p => !(p.kind === 'rowEdit' && p.target === editing.kind && p.row === editing.row));
    queue({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind: 'rowEdit', target: editing.kind, row: editing.row, before: editing.before, after: null });
  };
  $('#editCancel').onclick = closeEdit;

  // ---------- shell ----------
  const TITLES = { dash: 'Dashboard', add: 'Add', cash: 'Cash', budget: 'Budget', savings: 'Savings & debts' };
  function render() {
    const b = [];
    if (state.error) b.push('<div class="banner err">' + esc(state.error) + '</div>');
    if (!DBX.connected() || !LS.get('path', '')) b.push('<div class="banner">Set up once: open <a href="#" data-open-settings>Settings</a>, connect Dropbox and choose your workbook.</div>');
    if (state.model && state.model.uncalculated > 50) b.push('<div class="banner err"><strong>Excel has not calculated this workbook yet.</strong> Funds, closing balance, savings and cash flow show 0 until it is opened in Excel and saved once. Plan, actual and your entries are correct.</div>');
    $('#banners').innerHTML = b.join('');
    statusIdle();
    if (!state.model) {
      ['#dashBody', '#budgetBody', '#savingsBody', '#cashBody'].forEach(s => { $(s).innerHTML = '<div class="card muted">No workbook loaded yet.</div>'; });
      ['#dashMonths', '#budgetMonths', '#savingsMonths', '#cashMonths'].forEach(s => { $(s).innerHTML = ''; });
      $('#saveBtn').disabled = true;
      return;
    }
    if (!state.month || !state.model.months.includes(state.month)) state.month = defaultMonth(state.model);
    $('#saveBtn').disabled = false;
    renderDash(); renderBudget(); renderSavings(); renderCash(); fillForm(); renderQuick(); renderAdd(); renderRecent();
  }
  function show(view) {
    const main = document.querySelector('main');
    scrollPos[state.view] = main.scrollTop;
    state.view = view;
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + view));
    document.querySelectorAll('nav.tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
    $('#title').textContent = TITLES[view];
    main.scrollTop = scrollPos[view] || 0;
    document.body.classList.toggle('scrolled', main.scrollTop > 4);
  }
  const scrollPos = {};
  document.querySelector('main').addEventListener('scroll', e => document.body.classList.toggle('scrolled', e.target.scrollTop > 4), { passive: true });
  let toastTimer;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3500); }

  function openSettings() {
    $('#sKey').value = DBX.appKey();
    $('#sPath').value = LS.get('path', '');
    $('#keyHelp').innerHTML = '<ol class="steps"><li>Open <strong>dropbox.com/developers/apps</strong> → <em>Create app</em> → <em>Scoped access</em> → <em>Full Dropbox</em>, any name.</li><li><em>Permissions</em> tab: tick <code>files.metadata.read</code>, <code>files.content.read</code>, <code>files.content.write</code> → Submit.</li><li><em>Settings</em> tab → <em>OAuth 2 Redirect URIs</em>: add <code>' + esc(REDIRECT) + '</code></li><li>Copy the <em>App key</em> (not the secret) into the box below.</li></ol>';
    $('#connState').textContent = DBX.connected() ? 'Connected to Dropbox on this device.' : 'Not connected.';
    $('#useCodeRow').hidden = DBX.standalone();
    $('#codeBox').hidden = !LS.get('pkce', '') || DBX.connected();
    $('#settings').classList.add('on');
  }

  // ---------- events ----------
  document.addEventListener('click', e => {
    const chip = e.target.closest('.chip[data-m]');
    if (chip) { state.month = chip.dataset.m; render(); return; }
    const per = e.target.closest('.chip[data-period]');
    if (per) { state.period = per.dataset.period; renderBudget(); return; }
    const bm = e.target.closest('[data-bmode]');
    if (bm) { state.bmode = bm.dataset.bmode; renderBudget(); return; }
    const q = e.target.closest('[data-qc]');
    if (q) { quickPick(q.dataset.qc, q.dataset.ql); return; }
    const ed = e.target.closest('[data-edit]');
    if (ed) { openEdit(ed.dataset.edit); return; }
    const am = e.target.closest('[data-amode]');
    if (am) { state.amode = am.dataset.amode; renderAdd(); return; }
    const addBtn = e.target.closest('[data-add]');
    if (addBtn) { goAdd(addBtn.dataset.add); return; }
    const pb = e.target.closest('[data-payback]');
    if (pb) {
      goAdd('transfer');
      const tr = effective().transfers, cash = tr.accounts.filter(a => a.type === 'Cash').map(a => a.name);
      // Default account: the one the money was last lent from, else the first cash account.
      const lentFrom = tr.entries.filter(x => x.to === pb.dataset.payback && cash.includes(x.from)).map(x => x.from).pop();
      $('#tFrom').value = pb.dataset.payback; $('#tTo').value = lentFrom || cash[0] || $('#tTo').value; $('#tWhoBox').hidden = true;
      $('#tAmount').value = nf.format(+pb.dataset.owed); $('#tDesc').value = 'Paid back'; $('#tDate').value = todayISO();
      toast('Check the amount and account, then save');
      return;
    }
    const go = e.target.closest('[data-goto]');
    if (go) { show(go.dataset.goto); return; }
    if (e.target.closest('[data-remind-ack]')) { LS.set('remindAck', todayISO()); render(); return; }
    const rf = e.target.closest('[data-rf]');
    if (rf) { state.rf = rf.dataset.rf; renderRecent(); return; }
    const tab = e.target.closest('nav.tabs button');
    if (tab) { show(tab.dataset.view); return; }
    if (e.target.closest('[data-open-settings]')) { e.preventDefault(); openSettings(); return; }
    const res = e.target.closest('[data-path]');
    if (res) { $('#sPath').value = res.dataset.path; $('#searchResults').innerHTML = ''; }
  });
  $('#settingsBtn').onclick = openSettings;
  $('#closeSettings').onclick = () => $('#settings').classList.remove('on');
  $('#refreshBtn').onclick = () => sync();
  $('#syncBtn').onclick = () => sync();
  $('#recentSearch').addEventListener('input', e => { state.rq = e.target.value; renderRecent(); });
  $('#connectBtn').onclick = async () => {
    LS.set('appKey', $('#sKey').value.trim());
    const useCode = DBX.standalone() || $('#useCode').checked;
    try {
      const url = await DBX.authorize(useCode);
      if (useCode) {
        // iPhone blocks a page opened after a delay, so show a real link to tap instead.
        const a = $('#openDbx'); a.href = url; a.hidden = false;
        $('#codeBox').hidden = false;
        $('#connState').textContent = 'Tap "Open Dropbox to approve", tap Allow, copy the code it shows, then come back and paste it below.';
        a.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    } catch (e) { $('#connState').textContent = e.message; }
  };
  $('#codeBtn').onclick = async () => {
    try {
      await DBX.exchange($('#sCode').value, false);
      $('#codeBox').hidden = true; $('#sCode').value = '';
      $('#connState').textContent = 'Connected. Now choose your workbook below.';
      render(); if (LS.get('path', '')) sync();
    } catch (e) { $('#connState').textContent = e.message; }
  };
  // Copy / paste helpers. Clipboard calls must run straight from the tap (iOS), so nothing is awaited first.
  function copyFrom(el) {
    el.focus(); el.select(); try { el.setSelectionRange(0, el.value.length); } catch (e) { /* ignore */ }
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(el.value).catch(() => {});
    return ok || !!(navigator.clipboard && navigator.clipboard.writeText);
  }
  async function readClipboard() {
    if (!navigator.clipboard || !navigator.clipboard.readText) return '';
    try { return (await navigator.clipboard.readText()) || ''; } catch (e) { return ''; }
  }
  function importSetup(raw) {
    const o = JSON.parse(decodeURIComponent(escape(atob(raw.trim().replace(/^FIN1:/, '')))));
    if (!o.k) throw new Error('no key');
    LS.set('appKey', o.k); $('#sKey').value = o.k;
    if (o.p) { LS.set('path', o.p); $('#sPath').value = o.p; }
  }
  $('#copySetup').onclick = () => {
    const key = ($('#sKey').value || '').trim() || DBX.appKey();
    const st = $('#setupState');
    if (!key) { st.textContent = 'No app key on this device yet. Enter it in step 1 first.'; return; }
    LS.set('appKey', key);
    const code = 'FIN1:' + btoa(unescape(encodeURIComponent(JSON.stringify({ k: key, p: ($('#sPath').value || '').trim() || LS.get('path', '') }))));
    const box = $('#sSetup'); box.value = code;
    const ok = copyFrom(box);
    st.textContent = ok ? 'Copied. Now open the Home Screen app → Settings → Use pasted code.' : 'Select the code in the box, tap Copy, then paste it in the Home Screen app.';
    toast(ok ? 'Setup code copied' : 'Copy the code from the box');
  };
  $('#pasteSetup').onclick = async () => {
    const st = $('#setupState'); const box = $('#sSetup');
    let raw = (box.value || '').trim();
    if (!/^FIN1:/.test(raw)) { const c = (await readClipboard()).trim(); if (c) { raw = c; box.value = c; } }
    if (!raw) { st.textContent = 'Nothing to paste. Press and hold in the box above, tap Paste, then tap Use pasted code again.'; box.focus(); return; }
    try {
      importSetup(raw);
      st.textContent = 'Setup imported. Now tap Connect Dropbox in step 1.';
      $('#connState').textContent = 'Setup imported. Tap Connect Dropbox.';
      toast('Setup imported');
      $('#connectBtn').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) { st.textContent = 'That is not a setup code. It starts with FIN1: - copy it again in Safari.'; }
  };
  $('#pasteCode').onclick = async () => {
    const c = (await readClipboard()).trim();
    if (c) { $('#sCode').value = c; toast('Code pasted'); }
    else { $('#sCode').focus(); toast('Press and hold in the box and tap Paste'); }
  };
  // A setup code pasted into the app key box works too.
  $('#sKey').addEventListener('input', () => {
    const v = $('#sKey').value.trim();
    if (/^FIN1:/.test(v)) { try { importSetup(v); $('#connState').textContent = 'Setup imported. Tap Connect Dropbox.'; } catch (e) { /* keep typing */ } }
  });
  $('#signOutBtn').onclick = async () => {
    try { await DBX.rpc('auth/token/revoke', null); } catch (e) { /* ignore */ }
    LS.del('tokens'); $('#connState').textContent = 'Signed out.'; render();
  };
  $('#searchBtn').onclick = async () => {
    const out = $('#searchResults');
    out.innerHTML = '<div class="muted"><span class="spin"></span> Searching…</div>';
    try {
      const r = await DBX.rpc('files/search_v2', { query: $('#sSearch').value.trim() || 'xlsx', options: { file_extensions: ['xlsx'], max_results: 20, file_status: 'active' } });
      const items = (r.matches || []).map(x => x.metadata && x.metadata.metadata).filter(x => x && x['.tag'] === 'file');
      out.innerHTML = items.map(f => '<div class="item" style="cursor:pointer" data-path="' + esc(f.path_display) + '"><div>' + esc(f.name) + '</div><div class="muted">' + esc(f.path_display) + '</div></div>').join('') || '<div class="muted">Nothing found.</div>';
    } catch (e) { out.innerHTML = '<div class="muted">' + esc(e.message) + '</div>'; }
  };
  $('#savePathBtn').onclick = () => {
    const p = $('#sPath').value.trim();
    if (!p) return;
    if (p !== LS.get('path', '')) { LS.set('path', p); state.model = null; LS.del('model'); }
    $('#settings').classList.remove('on');
    sync();
  };

  $('#cashBody').addEventListener('click', e => {
    const b = e.target.closest('[data-fill]');
    if (!b) return;
    const el = document.getElementById(b.dataset.for);
    el.value = nf.format(+b.dataset.fill); el.dataset.mode = 'set'; el.focus();
  });
  $('#cashBody').addEventListener('submit', e => { e.preventDefault(); submitCash(e.target); });
  $('#v-add').addEventListener('submit', e => { if (e.target.id === 'incomeForm') { e.preventDefault(); submitIncome(); } else if (e.target.id === 'transferForm') { e.preventDefault(); submitTransfer(); } });
  $('#v-add').addEventListener('change', e => { if (e.target.id === 'tTo') $('#tWhoBox').hidden = e.target.value !== '__new'; });
  $('#v-add').addEventListener('input', e => { if (e.target.id === 'iAmount' || e.target.id === 'tAmount') { const n = parseNum(e.target.value); e.target.value = n ? nf.format(Math.floor(n)) : ''; } });
  document.addEventListener('toggle', e => { const k = e.target.dataset && e.target.dataset.sec; if (!k) return; const o = Object.assign({}, OPEN0, LS.get('open', {})); o[k] = e.target.open; LS.set('open', o); }, true);
  $('#cashBody').addEventListener('input', e => {
    if (!e.target.classList.contains('num')) return;
    if (e.inputType) delete e.target.dataset.mode;
    const raw = e.target.value, neg = raw.trim().startsWith('-'), n = parseNum(raw.replace('-', ''));
    e.target.value = n == null ? (neg ? '-' : '') : (neg ? '-' : '') + nf.format(Math.floor(n)) + (/\.\d*$/.test(raw) ? raw.slice(raw.indexOf('.')) : '');
  });
  $('#fCategory').onchange = fillLines;
  $('#fLine').onchange = lineHint;
  $('#fDate').onchange = lineHint;
  $('#fOverride').onchange = lineHint;
  $('#fAmount').addEventListener('input', e => {
    const n = parseAmount();
    e.target.value = n ? nf.format(n) : '';
    lineHint();
  });
  $('#addForm').onsubmit = e => {
    e.preventDefault();
    const amount = parseAmount();
    const entry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      date: $('#fDate').value, category: $('#fCategory').value, line: $('#fLine').value,
      amount, account: $('#fAccount').value, desc: $('#fDesc').value.trim(), override: $('#fOverride').value || null,
    };
    if (!entry.date || !entry.category || !entry.line || !(amount > 0)) { toast('Fill in amount, date, category and budget line'); return; }
    state.pending.push(entry);
    LS.set('pending', state.pending);
    LS.set('lastAccount', entry.account);
    $('#fAmount').value = ''; $('#fDesc').value = ''; $('#fOverride').value = '';
    render();
    toast('Saving…');
    sync();
  };
  window.addEventListener('online', () => { if (state.pending.length) sync(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - LS.get('loadedAt', 0) > 5 * 60 * 1000) sync(); });

  // ---------- start ----------
  (async () => {
    render();
    try {
      if (await DBX.handleRedirect()) { openSettings(); $('#connState').textContent = 'Connected. Now choose your workbook below.'; }
    } catch (e) { state.error = e.message; render(); }
    sync();
  })();

  // Exposed for automated tests.
  window.__finance = { state, sync, DBX };
})();
