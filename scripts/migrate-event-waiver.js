// Adds signed waiver copies to event entries (same versioned wording as membership).
// Run the membership waiver migration first.
// Run:  node scripts/migrate-event-waiver.js            (production)
//       node scripts/migrate-event-waiver.js --staging  (test project)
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
do $$ begin
  if to_regclass('public.membership_waiver_versions') is null then
    raise exception 'Run scripts/migrate-membership-waiver.js first';
  end if;
end $$;

alter table event_entries add column if not exists waiver_version_id uuid references membership_waiver_versions(id);
alter table event_entries add column if not exists signed_copies jsonb not null default '[]'::jsonb;
alter table event_entries add column if not exists signed_copy_checked_at timestamptz;
alter table event_entries add column if not exists signed_copy_checked_by text;

create table if not exists event_signed_copy_log (
  id          uuid primary key default gen_random_uuid(),
  entry_id    uuid not null,
  action      text not null,
  actor       text,
  detail      text,
  created_at  timestamptz not null default now()
);
create index if not exists event_signed_copy_log_entry_idx on event_signed_copy_log (entry_id, created_at desc);
alter table event_signed_copy_log enable row level security;
drop policy if exists event_signed_log_read   on event_signed_copy_log;
drop policy if exists event_signed_log_insert on event_signed_copy_log;
create policy event_signed_log_read   on event_signed_copy_log for select to authenticated using (is_admin());
create policy event_signed_log_insert on event_signed_copy_log for insert to authenticated with check (is_admin());

-- Protects the waiver evidence:
--  * a driver cannot tick "signature checked" or change the signed copies after the entry is made
--  * a new entry must use the wording that is in force, and its files must be in the driver's own folder
--  * an entry with a signed waiver cannot be marked PAID until an admin has checked the signature
create or replace function event_entries_waiver_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_privileged boolean := coalesce(auth.role(), '') = 'service_role' or is_admin();
  v_active uuid;
  v_item jsonb;
begin
  if not v_privileged then
    if TG_OP = 'INSERT' then
      NEW.signed_copy_checked_at := null;
      NEW.signed_copy_checked_by := null;
      if NEW.waiver_version_id is not null then
        select id into v_active from membership_waiver_versions where is_active;
        if NEW.waiver_version_id is distinct from v_active then
          raise exception 'The waiver wording was updated. Please download the new form, sign it, and upload it again.';
        end if;
        for v_item in select * from jsonb_array_elements(NEW.signed_copies) loop
          if (v_item ->> 'path') is null or (v_item ->> 'path') not like 'signed-waivers/' || NEW.driver_id::text || '/%' then
            raise exception 'Invalid signed waiver file';
          end if;
        end loop;
      else
        NEW.signed_copies := '[]'::jsonb;
      end if;
    else
      NEW.waiver_version_id := OLD.waiver_version_id;
      NEW.signed_copies := OLD.signed_copies;
      NEW.signed_copy_checked_at := OLD.signed_copy_checked_at;
      NEW.signed_copy_checked_by := OLD.signed_copy_checked_by;
    end if;
  end if;

  if TG_OP = 'UPDATE' and NEW.status::text = 'PAID' and OLD.status::text is distinct from 'PAID'
     and NEW.waiver_version_id is not null and NEW.signed_copy_checked_at is null then
    raise exception 'Check the signed waiver before capturing payment';
  end if;
  return NEW;
end $$;
drop trigger if exists trg_event_entries_waiver_guard on event_entries;
create trigger trg_event_entries_waiver_guard before insert or update on event_entries
  for each row execute function event_entries_waiver_guard();

create or replace function set_entry_signed_copy_checked(p_entry_id uuid, p_checked boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_entry event_entries%rowtype;
  v_who text := coalesce(auth.jwt() ->> 'email', 'admin');
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  select * into v_entry from event_entries where id = p_entry_id for update;
  if not found then raise exception 'Entry not found'; end if;
  if p_checked and jsonb_array_length(v_entry.signed_copies) = 0 then
    raise exception 'No signed waiver has been uploaded yet';
  end if;
  update event_entries
     set signed_copy_checked_at = case when p_checked then now() else null end,
         signed_copy_checked_by = case when p_checked then v_who else null end
   where id = p_entry_id;
  insert into event_signed_copy_log (entry_id, action, actor)
    values (p_entry_id, case when p_checked then 'checked' else 'unchecked' end, v_who);
end $$;

revoke all on function set_entry_signed_copy_checked(uuid, boolean) from public, anon;
grant execute on function set_entry_signed_copy_checked(uuid, boolean) to authenticated;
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
    console.log('Done. Event entries can now carry signed waiver copies.');
  } catch (e) {
    await client.query('rollback');
    console.error('Failed, nothing was changed:', e.message);
    process.exitCode = 1;
  }
  await client.end();
})();
