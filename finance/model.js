/*
 * Reads the finance workbook (via SheetJS) into a plain model the app renders.
 * Sheets are located by name and columns by their header text, so moving
 * columns or rows in Excel does not break the app.
 */
(function (root) {
  'use strict';

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const norm = s => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');

  /** Any month-ish cell value -> 'YYYY-MM' (or null). */
  /** SheetJS builds dates in local time with a historical-offset error of up to a few minutes (e.g. 1 Dec
   *  00:00 becomes 30 Nov 23:59:08 in UTC+3). Workbook dates have no time part, so snap to the nearest midnight. */
  function snap(v) {
    return new Date(v.getFullYear(), v.getMonth(), v.getDate() + (v.getHours() >= 12 ? 1 : 0));
  }
  function monthKey(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) v = snap(v);
    if (v instanceof Date) return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0');
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      const d = new Date(Math.round((v - 25569) * 86400000));
      return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
    }
    const m = String(v).trim().match(/^([A-Za-z]{3})[a-z]*[-\s']+(\d{2}|\d{4})$/);
    if (m) {
      const mi = MONTHS.findIndex(x => x.toLowerCase() === m[1].toLowerCase());
      if (mi < 0) return null;
      const y = m[2].length === 2 ? 2000 + +m[2] : +m[2];
      return y + '-' + String(mi + 1).padStart(2, '0');
    }
    return null;
  }
  function monthLabel(key) {
    const [y, m] = key.split('-');
    return MONTHS[+m - 1] + '-' + y.slice(2);
  }
  /** Any date-ish cell value -> 'YYYY-MM-DD' (or null). */
  function dayKey(v) {
    if (v instanceof Date) v = snap(v);
    if (v instanceof Date) return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      const d = new Date(Math.round((v - 25569) * 86400000));
      return d.toISOString().slice(0, 10);
    }
    const m = String(v || '').trim().match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[a-z]*[-\s/](\d{2,4})$/);
    if (m) {
      const mi = MONTHS.findIndex(x => x.toLowerCase() === m[2].toLowerCase());
      const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      return y + '-' + String(mi + 1).padStart(2, '0') + '-' + m[1].padStart(2, '0');
    }
    return null;
  }
  const num = v => (typeof v === 'number' ? v : (v == null || v === '' || v === '-') ? 0 : (+String(v).replace(/[, ]/g, '') || 0));

  function grid(XLSX, ws) {
    if (!ws || !ws['!ref']) return [];
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
  }
  /** Find the first row containing all of the given header labels. */
  function findHeader(rows, labels, maxRow) {
    const want = labels.map(norm);
    for (let r = 0; r < Math.min(rows.length, maxRow || 60); r++) {
      const cells = (rows[r] || []).map(norm);
      const idx = want.map(w => cells.indexOf(w));
      if (idx.every(i => i >= 0)) {
        const map = {};
        (rows[r] || []).forEach((h, c) => { if (h != null && h !== '') { const k = norm(h); if (!(k in map)) map[k] = c; } });
        return { row: r, col: map };
      }
    }
    return null;
  }
  function sheet(wb, name) {
    const key = Object.keys(wb.Sheets).find(n => norm(n) === norm(name));
    return key ? wb.Sheets[key] : null;
  }

  /** A rebuilt workbook has no calculated values until Excel saves it. Typed sums such as =284000+424000
   *  are worked out here; other empty cells are dropped (read with sheetStubs so these cells are kept). */
  function evalTypedSums(wb) {
    let uncalculated = 0;
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      for (const k in ws) {
        if (k[0] === '!') continue;
        const c = ws[k];
        if (c.t !== 'z') continue;
        if (c.f && /^[0-9+\-*/(). ]+$/.test(c.f)) {
          let v = null;
          try { v = Function('"use strict";return (' + c.f + ')')(); } catch (e) { v = null; }
          if (typeof v === 'number' && isFinite(v)) { ws[k] = { t: 'n', v, f: c.f }; continue; }
        }
        if (c.f) uncalculated++;
        delete ws[k];
      }
    }
    return uncalculated;
  }

  function parse(XLSX, wb) {
    // Formula cells of the Transfers tab, noted before uncalculated cells are dropped (marks the free "person" rows).
    const trKey = Object.keys(wb.Sheets).find(n => norm(n) === 'transfers'), trFormula = {};
    if (trKey) for (const k in wb.Sheets[trKey]) if (k[0] !== '!' && wb.Sheets[trKey][k].f) trFormula[k] = true;
    const uncalculated = evalTypedSums(wb);
    const model = { months: [], lines: [], actuals: [], classes: {}, categories: [], owners: [], accounts: [], savings: [], debts: [], cash: {}, warnings: [], uncalculated };

    // ---- Setup: category -> class, owner and account lists
    const setup = grid(XLSX, sheet(wb, 'Setup'));
    const sh = findHeader(setup, ['Category', 'Class']);
    if (sh) {
      const colList = (label) => {
        const c = sh.col[norm(label)];
        if (c == null) return [];
        const out = [];
        for (let r = sh.row + 1; r < setup.length; r++) {
          const v = setup[r] && setup[r][c];
          if (v != null && String(v).trim()) out.push(String(v).trim()); else if (out.length) break;
        }
        return out;
      };
      const cats = colList('Category'), cls = sh.col['class'];
      cats.forEach((cat, i) => { model.classes[cat] = String(setup[sh.row + 1 + i][cls] || '').trim(); });
      model.categories = cats;
      model.owners = colList('Owners');
      model.accounts = colList('Channels');
    } else model.warnings.push('Setup tab not recognised');

    // ---- Budget Plan
    const bp = grid(XLSX, sheet(wb, 'Budget Plan'));
    const bh = findHeader(bp, ['Category', 'Budget Line']);
    if (!bh) throw new Error('Could not find the Budget Plan header (Category / Budget Line)');
    const monthCols = [];
    (bp[bh.row] || []).forEach((h, c) => { const k = monthKey(h); if (k) monthCols.push({ key: k, c }); });
    model.months = monthCols.map(m => m.key);
    for (let r = bh.row + 1; r < bp.length; r++) {
      const row = bp[r] || [];
      const cat = row[bh.col['category']], line = row[bh.col['budget line']];
      if (!cat || !line) continue;
      const plan = {};
      monthCols.forEach(m => { plan[m.key] = num(row[m.c]); });
      model.lines.push({
        category: String(cat).trim(), line: String(line).trim(),
        owner: bh.col['owner'] != null ? (row[bh.col['owner']] || '') : '',
        channel: bh.col['channel'] != null ? (row[bh.col['channel']] || '') : '',
        plan,
      });
    }
    model.lines.forEach(l => { if (!model.categories.includes(l.category)) model.categories.push(l.category); });

    // ---- Actuals Log
    const alWs = sheet(wb, 'Actuals Log');
    const al = grid(XLSX, alWs);
    const ah = findHeader(al, ['Date', 'Category', 'Budget Line']);
    if (!ah) throw new Error('Could not find the Actuals Log header (Date / Category / Budget Line)');
    const range = XLSX.utils.decode_range(alWs['!ref']);
    const col = label => {
      const c = Object.keys(ah.col).find(k => k === norm(label) || k.startsWith(norm(label)));
      return c != null ? ah.col[c] : null;
    };
    const C = {
      date: col('Date'), category: col('Category'), line: col('Budget Line'), amount: col('Amount'),
      account: col('Account'), desc: col('Description'), month: col('Budget month'), owner: col('Owner'),
      check: col('Check'), override: col('Budget month override'),
    };
    let lastRow = ah.row;
    for (let r = ah.row + 1; r < al.length; r++) {
      const row = al[r] || [];
      const d = dayKey(row[C.date]);
      if (!d && !row[C.amount]) continue;
      lastRow = r;
      const override = C.override != null ? monthKey(row[C.override]) : null;
      const cached = C.month != null ? monthKey(row[C.month]) : null;
      model.actuals.push({
        excelRow: r + range.s.r + 1,
        date: d, category: String(row[C.category] || '').trim(), line: String(row[C.line] || '').trim(),
        amount: num(row[C.amount]), account: row[C.account] || '', desc: row[C.desc] || '',
        owner: C.owner != null ? (row[C.owner] || '') : '', check: C.check != null ? (row[C.check] || '') : '',
        override, month: override || (d ? d.slice(0, 7) : null) || cached,   // Excel's cached month can be stale after an edit
      });
    }
    // Excel row/col letters for writing
    const L = c => (c == null ? null : XLSX.utils.encode_col(c + range.s.c));
    model.actualsSheet = {
      name: Object.keys(wb.Sheets).find(n => norm(n) === 'actuals log'),
      nextRow: lastRow + range.s.r + 2,
      cols: { date: L(C.date), category: L(C.category), line: L(C.line), amount: L(C.amount), account: L(C.account), desc: L(C.desc), month: L(C.month), owner: L(C.owner), override: L(C.override) },
    };
    const used = {};
    model.actuals.forEach(a => { if (a.account) used[a.account] = (used[a.account] || 0) + 1; });
    const accts = Object.keys(used).sort((a, b) => used[b] - used[a]);
    model.accounts.forEach(a => { if (!accts.includes(a)) accts.push(a); });
    model.accounts = accts;

    // ---- Month-by-row tables (Savings, Income & Cash Flow): label in col 0..2, months in header row
    function monthTable(name) {
      const g = grid(XLSX, sheet(wb, name));
      let hr = -1, cols = [];
      for (let r = 0; r < Math.min(g.length, 30) && hr < 0; r++) {
        const ks = (g[r] || []).map((v, c) => ({ k: monthKey(v), c })).filter(x => x.k);
        if (ks.length >= 3) { hr = r; cols = ks; }
      }
      return { g, hr, cols };
    }
    function rowValues(t, r) {
      const out = {};
      t.cols.forEach(m => { out[m.k] = num((t.g[r] || [])[m.c]); });
      return out;
    }
    function labelOf(row) {
      for (let c = 0; c < 4; c++) if (row && typeof row[c] === 'string' && row[c].trim()) return row[c].trim();
      return '';
    }

    // ---- Income Log (optional tab: one row per income received)
    const ilWs = sheet(wb, 'Income Log');
    if (ilWs && ilWs['!ref']) {
      const il = grid(XLSX, ilWs), ih = findHeader(il, ['Date', 'Type', 'Amount (TZS)']);
      if (ih) {
        const rng = XLSX.utils.decode_range(ilWs['!ref']);
        const ic = label => { const k = Object.keys(ih.col).find(x => x === norm(label) || x.startsWith(norm(label))); return k != null ? ih.col[k] : null; };
        const I = { date: ic('Date'), type: ic('Type'), source: ic('Source'), amount: ic('Amount'), account: ic('Account'), desc: ic('Description'), month: ic('Budget month'), check: ic('Check'), override: ic('Budget month override') };
        const entries = []; let last = ih.row;
        for (let r = ih.row + 1; r < il.length; r++) {
          const row = il[r] || [], d = dayKey(row[I.date]);
          if (!d && !row[I.amount]) continue;
          last = r;
          const override = I.override != null ? monthKey(row[I.override]) : null;
          entries.push({ excelRow: r + rng.s.r + 1, date: d, type: String(row[I.type] || ''), source: String(row[I.source] || ''), amount: num(row[I.amount]),
            account: row[I.account] || '', desc: row[I.desc] || '', override, month: override || (d ? d.slice(0, 7) : null) || (I.month != null ? monthKey(row[I.month]) : null) });
        }
        const LL = c => (c == null ? null : XLSX.utils.encode_col(c + rng.s.c));
        const types = ['Salary', 'Loan', 'Other income'];
        entries.forEach(e => { if (e.type && !types.includes(e.type)) types.push(e.type); });
        model.incomeLog = { name: Object.keys(wb.Sheets).find(n => norm(n) === 'income log'), nextRow: last + rng.s.r + 2, entries, types,
          cols: { date: LL(I.date), type: LL(I.type), source: LL(I.source), amount: LL(I.amount), account: LL(I.account), desc: LL(I.desc), month: LL(I.month), check: LL(I.check), override: LL(I.override) } };
      }
    }

    // ---- Transfers (optional tab: money moved, lent or paid back; never spending or income)
    const trWs = trKey ? wb.Sheets[trKey] : null;
    if (trWs && trWs['!ref']) {
      const tr = grid(XLSX, trWs), th = findHeader(tr, ['Date', 'From', 'To']);
      if (th) {
        const rng = XLSX.utils.decode_range(trWs['!ref']);
        const tc = label => { const k = Object.keys(th.col).find(x => x === norm(label) || x.startsWith(norm(label))); return k != null ? th.col[k] : null; };
        const T = { date: tc('Date'), from: th.col['from'], to: th.col['to'], amount: tc('Amount'), desc: tc('Description') };
        const entries = []; let last = th.row;
        for (let r = th.row + 1; r < tr.length; r++) {
          const row = tr[r] || [], d = dayKey(row[T.date]);
          if (!d && !num(row[T.amount])) continue;
          last = r;
          entries.push({ excelRow: r + rng.s.r + 1, date: d, from: String(row[T.from] || '').trim(), to: String(row[T.to] || '').trim(), amount: num(row[T.amount]), desc: T.desc != null ? (row[T.desc] || '') : '', month: d ? d.slice(0, 7) : null });
        }
        // Account / pot / person list, with the free rows where a new person can be typed
        const lc = tc('Account / pot / person'), ty = th.col['type'], oc = tc('Opening owed');
        const accounts = [], slotRows = [], paybacks = {};
        if (lc != null) {
          let r = th.row + 1;
          for (; r < tr.length; r++) {
            const row = tr[r] || [], name = String(row[lc] == null ? '' : row[lc]).trim();
            const typeAddr = ty != null ? XLSX.utils.encode_cell({ r: r + rng.s.r, c: ty + rng.s.c }) : null;
            if (name) accounts.push({ name, type: String((ty != null && row[ty]) || (/^loan to /i.test(name) ? 'Money lent' : '')).trim(), opening: oc != null ? num(row[oc]) : 0 });
            else if (typeAddr && trFormula[typeAddr]) slotRows.push(r + rng.s.r + 1);
            else break;
          }
          for (; r < tr.length; r++) {
            if (!norm((tr[r] || [])[lc]).startsWith('expected paybacks')) continue;
            for (let q = r + 1; q < tr.length; q++) {
              const row = tr[q] || [], k = monthKey(row[lc]);
              if (!k) break;
              paybacks[k] = { plan: num(row[lc + 1]), received: num(row[lc + 2]) };
            }
            break;
          }
        }
        const LT = c => (c == null ? null : XLSX.utils.encode_col(c + rng.s.c));
        model.transfers = { name: trKey, nextRow: last + rng.s.r + 2, entries, accounts, slotRows, paybacks, listCol: LT(lc),
          cols: { date: LT(T.date), from: LT(T.from), to: LT(T.to), amount: LT(T.amount), desc: LT(T.desc) } };
      }
    }

    // ---- Editable month-by-month input rows (balances, Timiza, income)
    model.inputs = [];
    function addInput(t, sheetName, r, def) {
      const ws = sheet(wb, sheetName), rng = XLSX.utils.decode_range(ws['!ref']);
      const cols = {}, locked = {};
      t.cols.forEach(m => {
        const addr = XLSX.utils.encode_cell({ r: r + rng.s.r, c: m.c + rng.s.c });
        cols[m.k] = XLSX.utils.encode_col(m.c + rng.s.c);
        if (ws[addr] && ws[addr].f) locked[m.k] = true;
      });
      model.inputs.push(Object.assign({ sheet: Object.keys(wb.Sheets).find(n => norm(n) === norm(sheetName)), row: r + rng.s.r + 1, cols, locked, values: rowValues(t, r) }, def));
    }
    const incT = monthTable('Income & Cash Flow');
    if (incT.hr >= 0) {
      for (let r = incT.hr + 1; r < incT.g.length; r++) {
        const raw = labelOf(incT.g[r]), label = norm(raw);
        let m;
        if ((m = raw.match(/^month-end balance\s*-\s*(.+)$/i))) addInput(incT, 'Income & Cash Flow', r, { key: 'bal:' + m[1].trim(), group: 'balances', label: m[1].trim() });
        else if (label.startsWith('actual new inflows received')) addInput(incT, 'Income & Cash Flow', r, { key: 'inc:actual', group: 'income', label: 'Income received (actual)', add: true });
        else if (label.startsWith('other income')) addInput(incT, 'Income & Cash Flow', r, { key: 'inc:other', group: 'income', label: 'Other income (plan)' });
        else if (label.startsWith('loan inflow')) addInput(incT, 'Income & Cash Flow', r, { key: 'inc:loan', group: 'income', label: 'Loan inflow (plan)' });
        else if (label === 'new inflows' && !model.cash.inflowsPlan) model.cash.inflowsPlan = rowValues(incT, r);
        else if (label.startsWith('cash at month end')) model.cash.monthEnd = rowValues(incT, r);
        else if (label === 'unexplained difference') model.cash.diff = rowValues(incT, r);
        else if (label.startsWith('transfer from savings')) model.cash.fromSavings = rowValues(incT, r);
        else if (label.startsWith('transfer to savings')) model.cash.toSavings = rowValues(incT, r);
        else if (label.startsWith('transfers in / out of cash')) model.cash.transfersNet = rowValues(incT, r);
        else if (label.startsWith('paid in another month')) model.cash.paidOther = rowValues(incT, r);
        else if (label.startsWith('received in another month')) model.cash.recvOther = rowValues(incT, r);
      }
    }
    const svT = monthTable('Savings');
    if (svT.hr >= 0) {
      let block = '', section = '';
      for (let r = svT.hr + 1; r < svT.g.length; r++) {
        const raw = labelOf(svT.g[r]), label = norm(raw);
        const b = raw.match(/^(\d+)\.\s+(.+?)\s+-\s+/);
        if (b && b[2] === b[2].toUpperCase()) { block = norm(b[2]); section = ''; continue; }
        if (label === 'plan' || label === 'actual') { section = label; continue; }
        if (/^interest/.test(label)) section = 'interest';
        if (block.startsWith('timiza') && section === 'actual') {
          if (label === 'deposits') addInput(svT, 'Savings', r, { key: 'tim:dep', group: 'timiza', label: 'Deposits (actual)', add: true });
          else if (label === 'withdrawals') addInput(svT, 'Savings', r, { key: 'tim:wd', group: 'timiza', label: 'Withdrawals (actual)', add: true });
          else if (label.startsWith('statement balance')) addInput(svT, 'Savings', r, { key: 'tim:stmt', group: 'timiza', label: 'Statement balance' });
          else if (label.startsWith('closing balance (actual)')) model.timiza = Object.assign(model.timiza || {}, { closing: rowValues(svT, r) });
          else if (label.startsWith('growth (interest')) model.timiza = Object.assign(model.timiza || {}, { growth: rowValues(svT, r) });
        }
        if (block.startsWith('wazo') && label === 'credited (actual)') addInput(svT, 'Savings', r, { key: 'inc:saccos', group: 'income', label: 'Wazo Saccos interest (actual)', add: true });
      }
    }

    const sv = monthTable('Savings');
    if (sv.hr >= 0) {
      let inSummary = false;
      for (let r = sv.hr + 1; r < sv.g.length; r++) {
        const label = labelOf(sv.g[r]);
        if (/^savings summary/i.test(label)) { inSummary = true; continue; }
        if (!inSummary) continue;
        if (/^\d+\.\s+/.test(label)) model.savings.push({ name: label.replace(/^\d+\.\s+/, ''), held: (sv.g[r] || [])[sv.cols[0].c - 1] || '', values: rowValues(sv, r) });
        else if (/^total savings/i.test(label)) { model.savingsTotal = rowValues(sv, r); break; }
      }
    }

    const inc = incT;
    if (inc.hr >= 0) {
      for (let r = inc.hr + 1; r < inc.g.length; r++) {
        const label = norm(labelOf(inc.g[r]));
        if (label === 'total funds available' && !model.cash.available) model.cash.available = rowValues(inc, r);
        else if (label === 'closing balance (plan)' && !model.cash.closingPlan) model.cash.closingPlan = rowValues(inc, r);
        else if (label === 'closing balance (actual)' && !model.cash.closingActual) model.cash.closingActual = rowValues(inc, r);
      }
    }

    // ---- Debt Tracker
    const dt = grid(XLSX, sheet(wb, 'Debt Tracker'));
    const dh = findHeader(dt, ['Lender', 'Balance owed']);
    if (dh) {
      const first = Object.keys(dh.col).find(k => k.startsWith('budget line'));
      for (let r = dh.row + 1; r < dt.length; r++) {
        const row = dt[r] || [];
        const name = row[dh.col[first]];
        if (!name || /^gap after|^ksa bank/i.test(String(name))) break;
        model.debts.push({ name: String(name), lender: row[dh.col['lender']] || '', owed: num(row[dh.col['balance owed']]), remaining: num(row[dh.col['remaining']]), notes: dh.col['notes'] != null ? (row[dh.col['notes']] || '') : '' });
      }
    }
    return model;
  }

  /** Plan vs actual for one month (or a list of months): totals, by category, by line. */
  function summarise(model, month) {
    const months = Array.isArray(month) ? month : [month];
    const cats = {};
    const lineKey = (c, l) => c + '\u0000' + l;
    const lines = {};
    for (const l of model.lines) {
      const p = months.reduce((t, k) => t + (l.plan[k] || 0), 0);
      const k = lineKey(l.category, l.line);
      lines[k] = lines[k] || { category: l.category, line: l.line, plan: 0, actual: 0 };
      lines[k].plan += p;
    }
    for (const a of model.actuals) {
      if (!months.includes(a.month)) continue;
      const k = lineKey(a.category, a.line);
      lines[k] = lines[k] || { category: a.category, line: a.line, plan: 0, actual: 0, unplanned: true };
      lines[k].actual += a.amount;
    }
    for (const k in lines) {
      const l = lines[k];
      if (!l.plan && !l.actual) continue;
      const c = cats[l.category] = cats[l.category] || { category: l.category, cls: model.classes[l.category] || '', plan: 0, actual: 0, lines: [] };
      c.plan += l.plan; c.actual += l.actual; c.lines.push(l);
    }
    const list = Object.values(cats).sort((a, b) => b.plan - a.plan || b.actual - a.actual);
    list.forEach(c => c.lines.sort((a, b) => b.plan - a.plan || b.actual - a.actual));
    const classes = {};
    list.forEach(c => { const k = c.cls || 'Other'; classes[k] = classes[k] || { cls: k, plan: 0, actual: 0 }; classes[k].plan += c.plan; classes[k].actual += c.actual; });
    const plan = list.reduce((s, c) => s + c.plan, 0), actual = list.reduce((s, c) => s + c.actual, 0);
    return { month, plan, actual, categories: list, classes: Object.values(classes).sort((a, b) => b.plan - a.plan) };
  }

  /** What a transfer is, by the type of its two ends (same wording as the workbook's "What it is" column). */
  function accountType(tr, name) {
    const a = ((tr && tr.accounts) || []).find(x => norm(x.name) === norm(name));
    return a ? a.type : (/^loan to /i.test(String(name || '')) ? 'Money lent' : '');
  }
  function transferKind(tr, t) {
    const f = accountType(tr, t.from), to = accountType(tr, t.to);
    if (to === 'Money lent') return 'Money lent';
    if (f === 'Money lent') return 'Money paid back';
    if (f === 'Cash' && to === 'Cash') return 'Between cash accounts';
    if (f === 'Cash') return 'To savings';
    if (to === 'Cash') return 'From savings';
    return 'Between savings';
  }
  /** Still owed per person = opening owed + lent - paid back. */
  function lentSummary(tr) {
    const people = {};
    if (!tr) return { people: [], total: 0 };
    tr.accounts.filter(a => a.type === 'Money lent').forEach(a => { people[norm(a.name)] = { name: a.name, opening: a.opening || 0, lent: 0, back: 0 }; });
    const get = n => (people[norm(n)] = people[norm(n)] || { name: n, opening: 0, lent: 0, back: 0 });
    for (const t of tr.entries) {
      if (accountType(tr, t.to) === 'Money lent') get(t.to).lent += t.amount;
      if (accountType(tr, t.from) === 'Money lent') get(t.from).back += t.amount;
    }
    const list = Object.values(people).map(p => Object.assign(p, { owed: p.opening + p.lent - p.back }));
    return { people: list, total: list.reduce((s, p) => s + Math.max(0, p.owed), 0) };
  }

  const api = { parse, summarise, monthKey, monthLabel, dayKey, accountType, transferKind, lentSummary };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FinanceModel = api;
})(typeof self !== 'undefined' ? self : this);
