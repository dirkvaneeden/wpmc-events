// Adds the "open membership period" setting.
// Run:  node scripts/migrate-membership-open-year.js        (production)
//       node scripts/migrate-membership-open-year.js --staging   (test project)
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
alter table membership_years add column if not exists is_open boolean not null default false;

-- At most one period can be open at a time
create unique index if not exists membership_years_one_open on membership_years ((true)) where is_open;

-- Admin-only: open one period (closing any other), or pass null to close all
create or replace function set_open_membership_year(p_year int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then
    raise exception 'Not allowed';
  end if;
  if p_year is not null and not exists (select 1 from membership_years where year = p_year) then
    raise exception 'There is no price list for %', p_year;
  end if;
  update membership_years set is_open = false where is_open;
  if p_year is not null then
    update membership_years set is_open = true where year = p_year;
  end if;
end $$;

revoke all on function set_open_membership_year(int) from public, anon;
grant execute on function set_open_membership_year(int) to authenticated;

-- First run only: keep today's behaviour by opening the current calendar year (or the latest price list)
update membership_years set is_open = true
where year = coalesce(
    (select year from membership_years where year = extract(year from now())::int),
    (select max(year) from membership_years))
  and not exists (select 1 from membership_years where is_open);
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
    const r = await client.query('select year from membership_years where is_open');
    console.log('Done. Open period: ' + (r.rows[0] ? r.rows[0].year : 'none'));
  } catch (e) {
    await client.query('rollback');
    console.error('Failed, nothing was changed:', e.message);
    process.exitCode = 1;
  }
  await client.end();
})();
