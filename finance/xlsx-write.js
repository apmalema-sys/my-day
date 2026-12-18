/*
 * Minimal, format-preserving writer for .xlsx files.
 *
 * Instead of re-generating the workbook (which would drop charts, conditional
 * formats, data validation, etc.), this edits only the XML of the target cells
 * inside the zip and leaves every other byte of the workbook alone.
 *
 * Safety rules:
 *  - a cell that holds a formula is never overwritten (throws instead);
 *  - the target row must already exist (pre-formatted input rows);
 *  - the workbook is flagged to fully recalculate when Excel next opens it.
 *
 * Works in the browser (global XlsxWrite) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  function xmlEsc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function reEsc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function colToNum(col) {
    let n = 0;
    for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n;
  }
  function numToCol(n) {
    let s = '';
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  /** Excel serial date (1900 system, or 1904 when date1904) for a local Y-M-D. */
  function toSerial(y, m, d, date1904) {
    const ms = Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30);
    return ms / 86400000 - (date1904 ? 1462 : 0);
  }

  async function sheetPath(zip, sheetName) {
    const wb = await zip.file('xl/workbook.xml').async('string');
    const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
    const sheetTag = wb.match(new RegExp('<sheet\\b[^>]*\\bname="' + reEsc(xmlEsc(sheetName)) + '"[^>]*/?>'));
    if (!sheetTag) throw new Error('Sheet "' + sheetName + '" not found in the workbook');
    const rid = sheetTag[0].match(/\br:id="([^"]+)"/) || sheetTag[0].match(/:id="([^"]+)"/);
    const rel = rels.match(new RegExp('<Relationship\\b[^>]*\\bId="' + reEsc(rid[1]) + '"[^>]*/>'));
    let target = rel[0].match(/\bTarget="([^"]+)"/)[1];
    if (target.startsWith('/')) target = target.slice(1); else target = 'xl/' + target;
    return { path: target, date1904: /date1904="(1|true)"/.test(wb) };
  }

  function buildCell(ref, style, v) {
    const s = style ? ' s="' + style + '"' : '';
    if (v === null || v === undefined || v === '') return '<c r="' + ref + '"' + s + '/>';
    if (typeof v === 'number') {
      if (!isFinite(v)) throw new Error('Invalid number for ' + ref);
      return '<c r="' + ref + '"' + s + '><v>' + v + '</v></c>';
    }
    return '<c r="' + ref + '"' + s + ' t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
  }

  /** Replace or insert cells (cols: { 'B': value, ... }) in one <row> body. */
  function patchRow(rowXml, rowNum, cols, opts) {
    const open = rowXml.match(/^<row\b[^>]*?(\/?)>/);
    let head = open[0], body = '';
    if (open[1] === '/') head = head.replace(/\s*\/>$/, '>');
    else body = rowXml.slice(open[0].length, rowXml.length - '</row>'.length);

    const cellRe = /<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g;
    const cells = [];
    let m;
    while ((m = cellRe.exec(body))) {
      const ref = m[0].match(/\br="([A-Z]+)(\d+)"/);
      cells.push({ col: ref[1], xml: m[0] });
    }
    const skipped = [];
    for (const [col, value] of Object.entries(cols)) {
      const ref = col + rowNum;
      const i = cells.findIndex(c => c.col === col);
      const existing = i >= 0 ? cells[i].xml : null;
      if (existing && /<f\b/.test(existing)) {
        if (opts.softCols && opts.softCols.includes(col)) { skipped.push(col); continue; }
        throw new Error('Cell ' + ref + ' holds a formula; refusing to overwrite it');
      }
      let style = existing && (existing.match(/\bs="(\d+)"/) || [])[1];
      if (!style && opts.styleFrom && opts.styleFrom[col]) style = opts.styleFrom[col];
      const xml = buildCell(ref, style, value);
      if (i >= 0) cells[i].xml = xml;
      else cells.push({ col, xml });
    }
    cells.sort((a, b) => colToNum(a.col) - colToNum(b.col));
    // keep the row's "spans" hint valid if present
    const lo = colToNum(cells[0].col), hi = colToNum(cells[cells.length - 1].col);
    head = head.replace(/\bspans="(\d+):(\d+)"/, (s, a, b) => 'spans="' + Math.min(+a, lo) + ':' + Math.max(+b, hi) + '"');
    return { xml: head + cells.map(c => c.xml).join('') + '</row>', skipped };
  }

  function findRow(xml, rowNum) {
    const re = new RegExp('<row\\b[^>]*\\br="' + rowNum + '"[^>]*?(?:/>|>[\\s\\S]*?</row>)');
    const m = re.exec(xml);
    return m ? { start: m.index, end: m.index + m[0].length, xml: m[0] } : null;
  }

  function styleMap(rowXml) {
    const map = {};
    if (!rowXml) return map;
    const re = /<c\b[^>]*\br="([A-Z]+)\d+"[^>]*?\bs="(\d+)"/g;
    let m;
    while ((m = re.exec(rowXml))) map[m[1]] = m[2];
    return map;
  }

  /**
   * Write cells into one or more sheets in a single pass.
   * ops: [{ sheet: 'Actuals Log', row: 57, cells: { B: 46000, C: 'Family' }, softCols: ['H'], styleCols: ['D','E'] }, ...]
   * softCols: columns written only when the target cell is not a formula.
   * styleCols: sibling columns whose style a brand-new cell may borrow (same row).
   * Returns { data: Uint8Array, skipped: { 'Sheet!row': [cols] } }.
   */
  async function writeCells(JSZip, data, ops) {
    const zip = await JSZip.loadAsync(data, { createFolders: false });
    const skipped = {};
    const bySheet = new Map();
    for (const op of ops) { if (!bySheet.has(op.sheet)) bySheet.set(op.sheet, []); bySheet.get(op.sheet).push(op); }
    for (const [sheetName, list] of bySheet) {
      const { path } = await sheetPath(zip, sheetName);
      let xml = await zip.file(path).async('string');
      for (const op of list) {
        const found = findRow(xml, op.row);
        if (!found) throw new Error('Row ' + op.row + ' of "' + sheetName + '" is not a prepared input row');
        const prev = findRow(xml, op.row - 1);
        const styles = Object.assign(styleMap(prev && prev.xml), op.styleCols ? nearStyles(found.xml, Object.keys(op.cells), op.styleCols) : {});
        const res = patchRow(found.xml, op.row, op.cells, { softCols: op.softCols, styleFrom: styles });
        if (res.skipped.length) skipped[sheetName + '!' + op.row] = res.skipped;
        xml = xml.slice(0, found.start) + res.xml + xml.slice(found.end);
      }
      zip.file(path, xml, { createFolders: false });
    }

    // Ask Excel to recalculate every formula on open.
    let wb = await zip.file('xl/workbook.xml').async('string');
    if (/<calcPr\b/.test(wb)) {
      wb = wb.replace(/<calcPr\b([^>]*?)(\/?)>/, (s, attrs, close) =>
        '<calcPr' + attrs.replace(/\s*fullCalcOnLoad="[^"]*"/, '') + ' fullCalcOnLoad="1"' + close + '>');
    } else {
      const anchor = /<\/definedNames>/.test(wb) ? '</definedNames>' : '</sheets>';
      wb = wb.replace(anchor, anchor + '<calcPr fullCalcOnLoad="1"/>');
    }
    zip.file('xl/workbook.xml', wb, { createFolders: false });

    const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    return { data: out, skipped };
  }

  /** For new cells in a row, borrow the style of the nearest styled cell among styleCols (e.g. the other month columns). */
  function nearStyles(rowXml, cols, styleCols) {
    const allowed = new Set(styleCols);
    const cells = [];
    const re = /<c\b[^>]*\br="([A-Z]+)\d+"[^>]*?\bs="(\d+)"/g;
    let m;
    while ((m = re.exec(rowXml))) if (allowed.has(m[1])) cells.push({ n: colToNum(m[1]), s: m[2] });
    const out = {};
    for (const col of cols) {
      const n = colToNum(col);
      let best = null;
      for (const c of cells) if (c.n !== n && (!best || Math.abs(c.n - n) < Math.abs(best.n - n))) best = c;
      if (best) out[col] = best.s;
    }
    return out;
  }

  /** Backwards-compatible: rows into one sheet. */
  async function writeRows(JSZip, data, sheetName, rows, opts) {
    opts = opts || {};
    return writeCells(JSZip, data, rows.map(r => ({ sheet: sheetName, row: r.row, cells: r.cells, softCols: opts.softCols })));
  }

  async function info(JSZip, data, sheetName) {
    const zip = await JSZip.loadAsync(data);
    return sheetPath(zip, sheetName);
  }

  const api = { writeRows, writeCells, info, toSerial, colToNum, numToCol };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XlsxWrite = api;
})(typeof self !== 'undefined' ? self : this);
