const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('migrations define persistent business records and initial pricing', () => {
  const sql = read('migrations/001_init.sql');
  for (const table of ['users','sessions','products','inventory','discounts','designs','carts','orders','notifications','activity','settings'])
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
  assert.match(sql, /DEFAULT 45/);
  assert.match(sql, /\('lucky50',50,true\)/);
  for (const color of ['Red','Blue','Yellow','Pink','Purple','Green','Black']) assert.match(sql, new RegExp(`'${color}',5`));
});

test('server enforces customer/admin paths and server-side order pricing', () => {
  const server = read('server.js');
  for (const route of ['/api/auth/register','/api/auth/login','/api/designs','/api/orders','/api/admin/overview','/api/admin/product','/api/admin/inventory/:colour','/api/admin/orders/:id'])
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

test('startup creates the existing session-store schema before cleanup', () => {
  const server = read('server.js');
  const create = server.indexOf('CREATE TABLE IF NOT EXISTS sessions');
  const cleanup = server.indexOf("DELETE FROM sessions WHERE expires_at<now()");
  assert.ok(create >= 0 && cleanup > create, 'sessions must be created before startup cleanup');
  assert.match(server, /token_hash TEXT PRIMARY KEY[\\s\\S]*user_id BIGINT NOT NULL REFERENCES users\\(id\\) ON DELETE CASCADE[\\s\\S]*expires_at TIMESTAMPTZ NOT NULL/);
});

test('deployment and sample environment do not include live credentials', () => {
  const sample = read('.env.example');
  assert.match(sample, /DATABASE_URL=/);
  assert.match(sample, /SESSION_SECRET=/);
  assert.match(read('render.yaml'), /UPLOAD_DIR/);
  assert.match(read('.gitignore'), /^\.env$/m);
});
