// Server-only helpers shared by the membership API routes.
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { MAX_POP_BYTES } from '@/lib/membershipForm';

export const MEMBERSHIP_BUCKET = 'membership-documents';

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

export const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

// The membership period the admin has opened for applications, or null when none is open.
// The price list used by the form is always this year's.
export async function getOpenYear(db: SupabaseClient): Promise<number | null> {
  const { data, error } = await db.from('membership_years').select('year').eq('is_open', true).maybeSingle();
  if (error || !data) return null;
  return data.year as number;
}

export const CLOSED_MESSAGE = 'Membership applications are closed at the moment. Please check back soon.';

export function closedPeriodMessage(draftYear: number, openYear: number | null): string {
  return openYear
    ? `This saved application was for the ${draftYear} membership period, which is now closed. Please start a new application for ${openYear}.`
    : CLOSED_MESSAGE;
}

export function docProblem(file: File, what: string): string | null {
  if (file.size > MAX_POP_BYTES) return `The ${what} must be smaller than 4 MB.`;
  const okType = file.type === 'application/pdf' || file.type.startsWith('image/');
  if (!okType) return `The ${what} must be a PDF or an image.`;
  return null;
}

export function popProblem(file: File): string | null {
  return docProblem(file, 'proof of payment');
}

// Uploads a document to the private bucket under the given folder and returns its storage path.
export async function uploadDoc(
  db: SupabaseClient,
  file: File,
  folder: string
): Promise<{ path: string } | { error: string }> {
  const ext = (file.name.split('.').pop() ?? 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'bin';
  const path = `${folder}/${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage
    .from(MEMBERSHIP_BUCKET)
    .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
  if (error) return { error: `The file could not be uploaded: ${error.message}` };
  return { path };
}

// Uploads a proof of payment to the private bucket and returns its storage path.
export async function uploadPop(
  db: SupabaseClient,
  file: File
): Promise<{ path: string } | { error: string }> {
  return uploadDoc(db, file, 'pop');
}

export async function removePop(db: SupabaseClient, path: string | null | undefined) {
  if (path) await db.storage.from(MEMBERSHIP_BUCKET).remove([path]);
}
