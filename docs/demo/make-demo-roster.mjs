// Builds docs/demo/demo-roster.xlsx: an 8-traveller synthetic group roster in the four-column template.
import { zipSync, strToU8 } from 'fflate';
import { writeFileSync } from 'node:fs';
const rows = [
  ['name', 'nationality', 'birthDate', 'documentNumber'],
  ['Arthit Demo', 'TH', '1984-03-12', 'DEMO-XLSX-001'],
  ['Pranee Demo', 'TH', '1987-07-04', 'DEMO-XLSX-002'],
  ['Tran Demo', 'VN', '1979-11-23', 'DEMO-XLSX-003'],
  ['Hoa Demo', 'VN', '1992-01-30', 'DEMO-XLSX-004'],
  ['Lucas Demo', 'FR', '1990-05-18', 'DEMO-XLSX-005'],
  ['Emma Demo', 'FR', '1993-09-09', 'DEMO-XLSX-006'],
  ['Haruto Demo', 'JP', '1981-02-14', 'DEMO-XLSX-007'],
  ['Sakura Demo', 'JP', '1996-12-01', 'DEMO-XLSX-008'],
];
const strings = [...new Set(rows.flat())];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows
  .map((r, i) => `<row r="${i + 1}">${r.map((v, j) => `<c r="${'ABCD'[j]}${i + 1}" t="s"><v>${strings.indexOf(v)}</v></c>`).join('')}</row>`)
  .join('')}</sheetData></worksheet>`;
const files = {
  '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`,
  '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Travellers" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  'xl/worksheets/sheet1.xml': sheet,
  'xl/sharedStrings.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`,
};
writeFileSync('docs/demo/demo-roster.xlsx', zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
console.log('docs/demo/demo-roster.xlsx written');