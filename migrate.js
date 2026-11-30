const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before migrating.');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined });
(async () => {
  try { await pool.query(fs.readFileSync(path.join(__dirname, 'migrations/001_init.sql'), 'utf8')); console.log('Database schema is ready.'); }
  finally { await pool.end(); }
})().catch(error => { console.error(error); process.exit(1); });
