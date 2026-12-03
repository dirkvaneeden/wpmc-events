// Builds the printable waiver form (PDF) for a given wording version and list of signers.
import { PDFDocument, PDFFont, StandardFonts, rgb } from 'pdf-lib';
import { WaiverVersion } from '@/lib/types';

export interface WaiverSigner {
  name: string;
  id_no: string;
  label: string; // e.g. "Main member", "Partner", "Junior member"
  id_label?: string; // defaults to "ID / passport no."
  minor: boolean;
  guardian_name?: string;
}

// Standard PDF fonts only cover Latin-1, so tidy up characters they cannot show.
export function pdfSafe(text: string): string {
  return text
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[   ]/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E¡-ÿ]/g, '');
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = pdfSafe(text).split(' ').filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(test, size) <= maxWidth) line = test;
    else {
      if (line) lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

export async function buildWaiverPdf(
  waiver: WaiverVersion,
  signers: WaiverSigner[],
  year: number | null,
  generatedOn: string,
  opts: { subtitle?: string; includeMinorText?: boolean; intro?: string } = {}
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const M = 50;
  const BOTTOM = 70; // room for the footer
  const maxW = W - M * 2;
  const black = rgb(0, 0, 0);
  const grey = rgb(0.35, 0.35, 0.35);

  let page = pdf.addPage([W, H]);
  let y = H - M;

  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - M;
  };
  const need = (h: number) => {
    if (y - h < BOTTOM) newPage();
  };
  const text = (t: string, opts: { size?: number; f?: PDFFont; gap?: number; indent?: number; color?: ReturnType<typeof rgb> } = {}) => {
    const size = opts.size ?? 10;
    const f = opts.f ?? font;
    const indent = opts.indent ?? 0;
    const lines = wrap(t, f, size, maxW - indent);
    const lh = size * 1.35;
    for (const l of lines) {
      need(lh);
      y -= lh;
      page.drawText(l, { x: M + indent, y, size, font: f, color: opts.color ?? black });
    }
    y -= opts.gap ?? 4;
  };
  const line = (x1: number, x2: number, yy: number) =>
    page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: 0.7, color: black });

  // ---- Heading
  text(waiver.title, { size: 14, f: bold, gap: 6 });
  text(opts.intro ?? `Membership application${year ? ' ' + year : ''}. Please read, sign where indicated, then scan or photograph every page and upload it on the application form.`, {
    size: 9,
    color: grey,
    gap: 10,
  });
  if (opts.subtitle) text(opts.subtitle, { size: 11, f: bold, gap: 8 });
  if (waiver.notice.trim()) {
    const lines = wrap(waiver.notice, bold, 10, maxW - 16);
    const h = lines.length * 13.5 + 14;
    need(h);
    page.drawRectangle({ x: M, y: y - h, width: maxW, height: h, borderColor: black, borderWidth: 1 });
    let yy = y - 14;
    for (const l of lines) {
      page.drawText(l, { x: M + 8, y: yy, size: 10, font: bold, color: black });
      yy -= 13.5;
    }
    y -= h + 10;
  }

  // ---- Wording
  for (const p of waiver.paragraphs) text(p, { size: 10, gap: 5 });

  const anyMinor = signers.some((s) => s.minor);
  if ((anyMinor || opts.includeMinorText) && waiver.minor_text.trim()) {
    y -= 4;
    text(waiver.minor_text, { size: 10, gap: 5 });
  }

  // ---- Signatures
  y -= 8;
  need(60);
  text('Signatures', { size: 12, f: bold, gap: 6 });
  text('Each person signs for himself or herself. Parents or guardians sign for anyone under 18.', { size: 9, color: grey, gap: 8 });

  signers.forEach((s, i) => {
    const blockH = s.minor ? 150 : 110;
    need(blockH);
    const top = y;
    page.drawRectangle({ x: M, y: top - blockH + 8, width: maxW, height: blockH - 4, borderColor: grey, borderWidth: 0.6 });
    let yy = top - 12;
    const row = (label: string, value: string) => {
      page.drawText(pdfSafe(label), { x: M + 8, y: yy, size: 8.5, font, color: grey });
      page.drawText(pdfSafe(value), { x: M + 120, y: yy, size: 10, font: bold, color: black });
      yy -= 14;
    };
    page.drawText(pdfSafe(`${i + 1}. ${s.label}${s.minor ? ' (under 18)' : ''}`), { x: M + 8, y: yy, size: 10.5, font: bold, color: black });
    yy -= 16;
    row(s.minor ? 'Name of minor' : 'Full name', s.name || '____________________');
    row(s.id_label ?? 'ID / passport no.', s.id_no || '____________________');
    if (s.minor) {
      row('Parent / guardian', s.guardian_name || '____________________');
      page.drawText('Parent / guardian signature', { x: M + 8, y: yy - 22, size: 8.5, font, color: grey });
    } else {
      page.drawText('Signature', { x: M + 8, y: yy - 22, size: 8.5, font, color: grey });
    }
    line(M + 120, M + 330, yy - 22);
    page.drawText('Date', { x: M + 350, y: yy - 22, size: 8.5, font, color: grey });
    line(M + 375, M + maxW - 8, yy - 22);
    y = top - blockH - 4;
  });

  // ---- Footer on every page (needs the total page count)
  const pages = pdf.getPages();
  const total = pages.length;
  const hash = waiver.content_hash;
  pages.forEach((pg, idx) => {
    const l1 = `WPMC waiver wording version ${waiver.version}  |  generated ${generatedOn}  |  page ${idx + 1} of ${total}`;
    pg.drawLine({ start: { x: M, y: 50 }, end: { x: W - M, y: 50 }, thickness: 0.5, color: grey });
    pg.drawText(l1, { x: M, y: 38, size: 8, font, color: grey });
    pg.drawText(`Fingerprint (SHA-256): ${hash}`, { x: M, y: 27, size: 6.5, font, color: grey });
  });

  return pdf.save();
}
