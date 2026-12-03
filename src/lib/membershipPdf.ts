// Builds a PDF of one membership application, with the club logo and the time stamps of acceptance.
import { PDFDocument, PDFFont, StandardFonts, rgb } from 'pdf-lib';
import { ApplicationRow, appRef, statusMeta } from '@/lib/membershipApplications';

// Standard PDF fonts only cover Latin-1, so tidy up characters they cannot show.
function safe(text: unknown): string {
  return String(text ?? '')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[\r\t ]+/g, ' ')
    .replace(/[^\x20-\x7E¡-ÿ\n]/g, '');
}

const rand = (n: number | null | undefined) => `R${Number(n ?? 0).toFixed(2)}`;
const stamp = (iso: string | null | undefined) =>
  iso
    ? `${new Intl.DateTimeFormat('en-ZA', { timeZone: 'Africa/Johannesburg', dateStyle: 'long', timeStyle: 'medium' }).format(new Date(iso))} (South African time)`
    : '';
const yesNo = (b: boolean | null | undefined) => (b ? 'Yes' : 'No');

export async function buildMembershipPdf(app: ApplicationRow, logo?: Uint8Array): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const M = 50;
  const BOTTOM = 70;
  const maxW = W - M * 2;
  const grey = rgb(0.35, 0.35, 0.35);
  const black = rgb(0, 0, 0);
  const LABEL_W = 150;

  let page = pdf.addPage([W, H]);
  let y = H - M;
  const ensure = (h: number) => {
    if (y - h < BOTTOM) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
  };

  const wrap = (t: string, f: PDFFont, size: number, width: number): string[] => {
    const out: string[] = [];
    for (const para of safe(t).split('\n')) {
      let line = '';
      for (const w of para.split(' ')) {
        const test = line ? `${line} ${w}` : w;
        if (f.widthOfTextAtSize(test, size) <= width) line = test;
        else {
          if (line) out.push(line);
          line = w;
        }
      }
      out.push(line);
    }
    return out;
  };

  // ----- Header
  let logoDrawn = false;
  if (logo) {
    try {
      const img = await pdf.embedPng(logo);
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
  page.drawText('Membership application', { x: M, y, size: 20, font: bold, color: black });
  y -= 22;
  const who = `${app.first_name} ${app.surname}`.trim() || app.email;
  page.drawText(wrap(who, bold, 13, maxW)[0], { x: M, y, size: 13, font: bold, color: black });
  y -= 16;
  page.drawText(safe(`${app.application_type === 'renew' ? 'Renewal' : 'New membership'} ${app.year}. Reference ${appRef(app.id)}.`), {
    x: M,
    y,
    size: 10,
    font,
    color: grey,
  });
  y -= 14;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: black });
  y -= 10;

  const section = (title: string, rows: [string, string][]) => {
    ensure(40);
    y -= 14;
    page.drawText(safe(title), { x: M, y, size: 11, font: bold, color: black });
    y -= 6;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: grey });
    for (const [k, v] of rows) {
      const lines = wrap(v || '-', font, 10.5, maxW - LABEL_W);
      ensure(16 * lines.length);
      y -= 16;
      page.drawText(safe(k), { x: M, y, size: 9, font, color: grey });
      lines.forEach((l, i) => {
        if (i > 0) y -= 13;
        page.drawText(l, { x: M + LABEL_W, y, size: 10.5, font, color: black });
      });
    }
    y -= 4;
  };

  section('Application', [
    ['Reference', appRef(app.id)],
    ['Type', app.application_type === 'renew' ? 'Renewal' : 'New membership'],
    ['Year', String(app.year)],
    ['Status', statusMeta[app.status]?.label ?? app.status],
    ['Received', stamp(app.created_at)],
    ['Membership no.', app.member_no ?? ''],
  ]);

  section('Applicant', [
    ['Name', who],
    ['ID number', app.id_number ?? ''],
    ['Email', app.email],
    ['Mobile', app.mobile ?? ''],
    ['Tel (home)', app.tel_home ?? ''],
    ['Tel (work)', app.tel_work ?? ''],
    ['Employer', app.employer ?? ''],
    ['Occupation', app.occupation ?? ''],
    ['Postal address', app.postal_address ?? ''],
    ['Physical address', app.physical_address ?? ''],
  ]);

  const payRows: [string, string][] = [
    ['Category', app.category_label ?? ''],
    ['Category price', app.category_price != null ? rand(app.category_price) : ''],
  ];
  if (Number(app.discount_amount) > 0) payRows.push([app.discount_label ?? 'Early bird discount', `-${rand(app.discount_amount)}`]);
  if (app.lounge_label) payRows.push(['Pheiffer Lounge', `${app.lounge_label} (${rand(app.lounge_price)})`]);
  payRows.push(['Total due', rand(app.total_due)]);
  payRows.push(['Payment confirmed', app.payment_confirmed_at ? stamp(app.payment_confirmed_at) : 'Not yet']);
  if (app.approved_at) payRows.push(['Approved', stamp(app.approved_at)]);
  section('Membership and payment', payRows);

  if (app.partners?.length) {
    ensure(40);
    y -= 14;
    page.drawText('Partner and junior members', { x: M, y, size: 11, font: bold, color: black });
    y -= 6;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: grey });
    for (const p of app.partners) {
      ensure(70);
      y -= 18;
      page.drawText(safe(`${p.name} - ${p.role}${p.minor ? ' (under 18)' : ''}`), { x: M, y, size: 10.5, font: bold, color: black });
      const lines: [string, string][] = [
        ['ID no.', p.id_no],
        ['Email / cell', [p.email, p.cell].filter(Boolean).join(' / ')],
        ['Cost', p.cost ? rand(p.cost) : 'Included'],
        [
          p.minor ? 'Accepted by guardian' : 'Declaration accepted',
          p.waiver_accepted ? `${p.waiver_name ?? ''}${p.waiver_accepted_at ? ', ' + stamp(p.waiver_accepted_at) : ''}` : 'No',
        ],
      ];
      for (const [k, v] of lines) {
        const wl = wrap(v || '-', font, 10, maxW - LABEL_W);
        ensure(14 * wl.length);
        y -= 14;
        page.drawText(safe(k), { x: M, y, size: 9, font, color: grey });
        wl.forEach((l, i) => {
          if (i > 0) y -= 12;
          page.drawText(l, { x: M + LABEL_W, y, size: 10, font, color: black });
        });
      }
    }
    y -= 4;
  }

  section('Sections of interest and consent', [
    ['Sections of interest', app.sections?.length ? app.sections.join(', ') : ''],
    ['Contact by email', yesNo(app.consent_email)],
    ['Contact by mobile', yesNo(app.consent_mobile)],
    ['Newsletter', yesNo(app.consent_newsletter)],
  ]);

  const decl: [string, string][] = [
    ['Emergency contact', [app.emergency_name, app.emergency_phone].filter(Boolean).join(' / ')],
    ['Waiver and indemnity', app.waiver_accepted ? 'Accepted online' : 'Not accepted'],
    ['Accepted by (typed name)', app.waiver_name ?? ''],
    ['Date and time', stamp(app.waiver_accepted_at)],
  ];
  if (app.guardian_name) decl.push(['Parent / guardian', app.guardian_name]);
  section('Declaration', decl);

  // ----- Footer on every page
  const pages = pdf.getPages();
  pages.forEach((pg, i) => {
    pg.drawLine({ start: { x: M, y: 50 }, end: { x: W - M, y: 50 }, thickness: 0.5, color: grey });
    pg.drawText(safe(`Membership application ${appRef(app.id)}  |  generated ${new Date().toLocaleDateString('en-ZA')}  |  page ${i + 1} of ${pages.length}`), {
      x: M,
      y: 38,
      size: 8,
      font,
      color: grey,
    });
  });
  return pdf.save();
}

export async function downloadMembershipPdf(app: ApplicationRow) {
  let logo: Uint8Array | undefined;
  try {
    const res = await fetch('/pdf-logo.png');
    if (res.ok) logo = new Uint8Array(await res.arrayBuffer());
  } catch {
    /* the PDF is made without the logo */
  }
  const bytes = await buildMembershipPdf(app, logo);
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Membership-${appRef(app.id)}-${(app.surname || 'application').replace(/[^A-Za-z0-9]+/g, '-')}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
