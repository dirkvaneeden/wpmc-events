// Adds versioned waiver wording and signed waiver copies to membership applications.
// Run:  node scripts/migrate-membership-waiver.js            (production)
//       node scripts/migrate-membership-waiver.js --staging  (test project)
// Safe to re-run. Run it on the TEST project first.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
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

// Reads a constant (string or array of strings) out of src/lib/membershipForm.ts so version 1 is the wording
// that is on the form today.
function grabConstant(source, name) {
  const start = source.indexOf('export const ' + name);
  if (start < 0) throw new Error('Could not find ' + name + ' in src/lib/membershipForm.ts');
  let j = source.indexOf('=', start) + 1;
  while (/\s/.test(source[j])) j++;
  const isArray = source[j] === '[';
  let depth = 0;
  let quote = null;
  for (let k = j; k < source.length; k++) {
    const c = source[k];
    if (quote) {
      if (c === '\\') k++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      continue;
    }
    if (isArray) {
      if (c === '[') depth++;
      if (c === ']' && --depth === 0) return new Function('return ' + source.slice(j, k + 1))();
    } else if (c === ';') {
      return new Function('return ' + source.slice(j, k))();
    }
  }
  throw new Error('Could not read ' + name);
}

const hashOf = (title, notice, paragraphs, minor) =>
  crypto
    .createHash('sha256')
    .update(title + '\n' + (notice || '') + '\n' + paragraphs.join('\n') + '\n' + (minor || ''), 'utf8')
    .digest('hex');

const SQL = `
-- ===== Waiver wording versions (immutable once published) =====
create table if not exists membership_waiver_versions (
  id            uuid primary key default gen_random_uuid(),
  version       int  not null unique,
  title         text not null,
  notice        text not null default '',
  paragraphs    text[] not null,
  minor_text    text not null default '',
  content_hash  text not null,
  is_active     boolean not null default false,
  published_at  timestamptz not null default now(),
  published_by  text
);
create unique index if not exists membership_waiver_one_active
  on membership_waiver_versions ((true)) where is_active;

-- A published version can never be edited or deleted; only its active flag can change.
create or replace function membership_waiver_immutable()
returns trigger language plpgsql as $$
begin
  if TG_OP = 'DELETE' then
    raise exception 'Waiver versions cannot be deleted';
  end if;
  if NEW.version is distinct from OLD.version
     or NEW.title is distinct from OLD.title
     or NEW.notice is distinct from OLD.notice
     or NEW.paragraphs is distinct from OLD.paragraphs
     or NEW.minor_text is distinct from OLD.minor_text
     or NEW.content_hash is distinct from OLD.content_hash then
    raise exception 'Waiver versions cannot be edited. Publish a new version instead.';
  end if;
  return NEW;
end $$;
drop trigger if exists trg_membership_waiver_immutable on membership_waiver_versions;
create trigger trg_membership_waiver_immutable before update or delete on membership_waiver_versions
  for each row execute function membership_waiver_immutable();

alter table membership_waiver_versions enable row level security;
drop policy if exists waiver_admin_read on membership_waiver_versions;
create policy waiver_admin_read on membership_waiver_versions for select to authenticated using (is_admin());
-- (no insert / update / delete policies: changes only happen through publish_waiver_version, or the server)

drop function if exists publish_waiver_version(text, text[], text);
create or replace function publish_waiver_version(p_title text, p_notice text, p_paragraphs text[], p_minor_text text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_next int;
  v_id uuid;
  v_hash text;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  if coalesce(trim(p_title), '') = '' or coalesce(array_length(p_paragraphs, 1), 0) = 0 then
    raise exception 'Enter a title and the waiver text';
  end if;
  select coalesce(max(version), 0) + 1 into v_next from membership_waiver_versions;
  v_hash := encode(sha256(convert_to(
              trim(p_title) || E'\\n' || coalesce(trim(p_notice), '') || E'\\n' || array_to_string(p_paragraphs, E'\\n') || E'\\n' || coalesce(p_minor_text, ''),
              'UTF8')), 'hex');
  update membership_waiver_versions set is_active = false where is_active;
  insert into membership_waiver_versions (version, title, notice, paragraphs, minor_text, content_hash, is_active, published_by)
    values (v_next, trim(p_title), coalesce(trim(p_notice), ''), p_paragraphs, coalesce(p_minor_text, ''), v_hash, true,
            coalesce(auth.jwt() ->> 'email', 'admin'))
    returning id into v_id;
  return v_id;
end $$;

-- ===== Signed copies on applications =====
alter table membership_applications add column if not exists waiver_version_id uuid references membership_waiver_versions(id);
alter table membership_applications add column if not exists signed_copies jsonb not null default '[]'::jsonb;
alter table membership_applications add column if not exists signed_copy_checked_at timestamptz;
alter table membership_applications add column if not exists signed_copy_checked_by text;

create table if not exists membership_signed_copy_log (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid not null,
  action          text not null,
  actor           text,
  detail          text,
  created_at      timestamptz not null default now()
);
create index if not exists membership_signed_copy_log_app_idx on membership_signed_copy_log (application_id, created_at desc);
alter table membership_signed_copy_log enable row level security;
drop policy if exists signed_log_read   on membership_signed_copy_log;
drop policy if exists signed_log_insert on membership_signed_copy_log;
create policy signed_log_read   on membership_signed_copy_log for select to authenticated using (is_admin());
create policy signed_log_insert on membership_signed_copy_log for insert to authenticated with check (is_admin());

create or replace function set_signed_copy_checked(p_app_id uuid, p_checked boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_app membership_applications%rowtype;
  v_who text := coalesce(auth.jwt() ->> 'email', 'admin');
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  select * into v_app from membership_applications where id = p_app_id for update;
  if not found then raise exception 'Application not found'; end if;
  if p_checked and jsonb_array_length(v_app.signed_copies) = 0 then
    raise exception 'No signed waiver has been uploaded yet';
  end if;
  update membership_applications
     set signed_copy_checked_at = case when p_checked then now() else null end,
         signed_copy_checked_by = case when p_checked then v_who else null end
   where id = p_app_id;
  insert into membership_signed_copy_log (application_id, action, actor)
    values (p_app_id, case when p_checked then 'checked' else 'unchecked' end, v_who);
end $$;

-- Approval now also needs the signed waiver to have been checked (only for applications that use the signed form)
create or replace function approve_membership(p_app_id uuid, p_member_no text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_app membership_applications%rowtype;
  v_seq int;
  v_prefix int;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  select * into v_app from membership_applications where id = p_app_id for update;
  if not found then raise exception 'Application not found'; end if;
  if v_app.payment_confirmed_at is null then
    raise exception 'Confirm payment before approving';
  end if;
  if v_app.waiver_version_id is not null and v_app.signed_copy_checked_at is null then
    raise exception 'Check the signed waiver before approving';
  end if;
  if p_member_no !~ '^[0-9]{2}/[0-9]{5}$' then
    raise exception 'Member number must look like 26/52311';
  end if;
  if exists (select 1 from membership_applications
              where member_no = p_member_no and id <> p_app_id) then
    raise exception 'Member number % is already in use', p_member_no;
  end if;
  update membership_applications
     set status = 'approved', member_no = p_member_no,
         approved_at = now(), approved_by = coalesce(auth.jwt() ->> 'email', 'admin')
   where id = p_app_id;
  v_prefix := split_part(p_member_no, '/', 1)::int;
  v_seq    := split_part(p_member_no, '/', 2)::int;
  if v_prefix = v_app.year % 100 then
    update membership_years set last_member_no = greatest(last_member_no, v_seq)
     where year = v_app.year;
  end if;
end $$;

revoke all on function publish_waiver_version(text, text, text[], text) from public, anon;
revoke all on function set_signed_copy_checked(uuid, boolean) from public, anon;
revoke all on function approve_membership(uuid, text) from public, anon;
grant execute on function publish_waiver_version(text, text, text[], text) to authenticated;
grant execute on function set_signed_copy_checked(uuid, boolean) to authenticated;
grant execute on function approve_membership(uuid, text) to authenticated;
`;

(async () => {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL missing.');
    process.exit(1);
  }
  const formFile = path.join(process.cwd(), 'src', 'lib', 'membershipForm.ts');
  const source = fs.readFileSync(formFile, 'utf8');
  const title = grabConstant(source, 'WAIVER_TITLE');
  const paragraphs = grabConstant(source, 'WAIVER_PARAGRAPHS');
  const minor = grabConstant(source, 'MINOR_WAIVER_TEXT');

  console.log('Running against: ' + new URL(process.env.DATABASE_URL).host);
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('begin');
    await client.query(SQL);
    const { rows } = await client.query('select count(*)::int n from membership_waiver_versions');
    if (rows[0].n === 0) {
      await client.query(
        `insert into membership_waiver_versions (version, title, notice, paragraphs, minor_text, content_hash, is_active, published_by)
         values (1, $1, '', $2, $3, $4, true, 'initial wording from the application form')`,
        [title, paragraphs, minor, hashOf(title, '', paragraphs, minor)]
      );
      console.log('Version 1 created from the current wording (' + paragraphs.length + ' paragraphs).');
    }
    await client.query('commit');
    const v = await client.query('select version, left(content_hash, 8) h from membership_waiver_versions where is_active');
    console.log('Done. Active waiver version: ' + (v.rows[0] ? v.rows[0].version + ' (fingerprint ' + v.rows[0].h + ')' : 'none'));
  } catch (e) {
    await client.query('rollback');
    console.error('Failed, nothing was changed:', e.message);
    process.exitCode = 1;
  }
  await client.end();
})();
