'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { WaiverVersion } from '@/lib/types';
import { formatDateTime } from '@/lib/membershipPricing';

type Msg = { type: 'positive' | 'negative'; text: string } | null;

const toParagraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);

export default function AdminWaiverPage() {
  const [versions, setVersions] = useState<WaiverVersion[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Msg>(null);
  const [open, setOpen] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [notice, setNotice] = useState('');
  const [body, setBody] = useState('');
  const [minor, setMinor] = useState('');

  const active = versions.find((v) => v.is_active) ?? null;

  useEffect(() => {
    load(true);
  }, []);

  async function load(fillEditor: boolean) {
    const { data, error } = await supabase
      .from('membership_waiver_versions')
      .select('id, version, title, notice, paragraphs, minor_text, content_hash, is_active, published_at, published_by')
      .order('version', { ascending: false });
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't load the waiver wording: ${error.message}. Has the waiver migration been run?` });
      setLoading(false);
      return;
    }
    const list = (data ?? []) as WaiverVersion[];
    setVersions(list);
    const cur = list.find((v) => v.is_active);
    if (cur && fillEditor) fillFrom(cur);

    const next: Record<string, number> = {};
    for (const v of list) {
      const { count } = await supabase
        .from('membership_applications')
        .select('id', { count: 'exact', head: true })
        .eq('waiver_version_id', v.id)
        .neq('status', 'draft');
      next[v.id] = count ?? 0;
    }
    setCounts(next);
    setLoading(false);
  }

  function fillFrom(v: WaiverVersion) {
    setTitle(v.title);
    setNotice(v.notice ?? '');
    setBody(v.paragraphs.join('\n\n'));
    setMinor(v.minor_text ?? '');
  }

  const paragraphs = toParagraphs(body);
  const unchanged =
    !!active &&
    title.trim() === active.title &&
    notice.trim() === (active.notice ?? '') &&
    paragraphs.join('\n') === active.paragraphs.join('\n') &&
    minor.trim() === (active.minor_text ?? '');

  async function publish() {
    if (!title.trim() || paragraphs.length === 0) {
      setMessage({ type: 'negative', text: 'Enter a title and the waiver text.' });
      return;
    }
    if (unchanged) {
      setMessage({ type: 'negative', text: 'Nothing has changed from the current wording.' });
      return;
    }
    const next = (active?.version ?? 0) + 1;
    const ok = window.confirm(
      `Publish this as version ${next}?\n\nFrom now on the application form and the downloadable waiver form use this wording. ` +
        `Applicants who already uploaded a signed copy of the old wording but have not submitted must download, sign and upload again. ` +
        `Applications already submitted keep the version they signed. A published version can never be edited.`
    );
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc('publish_waiver_version', {
      p_title: title.trim(),
      p_notice: notice.trim(),
      p_paragraphs: paragraphs,
      p_minor_text: minor.trim(),
    });
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't publish: ${error.message}` });
      return;
    }
    setMessage({ type: 'positive', text: `Version ${next} is now the wording on the form.` });
    load(true);
  }

  if (loading) return <div className="p-8 text-[var(--fiori-text-subtle)]">Loading…</div>;

  return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      <div className="text-xs text-[var(--fiori-text-subtle)] mb-1">
        <Link href="/admin/membership" className="hover:underline">
          Admin / Membership
        </Link>{' '}
        / Waiver wording
      </div>
      <h1 className="text-2xl font-semibold mb-1">Waiver and indemnity wording</h1>
      <p className="text-sm text-[var(--fiori-text-subtle)] mb-6">
        This is the text applicants read, print and sign. Every save publishes a new version. Old versions are kept exactly as they were,
        and each application remembers the version it was signed under. Have your attorney review any change.
      </p>

      {message && (
        <div
          className="mb-4 px-4 py-2 text-sm rounded-sm border"
          style={{
            color: message.type === 'positive' ? 'var(--fiori-positive)' : 'var(--fiori-negative)',
            borderColor: message.type === 'positive' ? 'var(--fiori-positive)' : 'var(--fiori-negative)',
            background: message.type === 'positive' ? '#f1faf4' : '#fdf1f1',
          }}
        >
          {message.text}
        </div>
      )}

      <div className="fiori-panel rounded-sm p-6 mb-6">
        <h2 className="text-sm font-semibold mb-1">
          {active ? `Edit wording (current: version ${active.version})` : 'Enter the wording'}
        </h2>
        <p className="text-xs text-[var(--fiori-text-subtle)] mb-4">
          Leave a blank line between paragraphs. The notice, if you add one, is shown in a bordered box above the wording and printed on
          the form (the Consumer Protection Act expects risk warnings to be drawn to the signer&apos;s attention).
        </p>
        <div className="grid gap-4">
          <div>
            <label className="fiori-label">Title</label>
            <input className="fiori-input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="fiori-label">Important notice (optional)</label>
            <textarea className="fiori-input" rows={3} value={notice} onChange={(e) => setNotice(e.target.value)} />
          </div>
          <div>
            <label className="fiori-label">Waiver wording</label>
            <textarea className="fiori-input" rows={18} value={body} onChange={(e) => setBody(e.target.value)} />
            <div className="text-xs text-[var(--fiori-text-subtle)] mt-1">{paragraphs.length} paragraphs</div>
          </div>
          <div>
            <label className="fiori-label">Parent or guardian wording for minors</label>
            <textarea className="fiori-input" rows={4} value={minor} onChange={(e) => setMinor(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-4">
          <button className="fiori-btn fiori-btn-emphasized" disabled={busy || unchanged} onClick={publish}>
            {busy ? 'Publishing…' : `Publish as version ${(active?.version ?? 0) + 1}`}
          </button>
          {active && (
            <button className="fiori-btn fiori-btn-ghost" disabled={busy || unchanged} onClick={() => fillFrom(active)}>
              Discard changes
            </button>
          )}
        </div>
      </div>

      <div className="fiori-panel rounded-sm p-6">
        <h2 className="text-sm font-semibold mb-4">Published versions</h2>
        <div className="grid gap-3">
          {versions.map((v) => (
            <div key={v.id} className="border rounded-sm p-3" style={{ borderColor: 'var(--fiori-border)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm">
                  <strong>Version {v.version}</strong>
                  {v.is_active && (
                    <span className="ml-2 text-xs" style={{ color: 'var(--fiori-positive)' }}>
                      In use now
                    </span>
                  )}
                  <div className="text-xs text-[var(--fiori-text-subtle)]">
                    Published {formatDateTime(v.published_at)}
                    {v.published_by ? ` by ${v.published_by}` : ''}. Fingerprint {v.content_hash.slice(0, 16)}…{' '}
                    {counts[v.id] ?? 0} submitted application{(counts[v.id] ?? 0) === 1 ? '' : 's'} signed under it.
                  </div>
                </div>
                <button className="text-xs underline" onClick={() => setOpen(open === v.id ? null : v.id)}>
                  {open === v.id ? 'Hide text' : 'Show text'}
                </button>
              </div>
              {open === v.id && (
                <div className="text-xs mt-3 grid gap-2">
                  <p className="font-semibold">{v.title}</p>
                  {v.notice && <p className="font-semibold">{v.notice}</p>}
                  {v.paragraphs.map((t, i) => (
                    <p key={i}>{t}</p>
                  ))}
                  {v.minor_text && <p className="italic">{v.minor_text}</p>}
                  <div>
                    <button className="text-xs underline" onClick={() => fillFrom(v)}>
                      Copy this version into the editor
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
