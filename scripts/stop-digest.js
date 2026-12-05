// Stops the daily call that sends the entry digest email.
// Run:  node scripts/stop-digest.js            (production, reads .env.local)
//       node scripts/stop-digest.js --staging  (test project, reads .env.staging)
// To start it again later, run scripts/setup-digest.js and set DIGEST_ENABLED=true.
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

function readDatabaseUrl(file) {
  const text = fs.readFileSync(path.join(__dirname, '..', file), 'utf-8').replace(/^﻿/, '');
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('DATABASE_URL=')) return t.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

(async () => {
  const url = readDatabaseUrl(process.argv.includes('--staging') ? '.env.staging' : '.env.local');
  if (!url) {
    console.error('DATABASE_URL missing.');
    process.exit(1);
  }
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const found = await client.query("select jobid from cron.job where jobname = 'entry-digest-daily'");
    if (found.rowCount === 0) {
      console.log('The digest job was not scheduled, nothing to stop.');
    } else {
      await client.query("select cron.unschedule('entry-digest-daily')");
      console.log('Done. The entry digest email is stopped.');
    }
  } catch (e) {
    console.error('Failed:', e.message);
    process.exitCode = 1;
  }
  await client.end();
})();
