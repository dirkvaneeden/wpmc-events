// Builds a one-page PDF of a single event entry (event entry details only, nothing about membership).
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface EntryPdfData {
  eventName: string;
  eventDates: string;
  reference: string; // payment reference, e.g. "#12 - Jan van der Merwe"
  submitted: string;
  capturedBy: string;
  driver: { name: string; email: string; mobile: string; msaLicence: string; emergencyContact: string };
  vehicle: { description: string; engineMake: string; capacity: string; cylinders: string };
  entry: { raceNumber: string; className: string; subclass: string; entryType: string; sponsor: string; late: boolean; gcrAccepted: string };
  payment: { fee: string; paid: string; status: string; fees: string };
  declaration: { accepted: boolean; text: string; by: string; at: string; note: string };
  logo?: Uint8Array; // PNG
}

// Standard PDF fonts only cover Latin-1, so tidy up characters they cannot show.
function safe(text: string): string {
  return String(text ?? '')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[\r\n\t ]+/g, ' ')
    .replace(/[^\x20-\x7E¡-ÿ]/g, '');
}

export async function buildEntryPdf(d: EntryPdfData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const M = 50;
  const page = pdf.addPage([W, H]);
  const grey = rgb(0.35, 0.35, 0.35);
  const black = rgb(0, 0, 0);
  let y = H - M;

  const fit = (t: string, f: typeof font, size: number, width: number) => {
    let s = safe(t);
    while (s.length > 1 && f.widthOfTextAtSize(s, size) > width) s = s.slice(0, -2);
    return s;
  };

  let logoDrawn = false;
  if (d.logo) {
    try {
      const img = await pdf.embedPng(d.logo);
      const w = 220;
      const h = (img.height / img.width) * w;
      page.drawImage(img, { x: M, y: y - h, width: w, height: h });
      y -= h + 34;
      logoDrawn = true;
    } catch {
      /* fall back to text */
    }
  }
  if (!logoDrawn) {
    page.drawText('Western Province Motor Club', { x: M, y: y - 10, size: 10, font, color: grey });
    y -= 34;
  }
  page.drawText('Event entry', { x: M, y, size: 20, font: bold, color: black });
  y -= 22;
  page.drawText(fit(d.eventName, bold, 13, W - M * 2), { x: M, y, size: 13, font: bold, color: black });
  y -= 16;
  page.drawText(safe(d.eventDates), { x: M, y, size: 10, font, color: grey });
  y -= 14;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: black });
  y -= 10;

  const section = (title: string, rows: [string, string][]) => {
    y -= 14;
    page.drawText(safe(title), { x: M, y, size: 11, font: bold, color: black });
    y -= 6;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: grey });
    for (const [k, v] of rows) {
      y -= 16;
      page.drawText(safe(k), { x: M, y, size: 9, font, color: grey });
      page.drawText(fit(v || '-', font, 10.5, W - M * 2 - 150), { x: M + 150, y, size: 10.5, font, color: black });
    }
    y -= 4;
  };

  section('Entry', [
    ['Race number', d.entry.raceNumber],
    ['Class', d.entry.className],
    ['Sub class', d.entry.subclass],
    ['Entry type', d.entry.entryType],
    ['Sponsor', d.entry.sponsor],
    ['Late entry', d.entry.late ? 'Yes' : 'No'],
    ['GCR accepted', d.entry.gcrAccepted],
    ['Submitted', d.submitted],
    ['Captured by', d.capturedBy],
  ]);
  section('Driver', [
    ['Name', d.driver.name],
    ['Email', d.driver.email],
    ['Mobile', d.driver.mobile],
    ['MSA licence no.', d.driver.msaLicence],
    ['Emergency contact', d.driver.emergencyContact],
  ]);
  section('Vehicle', [
    ['Vehicle', d.vehicle.description],
    ['Engine make', d.vehicle.engineMake],
    ['Capacity', d.vehicle.capacity],
    ['Cylinders', d.vehicle.cylinders],
  ]);
  section('Payment', [
    ['Entry fee', d.payment.fee],
    ['Fee option', d.payment.fees],
    ['Amount paid', d.payment.paid],
    ['Status', d.payment.status],
    ['Payment reference', d.reference],
  ]);

  // Declaration with its time stamp
  y -= 14;
  page.drawText('Declaration', { x: M, y, size: 11, font: bold, color: black });
  y -= 6;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: grey });
  if (d.declaration.accepted) {
    const words = safe(d.declaration.text).split(' ');
    let line = '';
    const lines: string[] = [];
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(t, 9.5) <= W - M * 2) line = t;
      else {
        lines.push(line);
        line = w;
      }
    }
    if (line) lines.push(line);
    for (const l of lines) {
      y -= 13;
      page.drawText(l, { x: M, y, size: 9.5, font, color: black });
    }
    y -= 4;
    for (const [k, v] of [
      ['Accepted by', d.declaration.by],
      ['Date and time', d.declaration.at],
    ] as [string, string][]) {
      y -= 16;
      page.drawText(safe(k), { x: M, y, size: 9, font, color: grey });
      page.drawText(fit(v, bold, 10.5, W - M * 2 - 150), { x: M + 150, y, size: 10.5, font: bold, color: black });
    }
  } else {
    y -= 16;
    page.drawText(fit(d.declaration.note, font, 10.5, W - M * 2), { x: M, y, size: 10.5, font, color: black });
  }

  page.drawLine({ start: { x: M, y: 50 }, end: { x: W - M, y: 50 }, thickness: 0.5, color: grey });
  page.drawText(safe(`Entry ${d.reference}  |  generated ${new Date().toLocaleDateString('en-ZA')}`), {
    x: M,
    y: 38,
    size: 8,
    font,
    color: grey,
  });
  return pdf.save();
}
