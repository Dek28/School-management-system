import PDFDocument from 'pdfkit';
import { WEEKDAYS } from '@sms/shared';

/**
 * A one-page landscape timetable: periods down the side, working days across.
 * Uses the built-in PDF font, which covers Latin script (English, Somali).
 */
export function timetablePdf({ title, subtitle, view, workingDays, periods, entries }) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30 });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.font('Helvetica-Bold').fontSize(15).text(title);
  doc.font('Helvetica').fontSize(9).fillColor('#555').text(subtitle).fillColor('#000');

  const left = 30;
  const top = 75;
  const side = 90;
  const width = (doc.page.width - left * 2 - side) / workingDays.length;
  const header = 20;
  const room = doc.page.height - top - header - 30;
  const height = Math.min(64, room / Math.max(periods.length, 1));

  const cell = (x, y, w, h, lines, { bold = false, fill } = {}) => {
    if (fill) doc.rect(x, y, w, h).fill(fill).fillColor('#000');
    doc.rect(x, y, w, h).lineWidth(0.5).stroke('#999');
    doc
      .font(bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(8)
      .fillColor('#000')
      .text(lines.filter(Boolean).join('\n'), x + 3, y + 4, {
        width: w - 6,
        height: h - 6,
        ellipsis: true,
      });
  };

  cell(left, top, side, header, ['Period'], { bold: true, fill: '#eef2f7' });
  workingDays.forEach((d, i) =>
    cell(left + side + i * width, top, width, header, [WEEKDAYS[d]], {
      bold: true,
      fill: '#eef2f7',
    }),
  );
  periods.forEach((p, row) => {
    const y = top + header + row * height;
    cell(left, y, side, height, [p.name, `${p.startTime}–${p.endTime}`], { bold: true });
    if (p.kind === 'BREAK') {
      cell(left + side, y, width * workingDays.length, height, ['Break'], { fill: '#f4f4f4' });
      return;
    }
    workingDays.forEach((d, i) => {
      const here = entries.filter((e) => e.day === d && e.periodId === p.id);
      const lines = here.flatMap((e) => [
        `${e.subjectName}${e.sectionName ? ` (${e.sectionName})` : ''}`,
        view === 'teacher' || view === 'room' ? e.className : e.teacherName,
        view === 'room' ? e.teacherName : e.classroomName,
      ]);
      cell(left + side + i * width, y, width, height, lines);
    });
  });
  doc.end();
  return done;
}
