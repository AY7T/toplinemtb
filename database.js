'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** Apply the idempotent base schema before the HTTP server accepts requests. */
async function initializeDatabase(pool) {
  const schemaPath = path.join(__dirname, 'migrations', '001_init.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');
  if (!schema.trim()) throw new Error(`Database schema is empty: ${schemaPath}`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(schema);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw new Error('Could not initialize the TOPLINE database schema.', { cause: error });
  } finally {
    client.release();
  }
}

module.exports = { initializeDatabase };

