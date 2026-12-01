// Makes membership categories configurable per year (add / remove / re-type) and adds early bird discounts.
// Run:  node scripts/migrate-membership-categories.js            (production)
//       node scripts/migrate-membership-categories.js --staging  (test project)
// Safe to re-run. Run it on the TEST project first.
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

function readEnvFile(file, onlyKey) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    if (onlyKey && key !== onlyKey) continue;
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (onlyKey || !process.env[key]) process.env[key] = val;
  }
}

if (process.argv.includes('--staging')) readEnvFile(path.join(process.cwd(), '.env.staging'), 'DATABASE_URL');
else readEnvFile(path.join(process.cwd(), '.env.local'));

const SQL = `
-- ===== Category types =====
-- kind: main      = a membership category the main member can choose
--       household = an option in the partner / junior members table (cost per person)
--       add_on    = an optional tickbox extra (e.g. replacement book)
--       lounge    = a Pheiffer Lounge option
alter table membership_prices add column if not exists kind             text;
alter table membership_prices add column if not exists includes_partner boolean not null default false;
alter table membership_prices add column if not exists is_minor         boolean not null default false;

-- One-off backfill of the existing 2026 categories (only rows that have no kind yet)
update membership_prices set includes_partner = true
  where kind is null and category_key in ('member_partner','pensioner_partner','country_partner');
update membership_prices set is_minor = true
  where kind is null and category_key in ('student_u18','under_12');
update membership_prices set kind = case
    when price_group = 'lounge'                                   then 'lounge'
    when category_key = 'replacement_book'                        then 'add_on'
    when category_key in ('student_u25','student_u18','under_12') then 'household'
    else 'main' end
  where kind is null;

alter table membership_prices alter column kind set default 'main';
alter table membership_prices alter column kind set not null;
alter table membership_prices drop constraint if exists membership_prices_kind_check;
alter table membership_prices add constraint membership_prices_kind_check
  check (kind in ('main','household','add_on','lounge'));

-- Keep the old price_group column in step with kind
create or replace function membership_prices_sync_group()
returns trigger language plpgsql as $$
begin
  NEW.price_group := case when NEW.kind = 'lounge' then 'lounge' else 'membership' end;
  return NEW;
end $$;
drop trigger if exists trg_membership_prices_group on membership_prices;
create trigger trg_membership_prices_group before insert or update on membership_prices
  for each row execute function membership_prices_sync_group();

-- ===== Audit trigger: only price changes (or explicit reviews) restart the 3-month clock and log history =====
create or replace function membership_price_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_reason text;
begin
  if TG_OP = 'INSERT' then
    insert into membership_price_history (price_id, year, label, old_price, new_price, reason, changed_by)
    values (NEW.id, NEW.year, NEW.label, null, NEW.price,
            coalesce(NEW.last_change_reason, 'created'),
            coalesce(auth.jwt() ->> 'email', 'system'));
    NEW.last_change_reason := null;
    return NEW;
  end if;

  if NEW.price is distinct from OLD.price
     or NEW.last_change_reason is not null
     or NEW.price_updated_at is distinct from OLD.price_updated_at then
    v_reason := coalesce(NEW.last_change_reason, 'manual');
    if NEW.price_updated_at is not distinct from OLD.price_updated_at then
      NEW.price_updated_at := now();
    end if;
    insert into membership_price_history (price_id, year, label, old_price, new_price, reason, changed_by)
    values (NEW.id, NEW.year, NEW.label, OLD.price, NEW.price, v_reason,
            coalesce(auth.jwt() ->> 'email', 'system'));
  end if;
  NEW.updated_at := now();
  NEW.last_change_reason := null;
  return NEW;
end;
$$;

-- ===== Copy a year: carry the category types too =====
create or replace function copy_price_list(p_from int, p_to int, p_pct numeric, p_rounding text)
returns int language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  if exists (select 1 from membership_years where year = p_to) then
    raise exception 'Price list for % already exists', p_to;
  end if;
  insert into membership_years (year, reduction_pct, rounding_mode)
    select p_to, reduction_pct, rounding_mode from membership_years where year = p_from;
  insert into membership_prices
    (year, category_key, label, note, price_group, kind, includes_partner, is_minor,
     price, sort_order, active, last_change_reason)
    select p_to, category_key, label, note, price_group, kind, includes_partner, is_minor,
           round_price(price * (1 + p_pct / 100.0), p_rounding),
           sort_order, active, 'copied'
      from membership_prices where year = p_from;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ===== Early bird discounts (per year, with a date window) =====
create table if not exists membership_early_bird (
  id          uuid primary key default gen_random_uuid(),
  year        int not null references membership_years(year) on delete cascade,
  label       text not null default 'Early bird',
  start_date  date not null,
  end_date    date not null,
  discount_pct numeric(5,2) not null check (discount_pct > 0 and discount_pct <= 100),  -- % off the main membership category
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists membership_early_bird_year_idx on membership_early_bird (year);

-- If an earlier version of this script stored a Rand amount, convert the column to a percentage.
-- (Any early bird rows you created while testing will need their value re-entered as a %.)
do $$
declare c record;
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'membership_early_bird' and column_name = 'discount') then
    for c in
      select conname from pg_constraint
      where conrelid = 'membership_early_bird'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%discount%'
    loop
      execute format('alter table membership_early_bird drop constraint %I', c.conname);
    end loop;
    alter table membership_early_bird rename column discount to discount_pct;
    alter table membership_early_bird alter column discount_pct type numeric(5,2);
    update membership_early_bird set discount_pct = 10 where discount_pct > 100 or discount_pct <= 0;
    alter table membership_early_bird add constraint membership_early_bird_pct_check
      check (discount_pct > 0 and discount_pct <= 100);
  end if;
end $$;

drop trigger if exists trg_membership_early_bird_touch on membership_early_bird;
create trigger trg_membership_early_bird_touch before update on membership_early_bird
  for each row execute function touch_updated_at();

alter table membership_early_bird enable row level security;
drop policy if exists early_bird_read  on membership_early_bird;
drop policy if exists early_bird_admin on membership_early_bird;
create policy early_bird_read  on membership_early_bird for select to anon, authenticated using (active = true);
create policy early_bird_admin on membership_early_bird for all to authenticated
  using (is_admin()) with check (is_admin());

-- What each application was actually charged
alter table membership_applications add column if not exists discount_amount numeric(10,2) not null default 0;
alter table membership_applications add column if not exists discount_label  text;
`;

(async () => {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL missing.');
    process.exit(1);
  }
  console.log('Running against: ' + new URL(process.env.DATABASE_URL).host);
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('begin');
    await client.query(SQL);
    await client.query('commit');
    const r = await client.query('select kind, count(*)::int n from membership_prices group by kind order by kind');
    console.log('Done. Categories by type:', r.rows.map((x) => `${x.kind}=${x.n}`).join(', '));
  } catch (e) {
    await client.query('rollback');
    console.error('Failed, nothing was changed:', e.message);
    process.exitCode = 1;
  }
  await client.end();
})();
