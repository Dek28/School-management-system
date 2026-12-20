/** One report table as CSV, Excel or PDF. User-typed text can never become a formula. */
import PDFDocument from 'pdfkit';
import { buildWorkbook, safeText, XLSX_TYPE } from '../students/xlsx.js';

/** Figures are ours; only free text needs guarding against formulas. */
const cell = (column, value) => {
  if (value === null || value === undefined) return '';
  return column.type === 'text' ? safeText(String(value)) : String(value);
};

function table(report) {
  const header = report.columns.map((c) => c.label);
  const rows = report.rows.map((r) => report.columns.map((c) => cell(c, r[c.key])));
  if (Object.keys(report.totals).length) {
    rows.push(
      report.columns.map((c, i) =>
        report.totals[c.key] !== undefined ? cell(c, report.totals[c.key]) : i ? '' : 'Total',
      ),
    );
  }
  return { header, rows };
}

const csvField = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

export function toCsv(report) {
  const { header, rows } = table(report);
  const lines = [header.map(safeText), ...rows].map((r) => r.map(csvField).join(','));
  // The byte-order mark makes spreadsheet programs read accented names correctly.
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

export function toXlsx(report) {
  const { header, rows } = table(report);
  return buildWorkbook([
    {
      name: report.name.replace(/[\\/?*[\]:]/g, ' '),
      rows: [header.map(safeText), ...rows],
      widths: header.map(() => 18),
    },
  ]);
}

export function toPdf(report, schoolName) {
  const { header, rows } = table(report);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const width = (doc.page.width - 72) / header.length;
    const bottom = doc.page.height - 40;
    let y = 36;
    const line = (values, bold) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      const height =
        Math.max(...values.map((v) => doc.heightOfString(v || ' ', { width: width - 6 }))) + 4;
      if (y + height > bottom) {
        doc.addPage();
        y = 36;
        if (!bold) line(header, true);
        doc.font('Helvetica').fontSize(8);
      }
      values.forEach((v, i) => doc.text(v, 36 + i * width, y, { width: width - 6 }));
      y += height;
    };
    const about = [
      report.subtitle,
      report.range && `${report.range.from} to ${report.range.to}`,
      report.currency,
      `Generated ${report.generatedAt.slice(0, 16).replace('T', ' ')} UTC`,
    ]
      .filter(Boolean)
      .join(' · ');
    doc.font('Helvetica-Bold').fontSize(14).text(`${schoolName} – ${report.name}`, 36, y);
    doc.font('Helvetica').fontSize(9).text(about);
    y = doc.y + 10;
    line(header, true);
    for (const r of rows) line(r);
    if (report.truncated) line([`Only the first ${report.rows.length} rows are shown.`]);
    doc.end();
  });
}

export const FORMATS = Object.freeze({
  csv: { type: 'text/csv; charset=utf-8', write: toCsv },
  xlsx: { type: XLSX_TYPE, write: toXlsx },
  pdf: { type: 'application/pdf', write: toPdf },
});
