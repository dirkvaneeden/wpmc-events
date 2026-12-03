import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { MAX_SIGNED_FILES } from '@/lib/membershipForm';
import { docProblem } from '@/lib/membershipServer';
import { getActiveWaiver } from '@/lib/waiverServer';

export const runtime = 'nodejs';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const BUCKET = 'entry-documents';

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

// A logged-in driver uploads (one file per request, under the 4.5 MB request limit) or removes a scan of the
// signed waiver form, before the entry is submitted. The files wait in the driver's own folder; the entry
// then records them when it is submitted.
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get('authorization');
    if (!authHeader) return fail('Not authenticated.', 401);
    const caller = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const {
      data: { user },
    } = await caller.auth.getUser();
    if (!user) return fail('Not authenticated.', 401);

    const db = createClient(supabaseUrl, serviceRoleKey);
    const { data: driver } = await db.from('drivers').select('id').eq('auth_user_id', user.id).maybeSingle();
    if (!driver) return fail('Driver profile not found.', 403);
    const folder = `signed-waivers/${driver.id}`;

    const form = await req.formData();

    // ----- Remove a scan that is not yet part of an entry -----
    const remove = form.get('remove');
    if (typeof remove === 'string' && remove) {
      if (!remove.startsWith(`${folder}/`)) return fail('That file was not found.', 404);
      const { count } = await db
        .from('event_entries')
        .select('id', { count: 'exact', head: true })
        .contains('signed_copies', [{ path: remove }]);
      if ((count ?? 0) > 0) return fail('That file is already part of a submitted entry.', 409);
      await db.storage.from(BUCKET).remove([remove]);
      return NextResponse.json({ ok: true });
    }

    // ----- Upload -----
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return fail('Choose a file to upload.');
    const problem = docProblem(file, 'signed waiver');
    if (problem) return fail(problem);

    const versionIn = form.get('waiver_version_id');
    const active = await getActiveWaiver(db);
    if (!active) return fail('The waiver wording is not available right now.', 500);
    if (versionIn !== active.id) {
      return fail('The waiver wording was updated. Please download the new waiver form, sign it, and upload it again.', 409);
    }

    // Stop a runaway number of unattached files for one driver
    const { data: existing } = await db.storage.from(BUCKET).list(folder, { limit: 200 });
    const recent = (existing ?? []).filter((f) => f.created_at && Date.now() - new Date(f.created_at).getTime() < 24 * 3600 * 1000);
    if (recent.length >= MAX_SIGNED_FILES * 4) return fail('Too many uploads today. Please try again tomorrow.', 429);

    const ext = (file.name.split('.').pop() ?? 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'bin';
    const path = `${folder}/${crypto.randomUUID()}.${ext}`;
    const { error } = await db.storage
      .from(BUCKET)
      .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (error) return fail(`The file could not be uploaded: ${error.message}`, 500);

    return NextResponse.json({
      copy: { path, name: file.name.slice(0, 120), uploaded_at: new Date().toISOString() },
      waiverVersionId: active.id,
    });
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Unknown error', 500);
  }
}
