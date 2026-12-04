// Fixed price review dates (day and month, the same every year), editable by admins.
// Run:  node scripts/migrate-membership-review-dates.js            (production)
//       node scripts/migrate-membership-review-dates.js --staging  (test project)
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
create table if not exists membership_review_dates (
  id     serial primary key,
  month  smallint not null check (month between 1 and 12),
  day    smallint not null check (day between 1 and 31),
  unique (month, day)
);

alter table membership_review_dates enable row level security;
drop policy if exists review_dates_admin on membership_review_dates;
create policy review_dates_admin on membership_review_dates for all to authenticated
  using (is_admin()) with check (is_admin());

-- Only seeded once: after that the admins own the list
insert into membership_review_dates (month, day)
select v.m, 1 from (values (4), (7), (10)) as v(m)
where not exists (select 1 from membership_review_dates);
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
    const { rows } = await client.query('select month, day from membership_review_dates order by month, day');
    console.log('Done. Review dates: ' + rows.map((r) => r.day + '/' + r.month).join(', '));
  } catch (e) {
    await client.query('rollback');
    console.error('Failed, nothing was changed:', e.message);
    process.exitCode = 1;
  }
  await client.end();
})();
