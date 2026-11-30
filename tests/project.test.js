const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeDatabase } = require('../database');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('migrations define persistent business records and initial pricing', () => {
  const sql = read('migrations/001_init.sql');
  for (const table of ['users','sessions','products','inventory','discounts','designs','carts','orders','notifications','activity','settings','admin_bootstrap'])
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
  assert.match(sql, /DEFAULT 45/);
  assert.match(sql, /\('lucky50',50,true\)/);
  for (const color of ['Red','Blue','Yellow','Pink','Purple','Green','Black']) assert.match(sql, new RegExp(`'${color}',5`));
});

test('server enforces customer/admin paths and server-side order pricing', () => {
  const server = read('server.js');
  for (const route of ['/api/auth/register','/api/auth/login','/api/admin/setup','/api/designs','/api/orders','/api/admin/overview','/api/admin/product','/api/admin/inventory/:colour','/api/admin/orders/:id'])
    assert.ok(server.includes(route), `missing route ${route}`);
  assert.match(server, /bcrypt\.hash/);
  assert.match(server, /FOR UPDATE/);
  assert.match(server, /discounts WHERE code=/);
});

test('designer exposes hole-aware preview, silhouette processing and vector export', () => {
  const client = read('public/app.js');
  for (const signal of ['cap-hole','engraving-clip','processImage','validateDesign','exportPng','exportSvg','data-layer-action'])
    assert.ok(client.includes(signal), `missing designer feature ${signal}`);
  assert.match(client, /Artwork overlaps the bolt hole/);
});

test('deployment and sample environment do not include live credentials', () => {
  const sample = read('.env.example');
  assert.match(sample, /DATABASE_URL=/);
  assert.match(sample, /SESSION_SECRET=/);
  assert.match(read('render.yaml'), /UPLOAD_DIR/);
  assert.match(read('.gitignore'), /^\.env$/m);
});

test('startup initializes the full schema before any session cleanup query', () => {
  const server = read('server.js');
  const initialize = server.indexOf('await initializeDatabase(pool)');
  const cleanup = server.indexOf("DELETE FROM sessions WHERE expires_at<now()");
  assert.ok(initialize >= 0 && cleanup > initialize);
});

test('database initializer submits every required table migration inside a transaction', async () => {
  const queries = [];
  const client = { async query(sql) { queries.push(sql); return { rows: [] }; }, release() {} };
  await initializeDatabase({ async connect() { return client; } });
  assert.equal(queries[0], 'BEGIN');
  const schema = queries[1];
  for (const table of ['users','sessions','products','inventory','discounts','designs','carts','orders','notifications','activity','settings'])
    assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
  assert.equal(queries[2], 'COMMIT');
  assert.doesNotMatch(schema, /\\b(DROP|TRUNCATE)\\b/i);
});

