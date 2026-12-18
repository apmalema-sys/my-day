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
   * Write rows into a sheet.
   * rows: [{ row: 57, cells: { B: 46000, C: 'Family', ... } }, ...]
   * opts.softCols: columns to write only when the target cell is not a formula.
   * Returns { data: Uint8Array, skipped: {row: [cols]} }.
   */
  async function writeRows(JSZip, data, sheetName, rows, opts) {
    opts = opts || {};
    const zip = await JSZip.loadAsync(data, { createFolders: false });
    const { path } = await sheetPath(zip, sheetName);
    let xml = await zip.file(path).async('string');
    const skipped = {};
    for (const r of rows) {
      const found = findRow(xml, r.row);
      if (!found) throw new Error('Row ' + r.row + ' of "' + sheetName + '" is not a prepared input row');
      const prev = findRow(xml, r.row - 1);
      const res = patchRow(found.xml, r.row, r.cells, { softCols: opts.softCols, styleFrom: styleMap(prev && prev.xml) });
      if (res.skipped.length) skipped[r.row] = res.skipped;
      xml = xml.slice(0, found.start) + res.xml + xml.slice(found.end);
    }
    zip.file(path, xml, { createFolders: false });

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

  async function info(JSZip, data, sheetName) {
    const zip = await JSZip.loadAsync(data);
    return sheetPath(zip, sheetName);
  }

  const api = { writeRows, info, toSerial, colToNum, numToCol };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XlsxWrite = api;
})(typeof self !== 'undefined' ? self : this);
