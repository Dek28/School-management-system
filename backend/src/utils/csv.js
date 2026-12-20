// CSV writer with spreadsheet formula-injection protection (OWASP "CSV Injection"): a cell that
// starts with = + - @ TAB or CR is prefixed with an apostrophe so Excel/LibreOffice treat it as text.

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n']/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header, rows) {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  // BOM so Excel opens UTF-8 (Somali/Arabic names) correctly.
  return `${String.fromCharCode(0xfeff)}${lines.join('\r\n')}\r\n`;
}
