import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { MAX_SIGNED_FILES } from '@/lib/membershipForm';
import { MEMBERSHIP_BUCKET, docProblem, uploadDoc } from '@/lib/membershipServer';
import { UUID_RE, getActiveWaiver } from '@/lib/waiverServer';
import { SignedCopy } from '@/lib/types';

export const runtime = 'nodejs';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

// Admin only: attach a signed waiver scan to an application on the applicant's behalf (for example a paper
// form handed in at reception). The new scan must be checked again before the membership can be approved.
export async function POST(req: NextRequest) {
  let uploaded: string | null = null;
  const db = createClient(supabaseUrl, serviceRoleKey);
  try {
    const authHeader = req.headers.get('authorization');
    if (!authHeader) return fail('Not authenticated.', 401);
    const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const {
      data: { user },
    } = await callerClient.auth.getUser();
    if (!user) return fail('Not authenticated.', 401);
    const { data: callerAdmin } = await callerClient.from('admin_users').select('id').eq('auth_user_id', user.id).maybeSingle();
    if (!callerAdmin) return fail('Admins only.', 403);

    const form = await req.formData();
    const appId = form.get('applicationId');
    const file = form.get('file');
    if (typeof appId !== 'string' || !UUID_RE.test(appId)) return fail('Missing application.');
    if (!(file instanceof File) || file.size === 0) return fail('Choose a file to upload.');
    const problem = docProblem(file, 'signed waiver');
    if (problem) return fail(problem);

    const { data: app } = await db
      .from('membership_applications')
      .select('id, status, waiver_version_id, signed_copies')
      .eq('id', appId)
      .maybeSingle();
    if (!app) return fail('Application not found.', 404);
    if (app.status === 'draft') return fail('This application has not been submitted yet.');

    const copies = (Array.isArray(app.signed_copies) ? app.signed_copies : []) as SignedCopy[];
    if (copies.length >= MAX_SIGNED_FILES) return fail(`There are already ${MAX_SIGNED_FILES} files. Remove one first.`);

    let versionId = app.waiver_version_id as string | null;
    if (!versionId) {
      const active = await getActiveWaiver(db);
      if (!active) return fail('The waiver wording is not available.', 500);
      versionId = active.id;
    }

    const up = await uploadDoc(db, file, 'signed');
    if ('error' in up) return fail(up.error, 500);
    uploaded = up.path;
    const next = [...copies, { path: up.path, name: file.name.slice(0, 120), uploaded_at: new Date().toISOString() }];

    const { error } = await db
      .from('membership_applications')
      .update({ signed_copies: next, waiver_version_id: versionId, signed_copy_checked_at: null, signed_copy_checked_by: null })
      .eq('id', appId);
    if (error) {
      await db.storage.from(MEMBERSHIP_BUCKET).remove([up.path]);
      return fail(`Could not save the file: ${error.message}`, 500);
    }
    await db.from('membership_signed_copy_log').insert({
      application_id: appId,
      action: 'uploaded_by_admin',
      actor: user.email ?? 'admin',
      detail: file.name.slice(0, 120),
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (uploaded) await db.storage.from(MEMBERSHIP_BUCKET).remove([uploaded]);
    return fail(err instanceof Error ? err.message : 'Unknown error', 500);
  }
}
