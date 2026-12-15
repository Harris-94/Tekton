import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const supabase = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL,
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
);

function parseCsv(filePath) {
  if (!fs.existsSync(filePath)) throw new Error(`File not found: ${filePath}`);
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
  const lines = raw.split(/\r?\n/);
  const headers = splitLine(lines[0]).map((h) => h.trim());
  return lines.slice(1).filter(Boolean).map((line) => {
    const vals = splitLine(line);
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (vals[i] ?? '').trim(); });
    return obj;
  });
}

function splitLine(line) {
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQ = !inQ; }
    else if (ch === ',' && !inQ) { out.push(cur); cur = ''; }
    else { cur += ch; }
  }
  out.push(cur);
  return out;
}

async function run() {
  const email = process.argv[2];
  const password = process.argv[3];
  if (!email || !password) {
    console.error('Usage: node scripts/import-csv.mjs your@email.com yourPassword');
    process.exit(1);
  }

  const { data: auth, error: authErr } = await supabase.auth.signInWithPassword({ email, password });
  if (authErr) throw authErr;

  const clientRows = parseCsv('import-data/clients.csv');
  const payload = clientRows
    .map((c) => ({
      user_id: auth.user.id,
      contact_name: c['Contact Name'] || c.contact_name || null,
      business_name: c['Business Name'] || c.business_name || null,
      address_1: c['Address 1'] || c.address_1 || null,
      address_2: c['Address 2'] || c.address_2 || null,
      phone: c['Phone #'] || c.phone || null,
      email_1: c['e-mail 1'] || c.email_1 || null,
      email_2: c['e-mail 2'] || c.email_2 || null,
      notes: c['Notes'] || c.notes || null,
    }))
    .filter((row) => row.contact_name || row.business_name);

  if (payload.length === 0) {
    console.log('No valid client rows found.');
    return;
  }

  const { error } = await supabase.from('clients').insert(payload);
  if (error) throw error;
  console.log(`Successfully imported ${payload.length} clients!`);
}

run().catch((err) => { console.error('Import failed:', err.message); process.exit(1); });
