CREATE TABLE IF NOT EXISTS users (
 id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer','admin')), phone TEXT DEFAULT '', address JSONB NOT NULL DEFAULT '{}'::jsonb,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS products (
 id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL DEFAULT 'Custom MTB Top Cap', base_price NUMERIC(10,2) NOT NULL DEFAULT 45 CHECK(base_price>=0),
 engraving_surcharge NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK(engraving_surcharge>=0), active BOOLEAN NOT NULL DEFAULT true, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS inventory (
 colour TEXT PRIMARY KEY, stock INTEGER NOT NULL DEFAULT 5 CHECK(stock>=0), available BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS discounts (
 code TEXT PRIMARY KEY, percent INTEGER NOT NULL CHECK(percent BETWEEN 0 AND 100), active BOOLEAN NOT NULL DEFAULT true,
 starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, max_uses INTEGER, uses INTEGER NOT NULL DEFAULT 0 CHECK(uses>=0)
);
CREATE TABLE IF NOT EXISTS designs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL DEFAULT 'Untitled design', colour TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('standard','custom')),
 document JSONB NOT NULL DEFAULT '{}'::jsonb, preview_path TEXT, original_paths JSONB NOT NULL DEFAULT '[]'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS carts (
 user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 items JSONB NOT NULL DEFAULT '[]'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS orders (
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'new',
 subtotal NUMERIC(10,2) NOT NULL, discount_code TEXT, discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
 total NUMERIC(10,2) NOT NULL, contact JSONB NOT NULL, lines JSONB NOT NULL, private_note TEXT NOT NULL DEFAULT '',
 idempotency_key TEXT UNIQUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id,created_at DESC);
CREATE TABLE IF NOT EXISTS notifications (id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, body TEXT NOT NULL, read_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS activity (id BIGSERIAL PRIMARY KEY, actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL, action TEXT NOT NULL, detail JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value JSONB NOT NULL);
INSERT INTO products(name) SELECT 'Custom MTB Top Cap' WHERE NOT EXISTS(SELECT 1 FROM products);
INSERT INTO inventory(colour,stock) VALUES ('Red',5),('Blue',5),('Yellow',5),('Pink',5),('Purple',5),('Green',5),('Black',5) ON CONFLICT(colour) DO NOTHING;
INSERT INTO discounts(code,percent,active) VALUES ('lucky50',50,true) ON CONFLICT(code) DO NOTHING;
CREATE TABLE IF NOT EXISTS admin_bootstrap (
 id SMALLINT PRIMARY KEY CHECK(id=1), token_hash TEXT NOT NULL, consumed_at TIMESTAMPTZ
);
INSERT INTO admin_bootstrap(id,token_hash) VALUES (1,'4da35ca579136d180f48306b4453a661c95a5728c60f7e88e9ce70707ee64db0') ON CONFLICT(id) DO NOTHING;
