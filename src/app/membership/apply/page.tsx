'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { MembershipEarlyBird, MembershipPrice, SignedCopy, WaiverVersion } from '@/lib/types';
import { currentEarlyBird, discountedPrice, earlyBirdAmount, formatDay, formatPct, formatRand } from '@/lib/membershipPricing';
import FileField from '@/components/FileField';
import {
  ApplicationPayload,
  BANK_DETAILS,
  DRAFT_DAYS,
  FREE_ENTRY_NOTE,
  MAX_MEMBERS,
  MAX_POP_BYTES,
  MAX_SIGNED_FILES,
  MemberRowPayload,
  PARTNER_NOTE,
  PARTNER_RELATIONSHIP,
  POPIA_POINTS,
  SECTIONS,
  signersKey,
} from '@/lib/membershipForm';

type Msg = { type: 'positive' | 'negative'; text: string } | null;
type MemberRow = MemberRowPayload & { uid: string };

type FormState = Omit<ApplicationPayload, 'members' | 'website' | 'waiver_version_id'> & { members: MemberRow[] };

const emptyForm: FormState = {
  application_type: 'new',
  surname: '',
  first_name: '',
  id_number: '',
  email: '',
  mobile: '',
  tel_home: '',
  tel_work: '',
  fax: '',
  employer: '',
  occupation: '',
  postal_address: '',
  physical_address: '',
  main_category: '',
  addons: [],
  lounge_key: null,
  members: [],
  sections: [],
  consent_email: false,
  consent_mobile: false,
  consent_newsletter: false,
  waiver_accepted: false,
  waiver_name: '',
  emergency_name: '',
  emergency_phone: '',
  is_minor: false,
  guardian_name: '',
  waiver_form_key: '',
};

let uidCounter = 0;
const newUid = () => `m${Date.now()}-${uidCounter++}`;

const blankMember = (relationship: string): MemberRow => ({
  uid: newUid(),
  relationship,
  name: '',
  id_no: '',
  email: '',
  cell: '',
  waiver_accepted: false,
  waiver_name: '',
});

export default function MembershipApplyPage() {
  const [year, setYear] = useState<number | null>(null);
  const [prices, setPrices] = useState<MembershipPrice[]>([]);
  const [earlyBirds, setEarlyBirds] = useState<MembershipEarlyBird[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [closed, setClosed] = useState(false);

  const [f, setF] = useState<FormState>(emptyForm);
  const [pop, setPop] = useState<File | null>(null);
  const [hasServerPop, setHasServerPop] = useState(false);
  const [website, setWebsite] = useState(''); // honeypot
  const [draftToken, setDraftToken] = useState<string | null>(null);
  const [waiver, setWaiver] = useState<WaiverVersion | null>(null);
  const [signedCopies, setSignedCopies] = useState<SignedCopy[]>([]);
  const [signedVersionId, setSignedVersionId] = useState<string | null>(null);
  const [uploadingSigned, setUploadingSigned] = useState(false);
  const [downloadingForm, setDownloadingForm] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<Msg>(null);
  const [done, setDone] = useState<{ reference: string; total: number } | null>(null);

  function upd<K extends keyof FormState>(key: K, value: FormState[K]) {
    setF((prev) => ({ ...prev, [key]: value }));
  }

  // ----- Load prices, then restore a saved draft if the link has one -----
  useEffect(() => {
    (async () => {
      // Only the period the admin has opened accepts applications
      const { data: openRow, error: yErr } = await supabase
        .from('membership_years')
        .select('year')
        .eq('is_open', true)
        .maybeSingle();
      if (yErr) {
        setLoadError('Membership prices are not available right now. Please try again later.');
        setLoading(false);
        return;
      }
      if (!openRow) {
        setClosed(true);
        setLoading(false);
        return;
      }

      const token = new URLSearchParams(window.location.search).get('draft');
      let draftYear: number | null = null;
      let draftPayload: Partial<ApplicationPayload> | null = null;
      let draftHasPop = false;
      try {
        const wr = await fetch('/api/membership/waiver');
        const wj = await wr.json();
        if (wr.ok && wj.waiver) setWaiver(wj.waiver as WaiverVersion);
      } catch {
        /* the wording panel shows a message if this fails */
      }
      if (token) {
        try {
          const res = await fetch(`/api/membership/draft?token=${encodeURIComponent(token)}`);
          const json = await res.json();
          if (res.ok && json.payload) {
            draftPayload = json.payload as Partial<ApplicationPayload>;
            draftHasPop = !!json.hasPop;
            setSignedCopies(Array.isArray(json.signedCopies) ? json.signedCopies : []);
            setSignedVersionId(json.waiverVersionId ?? null);
            draftYear = typeof json.year === 'number' ? json.year : null;
            setDraftToken(token);
          } else {
            setMessage({ type: 'negative', text: json.error ?? 'This saved application could not be opened.' });
          }
        } catch {
          setMessage({ type: 'negative', text: 'This saved application could not be opened.' });
        }
      }

      const y = openRow.year as number;
      // A saved draft keeps the year it was started in, so its prices match what the server charges
      const useYear = draftYear ?? y;

      const { data, error } = await supabase
        .from('membership_prices')
        .select('*')
        .eq('year', useYear)
        .eq('active', true)
        .order('sort_order', { ascending: true });
      if (error || !data) {
        setLoadError('Membership prices are not available right now. Please try again later.');
      } else {
        setYear(useYear);
        setPrices(data as MembershipPrice[]);
        const { data: eb } = await supabase
          .from('membership_early_bird')
          .select('*')
          .eq('year', useYear)
          .eq('active', true);
        setEarlyBirds((eb ?? []) as MembershipEarlyBird[]);
        if (draftPayload) {
          const dp = draftPayload;
          setF({
            ...emptyForm,
            ...dp,
            addons: [
              ...(dp.addons ?? []),
              ...((dp as { replacement_book?: boolean }).replacement_book ? ['replacement_book'] : []),
            ],
            members: (dp.members ?? []).map((m) => ({ ...m, uid: newUid() })),
          } as FormState);
          setHasServerPop(draftHasPop);
          setMessage({
            type: 'positive',
            text: 'Welcome back. Your saved application is loaded. Check it, attach your proof of payment, and submit.',
          });
        }
      }
      setLoading(false);
    })();
  }, []);

  const byKey = useMemo(() => new Map(prices.map((p) => [p.category_key, p])), [prices]);
  const mainChoices = useMemo(() => prices.filter((p) => p.kind === 'main'), [prices]);
  const addOns = useMemo(() => prices.filter((p) => p.kind === 'add_on'), [prices]);
  const householdChoices = useMemo(() => prices.filter((p) => p.kind === 'household'), [prices]);
  const loungePrices = useMemo(() => prices.filter((p) => p.kind === 'lounge'), [prices]);

  // Early bird: taken off the main membership category, decided by today's date
  const earlyBird = useMemo(
    () => currentEarlyBird(earlyBirds.map((w) => ({ ...w, discount_pct: Number(w.discount_pct) }))),
    [earlyBirds]
  );

  const mainRow = byKey.get(f.main_category);
  const hasPartnerCategory = !!mainRow?.includes_partner;
  // Early bird applies to every price: main category, extras, partner and junior members, and lounge
  const priceTag = (price: number) =>
    earlyBird ? (
      <>
        <s className="text-[var(--fiori-text-subtle)]">{formatRand(price)}</s>{' '}
        <strong style={{ color: 'var(--fiori-positive)' }}>{formatRand(discountedPrice(price, earlyBird.discount_pct))}</strong>
      </>
    ) : (
      formatRand(price)
    );

  function relCost(rel: string): number | null {
    if (rel === PARTNER_RELATIONSHIP) return null; // included in the main category
    const row = byKey.get(rel);
    return row ? Number(row.price) : 0;
  }

  const lines = useMemo(() => {
    const out: { label: string; amount: number }[] = [];
    if (mainRow) out.push({ label: `Main member: ${mainRow.label}`, amount: Number(mainRow.price) });
    for (const key of f.addons) {
      const extra = byKey.get(key);
      if (extra) out.push({ label: extra.label, amount: Number(extra.price) });
    }
    for (const m of f.members) {
      const cost = relCost(m.relationship);
      if (cost !== null && cost > 0) {
        const name = byKey.get(m.relationship)?.label ?? '';
        out.push({ label: `${name}${m.name.trim() ? `: ${m.name.trim()}` : ''}`, amount: cost });
      }
    }
    const lounge = loungePrices.find((p) => p.category_key === f.lounge_key);
    if (lounge) out.push({ label: lounge.label, amount: Number(lounge.price) });
    if (earlyBird) {
      const off = Math.round(out.reduce((sum, l) => sum + earlyBirdAmount(l.amount, earlyBird.discount_pct), 0) * 100) / 100;
      if (off > 0) out.push({ label: `${earlyBird.label} discount (${formatPct(earlyBird.discount_pct)} off all prices)`, amount: -off });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byKey, mainRow, earlyBird, f.addons, f.members, f.lounge_key, loungePrices]);

  const total = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;

  // ----- Members table -----
  function addMember() {
    if (f.members.length >= MAX_MEMBERS) {
      setMessage({ type: 'negative', text: `You can add up to ${MAX_MEMBERS} members.` });
      return;
    }
    const partnerAllowed = hasPartnerCategory && !f.members.some((m) => m.relationship === PARTNER_RELATIONSHIP);
    const first = partnerAllowed ? PARTNER_RELATIONSHIP : householdChoices[0]?.category_key;
    if (!first) {
      setMessage({
        type: 'negative',
        text: 'There is nothing more to add. A partner can only be added with a category that includes one.',
      });
      return;
    }
    upd('members', [...f.members, blankMember(first)]);
  }

  function updateMember(uid: string, patch: Partial<MemberRowPayload>) {
    upd(
      'members',
      f.members.map((m) => (m.uid === uid ? { ...m, ...patch } : m))
    );
  }

  function removeMember(uid: string) {
    upd(
      'members',
      f.members.filter((m) => m.uid !== uid)
    );
  }

  function toggleSection(s: string) {
    upd('sections', f.sections.includes(s) ? f.sections.filter((x) => x !== s) : [...f.sections, s]);
  }

  // ----- Validation, save and submit -----
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim());

  const currentKey = signersKey(f);
  const signedOk =
    !!waiver && signedCopies.length > 0 && signedVersionId === waiver.id && f.waiver_form_key === currentKey;

  function validate(): string | null {
    if (!f.surname.trim()) return 'Enter your surname.';
    if (!f.first_name.trim()) return 'Enter your name.';
    if (!f.id_number.trim()) return 'Enter your ID number.';
    if (!emailOk) return 'Enter a valid email address.';
    if (!f.mobile.trim()) return 'Enter your mobile number.';
    if (!f.postal_address.trim()) return 'Enter your postal address.';
    if (!f.main_category) return 'Choose your membership category.';

    const partners = f.members.filter((m) => m.relationship === PARTNER_RELATIONSHIP).length;
    if (partners > 1) return 'Only one partner can be added.';
    if (partners === 1 && !hasPartnerCategory) {
      return 'To add a partner, choose a membership category that includes a partner.';
    }
    if (partners === 0 && hasPartnerCategory) return 'Add your partner in the partner and junior members table.';
    for (const [i, m] of f.members.entries()) {
      const who = m.name.trim() || `Member ${i + 1}`;
      if (!m.name.trim()) return `Member ${i + 1}: enter a name and surname.`;
      if (!m.id_no.trim()) return `${who}: enter an ID number.`;
      if (!m.waiver_accepted) return `${who}: accept the waiver and indemnity.`;
      if (!m.waiver_name.trim()) return `${who}: type a full name to sign the waiver.`;
    }

    if (!f.emergency_name.trim() || !f.emergency_phone.trim()) return 'Enter an emergency contact name and number.';
    if (f.is_minor && !f.guardian_name.trim()) return 'Enter the parent or guardian name.';
    if (!f.waiver_accepted) return 'Accept the waiver and indemnity to continue.';
    if (!f.waiver_name.trim()) return 'Type your full name to sign the waiver.';
    if (!waiver) return 'The waiver wording could not be loaded. Please refresh the page.';
    if (signedCopies.length > 0 && signedVersionId !== waiver.id) {
      return 'The waiver wording was updated. Download the new waiver form, sign it, and upload it again.';
    }
    if (signedCopies.length === 0) return 'Download the waiver form, sign it, and upload the signed copy.';
    if (f.waiver_form_key !== currentKey) {
      return 'The people on your application changed after the signed form was uploaded. Download the waiver form again, have everyone sign it, and upload the new copy.';
    }
    if (!pop && !hasServerPop) return 'Attach your proof of payment to submit. You can save and come back later.';
    if (pop && pop.size > MAX_POP_BYTES) return 'The proof of payment must be smaller than 4 MB.';
    return null;
  }

  function buildPayload(): ApplicationPayload {
    return {
      ...f,
      members: f.members.map((m) => {
        const { uid, ...rest } = m;
        void uid;
        return rest;
      }),
      waiver_version_id: waiver?.id ?? null,
      website,
    };
  }

  // ----- Signed waiver form -----
  function signerList() {
    const mainName = `${f.first_name} ${f.surname}`.trim();
    return [
      { name: mainName, id_no: f.id_number, label: 'Main member', minor: f.is_minor, guardian_name: f.is_minor ? f.guardian_name : '' },
      ...f.members.map((m) => {
        const row = byKey.get(m.relationship);
        const isPartner = m.relationship === PARTNER_RELATIONSHIP;
        return {
          name: m.name,
          id_no: m.id_no,
          label: isPartner ? 'Partner' : row?.label ?? 'Member',
          minor: !isPartner && !!row?.is_minor,
          guardian_name: mainName,
        };
      }),
    ];
  }

  async function downloadWaiverForm() {
    if (!f.first_name.trim() || !f.surname.trim()) {
      setMessage({ type: 'negative', text: 'Enter your name and surname first, so they are printed on the form.' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setDownloadingForm(true);
    setMessage(null);
    try {
      const res = await fetch('/api/membership/waiver-form', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waiver_version_id: waiver?.id ?? null, year, signers: signerList() }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setMessage({ type: 'negative', text: j.error ?? 'The waiver form could not be made.' });
      } else {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `WPMC-waiver-${f.surname.trim().replace(/[^A-Za-z0-9]+/g, '-') || 'form'}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
    } catch (err) {
      setMessage({ type: 'negative', text: err instanceof Error ? err.message : 'Unknown error.' });
    }
    setDownloadingForm(false);
  }

  async function uploadSigned(files: FileList | null) {
    if (!files || files.length === 0 || !waiver) return;
    if (!emailOk) {
      setMessage({ type: 'negative', text: 'Enter a valid email address first. Your application is saved when you upload, and we send the link there.' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const list = Array.from(files);
    const already = signedVersionId === waiver.id ? signedCopies.length : 0;
    if (already + list.length > MAX_SIGNED_FILES) {
      setMessage({ type: 'negative', text: `You can upload up to ${MAX_SIGNED_FILES} files.` });
      return;
    }
    for (const file of list) {
      if (file.size > MAX_POP_BYTES) {
        setMessage({ type: 'negative', text: `${file.name} is larger than 4 MB. Scan at a lower resolution or send each page as its own file.` });
        return;
      }
    }
    setUploadingSigned(true);
    setMessage(null);
    try {
      // 1. Save the application (also records who is on it right now), so the upload has somewhere to live
      const key = signersKey(f);
      const sfd = new FormData();
      sfd.append('payload', JSON.stringify({ ...buildPayload(), waiver_form_key: key }));
      if (draftToken) sfd.append('token', draftToken);
      const sres = await fetch('/api/membership/draft', { method: 'POST', body: sfd });
      const sjson = await sres.json();
      if (!sres.ok) throw new Error(sjson.error ?? 'Your application could not be saved.');
      const token = sjson.token as string;
      setDraftToken(token);
      window.history.replaceState(null, '', `/membership/apply?draft=${token}`);

      // 2. Upload each file in its own request
      for (const file of list) {
        const ufd = new FormData();
        ufd.append('token', token);
        ufd.append('waiver_version_id', waiver.id);
        ufd.append('file', file);
        const ures = await fetch('/api/membership/signed-copy', { method: 'POST', body: ufd });
        const ujson = await ures.json();
        if (!ures.ok) throw new Error(ujson.error ?? 'The file could not be uploaded.');
        setSignedCopies(ujson.signedCopies as SignedCopy[]);
        setSignedVersionId(ujson.waiverVersionId as string);
      }
      upd('waiver_form_key', key);
    } catch (err) {
      setMessage({ type: 'negative', text: err instanceof Error ? err.message : 'Unknown error.' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setUploadingSigned(false);
  }

  async function removeSigned(path: string) {
    if (!draftToken) return;
    setUploadingSigned(true);
    try {
      const fd = new FormData();
      fd.append('token', draftToken);
      fd.append('remove', path);
      const res = await fetch('/api/membership/signed-copy', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'The file could not be removed.');
      setSignedCopies(json.signedCopies as SignedCopy[]);
    } catch (err) {
      setMessage({ type: 'negative', text: err instanceof Error ? err.message : 'Unknown error.' });
    }
    setUploadingSigned(false);
  }

  async function handleSave() {
    if (!emailOk) {
      setMessage({ type: 'negative', text: 'Enter a valid email address first. We send the link there.' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (pop && pop.size > MAX_POP_BYTES) {
      setMessage({ type: 'negative', text: 'The proof of payment must be smaller than 4 MB.' });
      return;
    }
    setSaving(true);
    setMessage(null);

    const fd = new FormData();
    fd.append('payload', JSON.stringify(buildPayload()));
    if (draftToken) fd.append('token', draftToken);
    if (pop) fd.append('pop', pop);

    try {
      const res = await fetch('/api/membership/draft', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) {
        setMessage({ type: 'negative', text: json.error ?? 'Your application could not be saved.' });
      } else {
        setDraftToken(json.token);
        if (json.popSaved) {
          setHasServerPop(true);
          setPop(null);
        }
        window.history.replaceState(null, '', `/membership/apply?draft=${json.token}`);
        setMessage({
          type: 'positive',
          text: json.emailed
            ? `Saved. We emailed a private link to ${f.email.trim()}. It works for ${DRAFT_DAYS} days. Use it to come back, attach your proof of payment, and submit.`
            : 'Saved. The link we emailed you earlier still works.',
        });
      }
    } catch (err) {
      setMessage({ type: 'negative', text: err instanceof Error ? err.message : 'Unknown error.' });
    }
    setSaving(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSubmit() {
    const problem = validate();
    if (problem) {
      setMessage({ type: 'negative', text: problem });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setSubmitting(true);
    setMessage(null);

    const fd = new FormData();
    fd.append('payload', JSON.stringify(buildPayload()));
    if (draftToken) fd.append('token', draftToken);
    if (pop) fd.append('pop', pop);

    try {
      const res = await fetch('/api/membership/apply', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) {
        setMessage({ type: 'negative', text: json.error ?? 'Your application could not be submitted.' });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        window.history.replaceState(null, '', '/membership/apply');
        setDone({ reference: json.reference, total: json.total });
        window.scrollTo({ top: 0 });
      }
    } catch (err) {
      setMessage({ type: 'negative', text: err instanceof Error ? err.message : 'Unknown error.' });
    }
    setSubmitting(false);
  }

  const shell = <div className="fiori-shell">Western Province Motor Club: Membership</div>;

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col">
        {shell}
        <div className="p-8 text-[var(--fiori-text-subtle)]">Loading…</div>
      </div>
    );
  }

  if (closed) {
    return (
      <div className="min-h-screen flex flex-col">
        {shell}
        <div className="flex-1 flex items-center justify-center px-6 py-10">
          <div className="fiori-panel w-full max-w-lg rounded-sm p-8">
            <h1 className="text-xl font-semibold mb-2">Membership applications are closed</h1>
            <p className="text-sm text-[var(--fiori-text-subtle)] mb-6">
              We are not accepting membership applications at the moment. Please check back soon, or contact the club.
            </p>
            <Link href="/" className="fiori-btn fiori-btn-emphasized inline-flex items-center">
              Back to home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col">
        {shell}
        <div className="p-8" style={{ color: 'var(--fiori-negative)' }}>
          {loadError}
        </div>
      </div>
    );
  }

  if (done) {
    return (
      <div className="min-h-screen flex flex-col">
        {shell}
        <div className="flex-1 flex items-center justify-center px-6 py-10">
          <div className="fiori-panel w-full max-w-lg rounded-sm p-8">
            <h1 className="text-xl font-semibold mb-2">Application received</h1>
            <p className="text-sm mb-4">
              Thank you, {f.first_name}. Your reference is <strong>{done.reference}</strong>. We have sent a
              confirmation to {f.email.trim()}.
            </p>
            <div className="rounded-sm border p-4 mb-4" style={{ borderColor: 'var(--fiori-border)' }}>
              <div className="text-xs text-[var(--fiori-text-subtle)]">Total due</div>
              <div className="text-2xl font-semibold">{formatRand(done.total)}</div>
            </div>
            <p className="text-sm mb-4">We have your proof of payment and will check it shortly.</p>
            <p className="text-sm text-[var(--fiori-text-subtle)] mb-6">
              Once your payment is confirmed and your membership is approved, we will email you your membership number.
            </p>
            <Link href="/" className="fiori-btn fiori-btn-emphasized inline-flex items-center">
              Back to home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const field = (
    label: string,
    value: string,
    set: (v: string) => void,
    opts?: { required?: boolean; type?: string }
  ) => (
    <div>
      <label className="fiori-label">
        {label}
        {opts?.required && ' *'}
      </label>
      <input className="fiori-input" type={opts?.type ?? 'text'} value={value} onChange={(e) => set(e.target.value)} />
    </div>
  );

  const busy = submitting || saving;

  return (
    <div className="min-h-screen flex flex-col">
      {shell}

      <div className="max-w-3xl w-full mx-auto px-6 py-8">
        <Link href="/" className="text-xs text-[var(--fiori-action)] hover:underline">
          Back to home
        </Link>
        <h1 className="text-2xl font-semibold mt-2 mb-1">Membership application {year}</h1>
        <p className="text-sm text-[var(--fiori-text-subtle)] mb-6">
          January to December {year}. Fields marked * are required. You can save your progress at any time and come
          back with the link we email you.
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

        {/* Honeypot, hidden from people */}
        <div style={{ position: 'absolute', left: '-9999px' }} aria-hidden="true">
          <label>
            Website
            <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </label>
        </div>

        <div className="fiori-panel rounded-sm p-6 mb-6">
          <div className="flex gap-6 mb-1">
            {(['new', 'renew'] as const).map((t) => (
              <label key={t} className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="radio" name="type" checked={f.application_type === t} onChange={() => upd('application_type', t)} />
                {t === 'new' ? 'New membership' : 'Renewal'}
              </label>
            ))}
          </div>
          {f.application_type === 'renew' && (
            <p className="text-xs text-[var(--fiori-text-subtle)] mt-2">
              Use the same email address you used before. The club checks your membership against it.
            </p>
          )}
        </div>

        <div className="fiori-panel rounded-sm p-6 mb-6">
          <h2 className="text-sm font-semibold mb-4">Main member information</h2>
          <div className="grid grid-cols-2 gap-4">
            {field('Surname', f.surname, (v) => upd('surname', v), { required: true })}
            {field('Name', f.first_name, (v) => upd('first_name', v), { required: true })}
            {field('ID number', f.id_number, (v) => upd('id_number', v), { required: true })}
            {field('Email', f.email, (v) => upd('email', v), { required: true, type: 'email' })}
            {field('Mobile no.', f.mobile, (v) => upd('mobile', v), { required: true })}
            {field('Tel (home)', f.tel_home, (v) => upd('tel_home', v))}
            {field('Tel (work)', f.tel_work, (v) => upd('tel_work', v))}
            {field('Fax', f.fax, (v) => upd('fax', v))}
            {field('Employer', f.employer, (v) => upd('employer', v))}
            {field('Occupation', f.occupation, (v) => upd('occupation', v))}
            <div>
              <label className="fiori-label">Postal address *</label>
              <textarea className="fiori-input" rows={3} value={f.postal_address} onChange={(e) => upd('postal_address', e.target.value)} />
            </div>
            <div>
              <label className="fiori-label">Physical address</label>
              <textarea className="fiori-input" rows={3} value={f.physical_address} onChange={(e) => upd('physical_address', e.target.value)} />
            </div>
          </div>
        </div>

        <div className="fiori-panel rounded-sm p-6 mb-6">
          <h2 className="text-sm font-semibold mb-1">Membership category *</h2>
          <p className="text-xs text-[var(--fiori-text-subtle)] mb-4">
            Choose the category for the main member. Adding a partner? Choose a category that includes a partner, and
            add the partner and any children in the table further down.
          </p>
          {earlyBird && (
            <div
              className="mb-3 px-3 py-2 text-sm rounded-sm border"
              style={{ borderColor: 'var(--fiori-positive)', background: '#f1faf4', color: 'var(--fiori-positive)' }}
            >
              <strong>{earlyBird.label}:</strong> {formatPct(earlyBird.discount_pct)} off all prices (membership, partner and
              junior members, extras and lounge) when you submit by {formatDay(earlyBird.end_date)}.
            </div>
          )}
          <div className="border rounded-sm" style={{ borderColor: 'var(--fiori-border)' }}>
            {mainChoices.map((p, i) => (
              <label
                key={p.id}
                className="flex items-center gap-3 px-3 py-2 cursor-pointer"
                style={{ borderTop: i === 0 ? 'none' : '1px solid var(--fiori-border)' }}
              >
                <input
                  type="radio"
                  name="main_category"
                  checked={f.main_category === p.category_key}
                  onChange={() => upd('main_category', p.category_key)}
                />
                <span className="flex-1 text-sm">
                  {p.label}
                  {p.note && <span className="block text-xs text-[var(--fiori-text-subtle)]">{p.note}</span>}
                </span>
                <span className="text-sm whitespace-nowrap text-right">{priceTag(Number(p.price))}</span>
              </label>
            ))}
          </div>
          {addOns.length > 0 && (
            <div className="mt-3 grid gap-2">
              {addOns.map((a) => (
                <label key={a.id} className="flex items-center gap-3 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={f.addons.includes(a.category_key)}
                    onChange={() =>
                      upd(
                        'addons',
                        f.addons.includes(a.category_key)
                          ? f.addons.filter((k) => k !== a.category_key)
                          : [...f.addons, a.category_key]
                      )
                    }
                  />
                  <span className="flex-1">{a.label} (optional)</span>
                  <span className="whitespace-nowrap">{priceTag(Number(a.price))}</span>
                </label>
              ))}
            </div>
          )}
          <p className="text-xs text-[var(--fiori-text-subtle)] mt-3">{PARTNER_NOTE}</p>
          <p className="text-xs text-[var(--fiori-text-subtle)] mt-2">{FREE_ENTRY_NOTE}</p>
        </div>

        {loungePrices.length > 0 && (
          <div className="fiori-panel rounded-sm p-6 mb-6">
            <h2 className="text-sm font-semibold mb-1">Additional: Pheiffer Lounge access</h2>
            <p className="text-xs text-[var(--fiori-text-subtle)] mb-4">Optional. This is charged on top of the membership fee.{loungePrices[0]?.note ? ` ${loungePrices[0].note}.` : ''}</p>
            <div className="border rounded-sm" style={{ borderColor: 'var(--fiori-border)' }}>
              <label className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer">
                <input type="radio" name="lounge" checked={f.lounge_key === null} onChange={() => upd('lounge_key', null)} />
                <span className="flex-1">No lounge access</span>
              </label>
              {loungePrices.map((p) => (
                <label
                  key={p.id}
                  className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer"
                  style={{ borderTop: '1px solid var(--fiori-border)' }}
                >
                  <input type="radio" name="lounge" checked={f.lounge_key === p.category_key} onChange={() => upd('lounge_key', p.category_key)} />
                  <span className="flex-1">{p.label}</span>
                  <span className="whitespace-nowrap">{priceTag(Number(p.price))}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="fiori-panel rounded-sm p-6 mb-6">
          <h2 className="text-sm font-semibold mb-1">Partner and junior members</h2>
          <p className="text-xs text-[var(--fiori-text-subtle)] mb-4">
            Add each person who is joining with you. Each person accepts the same waiver and indemnity (the full text is further down this page). For
            anyone under 18, the parent or guardian types their own full name.
          </p>

          {f.members.length === 0 && (
            <p className="text-sm text-[var(--fiori-text-subtle)] mb-4">
              {hasPartnerCategory
                ? 'Your category includes a partner. Add your partner below.'
                : 'No one added yet. Use the button below to add a partner, student or child.'}
            </p>
          )}

          <div className="grid gap-4 mb-4">
            {f.members.map((m, i) => {
              const hh = byKey.get(m.relationship);
              const isMinor = !!hh?.is_minor;
              const cost = relCost(m.relationship);
              const partnerTaken = f.members.some((x) => x.uid !== m.uid && x.relationship === 'partner');
              return (
                <div
                  key={m.uid}
                  className="rounded-sm border p-4 grid gap-3"
                  style={{ borderColor: 'var(--fiori-border)', background: '#fff' }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-xs font-semibold">Member {i + 1}</div>
                    <button
                      type="button"
                      className="fiori-btn fiori-btn-ghost"
                      style={{ color: 'var(--fiori-negative)' }}
                      onClick={() => removeMember(m.uid)}
                    >
                      Remove
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="fiori-label">Relationship *</label>
                      <select
                        className="fiori-input"
                        value={m.relationship}
                        onChange={(e) => updateMember(m.uid, { relationship: e.target.value })}
                      >
                        <option value={PARTNER_RELATIONSHIP} disabled={!hasPartnerCategory || partnerTaken}>
                          Partner (included in your category)
                        </option>
                        {householdChoices.map((r) => (
                          <option key={r.id} value={r.category_key}>
                            {r.label} (
                            {earlyBird
                              ? `${formatRand(Number(r.price))}, now ${formatRand(discountedPrice(Number(r.price), earlyBird.discount_pct))}`
                              : formatRand(Number(r.price))}
                            )
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="fiori-label">Cost</label>
                      <div className="fiori-input" style={{ background: 'var(--fiori-bg)' }}>
                        {cost === null ? 'Included' : priceTag(cost)}
                      </div>
                    </div>
                    <div>
                      <label className="fiori-label">Name and surname *</label>
                      <input className="fiori-input" value={m.name} onChange={(e) => updateMember(m.uid, { name: e.target.value })} />
                    </div>
                    <div>
                      <label className="fiori-label">ID no. *</label>
                      <input className="fiori-input" value={m.id_no} onChange={(e) => updateMember(m.uid, { id_no: e.target.value })} />
                    </div>
                    <div>
                      <label className="fiori-label">Email</label>
                      <input className="fiori-input" value={m.email} onChange={(e) => updateMember(m.uid, { email: e.target.value })} />
                    </div>
                    <div>
                      <label className="fiori-label">Cellphone no.</label>
                      <input className="fiori-input" value={m.cell} onChange={(e) => updateMember(m.uid, { cell: e.target.value })} />
                    </div>
                  </div>

                  <div className="border-t pt-3" style={{ borderColor: 'var(--fiori-border)' }}>
                    <label className="flex items-start gap-2 text-sm cursor-pointer mb-3">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={m.waiver_accepted}
                        onChange={(e) => updateMember(m.uid, { waiver_accepted: e.target.checked })}
                      />
                      <span>
                        {isMinor
                          ? 'I am the parent, guardian or curator. I have read the waiver and indemnity and accept it on behalf of this person.'
                          : 'I have read the waiver and indemnity and accept it.'}
                      </span>
                    </label>
                    <div className="max-w-sm">
                      <label className="fiori-label">
                        {isMinor ? 'Parent or guardian full name to sign *' : 'Type full name to sign *'}
                      </label>
                      <input
                        className="fiori-input"
                        value={m.waiver_name}
                        onChange={(e) => updateMember(m.uid, { waiver_name: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-3">
            <button type="button" className="fiori-btn fiori-btn-ghost" onClick={addMember}>
              + Add member
            </button>
            <span className="text-xs text-[var(--fiori-text-subtle)]">
              {f.members.length} added (up to {MAX_MEMBERS})
            </span>
          </div>
        </div>

        <div className="fiori-panel rounded-sm p-6 mb-6">
          <h2 className="text-sm font-semibold mb-4">Sections you are interested in</h2>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2">
            {SECTIONS.map((s) => (
              <label key={s} className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={f.sections.includes(s)} onChange={() => toggleSection(s)} />
                {s}
              </label>
            ))}
          </div>
        </div>

        <div className="fiori-panel rounded-sm p-6 mb-6">
          <h2 className="text-sm font-semibold mb-3">Protection of Personal Information Act (POPIA)</h2>
          <ul className="text-xs text-[var(--fiori-text-subtle)] mb-4 list-disc pl-5 grid gap-1">
            {POPIA_POINTS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p className="text-sm mb-2">I authorise the WPMC to use the method(s) below for electronic communication:</p>
          <div className="grid gap-2">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={f.consent_email} onChange={(e) => upd('consent_email', e.target.checked)} />
              Email address
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={f.consent_mobile} onChange={(e) => upd('consent_mobile', e.target.checked)} />
              Mobile number (SMS)
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={f.consent_newsletter} onChange={(e) => upd('consent_newsletter', e.target.checked)} />
              I consent to receive the WPMC newsletter
            </label>
          </div>
        </div>

        <div className="fiori-panel rounded-sm p-6 mb-6">
          <h2 className="text-sm font-semibold mb-3">{waiver?.title ?? 'Waiver and indemnity'}</h2>
          {!waiver && (
            <p className="text-sm mb-4" style={{ color: 'var(--fiori-negative)' }}>
              The waiver wording could not be loaded. Please refresh the page.
            </p>
          )}
          {waiver?.notice.trim() && (
            <p className="text-sm font-semibold rounded-sm border-2 p-3 mb-3" style={{ borderColor: 'var(--fiori-text)' }}>
              {waiver.notice}
            </p>
          )}
          <div
            className="text-xs rounded-sm border p-3 mb-4 grid gap-2"
            style={{ borderColor: 'var(--fiori-border)', maxHeight: 220, overflowY: 'auto', background: '#fff' }}
            tabIndex={0}
          >
            {(waiver?.paragraphs ?? []).map((t, i) => (
              <p key={i}>{t}</p>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-4 mb-4">
            {field('Emergency contact name', f.emergency_name, (v) => upd('emergency_name', v), { required: true })}
            {field('Emergency contact number', f.emergency_phone, (v) => upd('emergency_phone', v), { required: true })}
          </div>

          <label className="flex items-center gap-2 text-sm cursor-pointer mb-2">
            <input type="checkbox" checked={f.is_minor} onChange={(e) => upd('is_minor', e.target.checked)} />
            This application is for a minor (under 18 and never married)
          </label>
          {f.is_minor && (
            <div className="mb-4">
              <p className="text-xs text-[var(--fiori-text-subtle)] mb-2">{waiver?.minor_text}</p>
              {field('Parent, guardian or curator full name', f.guardian_name, (v) => upd('guardian_name', v), { required: true })}
            </div>
          )}

          <label className="flex items-start gap-2 text-sm cursor-pointer mb-4 mt-2">
            <input type="checkbox" className="mt-1" checked={f.waiver_accepted} onChange={(e) => upd('waiver_accepted', e.target.checked)} />
            <span>
              I have read the waiver and indemnity above, understand it and accept it.
              {f.is_minor && ' I do so as parent, guardian or curator, and on behalf of the minor.'}
            </span>
          </label>
          <div className="max-w-sm">{field('Type your full name to sign', f.waiver_name, (v) => upd('waiver_name', v), { required: true })}</div>
          <p className="text-xs text-[var(--fiori-text-subtle)] mt-2">
            The date and time you submit this form are recorded as your signature date.
          </p>

          <div className="mt-6 pt-4 border-t" style={{ borderColor: 'var(--fiori-border)' }}>
            <h3 className="text-sm font-semibold mb-1">Signed waiver form *</h3>
            <p className="text-xs text-[var(--fiori-text-subtle)] mb-3">
              Download the waiver form, print it, and have every person listed on it sign by hand (a parent or guardian signs for anyone
              under 18). Then scan or photograph every page and upload it here. If you change who is on the application, download the form
              again.
            </p>
            <button className="fiori-btn fiori-btn-ghost mb-4" onClick={downloadWaiverForm} disabled={downloadingForm || !waiver}>
              {downloadingForm ? 'Making the form…' : 'Download waiver form (PDF)'}
            </button>

            {waiver && signedCopies.length > 0 && signedVersionId !== waiver.id && (
              <p className="text-sm mb-3" style={{ color: 'var(--fiori-negative)' }}>
                The waiver wording was updated after you uploaded your signed copy. Download the new form, sign it, and upload it again.
              </p>
            )}
            {signedCopies.length > 0 && (
              <ul className="text-sm mb-3 grid gap-1">
                {signedCopies.map((c) => (
                  <li key={c.path} className="flex items-center gap-3">
                    <span>{c.name}</span>
                    <button className="text-xs underline" onClick={() => removeSigned(c.path)} disabled={uploadingSigned}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {signedOk && (
              <p className="text-sm mb-3" style={{ color: 'var(--fiori-positive)' }}>
                Your signed waiver form is uploaded.
              </p>
            )}
            {signedCopies.length > 0 && signedVersionId === waiver?.id && f.waiver_form_key !== currentKey && (
              <p className="text-sm mb-3" style={{ color: 'var(--fiori-negative)' }}>
                The people on your application changed after you uploaded. Download the form again, have everyone sign it, and upload the new copy.
              </p>
            )}
            <label className="fiori-btn fiori-btn-ghost inline-flex items-center cursor-pointer">
              {uploadingSigned ? 'Uploading…' : signedCopies.length > 0 ? 'Add or replace pages' : 'Upload signed copy'}
              <input
                type="file"
                multiple
                accept="application/pdf,image/*"
                className="hidden"
                disabled={uploadingSigned || !waiver}
                onChange={(e) => {
                  void uploadSigned(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
            <p className="text-xs text-[var(--fiori-text-subtle)] mt-2">
              PDF or photos, up to {MAX_SIGNED_FILES} files of 4 MB each. Uploading saves your application and emails you a link to it.
            </p>
            {!signedOk && (
              <p className="text-xs mt-2" style={{ color: 'var(--fiori-negative)' }}>
                A signed waiver form is required to submit.
              </p>
            )}
          </div>
        </div>

        <div className="fiori-panel rounded-sm p-6 mb-6">
          <h2 className="text-sm font-semibold mb-3">Payment</h2>
          <div className="rounded-sm p-4 mb-4" style={{ background: 'var(--fiori-bg)', border: '1px solid var(--fiori-border)' }}>
            {lines.length === 0 && <div className="text-sm text-[var(--fiori-text-subtle)]">Choose a category to see the total.</div>}
            {lines.map((l, i) => (
              <div key={i} className="flex justify-between text-sm py-0.5">
                <span>{l.label}</span>
                <span>{l.amount < 0 ? `-${formatRand(-l.amount)}` : formatRand(l.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between font-semibold pt-2 mt-2 border-t" style={{ borderColor: 'var(--fiori-border)' }}>
              <span>Total due</span>
              <span>{formatRand(total)}</span>
            </div>
          </div>
          <p className="text-sm mb-1">Pay by EFT:</p>
          <p className="text-sm text-[var(--fiori-text-subtle)] mb-4">
            {BANK_DETAILS.bank}, {BANK_DETAILS.branchName}. Account no. {BANK_DETAILS.accountNo}. Branch code{' '}
            {BANK_DETAILS.branchCode}.
          </p>

          {hasServerPop && !pop && (
            <p className="text-sm mb-3" style={{ color: 'var(--fiori-positive)' }}>
              Your proof of payment is saved with this application. You can replace it below.
            </p>
          )}
          <FileField
            label={hasServerPop && !pop ? 'Replace proof of payment' : 'Proof of payment * (PDF or image, up to 4 MB)'}
            file={pop}
            onChange={setPop}
          />
          {!hasServerPop && !pop && (
            <p className="text-xs mt-2" style={{ color: 'var(--fiori-negative)' }}>
              A proof of payment is required to submit. Not paid yet? Save your application and come back with the
              link we email you.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-3 items-center">
          <button
            className="fiori-btn fiori-btn-emphasized"
            onClick={handleSubmit}
            disabled={busy || uploadingSigned || (!pop && !hasServerPop) || !signedOk}
          >
            {submitting ? 'Submitting…' : 'Submit application'}
          </button>
          <button className="fiori-btn fiori-btn-ghost" onClick={handleSave} disabled={busy}>
            {saving ? 'Saving…' : 'Save and finish later'}
          </button>
        </div>
        <p className="text-xs text-[var(--fiori-text-subtle)] mt-3">
          Saving sends a private link to your email address so you can come back to attach your proof of payment.
        </p>
      </div>
    </div>
  );
}
