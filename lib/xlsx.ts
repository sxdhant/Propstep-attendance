/**
 * A very small .xlsx writer: text cells, a fixed set of coloured styles and merged
 * cells. An .xlsx file is a zip of XML parts; the parts are stored uncompressed,
 * so no library is needed.
 */

/** Order matters: the position is the style index in `STYLES_XML`. */
const STYLE_KEYS = ["plain", "idBanner", "nameBanner", "monthBanner", "header", "cell", "total", "note"] as const;
export type XlsxStyle = (typeof STYLE_KEYS)[number];

export interface XlsxRow {
  cells: string[];
  style: XlsxStyle;
  /** Merge every column from this index to the last one. */
  mergeFrom?: number;
}

export interface XlsxSheet {
  name: string;
  columnWidths: number[];
  rows: XlsxRow[];
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const escapeXml = (value: string) =>
  value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const font = (color: string, bold = false, size = 11) => `<font>${bold ? "<b/>" : ""}<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/></font>`;
const fill = (color: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`;
const xf = (fontId: number, fillId: number, borderId: number, horizontal: "left" | "center") =>
  `<xf numFmtId="0" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${horizontal}" vertical="center" wrapText="1"/></xf>`;
const side = (name: string) => `<${name} style="thin"><color rgb="FFBFBFBF"/></${name}>`;

const STYLES_XML = `${XML_HEAD}<styleSheet xmlns="${MAIN_NS}">
<fonts count="6">${font("000000")}${font("FFFFFF", true, 14)}${font("FFFFFF", true, 13)}${font("000000", true, 12)}${font("000000", true)}${font("404040")}</fonts>
<fills count="8"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill("1F4E78")}${fill("E8731A")}${fill("A9D08E")}${fill("D9E1F2")}${fill("FFF2CC")}${fill("F2F2F2")}</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${side("left")}${side("right")}${side("top")}${side("bottom")}<diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${STYLE_KEYS.length}">${xf(0, 0, 0, "left")}${xf(1, 2, 1, "center")}${xf(2, 3, 1, "center")}${xf(3, 4, 1, "center")}${xf(4, 5, 1, "center")}${xf(0, 0, 1, "left")}${xf(4, 6, 1, "left")}${xf(5, 7, 1, "left")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const columnLetter = (index: number) => String.fromCharCode(65 + index); // sheets here never pass Z

function sheetXml(sheet: XlsxSheet): string {
  const merges: string[] = [];
  const width = sheet.columnWidths.length;
  const rows = sheet.rows.map((row, r) => {
    const n = r + 1;
    if (row.mergeFrom !== undefined) merges.push(`<mergeCell ref="${columnLetter(row.mergeFrom)}${n}:${columnLetter(width - 1)}${n}"/>`);
    const cells = Array.from({ length: width }, (_, c) => {
      const ref = `${columnLetter(c)}${n}`;
      const style = STYLE_KEYS.indexOf(row.style);
      const value = row.cells[c];
      return value ? `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>` : `<c r="${ref}" s="${style}"/>`;
    });
    // Merged text doesn't auto-size, so long notes get a taller row.
    const length = row.mergeFrom === undefined ? 0 : (row.cells[row.mergeFrom]?.length ?? 0);
    const room = sheet.columnWidths.slice(row.mergeFrom ?? 0).reduce((a, b) => a + b, 0);
    const lines = Math.ceil(length / room);
    const height = lines > 1 ? ` ht="${lines * 15 + 3}" customHeight="1"` : "";
    return `<row r="${n}"${height}>${cells.join("")}</row>`;
  });
  const cols = sheet.columnWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
  return `${XML_HEAD}<worksheet xmlns="${MAIN_NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><cols>${cols}</cols><sheetData>${rows.join("")}</sheetData>${
    merges.length ? `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>` : ""
  }<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" fitToHeight="0"/></worksheet>`;
}

/** Excel allows 31 characters, none of `[]:*?/\`, and no two sheets with the same name. */
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    let name = raw.replace(/[[\]:*?/\\]/g, " ").slice(0, 31).trim() || `Sheet ${i + 1}`;
    if (used.has(name.toLowerCase())) name = `${name.slice(0, 26)} (${i + 1})`;
    used.add(name.toLowerCase());
    return name;
  });
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Zip with stored (uncompressed) entries. */
function zip(files: Array<[string, string]>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  const header = (size: number, fields: Array<[number, number, 2 | 4]>, name: Uint8Array) => {
    const bytes = new Uint8Array(size + name.length);
    const view = new DataView(bytes.buffer);
    for (const [at, value, width] of fields) {
      if (width === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
    }
    bytes.set(name, size);
    return bytes;
  };

  for (const [path, content] of files) {
    const name = encoder.encode(path);
    const data = encoder.encode(content);
    const crc = crc32(data);
    // 0x21 is 1 January 1980, the earliest date a zip can hold.
    const local = header(30, [[0, 0x04034b50, 4], [4, 20, 2], [12, 0x21, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2]], name);
    directory.push(header(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [14, 0x21, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, offset, 4]], name));
    parts.push(local, data);
    offset += local.length + data.length;
  }
  const directorySize = directory.reduce((sum, d) => sum + d.length, 0);
  const end = header(22, [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, directorySize, 4], [16, offset, 4]], new Uint8Array());

  const all = [...parts, ...directory, end];
  const out = new Uint8Array(all.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function buildXlsx(sheets: XlsxSheet[]): Uint8Array<ArrayBuffer> {
  const names = sheetNames(sheets.map((s) => s.name));
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  return zip([
    ["[Content_Types].xml", `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${XML_HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${names.map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES_XML],
    ...sheets.map((sheet, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet)]),
  ]);
}
