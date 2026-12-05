'use client';

import { ReactNode, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { ApplicationRow, appRef, statusMeta } from '@/lib/membershipApplications';
import { SECTIONS, nameCheck } from '@/lib/membershipForm';
import { formatRand } from '@/lib/membershipPricing';

type Msg = { type: 'positive' | 'negative'; text: string } | null;
type Partner = ApplicationRow['partners'][number];

type Form = {
  application_type: 'new' | 'renew';
  first_name: string;
  surname: string;
  id_number: string;
  email: string;
  mobile: string;
  tel_home: string;
  tel_work: string;
  fax: string;
  employer: string;
  occupation: string;
  postal_address: string;
  physical_address: string;
  emergency_name: string;
  emergency_phone: string;
  guardian_name: string;
  sections: string[];
  consent_email: boolean;
  consent_mobile: boolean;
  consent_newsletter: boolean;
  flagged: boolean;
  admin_notes: string;
  partners: Partner[];
};

function toForm(r: ApplicationRow): Form {
  return {
    application_type: r.application_type,
    first_name: r.first_name ?? '',
    surname: r.surname ?? '',
    id_number: r.id_number ?? '',
    email: r.email ?? '',
    mobile: r.mobile ?? '',
    tel_home: r.tel_home ?? '',
    tel_work: r.tel_work ?? '',
    fax: r.fax ?? '',
    employer: r.employer ?? '',
    occupation: r.occupation ?? '',
    postal_address: r.postal_address ?? '',
    physical_address: r.physical_address ?? '',
    emergency_name: r.emergency_name ?? '',
    emergency_phone: r.emergency_phone ?? '',
    guardian_name: r.guardian_name ?? '',
    sections: r.sections ?? [],
    consent_email: !!r.consent_email,
    consent_mobile: !!r.consent_mobile,
    consent_newsletter: !!r.consent_newsletter,
    flagged: !!r.flagged,
    admin_notes: r.admin_notes ?? '',
    partners: (r.partners ?? []).map((p) => ({ ...p })),
  };
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="fiori-panel rounded-sm p-6 mb-6">
      <h2 className="text-sm font-semibold mb-4">{title}</h2>
      {children}
    </div>
  );
}

export default function AdminMembershipApplicationEditPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();

  const [app, setApp] = useState<ApplicationRow | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<Msg>(null);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from('membership_applications').select('*').eq('id', id).maybeSingle();
      if (error || !data) {
        setMessage({ type: 'negative', text: error ? `Couldn't load the application: ${error.message}` : 'Application not found.' });
      } else {
        setApp(data as ApplicationRow);
        setF(toForm(data as ApplicationRow));
      }
      setLoading(false);
    })();
  }, [id]);

  if (loading) return <p className="text-sm text-[var(--fiori-text-subtle)]">Loading…</p>;
  if (!app || !f) {
    return (
      <div>
        {message && <div className="fiori-message fiori-message-negative mb-4">{message.text}</div>}
        <Link href="/admin/membership/applications" className="text-[var(--fiori-action)] hover:underline text-sm">
          Back to applications
        </Link>
      </div>
    );
  }

  const form = f;
  function upd<K extends keyof Form>(key: K, value: Form[K]) {
    setF((prev) => (prev ? { ...prev, [key]: value } : prev));
  }
  function updPartner(i: number, patch: Partial<Partner>) {
    setF((prev) => (prev ? { ...prev, partners: prev.partners.map((p, j) => (j === i ? { ...p, ...patch } : p)) } : prev));
  }
  function toggleSection(s: string) {
    upd('sections', form.sections.includes(s) ? form.sections.filter((x) => x !== s) : [...form.sections, s]);
  }

  const field = (label: string, key: keyof Form, opts?: { required?: boolean; type?: string }) => (
    <div>
      <label className="fiori-label">
        {label}
        {opts?.required && ' *'}
      </label>
      <input
        className="fiori-input"
        type={opts?.type ?? 'text'}
        value={String(form[key] ?? '')}
        onChange={(e) => upd(key, e.target.value as never)}
      />
    </div>
  );

  const meta = statusMeta[app.status];
  const nameWarn = nameCheck(form.first_name, form.surname);

  async function save() {
    if (!app) return;
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!form.first_name.trim()) return fail('Enter the name.');
    if (!form.surname.trim()) return fail('Enter the surname.');
    if (!emailRe.test(form.email.trim())) return fail('Enter a valid email address.');
    for (const [i, p] of form.partners.entries()) {
      if (!p.name.trim()) return fail(`Member ${i + 1}: enter a name.`);
    }

    setSaving(true);
    setMessage(null);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const who = session?.user.email ?? 'admin';
    const stamp = new Intl.DateTimeFormat('en-ZA', {
      timeZone: 'Africa/Johannesburg',
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(new Date());

    const t = (v: string) => v.trim() || null;
    const notes = [form.admin_notes.trim(), `[Details edited by ${who}, ${stamp}]`].filter(Boolean).join('\n');

    const { error } = await supabase
      .from('membership_applications')
      .update({
        application_type: form.application_type,
        first_name: form.first_name.trim(),
        surname: form.surname.trim(),
        id_number: t(form.id_number),
        email: form.email.trim().toLowerCase(),
        mobile: t(form.mobile),
        tel_home: t(form.tel_home),
        tel_work: t(form.tel_work),
        fax: t(form.fax),
        employer: t(form.employer),
        occupation: t(form.occupation),
        postal_address: t(form.postal_address),
        physical_address: t(form.physical_address),
        emergency_name: t(form.emergency_name),
        emergency_phone: t(form.emergency_phone),
        guardian_name: t(form.guardian_name),
        sections: form.sections,
        consent_email: form.consent_email,
        consent_mobile: form.consent_mobile,
        consent_newsletter: form.consent_newsletter,
        flagged: form.flagged,
        flag_reason: form.flagged ? app.flag_reason : null,
        admin_notes: notes,
        partners: form.partners.map((p) => ({
          ...p,
          name: p.name.trim(),
          id_no: p.id_no.trim(),
          email: p.email.trim(),
          cell: p.cell.trim(),
        })),
      })
      .eq('id', app.id);
    setSaving(false);
    if (error) {
      fail(`Couldn't save the changes: ${error.message}`);
      return;
    }
    router.push(`/admin/membership/applications/${app.id}`);
  }

  function fail(text: string) {
    setMessage({ type: 'negative', text });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <div className="max-w-4xl">
      <div className="text-xs text-[var(--fiori-text-subtle)] mb-2">
        <Link href="/admin/membership/applications" className="hover:underline">
          Applications
        </Link>{' '}
        /{' '}
        <Link href={`/admin/membership/applications/${app.id}`} className="hover:underline">
          {appRef(app.id)}
        </Link>{' '}
        / Edit
      </div>
      <div className="flex items-center justify-between gap-4 mb-1">
        <h1 className="text-2xl font-semibold">Edit application</h1>
        <span className="text-sm whitespace-nowrap">
          <span className="fiori-status-dot" style={{ background: meta.color }} />
          {meta.label}
        </span>
      </div>
      <p className="text-sm text-[var(--fiori-text-subtle)] mb-6">
        Correct the applicant&apos;s details. The membership category, prices ({formatRand(Number(app.total_due))} due), payment, waiver
        signature and member number cannot be changed here.
      </p>

      {message && (
        <div className={`fiori-message fiori-message-${message.type} mb-4`} role="alert">
          {message.text}
        </div>
      )}

      <Panel title="Application">
        <div className="flex gap-6">
          {(['new', 'renew'] as const).map((t) => (
            <label key={t} className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" name="type" checked={form.application_type === t} onChange={() => upd('application_type', t)} />
              {t === 'new' ? 'New membership' : 'Renewal'}
            </label>
          ))}
        </div>
      </Panel>

      <Panel title="Main member information">
        <div className="grid grid-cols-2 gap-4">
          {field('Name (first names only)', 'first_name', { required: true })}
          {field('Surname (family name only)', 'surname', { required: true })}
          {(nameWarn.block || nameWarn.warn) && (
            <div className="col-span-2 text-sm rounded-sm p-3" style={{ background: '#fff8e1', border: '1px solid #e9b949' }}>
              {nameWarn.block ?? nameWarn.warn}
            </div>
          )}
          {field('ID number', 'id_number')}
          {field('Email', 'email', { required: true, type: 'email' })}
          {field('Mobile no.', 'mobile')}
          {field('Tel (home)', 'tel_home')}
          {field('Tel (work)', 'tel_work')}
          {field('Fax', 'fax')}
          {field('Employer', 'employer')}
          {field('Occupation', 'occupation')}
          <div>
            <label className="fiori-label">Postal address</label>
            <textarea className="fiori-input" rows={3} value={form.postal_address} onChange={(e) => upd('postal_address', e.target.value)} />
          </div>
          <div>
            <label className="fiori-label">Physical address</label>
            <textarea className="fiori-input" rows={3} value={form.physical_address} onChange={(e) => upd('physical_address', e.target.value)} />
          </div>
        </div>
        <p className="text-xs text-[var(--fiori-text-subtle)] mt-3">
          Changing the email only changes this application. Renewals are matched to approved members by email.
        </p>
      </Panel>

      <Panel title="Partner and junior members">
        {form.partners.length === 0 ? (
          <p className="text-sm text-[var(--fiori-text-subtle)]">No partner or junior members on this application.</p>
        ) : (
          <div className="grid gap-4">
            {form.partners.map((p, i) => (
              <div key={i} className="grid grid-cols-2 gap-4 pb-4 border-b border-[var(--fiori-border)] last:border-b-0 last:pb-0">
                <div className="col-span-2 text-xs text-[var(--fiori-text-subtle)]">
                  Member {i + 1}: {p.role}
                  {p.minor ? ' (minor)' : ''}
                </div>
                <div>
                  <label className="fiori-label">Name and surname *</label>
                  <input className="fiori-input" value={p.name} onChange={(e) => updPartner(i, { name: e.target.value })} />
                </div>
                <div>
                  <label className="fiori-label">ID no.</label>
                  <input className="fiori-input" value={p.id_no} onChange={(e) => updPartner(i, { id_no: e.target.value })} />
                </div>
                <div>
                  <label className="fiori-label">Email</label>
                  <input className="fiori-input" value={p.email} onChange={(e) => updPartner(i, { email: e.target.value })} />
                </div>
                <div>
                  <label className="fiori-label">Cell</label>
                  <input className="fiori-input" value={p.cell} onChange={(e) => updPartner(i, { cell: e.target.value })} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="Sections of interest">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
          {SECTIONS.map((s) => (
            <label key={s} className="flex items-start gap-2 text-sm cursor-pointer min-w-0">
              <input type="checkbox" className="mt-0.5 shrink-0" checked={form.sections.includes(s)} onChange={() => toggleSection(s)} />
              <span className="min-w-0 break-words">{s}</span>
            </label>
          ))}
        </div>
      </Panel>

      <Panel title="Consent">
        <div className="grid gap-2 text-sm">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.consent_email} onChange={(e) => upd('consent_email', e.target.checked)} />
            May be contacted by email
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.consent_mobile} onChange={(e) => upd('consent_mobile', e.target.checked)} />
            May be contacted by mobile
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.consent_newsletter} onChange={(e) => upd('consent_newsletter', e.target.checked)} />
            Newsletter
          </label>
        </div>
      </Panel>

      <Panel title="Emergency contact and guardian">
        <div className="grid grid-cols-2 gap-4">
          {field('Emergency contact name', 'emergency_name')}
          {field('Emergency contact number', 'emergency_phone')}
          {field('Parent, guardian or curator full name', 'guardian_name')}
        </div>
      </Panel>

      <Panel title="Admin">
        <label className="flex items-center gap-2 text-sm cursor-pointer mb-1">
          <input type="checkbox" checked={form.flagged} onChange={(e) => upd('flagged', e.target.checked)} />
          Flagged for checking
        </label>
        {app.flag_reason && form.flagged && <p className="text-xs text-[var(--fiori-text-subtle)] mb-3">{app.flag_reason}</p>}
        {!form.flagged && app.flagged && (
          <p className="text-xs text-[var(--fiori-text-subtle)] mb-3">The flag and its reason will be cleared when you save.</p>
        )}
        <label className="fiori-label mt-3">Admin notes</label>
        <textarea className="fiori-input" rows={4} value={form.admin_notes} onChange={(e) => upd('admin_notes', e.target.value)} />
        <p className="text-xs text-[var(--fiori-text-subtle)] mt-2">A line recording who edited the details, and when, is added to the notes on save.</p>
      </Panel>

      <div className="flex gap-2 mb-10">
        <button className="fiori-btn fiori-btn-emphasized" disabled={saving} onClick={save}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        <Link href={`/admin/membership/applications/${app.id}`} className="fiori-btn fiori-btn-ghost">
          Cancel
        </Link>
      </div>
    </div>
  );
}
