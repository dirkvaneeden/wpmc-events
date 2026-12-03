import { NextRequest, NextResponse } from 'next/server';
import { serviceClient } from '@/lib/membershipServer';
import { getActiveWaiver, getWaiverById } from '@/lib/waiverServer';
import { buildWaiverPdf, WaiverSigner } from '@/lib/waiverPdf';
import { MAX_MEMBERS } from '@/lib/membershipForm';
import { todaySA } from '@/lib/membershipPricing';

export const runtime = 'nodejs';

const clip = (v: unknown, n = 120) => String(v ?? '').trim().slice(0, n);

// Public: makes the printable waiver form (PDF) pre-filled with the people who must sign.
export async function POST(req: NextRequest) {
  const db = serviceClient();
  if (!db) return NextResponse.json({ error: 'The server is not set up yet.' }, { status: 500 });
  let body: {
    waiver_version_id?: string | null;
    year?: number | null;
    signers?: Partial<WaiverSigner>[];
    event?: { subtitle?: string; intro?: string; includeMinorText?: boolean };
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Bad request.' }, { status: 400 });
  }
  const waiver = body.waiver_version_id ? await getWaiverById(db, body.waiver_version_id) : await getActiveWaiver(db);
  if (!waiver) return NextResponse.json({ error: 'The waiver wording could not be found.' }, { status: 404 });

  const raw = Array.isArray(body.signers) ? body.signers.slice(0, MAX_MEMBERS + 1) : [];
  const signers: WaiverSigner[] = raw.map((s) => ({
    name: clip(s.name),
    id_no: clip(s.id_no, 40),
    label: clip(s.label, 80) || 'Signer',
    id_label: clip(s.id_label, 40) || undefined,
    minor: !!s.minor,
    guardian_name: clip(s.guardian_name),
  }));
  if (signers.length === 0) return NextResponse.json({ error: 'There is nobody to sign yet.' }, { status: 400 });

  const year = typeof body.year === 'number' ? body.year : null;
  const ev = body.event;
  const bytes = await buildWaiverPdf(waiver, signers, year, todaySA(), {
    subtitle: ev?.subtitle ? clip(ev.subtitle, 200) : undefined,
    intro: ev?.intro ? clip(ev.intro, 300) : undefined,
    includeMinorText: !!ev?.includeMinorText,
  });
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="WPMC-waiver-v${waiver.version}.pdf"`,
      'Cache-Control': 'no-store',
    },
  });
}
