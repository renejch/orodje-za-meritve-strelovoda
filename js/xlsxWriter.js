// Minimal, dependency-free .xlsx writer: builds a single-sheet workbook as a
// plain (uncompressed/"stored") ZIP of hand-written OOXML parts. No external
// library needed, which keeps the app a zero-dependency static site that
// works fully offline.

// ---------- CRC32 ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ---------- minimal ZIP (stored, no compression) ----------

class ZipWriter {
  constructor() {
    this.files = []; // { name, data, crc, offset }
    this.chunks = [];
    this.offset = 0;
  }

  addFile(name, text) {
    const nameBytes = new TextEncoder().encode(name);
    const data = typeof text === 'string' ? new TextEncoder().encode(text) : text;
    const crc = crc32(data);
    const offset = this.offset;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // local file header signature
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0, true); // flags
    local.setUint16(8, 0, true); // method: stored
    local.setUint16(10, 0, true); // mod time
    local.setUint16(12, 0, true); // mod date
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); // compressed size
    local.setUint32(22, data.length, true); // uncompressed size
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true); // extra field length

    this.chunks.push(new Uint8Array(local.buffer), nameBytes, data);
    this.offset += 30 + nameBytes.length + data.length;

    this.files.push({ name, nameBytes, crc, size: data.length, offset });
  }

  toBlob() {
    const centralChunks = [];
    let centralSize = 0;

    for (const f of this.files) {
      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true); // central dir signature
      central.setUint16(4, 20, true); // version made by
      central.setUint16(6, 20, true); // version needed
      central.setUint16(8, 0, true); // flags
      central.setUint16(10, 0, true); // method
      central.setUint16(12, 0, true); // mod time
      central.setUint16(14, 0, true); // mod date
      central.setUint32(16, f.crc, true);
      central.setUint32(20, f.size, true);
      central.setUint32(24, f.size, true);
      central.setUint16(28, f.nameBytes.length, true);
      central.setUint16(30, 0, true); // extra length
      central.setUint16(32, 0, true); // comment length
      central.setUint16(34, 0, true); // disk number start
      central.setUint16(36, 0, true); // internal attrs
      central.setUint32(38, 0, true); // external attrs
      central.setUint32(42, f.offset, true); // local header offset

      centralChunks.push(new Uint8Array(central.buffer), f.nameBytes);
      centralSize += 46 + f.nameBytes.length;
    }

    const centralOffset = this.offset;
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(4, 0, true);
    eocd.setUint16(6, 0, true);
    eocd.setUint16(8, this.files.length, true);
    eocd.setUint16(10, this.files.length, true);
    eocd.setUint32(12, centralSize, true);
    eocd.setUint32(16, centralOffset, true);
    eocd.setUint16(20, 0, true);

    return new Blob([...this.chunks, ...centralChunks, new Uint8Array(eocd.buffer)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
  }
}

// ---------- OOXML parts ----------

function xmlEscape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const NUMERIC_RE = /^-?\d+(\.\d+)?$/;

function cellXml(colIndex, rowIndex, value) {
  const ref = `${colLetter(colIndex)}${rowIndex}`;
  if (value === null || value === undefined || value === '') {
    return `<c r="${ref}"/>`;
  }
  if (typeof value === 'number' || (typeof value === 'string' && NUMERIC_RE.test(value.trim()))) {
    return `<c r="${ref}"><v>${Number(value)}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function buildSheetXml(headers, rows) {
  const lines = [];
  lines.push(`<row r="1">${headers.map((h, i) => cellXml(i, 1, h)).join('')}</row>`);
  rows.forEach((row, r) => {
    const rowIndex = r + 2;
    lines.push(`<row r="${rowIndex}">${row.map((v, i) => cellXml(i, rowIndex, v)).join('')}</row>`);
  });

  const lastCol = colLetter(Math.max(headers.length, 1) - 1);
  const dimension = `A1:${lastCol}${rows.length + 1}`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="${dimension}"/>
<sheetViews><sheetView workbookViewId="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols><col min="1" max="${headers.length}" width="18" customWidth="1"/></cols>
<sheetData>
${lines.join('\n')}
</sheetData>
</worksheet>`;
}

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="1"><fill><patternFill patternType="none"/></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>`;

// sheets: [{ name, headers, rows }, ...] -- each becomes its own worksheet/tab.
export function buildXlsx(sheets) {
  const zip = new ZipWriter();
  const entries = sheets.map((s, i) => ({ ...s, index: i + 1, rId: `rId${i + 1}` }));
  const stylesRId = `rId${entries.length + 1}`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${entries.map((s) => `<Override PartName="/xl/worksheets/sheet${s.index}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${entries.map((s) => `<Relationship Id="${s.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.index}.xml"/>`).join('\n')}
<Relationship Id="${stylesRId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${entries.map((s) => `<sheet name="${xmlEscape(s.name)}" sheetId="${s.index}" r:id="${s.rId}"/>`).join('')}</sheets>
</workbook>`;

  zip.addFile('[Content_Types].xml', contentTypes);
  zip.addFile('_rels/.rels', ROOT_RELS);
  zip.addFile('xl/workbook.xml', workbookXml);
  zip.addFile('xl/_rels/workbook.xml.rels', workbookRels);
  zip.addFile('xl/styles.xml', STYLES_XML);
  for (const s of entries) {
    zip.addFile(`xl/worksheets/sheet${s.index}.xml`, buildSheetXml(s.headers, s.rows));
  }
  return zip.toBlob();
}
