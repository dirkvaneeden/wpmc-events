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

// ----- Price reviews happen on fixed dates (day and month), the same every year -----
export type ReviewDate = { month: number; day: number };

const SA_OFFSET_MS = 2 * 60 * 60 * 1000; // South African time is UTC+2 all year

// Midnight (South African time) at the start of that day, in the given year.
function reviewMoment(year: number, month: number, day: number): Date {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1, Math.min(day, lastDay)) - SA_OFFSET_MS);
}

// The first review date that falls after the given moment.
export function nextReviewAfter(after: Date, dates: ReviewDate[]): Date | null {
  let best: Date | null = null;
  const startYear = after.getUTCFullYear() - 1;
  for (let y = startYear; y <= startYear + 3; y++) {
    for (const d of dates) {
      const m = reviewMoment(y, d.month, d.day);
      if (m.getTime() > after.getTime() && (!best || m.getTime() < best.getTime())) best = m;
    }
  }
  return best;
}

// The date a price is next due for review: the first review date after its last change or review.
// With no review dates set up, it falls back to 3 months after the last change.
export function reviewDueDate(priceUpdatedAt: string, dates: ReviewDate[]): Date {
  const updated = new Date(priceUpdatedAt);
  const next = nextReviewAfter(updated, dates);
  if (next) return next;
  const d = new Date(updated);
  d.setMonth(d.getMonth() + REVIEW_MONTHS);
  return d;
}

export function isReviewDue(priceUpdatedAt: string, dates: ReviewDate[], now: Date = new Date()): boolean {
  return reviewDueDate(priceUpdatedAt, dates).getTime() <= now.getTime();
}

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function formatReviewDay(d: ReviewDate): string {
  return `${d.day} ${MONTH_NAMES[d.month - 1]}`;
}

// "1 April, 1 July and 1 October"
export function formatReviewDates(dates: ReviewDate[]): string {
  const list = [...dates].sort((a, b) => a.month - b.month || a.day - b.day).map(formatReviewDay);
  if (list.length === 0) return `every ${REVIEW_MONTHS} months`;
  if (list.length === 1) return list[0];
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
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
