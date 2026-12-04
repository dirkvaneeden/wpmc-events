'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { MembershipEarlyBird, MembershipPrice, MembershipPriceHistory, MembershipReviewDate, MembershipYear } from '@/lib/types';
import {
  RoundingMode,
  MONTH_NAMES,
  formatReviewDates,
  nextReviewAfter,
  roundingLabels,
  reducedPrice,
  reviewDueDate,
  isReviewDue,
  formatRand,
  formatDay,
  discountedPrice,
  formatPct,
  earlyBirdStatus,
  nextEarlyBird,
  formatDate,
  formatDateTime,
  formatMemberNo,
  parseMemberNo,
} from '@/lib/membershipPricing';

type Msg = { type: 'positive' | 'negative'; text: string } | null;

type Kind = MembershipPrice['kind'];

const KIND_GROUPS: { kind: Kind; title: string; hint: string }[] = [
  { kind: 'main', title: 'Membership categories', hint: 'What the main member chooses.' },
  {
    kind: 'household',
    title: 'Partner and junior members',
    hint: 'Options in the partner and junior members table. Cost is per person. A partner is built in and included with any category marked as including a partner.',
  },
  { kind: 'add_on', title: 'Optional extras', hint: 'Tickbox extras, such as the replacement book.' },
  { kind: 'lounge', title: 'Additional: Pheiffer Lounge', hint: 'Optional lounge access, charged on top of the membership.' },
];

const KIND_NAMES: Record<Kind, string> = {
  main: 'Membership category (main member)',
  household: 'Partner and junior members option',
  add_on: 'Optional extra (tickbox)',
  lounge: 'Pheiffer Lounge option',
};

interface CatForm {
  id: string | null;
  label: string;
  note: string;
  kind: Kind;
  includes_partner: boolean;
  is_minor: boolean;
  price: string;
  active: boolean;
  sort_order: string;
}

interface EbForm {
  id: string | null;
  label: string;
  start_date: string;
  end_date: string;
  discount_pct: string;
  active: boolean;
}

const slugify = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'category';

const reasonLabels: Record<MembershipPriceHistory['reason'], string> = {
  created: 'Created',
  manual: 'Manual change',
  proposal_accepted: 'Reduction accepted',
  proposal_rejected: 'Reduction rejected',
  copied: 'Copied from previous year',
};

export default function AdminMembershipPricesPage() {
  const [years, setYears] = useState<MembershipYear[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [prices, setPrices] = useState<MembershipPrice[]>([]);
  const [earlyBirds, setEarlyBirds] = useState<MembershipEarlyBird[]>([]);
  const [reviewDates, setReviewDates] = useState<MembershipReviewDate[]>([]);
  const [rdDraft, setRdDraft] = useState<{ id: number | null; month: number; day: string }[] | null>(null);
  const [catForm, setCatForm] = useState<CatForm | null>(null);
  const [ebForm, setEbForm] = useState<EbForm | null>(null);
  const [history, setHistory] = useState<MembershipPriceHistory[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Msg>(null);

  // reduction proposal controls
  const [pct, setPct] = useState('25');
  const [rounding, setRounding] = useState<RoundingMode>('decimals');

  // inline price edit
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  // copy to next year
  const [showCopy, setShowCopy] = useState(false);
  const [copyYear, setCopyYear] = useState('');
  const [copyPct, setCopyPct] = useState('0');
  const [copyRounding, setCopyRounding] = useState<RoundingMode>('decimals');

  // member numbers
  const [lastNoInput, setLastNoInput] = useState('');

  const yearRow = useMemo(() => years.find((y) => y.year === year) ?? null, [years, year]);

  useEffect(() => {
    loadYears();
    loadReviewDates();
  }, []);

  useEffect(() => {
    if (year !== null) {
      loadPrices(year);
      loadEarlyBirds(year);
      setCatForm(null);
      setEbForm(null);
      if (showHistory) loadHistory(year);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);

  // Pick up the saved settings whenever the selected year (or its row) changes
  useEffect(() => {
    if (yearRow) {
      setPct(String(yearRow.reduction_pct));
      setRounding(yearRow.rounding_mode);
      setLastNoInput(yearRow.last_member_no > 0 ? formatMemberNo(yearRow.year, yearRow.last_member_no) : '');
    }
  }, [yearRow]);

  async function loadYears(selectYear?: number) {
    const { data, error } = await supabase.from('membership_years').select('*').order('year', { ascending: false });
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't load price lists: ${error.message}` });
      setLoading(false);
      return;
    }
    const list = (data ?? []) as MembershipYear[];
    setYears(list);
    if (list.length > 0) {
      const thisYear = new Date().getFullYear();
      setYear(
        selectYear ?? (year && list.some((y) => y.year === year) ? year : (list.find((y) => y.is_open) ?? list.find((y) => y.year === thisYear) ?? list[0]).year)
      );
    }
    setLoading(false);
  }

  async function loadPrices(y: number) {
    const { data, error } = await supabase
      .from('membership_prices')
      .select('*')
      .eq('year', y)
      .order('sort_order', { ascending: true });
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't load prices: ${error.message}` });
      return;
    }
    setPrices((data ?? []) as MembershipPrice[]);
  }

  async function loadReviewDates() {
    const { data, error } = await supabase.from('membership_review_dates').select('*').order('month').order('day');
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't load the review dates: ${error.message}. Has the review dates migration been run?` });
      return;
    }
    setReviewDates((data ?? []) as MembershipReviewDate[]);
  }

  async function saveReviewDates() {
    if (!rdDraft) return;
    const rows = rdDraft.map((r) => ({ id: r.id, month: r.month, day: Number(r.day) }));
    for (const r of rows) {
      const lastDay = new Date(Date.UTC(2024, r.month, 0)).getUTCDate();
      if (!Number.isInteger(r.day) || r.day < 1 || r.day > lastDay) {
        setMessage({ type: 'negative', text: `${MONTH_NAMES[r.month - 1]} has no day ${r.day || '(blank)'}.` });
        return;
      }
    }
    if (rows.length === 0) {
      setMessage({ type: 'negative', text: 'Keep at least one review date.' });
      return;
    }
    if (new Set(rows.map((r) => `${r.month}-${r.day}`)).size !== rows.length) {
      setMessage({ type: 'negative', text: 'The same date is listed twice.' });
      return;
    }
    setBusy(true);
    const keep = rows.filter((r) => r.id !== null).map((r) => r.id as number);
    for (const old of reviewDates) {
      if (!keep.includes(old.id)) {
        const { error } = await supabase.from('membership_review_dates').delete().eq('id', old.id);
        if (error) {
          setBusy(false);
          setMessage({ type: 'negative', text: `Couldn't remove a date: ${error.message}` });
          return;
        }
      }
    }
    for (const r of rows) {
      const { error } =
        r.id === null
          ? await supabase.from('membership_review_dates').insert({ month: r.month, day: r.day })
          : await supabase.from('membership_review_dates').update({ month: r.month, day: r.day }).eq('id', r.id);
      if (error) {
        setBusy(false);
        setMessage({ type: 'negative', text: `Couldn't save the dates: ${error.message}` });
        await loadReviewDates();
        return;
      }
    }
    setBusy(false);
    setRdDraft(null);
    setMessage({ type: 'positive', text: 'Review dates saved.' });
    loadReviewDates();
  }

  async function loadEarlyBirds(y: number) {
    const { data, error } = await supabase
      .from('membership_early_bird')
      .select('*')
      .eq('year', y)
      .order('start_date', { ascending: true });
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't load early bird discounts: ${error.message}` });
      return;
    }
    setEarlyBirds((data ?? []) as MembershipEarlyBird[]);
  }

  async function loadHistory(y: number) {
    const { data, error } = await supabase
      .from('membership_price_history')
      .select('*')
      .eq('year', y)
      .order('changed_at', { ascending: false })
      .limit(200);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't load history: ${error.message}` });
      return;
    }
    setHistory((data ?? []) as MembershipPriceHistory[]);
  }

  async function refresh() {
    if (year === null) return;
    await loadPrices(year);
    await loadEarlyBirds(year);
    if (showHistory) await loadHistory(year);
  }

  const pctNumber = Number(pct);
  const pctValid = pct.trim() !== '' && !Number.isNaN(pctNumber) && pctNumber > 0 && pctNumber < 100;

  const duePrices = useMemo(() => prices.filter((p) => p.active && isReviewDue(p.price_updated_at, reviewDates)), [prices, reviewDates]);
  const nextReviewText = useMemo(() => {
    const n = nextReviewAfter(new Date(), reviewDates);
    return n ? formatDate(n.toISOString()) : 'the next review date';
  }, [reviewDates]);

  // ----- Manual price edit -----
  function startEdit(p: MembershipPrice) {
    setEditingId(p.id);
    setEditValue(String(p.price));
    setMessage(null);
  }

  async function saveEdit(p: MembershipPrice) {
    const value = Number(editValue.replace(',', '.'));
    if (editValue.trim() === '' || Number.isNaN(value) || value < 0) {
      setMessage({ type: 'negative', text: 'Enter a valid price.' });
      return;
    }
    const newPrice = Math.round(value * 100) / 100;
    if (newPrice === Number(p.price)) {
      setEditingId(null);
      return;
    }
    setBusy(true);
    const { error } = await supabase.from('membership_prices').update({ price: newPrice }).eq('id', p.id);
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't save the price: ${error.message}` });
      return;
    }
    setEditingId(null);
    setMessage({ type: 'positive', text: `${p.label} is now ${formatRand(newPrice)}.` });
    refresh();
  }

  // ----- Categories: add, change, remove -----
  function openNewCategory(kind: Kind) {
    const nextSort = prices.reduce((m, p) => Math.max(m, p.sort_order), 0) + 10;
    setEbForm(null);
    setCatForm({
      id: null,
      label: '',
      note: '',
      kind,
      includes_partner: false,
      is_minor: false,
      price: '',
      active: true,
      sort_order: String(nextSort),
    });
    setMessage(null);
  }

  function openEditCategory(p: MembershipPrice) {
    setEbForm(null);
    setCatForm({
      id: p.id,
      label: p.label,
      note: p.note ?? '',
      kind: p.kind,
      includes_partner: p.includes_partner,
      is_minor: p.is_minor,
      price: String(p.price),
      active: p.active,
      sort_order: String(p.sort_order),
    });
    setMessage(null);
  }

  async function saveCategory() {
    if (!catForm || year === null) return;
    const label = catForm.label.trim();
    const price = Math.round(Number(catForm.price.replace(',', '.')) * 100) / 100;
    const sort = Number(catForm.sort_order);
    if (!label) return setMessage({ type: 'negative', text: 'Enter a name for the category.' });
    if (catForm.price.trim() === '' || Number.isNaN(price) || price < 0)
      return setMessage({ type: 'negative', text: 'Enter a valid price.' });
    if (!Number.isFinite(sort)) return setMessage({ type: 'negative', text: 'Enter a number for the order.' });

    const fields = {
      label,
      note: catForm.note.trim() || null,
      kind: catForm.kind,
      includes_partner: catForm.kind === 'main' && catForm.includes_partner,
      is_minor: catForm.kind === 'household' && catForm.is_minor,
      price,
      active: catForm.active,
      sort_order: Math.round(sort),
    };

    setBusy(true);
    setMessage(null);
    let error;
    if (catForm.id) {
      ({ error } = await supabase.from('membership_prices').update(fields).eq('id', catForm.id));
    } else {
      let key = slugify(label);
      while (prices.some((p) => p.category_key === key)) key = `${slugify(label)}_${Math.random().toString(36).slice(2, 6)}`;
      ({ error } = await supabase
        .from('membership_prices')
        .insert({ ...fields, year, category_key: key, last_change_reason: 'created' }));
    }
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't save the category: ${error.message}` });
      return;
    }
    setMessage({ type: 'positive', text: catForm.id ? `${label} saved.` : `${label} added to ${year}.` });
    setCatForm(null);
    refresh();
  }

  async function deleteCategory(p: MembershipPrice) {
    const ok = window.confirm(
      `Delete "${p.label}" from the ${p.year} price list?\n\nIt disappears from the application form. Applications already received keep their own copy. If you may want it back, hide it instead.`
    );
    if (!ok) return;
    setBusy(true);
    const { error } = await supabase.from('membership_prices').delete().eq('id', p.id);
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't delete the category: ${error.message}` });
      return;
    }
    setCatForm(null);
    setMessage({ type: 'positive', text: `${p.label} deleted.` });
    refresh();
  }

  // ----- Early bird discounts -----
  function openNewEarlyBird() {
    setCatForm(null);
    setEbForm({ id: null, label: 'Early bird', start_date: '', end_date: '', discount_pct: '', active: true });
    setMessage(null);
  }

  function openEditEarlyBird(w: MembershipEarlyBird) {
    setCatForm(null);
    setEbForm({
      id: w.id,
      label: w.label,
      start_date: w.start_date,
      end_date: w.end_date,
      discount_pct: String(w.discount_pct),
      active: w.active,
    });
    setMessage(null);
  }

  async function saveEarlyBird() {
    if (!ebForm || year === null) return;
    const pct = Math.round(Number(ebForm.discount_pct.replace(',', '.')) * 100) / 100;
    if (!ebForm.label.trim()) return setMessage({ type: 'negative', text: 'Enter a name, for example Early bird.' });
    if (!ebForm.start_date || !ebForm.end_date) return setMessage({ type: 'negative', text: 'Choose a start and end date.' });
    if (ebForm.end_date < ebForm.start_date) return setMessage({ type: 'negative', text: 'The end date is before the start date.' });
    if (ebForm.discount_pct.trim() === '' || Number.isNaN(pct) || pct <= 0 || pct > 100)
      return setMessage({ type: 'negative', text: 'Enter a discount percentage between 0 and 100.' });

    const fields = {
      label: ebForm.label.trim(),
      start_date: ebForm.start_date,
      end_date: ebForm.end_date,
      discount_pct: pct,
      active: ebForm.active,
    };
    setBusy(true);
    setMessage(null);
    const { error } = ebForm.id
      ? await supabase.from('membership_early_bird').update(fields).eq('id', ebForm.id)
      : await supabase.from('membership_early_bird').insert({ ...fields, year });
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't save the early bird: ${error.message}` });
      return;
    }
    setMessage({ type: 'positive', text: 'Early bird saved.' });
    setEbForm(null);
    loadEarlyBirds(year);
  }

  async function deleteEarlyBird(w: MembershipEarlyBird) {
    if (!window.confirm(`Delete "${w.label}" (${formatDay(w.start_date)} to ${formatDay(w.end_date)})?`)) return;
    setBusy(true);
    const { error } = await supabase.from('membership_early_bird').delete().eq('id', w.id);
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't delete the early bird: ${error.message}` });
      return;
    }
    setEbForm(null);
    setMessage({ type: 'positive', text: 'Early bird deleted.' });
    if (year !== null) loadEarlyBirds(year);
  }

  const earlyBirdWindows = earlyBirds.map((w) => ({ ...w, discount_pct: Number(w.discount_pct) }));
  const highlightEB = nextEarlyBird(earlyBirdWindows);

  // ----- Reduction proposals -----
  async function acceptOne(p: MembershipPrice) {
    if (!pctValid) {
      setMessage({ type: 'negative', text: 'Enter a reduction between 0 and 100.' });
      return;
    }
    setBusy(true);
    const { error } = await supabase.rpc('apply_price_reduction', {
      p_price_id: p.id,
      p_pct: pctNumber,
      p_rounding: rounding,
    });
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't apply the reduction: ${error.message}` });
      return;
    }
    setMessage({ type: 'positive', text: `${p.label} reduced by ${pctNumber}%.` });
    refresh();
  }

  async function rejectOne(p: MembershipPrice) {
    setBusy(true);
    const { error } = await supabase.rpc('reject_price_reduction', { p_price_id: p.id });
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't reject the reduction: ${error.message}` });
      return;
    }
    setMessage({
      type: 'positive',
      text: `Reduction rejected for ${p.label}. It will be proposed again on the next review date (${nextReviewText}).`,
    });
    refresh();
  }

  async function acceptAll() {
    if (!pctValid) {
      setMessage({ type: 'negative', text: 'Enter a reduction between 0 and 100.' });
      return;
    }
    setBusy(true);
    for (const p of duePrices) {
      const { error } = await supabase.rpc('apply_price_reduction', {
        p_price_id: p.id,
        p_pct: pctNumber,
        p_rounding: rounding,
      });
      if (error) {
        setBusy(false);
        setMessage({ type: 'negative', text: `Stopped at ${p.label}: ${error.message}` });
        refresh();
        return;
      }
    }
    setBusy(false);
    setMessage({ type: 'positive', text: `${duePrices.length} prices reduced by ${pctNumber}%.` });
    refresh();
  }

  async function rejectAll() {
    setBusy(true);
    for (const p of duePrices) {
      const { error } = await supabase.rpc('reject_price_reduction', { p_price_id: p.id });
      if (error) {
        setBusy(false);
        setMessage({ type: 'negative', text: `Stopped at ${p.label}: ${error.message}` });
        refresh();
        return;
      }
    }
    setBusy(false);
    setMessage({
      type: 'positive',
      text: `${duePrices.length} reductions rejected. They will be proposed again on the next review date (${nextReviewText}).`,
    });
    refresh();
  }

  // ----- Year settings (reduction % and default rounding) -----
  async function saveSettings() {
    if (year === null) return;
    if (!pctValid) {
      setMessage({ type: 'negative', text: 'Enter a reduction between 0 and 100.' });
      return;
    }
    setBusy(true);
    const { error } = await supabase
      .from('membership_years')
      .update({ reduction_pct: pctNumber, rounding_mode: rounding })
      .eq('year', year);
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't save the settings: ${error.message}` });
      return;
    }
    setMessage({ type: 'positive', text: `Saved ${pctNumber}% as the default for ${year}.` });
    loadYears(year);
  }

  // ----- Member number starting value -----
  async function saveLastNo() {
    if (year === null) return;
    const parsed = parseMemberNo(lastNoInput);
    if (!parsed) {
      setMessage({ type: 'negative', text: 'Use the format 26/52310 (two-digit year, slash, five digits).' });
      return;
    }
    if (parsed.prefix !== year % 100) {
      setMessage({ type: 'negative', text: `The number must start with ${String(year % 100).padStart(2, '0')}/ for ${year}.` });
      return;
    }
    if (yearRow && parsed.seq < yearRow.last_member_no) {
      const ok = window.confirm(
        `This is lower than the last number used (${formatMemberNo(year, yearRow.last_member_no)}). Duplicate numbers are blocked when approving, but continue?`
      );
      if (!ok) return;
    }
    setBusy(true);
    const { error } = await supabase.from('membership_years').update({ last_member_no: parsed.seq }).eq('year', year);
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't save the number: ${error.message}` });
      return;
    }
    setMessage({
      type: 'positive',
      text: `The next membership number will be ${formatMemberNo(year, parsed.seq + 1)}.`,
    });
    loadYears(year);
  }

  // ----- Copy to a new year -----
  function openCopy() {
    const next = (years[0]?.year ?? new Date().getFullYear()) + 1;
    setCopyYear(String(next));
    setCopyPct('0');
    setCopyRounding('decimals');
    setShowCopy(true);
    setMessage(null);
  }

  async function doCopy() {
    if (year === null) return;
    const to = Number(copyYear);
    const inc = Number(copyPct);
    if (!Number.isInteger(to) || to < 2000 || to > 2100) {
      setMessage({ type: 'negative', text: 'Enter a valid year.' });
      return;
    }
    if (years.some((y) => y.year === to)) {
      setMessage({ type: 'negative', text: `A ${to} price list already exists.` });
      return;
    }
    if (copyPct.trim() === '' || Number.isNaN(inc) || inc < -100) {
      setMessage({ type: 'negative', text: 'Enter a valid percentage increase (0 for no change).' });
      return;
    }
    setBusy(true);
    const { error } = await supabase.rpc('copy_price_list', {
      p_from: year,
      p_to: to,
      p_pct: inc,
      p_rounding: copyRounding,
    });
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't copy the price list: ${error.message}` });
      return;
    }
    setShowCopy(false);
    setMessage({ type: 'positive', text: `${to} price list created from ${year} with a ${inc}% change.` });
    loadYears(to);
  }

  async function toggleHistory() {
    const next = !showHistory;
    setShowHistory(next);
    if (next && year !== null) loadHistory(year);
  }

  function renderRows(kind: Kind) {
    return prices
      .filter((p) => p.kind === kind)
      .map((p) => {
        const due = p.active && isReviewDue(p.price_updated_at, reviewDates);
        const editing = editingId === p.id;
        return (
          <tr key={p.id}>
            <td>
              {p.label}
              {!p.active && <span className="text-xs text-[var(--fiori-text-subtle)]"> (hidden on the form)</span>}
              {p.kind === 'main' && p.includes_partner && (
                <span className="text-xs text-[var(--fiori-text-subtle)]"> (includes a partner)</span>
              )}
              {p.kind === 'household' && p.is_minor && (
                <span className="text-xs text-[var(--fiori-text-subtle)]"> (under 18, parent signs)</span>
              )}
              {p.note && <div className="text-xs text-[var(--fiori-text-subtle)]">{p.note}</div>}
              {highlightEB && (
                <div className="text-xs" style={{ color: 'var(--fiori-positive)' }}>
                  {highlightEB.label} price {formatRand(discountedPrice(Number(p.price), highlightEB.discount_pct))}
                  {earlyBirdStatus(highlightEB) === 'active'
                    ? ` until ${formatDay(highlightEB.end_date)}`
                    : ` from ${formatDay(highlightEB.start_date)} to ${formatDay(highlightEB.end_date)}`}
                </div>
              )}
            </td>
            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
              {editing ? (
                <input
                  className="fiori-input"
                  style={{ width: 110, textAlign: 'right' }}
                  value={editValue}
                  inputMode="decimal"
                  autoFocus
                  onChange={(e) => setEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveEdit(p);
                    if (e.key === 'Escape') setEditingId(null);
                  }}
                />
              ) : (
                formatRand(Number(p.price))
              )}
            </td>
            <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(p.price_updated_at)}</td>
            <td style={{ whiteSpace: 'nowrap' }}>
              {due ? (
                <span style={{ color: 'var(--fiori-negative)' }}>Due now</span>
              ) : (
                formatDate(reviewDueDate(p.price_updated_at, reviewDates).toISOString())
              )}
            </td>
            <td>
              {due && !editing && (
                <span>
                  <strong>{pctValid ? formatRand(reducedPrice(Number(p.price), pctNumber, rounding)) : '–'}</strong>{' '}
                  <button
                    className="fiori-btn fiori-btn-ghost"
                    disabled={busy || !pctValid}
                    onClick={() => acceptOne(p)}
                  >
                    Accept
                  </button>{' '}
                  <button className="fiori-btn fiori-btn-ghost" disabled={busy} onClick={() => rejectOne(p)}>
                    Reject
                  </button>
                </span>
              )}
            </td>
            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
              {editing ? (
                <>
                  <button className="fiori-btn fiori-btn-emphasized" disabled={busy} onClick={() => saveEdit(p)}>
                    Save
                  </button>{' '}
                  <button className="fiori-btn fiori-btn-ghost" onClick={() => setEditingId(null)}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button className="fiori-btn fiori-btn-ghost" disabled={busy} onClick={() => startEdit(p)}>
                    Edit price
                  </button>{' '}
                  <button className="fiori-btn fiori-btn-ghost" disabled={busy} onClick={() => openEditCategory(p)}>
                    Details
                  </button>
                </>
              )}
            </td>
          </tr>
        );
      });
  }

  const messageBox = message && (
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
  );

  if (loading) {
    return <div className="max-w-7xl mx-auto px-6 py-8 text-[var(--fiori-text-subtle)]">Loading…</div>;
  }

  if (years.length === 0 || year === null) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-8">
        {messageBox}
        <p className="text-[var(--fiori-text-subtle)]">No membership price list found. Run the membership migration first.</p>
      </div>
    );
  }

  const openYear = years.find((y) => y.is_open)?.year ?? null;

  async function setOpenYear(target: number | null) {
    const text =
      target === null
        ? `Close applications? Nobody will be able to apply or submit a saved application until you open a period again.`
        : openYear && openYear !== target
          ? `Open ${target} for applications? This closes ${openYear}: no new ${openYear} applications can be submitted, including saved drafts. Applications already received are not affected.`
          : `Open ${target} for applications (January to December ${target})?`;
    if (!window.confirm(text)) return;
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc('set_open_membership_year', { p_year: target });
    setBusy(false);
    if (error) {
      setMessage({ type: 'negative', text: `Couldn't change the open period: ${error.message}` });
      return;
    }
    setMessage({
      type: 'positive',
      text: target === null ? 'Applications are now closed.' : `Applications are now open for ${target}.`,
    });
    loadYears(year ?? undefined);
  }

  const nextNo = yearRow ? formatMemberNo(year, yearRow.last_member_no + 1) : '';

  return (
    <div className="max-w-7xl mx-auto px-6 py-8">
      <div className="text-xs text-[var(--fiori-text-subtle)] mb-1">Admin / Membership</div>
      <h1 className="text-2xl font-semibold mb-1">Membership Prices</h1>
      <p className="text-sm text-[var(--fiori-text-subtle)] mb-6">
        These prices feed the online membership application. Prices are reviewed on {formatReviewDates(reviewDates)} each year, and any
        price can be changed at any time.
      </p>

      {messageBox}

      <div className="fiori-panel rounded-sm p-4 mb-6 flex flex-wrap items-center gap-4">
        <div className="flex-1" style={{ minWidth: 260 }}>
          <div className="text-xs text-[var(--fiori-text-subtle)]">Membership period open for applications</div>
          {openYear ? (
            <div className="text-lg font-semibold">
              {openYear}{' '}
              <span className="text-sm font-normal text-[var(--fiori-text-subtle)]">
                (January to December {openYear}). The online form uses the {openYear} price list.
              </span>
            </div>
          ) : (
            <div className="text-lg font-semibold" style={{ color: 'var(--fiori-negative)' }}>
              None. Applications are closed.
            </div>
          )}
        </div>
        {year !== null && year !== openYear && (
          <button className="fiori-btn fiori-btn-emphasized" onClick={() => setOpenYear(year)} disabled={busy}>
            Open {year} for applications
          </button>
        )}
        {openYear && (
          <button className="fiori-btn fiori-btn-ghost" onClick={() => setOpenYear(null)} disabled={busy}>
            Close applications
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div>
          <label className="fiori-label">Price list year</label>
          <select className="fiori-input" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y.year} value={y.year}>
                {y.year}
                {y.is_open ? ' (open)' : ''}
              </option>
            ))}
          </select>
        </div>
        <button className="fiori-btn fiori-btn-ghost" onClick={openCopy} disabled={busy}>
          Copy to a new year…
        </button>
      </div>

      {showCopy && (
        <div className="fiori-panel rounded-sm p-6 mb-6">
          <h2 className="text-sm font-semibold mb-4">Copy the {year} price list</h2>
          <div className="grid grid-cols-3 gap-4 mb-4">
            <div>
              <label className="fiori-label">New year</label>
              <input className="fiori-input" value={copyYear} onChange={(e) => setCopyYear(e.target.value)} />
            </div>
            <div>
              <label className="fiori-label">Price increase %</label>
              <input
                className="fiori-input"
                value={copyPct}
                inputMode="decimal"
                onChange={(e) => setCopyPct(e.target.value)}
              />
            </div>
            <div>
              <label className="fiori-label">Rounding</label>
              <select
                className="fiori-input"
                value={copyRounding}
                onChange={(e) => setCopyRounding(e.target.value as RoundingMode)}
              >
                {(Object.keys(roundingLabels) as RoundingMode[]).map((m) => (
                  <option key={m} value={m}>
                    {roundingLabels[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="text-xs text-[var(--fiori-text-subtle)] mb-4">
            Example: {formatRand(1310)} with a {Number(copyPct) || 0}% increase becomes{' '}
            {formatRand(
              reducedPrice(1310, -(Number(copyPct) || 0), copyRounding)
            )}
            . You can edit any price afterwards. Categories are copied too; early bird discounts are not, because their
            dates belong to one year.
          </p>
          <button className="fiori-btn fiori-btn-emphasized" onClick={doCopy} disabled={busy}>
            {busy ? 'Copying…' : 'Create price list'}
          </button>{' '}
          <button className="fiori-btn fiori-btn-ghost" onClick={() => setShowCopy(false)}>
            Cancel
          </button>
        </div>
      )}

      {/* Quarterly reduction proposal */}
      {duePrices.length > 0 && (
        <div
          className="mb-6 p-4 rounded-sm border"
          style={{ borderColor: '#e9730c', background: '#fef7f1' }}
        >
          <div className="font-semibold mb-1">
            {duePrices.length} {duePrices.length === 1 ? 'price is' : 'prices are'} due for review
          </div>
          <p className="text-sm mb-3">
            A reduction is proposed. Accept applies it, reject keeps the price and asks again on the next review date ({nextReviewText}).
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="fiori-label">Reduction %</label>
              <input
                className="fiori-input"
                style={{ width: 90 }}
                value={pct}
                inputMode="decimal"
                onChange={(e) => setPct(e.target.value)}
              />
            </div>
            <div>
              <label className="fiori-label">Rounding</label>
              <select
                className="fiori-input"
                value={rounding}
                onChange={(e) => setRounding(e.target.value as RoundingMode)}
              >
                {(Object.keys(roundingLabels) as RoundingMode[]).map((m) => (
                  <option key={m} value={m}>
                    {roundingLabels[m]}
                  </option>
                ))}
              </select>
            </div>
            <button className="fiori-btn fiori-btn-emphasized" disabled={busy || !pctValid} onClick={acceptAll}>
              Accept all
            </button>
            <button className="fiori-btn fiori-btn-ghost" disabled={busy} onClick={rejectAll}>
              Reject all
            </button>
          </div>
        </div>
      )}

      {catForm && (
        <div className="fiori-panel rounded-sm p-6 mb-6">
          <h2 className="text-sm font-semibold mb-4">
            {catForm.id ? `Edit category (${year})` : `Add a category to ${year}`}
          </h2>
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <label className="fiori-label">Name *</label>
              <input
                className="fiori-input"
                value={catForm.label}
                onChange={(e) => setCatForm({ ...catForm, label: e.target.value })}
              />
            </div>
            <div>
              <label className="fiori-label">Where it appears</label>
              <select
                className="fiori-input"
                value={catForm.kind}
                onChange={(e) => setCatForm({ ...catForm, kind: e.target.value as Kind })}
              >
                {(Object.keys(KIND_NAMES) as Kind[]).map((k) => (
                  <option key={k} value={k}>
                    {KIND_NAMES[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="fiori-label">Price (R) *</label>
              <input
                className="fiori-input"
                inputMode="decimal"
                value={catForm.price}
                onChange={(e) => setCatForm({ ...catForm, price: e.target.value })}
              />
            </div>
            <div>
              <label className="fiori-label">Order on the form</label>
              <input
                className="fiori-input"
                inputMode="numeric"
                value={catForm.sort_order}
                onChange={(e) => setCatForm({ ...catForm, sort_order: e.target.value })}
              />
            </div>
            <div className="col-span-2">
              <label className="fiori-label">Note shown under the name (optional)</label>
              <input
                className="fiori-input"
                value={catForm.note}
                onChange={(e) => setCatForm({ ...catForm, note: e.target.value })}
              />
            </div>
          </div>
          <div className="grid gap-2 mb-4">
            {catForm.kind === 'main' && (
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={catForm.includes_partner}
                  onChange={(e) => setCatForm({ ...catForm, includes_partner: e.target.checked })}
                />
                This category includes a partner (the applicant must add their partner, at no extra cost)
              </label>
            )}
            {catForm.kind === 'household' && (
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={catForm.is_minor}
                  onChange={(e) => setCatForm({ ...catForm, is_minor: e.target.checked })}
                />
                Under 18: a parent or guardian signs the waiver
              </label>
            )}
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={catForm.active}
                onChange={(e) => setCatForm({ ...catForm, active: e.target.checked })}
              />
              Show on the application form
            </label>
          </div>
          <button className="fiori-btn fiori-btn-emphasized" disabled={busy} onClick={saveCategory}>
            {busy ? 'Saving…' : 'Save category'}
          </button>{' '}
          <button className="fiori-btn fiori-btn-ghost" onClick={() => setCatForm(null)}>
            Cancel
          </button>
          {catForm.id && (
            <button
              className="fiori-btn fiori-btn-ghost"
              style={{ color: 'var(--fiori-negative)', float: 'right' }}
              disabled={busy}
              onClick={() => {
                const p = prices.find((x) => x.id === catForm.id);
                if (p) deleteCategory(p);
              }}
            >
              Delete category
            </button>
          )}
        </div>
      )}

      <table className="fiori-table">
        <thead>
          <tr>
            <th>Category</th>
            <th style={{ textAlign: 'right' }}>Price</th>
            <th>Last updated</th>
            <th>Next review</th>
            <th>Proposed ({pctValid ? `-${pctNumber}%` : '–'})</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {KIND_GROUPS.map((g) => (
            <Fragment key={g.kind}>
              <tr>
                <td colSpan={6} className="bg-[var(--fiori-bg)]">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <span className="font-semibold">{g.title}</span>
                      <div className="text-xs text-[var(--fiori-text-subtle)]">{g.hint}</div>
                    </div>
                    <button className="fiori-btn fiori-btn-ghost" disabled={busy} onClick={() => openNewCategory(g.kind)}>
                      + Add
                    </button>
                  </div>
                </td>
              </tr>
              {renderRows(g.kind)}
              {!prices.some((p) => p.kind === g.kind) && (
                <tr>
                  <td colSpan={6} className="text-center text-[var(--fiori-text-subtle)] py-3">
                    None for {year}.
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>

      <div className="fiori-panel rounded-sm p-6 mt-8">
        <div className="flex items-center justify-between gap-3 mb-2">
          <h2 className="text-sm font-semibold">Price review dates</h2>
          {!rdDraft && (
            <button
              className="fiori-btn fiori-btn-ghost"
              disabled={busy}
              onClick={() => setRdDraft(reviewDates.map((r) => ({ id: r.id, month: r.month, day: String(r.day) })))}
            >
              Change dates
            </button>
          )}
        </div>
        <p className="text-xs text-[var(--fiori-text-subtle)] mb-4">
          Prices come up for review on these dates. They repeat every year and stay as they are until you change them. A price is due once
          a review date has passed since it was last changed or reviewed.
        </p>
        {!rdDraft ? (
          <p className="text-sm">{reviewDates.length ? formatReviewDates(reviewDates) : 'No dates set. Prices are reviewed 3 months after their last change.'}</p>
        ) : (
          <div>
            <div className="grid gap-2 mb-4">
              {rdDraft.map((r, i) => (
                <div key={i} className="flex items-center gap-3">
                  <input
                    className="fiori-input"
                    style={{ width: 80 }}
                    type="number"
                    min={1}
                    max={31}
                    value={r.day}
                    onChange={(e) => setRdDraft(rdDraft.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)))}
                  />
                  <select
                    className="fiori-input"
                    style={{ width: 180 }}
                    value={r.month}
                    onChange={(e) => setRdDraft(rdDraft.map((x, j) => (j === i ? { ...x, month: Number(e.target.value) } : x)))}
                  >
                    {MONTH_NAMES.map((m, k) => (
                      <option key={m} value={k + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <button className="text-xs underline" style={{ color: 'var(--fiori-negative)' }} onClick={() => setRdDraft(rdDraft.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="fiori-btn fiori-btn-ghost" onClick={() => setRdDraft([...rdDraft, { id: null, month: 1, day: '1' }])}>
                + Add date
              </button>
              <button className="fiori-btn fiori-btn-emphasized" disabled={busy} onClick={saveReviewDates}>
                {busy ? 'Saving…' : 'Save dates'}
              </button>
              <button className="fiori-btn fiori-btn-ghost" disabled={busy} onClick={() => setRdDraft(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="fiori-panel rounded-sm p-6 mt-8">
        <div className="flex items-center justify-between gap-3 mb-2">
          <h2 className="text-sm font-semibold">Early bird discount for {year}</h2>
          <button className="fiori-btn fiori-btn-ghost" disabled={busy} onClick={openNewEarlyBird}>
            + Add early bird
          </button>
        </div>
        <p className="text-xs text-[var(--fiori-text-subtle)] mb-4">
          A percentage taken off every price (membership categories, partner and junior members, extras and lounge) for applications
          submitted between the start and end dates, inclusive, in South African time. The application form then shows
          the discounted prices.
        </p>

        {ebForm && (
          <div className="rounded-sm border p-4 mb-4" style={{ borderColor: 'var(--fiori-border)' }}>
            <div className="grid grid-cols-4 gap-4 mb-4">
              <div>
                <label className="fiori-label">Name *</label>
                <input
                  className="fiori-input"
                  value={ebForm.label}
                  onChange={(e) => setEbForm({ ...ebForm, label: e.target.value })}
                />
              </div>
              <div>
                <label className="fiori-label">Start date *</label>
                <input
                  className="fiori-input"
                  type="date"
                  value={ebForm.start_date}
                  onChange={(e) => setEbForm({ ...ebForm, start_date: e.target.value })}
                />
              </div>
              <div>
                <label className="fiori-label">End date *</label>
                <input
                  className="fiori-input"
                  type="date"
                  value={ebForm.end_date}
                  onChange={(e) => setEbForm({ ...ebForm, end_date: e.target.value })}
                />
              </div>
              <div>
                <label className="fiori-label">Discount (%) *</label>
                <input
                  className="fiori-input"
                  inputMode="decimal"
                  value={ebForm.discount_pct}
                  onChange={(e) => setEbForm({ ...ebForm, discount_pct: e.target.value })}
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer mb-4">
              <input
                type="checkbox"
                checked={ebForm.active}
                onChange={(e) => setEbForm({ ...ebForm, active: e.target.checked })}
              />
              Active
            </label>
            <button className="fiori-btn fiori-btn-emphasized" disabled={busy} onClick={saveEarlyBird}>
              {busy ? 'Saving…' : 'Save early bird'}
            </button>{' '}
            <button className="fiori-btn fiori-btn-ghost" onClick={() => setEbForm(null)}>
              Cancel
            </button>
          </div>
        )}

        <table className="fiori-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>From</th>
              <th>To</th>
              <th style={{ textAlign: 'right' }}>Discount</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {earlyBirds.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center text-[var(--fiori-text-subtle)] py-4">
                  No early bird set for {year}.
                </td>
              </tr>
            )}
            {earlyBirds.map((w) => {
              const st = earlyBirdStatus(w);
              return (
                <tr key={w.id}>
                  <td>{w.label}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDay(w.start_date)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDay(w.end_date)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatPct(Number(w.discount_pct))}</td>
                  <td>
                    {!w.active ? (
                      'Switched off'
                    ) : st === 'active' ? (
                      <span style={{ color: 'var(--fiori-positive)' }}>Running now</span>
                    ) : st === 'upcoming' ? (
                      'Starts later'
                    ) : (
                      'Ended'
                    )}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="fiori-btn fiori-btn-ghost" disabled={busy} onClick={() => openEditEarlyBird(w)}>
                      Edit
                    </button>{' '}
                    <button
                      className="fiori-btn fiori-btn-ghost"
                      style={{ color: 'var(--fiori-negative)' }}
                      disabled={busy}
                      onClick={() => deleteEarlyBird(w)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 gap-6 mt-8">
        <div className="fiori-panel rounded-sm p-6">
          <h2 className="text-sm font-semibold mb-4">Reduction settings for {year}</h2>
          <p className="text-xs text-[var(--fiori-text-subtle)] mb-4">
            The default percentage and rounding used for the quarterly proposal. You can still change them each time
            above.
          </p>
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <label className="fiori-label">Reduction %</label>
              <input className="fiori-input" value={pct} inputMode="decimal" onChange={(e) => setPct(e.target.value)} />
            </div>
            <div>
              <label className="fiori-label">Rounding</label>
              <select
                className="fiori-input"
                value={rounding}
                onChange={(e) => setRounding(e.target.value as RoundingMode)}
              >
                {(Object.keys(roundingLabels) as RoundingMode[]).map((m) => (
                  <option key={m} value={m}>
                    {roundingLabels[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button className="fiori-btn fiori-btn-emphasized" disabled={busy} onClick={saveSettings}>
            Save defaults
          </button>
        </div>

        <div className="fiori-panel rounded-sm p-6">
          <h2 className="text-sm font-semibold mb-4">Membership numbers for {year}</h2>
          <p className="text-xs text-[var(--fiori-text-subtle)] mb-4">
            Enter the last number already used. The next approval will propose the one after it.
          </p>
          <div className="mb-2">
            <label className="fiori-label">Last number used</label>
            <input
              className="fiori-input"
              value={lastNoInput}
              placeholder={`${String(year % 100).padStart(2, '0')}/00000`}
              onChange={(e) => setLastNoInput(e.target.value)}
            />
          </div>
          <p className="text-sm mb-4">
            Next number: <strong>{nextNo}</strong>
          </p>
          <button className="fiori-btn fiori-btn-emphasized" disabled={busy} onClick={saveLastNo}>
            Save starting number
          </button>
        </div>
      </div>

      <div className="mt-8">
        <button className="fiori-btn fiori-btn-ghost" onClick={toggleHistory}>
          {showHistory ? 'Hide price history' : 'Show price history'}
        </button>
        {showHistory && (
          <table className="fiori-table mt-4">
            <thead>
              <tr>
                <th>When</th>
                <th>Category</th>
                <th style={{ textAlign: 'right' }}>Old</th>
                <th style={{ textAlign: 'right' }}>New</th>
                <th>Reason</th>
                <th>By</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center text-[var(--fiori-text-subtle)] py-6">
                    No changes recorded yet.
                  </td>
                </tr>
              )}
              {history.map((h) => (
                <Fragment key={h.id}>
                  <tr>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(h.changed_at)}</td>
                    <td>{h.label}</td>
                    <td style={{ textAlign: 'right' }}>{h.old_price === null ? '–' : formatRand(Number(h.old_price))}</td>
                    <td style={{ textAlign: 'right' }}>{formatRand(Number(h.new_price))}</td>
                    <td>{reasonLabels[h.reason]}</td>
                    <td>{h.changed_by ?? ''}</td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
