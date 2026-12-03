// Server-only helpers for the versioned waiver wording.
import { SupabaseClient } from '@supabase/supabase-js';
import { WaiverVersion } from '@/lib/types';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COLUMNS = 'id, version, title, notice, paragraphs, minor_text, content_hash, is_active, published_at, published_by';

// The wording currently published (the one new applications are signed under).
export async function getActiveWaiver(db: SupabaseClient): Promise<WaiverVersion | null> {
  const { data, error } = await db.from('membership_waiver_versions').select(COLUMNS).eq('is_active', true).maybeSingle();
  if (error || !data) return null;
  return data as WaiverVersion;
}

// Any published version, including old ones (applications keep the version they were signed under).
export async function getWaiverById(db: SupabaseClient, id: string): Promise<WaiverVersion | null> {
  if (!UUID_RE.test(id)) return null;
  const { data, error } = await db.from('membership_waiver_versions').select(COLUMNS).eq('id', id).maybeSingle();
  if (error || !data) return null;
  return data as WaiverVersion;
}
