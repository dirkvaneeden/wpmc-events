import { NextRequest, NextResponse } from 'next/server';
import { MAX_SIGNED_FILES } from '@/lib/membershipForm';
import {
  MEMBERSHIP_BUCKET,
  closedPeriodMessage,
  docProblem,
  getOpenYear,
  serviceClient,
  uploadDoc,
} from '@/lib/membershipServer';
import { UUID_RE, getActiveWaiver } from '@/lib/waiverServer';
import { SignedCopy } from '@/lib/types';

export const runtime = 'nodejs';

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

// Upload (one file per request, so each stays under the 4.5 MB request limit) or remove a signed waiver
// scan on a saved draft. The draft's private token is the credential, as for the rest of the draft.
export async function POST(req: NextRequest) {
  const db = serviceClient();
  if (!db) return fail('The server is not configured.', 500);

  let newPath: string | null = null;
  try {
    const form = await req.formData();
    const tokenIn = form.get('token');
    const token = typeof tokenIn === 'string' && UUID_RE.test(tokenIn) ? tokenIn : null;
    if (!token) return fail('Save your application first, then upload the signed form.');

    const { data: draft } = await db
      .from('membership_applications')
      .select('id, status, year, draft_expires_at, waiver_version_id, signed_copies')
      .eq('resume_token', token)
      .maybeSingle();
    if (!draft || draft.status !== 'draft') return fail('This saved application is no longer available.', 410);
    if (draft.draft_expires_at && new Date(draft.draft_expires_at) < new Date()) {
      return fail('This saved application has expired. Please start a new application.', 410);
    }
    const openNow = await getOpenYear(db);
    if (draft.year !== openNow) return fail(closedPeriodMessage(draft.year, openNow), 410);

    let copies = (Array.isArray(draft.signed_copies) ? draft.signed_copies : []) as SignedCopy[];

    // ---- Remove one scan
    const remove = form.get('remove');
    if (typeof remove === 'string' && remove) {
      const hit = copies.find((c) => c.path === remove);
      if (!hit) return fail('That file was not found.', 404);
      copies = copies.filter((c) => c.path !== remove);
      await db.storage.from(MEMBERSHIP_BUCKET).remove([hit.path]);
      const { error } = await db.from('membership_applications').update({ signed_copies: copies }).eq('id', draft.id);
      if (error) return fail(`Could not update your application: ${error.message}`, 500);
      return NextResponse.json({ signedCopies: copies, waiverVersionId: draft.waiver_version_id });
    }

    // ---- Add one scan
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return fail('Choose a file to upload.');
    const problem = docProblem(file, 'signed waiver');
    if (problem) return fail(problem);

    const versionIn = form.get('waiver_version_id');
    const active = await getActiveWaiver(db);
    if (!active) return fail('The waiver wording is not available right now.', 500);
    if (typeof versionIn !== 'string' || versionIn !== active.id) {
      return fail(
        'The waiver wording was updated. Please download the new waiver form, sign it, and upload it again.',
        409
      );
    }

    // Scans signed under older wording are discarded
    if (draft.waiver_version_id && draft.waiver_version_id !== active.id && copies.length > 0) {
      await db.storage.from(MEMBERSHIP_BUCKET).remove(copies.map((c) => c.path));
      copies = [];
    }
    if (copies.length >= MAX_SIGNED_FILES) return fail(`You can upload up to ${MAX_SIGNED_FILES} files.`);

    const up = await uploadDoc(db, file, 'signed');
    if ('error' in up) return fail(up.error, 500);
    newPath = up.path;
    copies = [...copies, { path: up.path, name: file.name.slice(0, 120), uploaded_at: new Date().toISOString() }];

    const { error } = await db
      .from('membership_applications')
      .update({ signed_copies: copies, waiver_version_id: active.id })
      .eq('id', draft.id);
    if (error) {
      await db.storage.from(MEMBERSHIP_BUCKET).remove([up.path]);
      return fail(`Could not save the file: ${error.message}`, 500);
    }
    return NextResponse.json({ signedCopies: copies, waiverVersionId: active.id });
  } catch (err) {
    if (newPath) await db.storage.from(MEMBERSHIP_BUCKET).remove([newPath]);
    return fail(err instanceof Error ? err.message : 'Unknown error', 500);
  }
}
