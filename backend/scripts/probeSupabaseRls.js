/**
 * Non-destructive check that the Supabase REST API rejects writes for a given
 * key. Usage (the key is read from the environment, never passed on argv):
 *
 *   PROBE_KEY=<anon/publishable key> node scripts/probeSupabaseRls.js
 *
 * SUPABASE_URL is read from backend/.env or the environment.
 *
 * Each probe POSTs a row that is deliberately invalid. Postgres evaluates the
 * RLS WITH CHECK before table constraints, so:
 *   42501 (RLS violation)            -> write DENIED  (good)
 *   23502 / 23514 / 23503 (constraint) -> RLS ALLOWED the insert (VULNERABLE)
 * Because the row is invalid it is never stored even when RLS allows it.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const key = process.env.PROBE_KEY;

if (!url || !key) {
  console.error('Set SUPABASE_URL (or backend/.env) and PROBE_KEY.');
  process.exit(2);
}

const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  'Content-Type': 'application/json',
  Prefer: 'return=minimal',
};

const writeProbes = [
  { table: 'products', body: {} }, // missing NOT NULL columns
  { table: 'categories', body: {} },
  { table: 'reviews', body: { product_id: -1, author_name: 'probe', rating: 99 } },
  { table: 'advertisements', body: { media_url: 'x', media_type: 'bogus' } },
  { table: 'analytics', body: {} },
  { table: 'users', body: {} },
];

const classify = (status, json) => {
  const code = json && json.code;
  if (status === 401 || status === 403 || code === '42501') return 'DENIED';
  if (['23502', '23514', '23503', '23505', '22P02'].includes(code)) return 'VULNERABLE (RLS allowed the insert)';
  return `UNCLEAR (status ${status}, code ${code || 'n/a'})`;
};

(async () => {
  let vulnerable = false;

  for (const { table, body } of writeProbes) {
    const res = await fetch(`${url}/rest/v1/${table}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    const verdict = classify(res.status, json);
    if (verdict.startsWith('VULNERABLE')) vulnerable = true;
    console.log(`INSERT ${table.padEnd(15)} -> ${verdict}`);
  }

  // Counter RPC: calling it with an unknown counter would create a row if allowed,
  // so only report the HTTP outcome of a call that is expected to be refused.
  const rpc = await fetch(`${url}/rest/v1/rpc/increment_analytics`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ counter_id: null }), // NULL id violates the PK, nothing is stored
  });
  const rpcJson = await rpc.json().catch(() => null);
  const rpcDenied = rpc.status === 401 || rpc.status === 403 || (rpcJson && rpcJson.code === '42501');
  console.log(`RPC    increment_analytics -> ${rpcDenied ? 'DENIED' : `VULNERABLE or unclear (status ${rpc.status}, code ${rpcJson && rpcJson.code})`}`);
  if (!rpcDenied) vulnerable = true;

  const users = await fetch(`${url}/rest/v1/users?select=id&limit=1`, { headers });
  const usersJson = await users.json().catch(() => null);
  const leaked = Array.isArray(usersJson) && usersJson.length > 0;
  console.log(`SELECT users           -> ${leaked ? 'VULNERABLE (rows returned)' : 'no rows / denied'}`);
  if (leaked) vulnerable = true;

  console.log(vulnerable ? '\nRESULT: key can write or read protected data.' : '\nRESULT: all probes rejected.');
  process.exit(vulnerable ? 1 : 0);
})();
