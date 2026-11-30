const { Pool } = require('pg');
const { initializeDatabase } = require('./database');
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before migrating.');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined });
(async () => {
  try { await initializeDatabase(pool); console.log('Database schema is ready.'); }
  finally { await pool.end(); }
})().catch(error => { console.error(error); process.exit(1); });

