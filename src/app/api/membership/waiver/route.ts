import { NextRequest, NextResponse } from 'next/server';
import { serviceClient } from '@/lib/membershipServer';
import { getActiveWaiver, getWaiverById } from '@/lib/waiverServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public: the wording the applicant signs. ?id=<version id> returns that exact version (used for saved drafts).
export async function GET(req: NextRequest) {
  const db = serviceClient();
  if (!db) return NextResponse.json({ error: 'The server is not set up yet.' }, { status: 500 });
  const id = req.nextUrl.searchParams.get('id');
  const waiver = id ? await getWaiverById(db, id) : await getActiveWaiver(db);
  if (!waiver) return NextResponse.json({ error: 'The waiver wording could not be found.' }, { status: 404 });
  const active = id ? await getActiveWaiver(db) : waiver;
  return NextResponse.json({
    waiver,
    activeId: active?.id ?? null,
  });
}
