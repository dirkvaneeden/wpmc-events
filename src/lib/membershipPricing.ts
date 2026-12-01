export type RoundingMode = 'up' | 'down' | 'decimals';

export const REVIEW_MONTHS = 3;

export const roundingLabels: Record<RoundingMode, string> = {
  up: 'Round up to the rand',
  down: 'Round down to the rand',
  decimals: 'Keep decimals',
};

// Mirrors round_price() in the database so previews match what is saved.
export function roundPrice(value: number, mode: RoundingMode): number {
  if (mode === 'up') return Math.ceil(value - 1e-9);
  if (mode === 'down') return Math.floor(value + 1e-9);
  return Math.round(value * 100) / 100;
}

export function reducedPrice(price: number, pct: number, mode: RoundingMode): number {
  return roundPrice(price * (1 - pct / 100), mode);
}

export function increasedPrice(price: number, pct: number, mode: RoundingMode): number {
  return roundPrice(price * (1 + pct / 100), mode);
}

// The date a price is next due for review (last change + 3 months).
export function reviewDueDate(priceUpdatedAt: string): Date {
  const d = new Date(priceUpdatedAt);
  d.setMonth(d.getMonth() + REVIEW_MONTHS);
  return d;
}

export function isReviewDue(priceUpdatedAt: string, now: Date = new Date()): boolean {
  return reviewDueDate(priceUpdatedAt).getTime() <= now.getTime();
}

export function formatRand(value: number): string {
  const [whole, cents] = value.toFixed(2).split('.');
  return `R ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},${cents}`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// 2026 + 52311 -> "26/52311"
export function formatMemberNo(year: number, seq: number): string {
  return `${String(year % 100).padStart(2, '0')}/${String(seq).padStart(5, '0')}`;
}

// "26/52310" -> { prefix: 26, seq: 52310 } or null
export function parseMemberNo(value: string): { prefix: number; seq: number } | null {
  const m = /^(\d{2})\/(\d{5})$/.exec(value.trim());
  if (!m) return null;
  return { prefix: Number(m[1]), seq: Number(m[2]) };
}

// ----- Early bird -----
export interface EarlyBirdWindow {
  label: string;
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD
  discount_pct: number;
  active: boolean;
}

// Today's date in South Africa as YYYY-MM-DD (the club's calendar, whatever the server's time zone).
export function todaySA(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Johannesburg',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function earlyBirdStatus(w: { start_date: string; end_date: string }, today: string = todaySA()): 'upcoming' | 'active' | 'ended' {
  if (today < w.start_date) return 'upcoming';
  if (today > w.end_date) return 'ended';
  return 'active';
}

// The early bird that applies today (if windows overlap, the biggest percentage wins).
export function currentEarlyBird<T extends EarlyBirdWindow>(list: T[], today: string = todaySA()): T | null {
  const hits = list.filter((w) => w.active && earlyBirdStatus(w, today) === 'active');
  hits.sort((a, b) => Number(b.discount_pct) - Number(a.discount_pct));
  return hits[0] ?? null;
}

// The window to show in the admin price table: the active one, otherwise the next one coming up.
export function nextEarlyBird<T extends EarlyBirdWindow>(list: T[], today: string = todaySA()): T | null {
  const cur = currentEarlyBird(list, today);
  if (cur) return cur;
  const upcoming = list.filter((w) => w.active && earlyBirdStatus(w, today) === 'upcoming');
  upcoming.sort((a, b) => a.start_date.localeCompare(b.start_date));
  return upcoming[0] ?? null;
}

// The Rand amount a percentage takes off a price, to the cent.
export function earlyBirdAmount(price: number, pct: number): number {
  return Math.round(price * pct) / 100;
}

export function discountedPrice(price: number, pct: number): number {
  return Math.max(0, Math.round((price - earlyBirdAmount(price, pct)) * 100) / 100);
}

// 10 -> "10%", 7.5 -> "7.5%"
export function formatPct(pct: number): string {
  return `${Number(pct)}%`;
}

// "2026-01-31" -> "31 Jan 2026"
export function formatDay(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
