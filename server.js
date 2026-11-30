'use strict';
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const multer = require('multer');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { initializeDatabase } = require('./database');

const app = express();
const port = Number(process.env.PORT || 3000);
const uploadDir = path.resolve(process.env.UPLOAD_DIR || './uploads');
const sessionSecret = process.env.SESSION_SECRET || 'development-only-change-this-session-secret';
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
if (sessionSecret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters.');
fs.mkdirSync(uploadDir, { recursive: true });
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined, max: 10, idleTimeoutMillis: 30000 });
const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const colors = ['Red','Blue','Yellow','Pink','Purple','Green','Black'];
const publicUser = u => ({ id:u.id, name:u.name, email:u.email, role:u.role, phone:u.phone || '', address:u.address || {} });
const hash = v => crypto.createHash('sha256').update(v).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const signToken = raw => `${raw}.${crypto.createHmac('sha256',sessionSecret).update(raw).digest('base64url')}`;
function readSession(req){const value=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('tl_session='))?.slice(11);if(!value)return null;try{const [raw,signature]=decodeURIComponent(value).split('.');if(!raw||!signature)return null;const expected=crypto.createHmac('sha256',sessionSecret).update(raw).digest('base64url');const a=Buffer.from(signature),b=Buffer.from(expected);return a.length===b.length&&crypto.timingSafeEqual(a,b)?raw:null;}catch{return null;}}

app.disable('x-powered-by');
app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : false);
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc:["'self'"], styleSrc:["'self'","'unsafe-inline'",'https://fonts.googleapis.com'], fontSrc:["'self'",'https://fonts.gstatic.com'], scriptSrc:["'self'"], imgSrc:["'self'","data:","blob:"], connectSrc:["'self'"], objectSrc:["'none'"], upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null } }, crossOriginEmbedderPolicy:false }));
app.use(express.json({ limit:'1mb' }));
app.use((req,res,next) => {
  if (['POST','PUT','PATCH','DELETE'].includes(req.method) && req.headers.origin) {
    const expected = `${req.protocol}://${req.get('host')}`;
    if (req.headers.origin !== expected) return res.status(403).json({error:'Request origin rejected.'});
  }
  next();
});
app.use('/uploads', express.static(uploadDir, { fallthrough:false, dotfiles:'deny', maxAge:'1d', setHeaders(res,filePath){ res.setHeader('X-Content-Type-Options','nosniff'); if(filePath.toLowerCase().endsWith('.svg'))res.setHeader('Content-Disposition','attachment'); } }));
app.use(express.static(path.join(__dirname,'public'), { extensions:['html'] }));
const loginLimiter = rateLimit({ windowMs:15*60*1000, limit:12, standardHeaders:true, legacyHeaders:false, message:{error:'Too many attempts. Please wait and try again.'} });

const userQuery = `SELECT u.id,u.name,u.email,u.role,u.phone,u.address FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>now()`;
const requireAuth = asyncRoute(async (req,res,next) => {
  const raw = readSession(req);
  if (!raw) return res.status(401).json({error:'Please sign in to continue.'});
  const result = await pool.query(userQuery,[hash(raw)]);
  if (!result.rowCount) return res.status(401).json({error:'Your session expired. Please sign in again.'});
  req.user = result.rows[0]; req.sessionToken=hash(raw); next();
});
const requireAdmin = (req,res,next) => req.user?.role === 'admin' ? next() : res.status(403).json({error:'Administrator access is required.'});
const authAdmin = [requireAuth, requireAdmin];
const logActivity = (actor,action,detail={}) => pool.query('INSERT INTO activity(actor_id,action,detail) VALUES($1,$2,$3)',[actor,action,JSON.stringify(detail)]).catch(e=>console.error('Activity log error:',e.message));
const cleanEmail = v => String(v||'').trim().toLowerCase();
const validEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const safeAddress = a => ({ line1:String(a?.line1||'').trim().slice(0,160), line2:String(a?.line2||'').trim().slice(0,160), city:String(a?.city||'').trim().slice(0,80), emirate:String(a?.emirate||'').trim().slice(0,60), postalCode:String(a?.postalCode||'').trim().slice(0,30) });

app.get('/api/health', asyncRoute(async (req,res)=>{ await pool.query('SELECT 1'); res.json({status:'ok'}); }));
app.get('/api/store', asyncRoute(async(req,res)=>{
  const [p,i,a]=await Promise.all([pool.query('SELECT id,name,base_price,engraving_surcharge,active FROM products ORDER BY id LIMIT 1'),pool.query('SELECT colour,stock,available FROM inventory ORDER BY array_position($1::text[],colour)',[colors]),pool.query("SELECT value FROM settings WHERE key='announcement'")]);
  res.json({product:p.rows[0],inventory:i.rows,colors,announcement:a.rows[0]?.value||null,tagline:'MAKE IT YOURS. RIDE IT YOUR WAY.'});
}));
app.post('/api/discounts/check',asyncRoute(async(req,res)=>{const code=String(req.body.code||'').trim().toLowerCase();const q=await pool.query("SELECT percent FROM discounts WHERE code=$1 AND active=true AND (starts_at IS NULL OR starts_at<=now()) AND (ends_at IS NULL OR ends_at>=now()) AND (max_uses IS NULL OR uses<max_uses)",[code]);if(!q.rowCount)return res.status(400).json({error:'That discount code is not valid.'});res.json({code,percent:q.rows[0].percent});}));
app.get('/api/me', requireAuth, (req,res)=>res.json({user:publicUser(req.user)}));
app.post('/api/auth/register',loginLimiter,asyncRoute(async(req,res)=>{
 const name=String(req.body.name||'').trim().slice(0,100), email=cleanEmail(req.body.email), password=String(req.body.password||'');
 if(name.length<2||!validEmail(email)||password.length<10||password.length>200) return res.status(400).json({error:'Enter a name, valid email, and password of at least 10 characters.'});
 const client=await pool.connect();
 try {
  await client.query('BEGIN'); const u=await client.query('INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3) RETURNING id,name,email,role,phone,address',[name,email,await bcrypt.hash(password,12)]);
  const raw=token(), expires=new Date(Date.now()+1000*60*60*24*14); await client.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)',[hash(raw),u.rows[0].id,expires]); await client.query('COMMIT');
  res.cookie('tl_session',signToken(raw),{httpOnly:true,secure:process.env.COOKIE_SECURE==='true'||process.env.NODE_ENV==='production',sameSite:'strict',path:'/',expires}); res.status(201).json({user:publicUser(u.rows[0])});
 } catch(e){await client.query('ROLLBACK'); if(e.code==='23505') return res.status(409).json({error:'An account with that email already exists.'}); throw e;} finally{client.release();}
}));
app.post('/api/auth/login',loginLimiter,asyncRoute(async(req,res)=>{
 const email=cleanEmail(req.body.email), password=String(req.body.password||'');
 const q=await pool.query('SELECT id,name,email,role,phone,address,password_hash FROM users WHERE email=$1',[email]);
 if(!q.rowCount||!await bcrypt.compare(password,q.rows[0].password_hash)) return res.status(401).json({error:'Email or password was not recognized.'});
 const raw=token(),expires=new Date(Date.now()+1000*60*60*24*14); await pool.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)',[hash(raw),q.rows[0].id,expires]);
 res.cookie('tl_session',signToken(raw),{httpOnly:true,secure:process.env.COOKIE_SECURE==='true'||process.env.NODE_ENV==='production',sameSite:'strict',path:'/',expires});res.json({user:publicUser(q.rows[0])});
}));
app.post('/api/auth/logout',requireAuth,asyncRoute(async(req,res)=>{await pool.query('DELETE FROM sessions WHERE token_hash=$1',[req.sessionToken]);res.clearCookie('tl_session',{httpOnly:true,secure:process.env.COOKIE_SECURE==='true'||process.env.NODE_ENV==='production',sameSite:'strict',path:'/'});res.json({ok:true});}));
app.patch('/api/account',requireAuth,asyncRoute(async(req,res)=>{
 const name=String(req.body.name||'').trim().slice(0,100),phone=String(req.body.phone||'').trim().slice(0,30),address=safeAddress(req.body.address);
 if(name.length<2) return res.status(400).json({error:'Name must be at least two characters.'});
 const q=await pool.query('UPDATE users SET name=$1,phone=$2,address=$3 WHERE id=$4 RETURNING id,name,email,role,phone,address',[name,phone,JSON.stringify(address),req.user.id]);res.json({user:publicUser(q.rows[0])});
}));
app.get('/api/cart',requireAuth,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT items FROM carts WHERE user_id=$1',[req.user.id]);res.json({items:q.rows[0]?.items||[]});}));
app.put('/api/cart',requireAuth,asyncRoute(async(req,res)=>{const items=Array.isArray(req.body.items)?req.body.items.slice(0,50):[];const filtered=items.filter(x=>colors.includes(x.colour)&&['standard','custom'].includes(x.mode)).map(x=>({colour:x.colour,mode:x.mode,quantity:Math.max(1,Math.min(10,Number.parseInt(x.quantity,10)||1)),designId:/^[0-9a-f-]{36}$/i.test(x.designId||'')?x.designId:null,design:x.design&&typeof x.design==='object'?x.design:{}}));await pool.query('INSERT INTO carts(user_id,items,updated_at) VALUES($1,$2,now()) ON CONFLICT(user_id) DO UPDATE SET items=EXCLUDED.items,updated_at=now()',[req.user.id,JSON.stringify(filtered)]);res.json({items:filtered});}));
app.get('/api/designs',requireAuth,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT id,name,colour,mode,document,preview_path,updated_at FROM designs WHERE user_id=$1 ORDER BY updated_at DESC',[req.user.id]);res.json({designs:q.rows});}));
app.post('/api/designs',requireAuth,asyncRoute(async(req,res)=>{
 const {id,name,colour,mode,document}=req.body; if(!colors.includes(colour)||!['standard','custom'].includes(mode)||!document||typeof document!=='object')return res.status(400).json({error:'Design details are invalid.'});
 const idValid=typeof id==='string'&&/^[0-9a-f-]{36}$/i.test(id);
 let q;
 if(idValid) q=await pool.query('UPDATE designs SET name=$1,colour=$2,mode=$3,document=$4,updated_at=now() WHERE id=$5 AND user_id=$6 RETURNING id,name,colour,mode,document,updated_at',[String(name||'Untitled design').slice(0,80),colour,mode,JSON.stringify(document),id,req.user.id]);
 if(!q?.rowCount) q=await pool.query('INSERT INTO designs(user_id,name,colour,mode,document) VALUES($1,$2,$3,$4,$5) RETURNING id,name,colour,mode,document,updated_at',[req.user.id,String(name||'Untitled design').slice(0,80),colour,mode,JSON.stringify(document)]);
 res.json({design:q.rows[0]});
}));
const storage=multer.diskStorage({destination:(req,file,cb)=>cb(null,uploadDir),filename:(req,file,cb)=>cb(null,`${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`)});
const upload=multer({storage,limits:{fileSize:6*1024*1024,files:1},fileFilter:(req,file,cb)=>['image/png','image/jpeg','image/svg+xml','image/webp'].includes(file.mimetype)?cb(null,true):cb(new Error('Upload a PNG, JPG, SVG, or WEBP image.'))});
app.post('/api/uploads',rateLimit({windowMs:60*60*1000,limit:20,standardHeaders:true,legacyHeaders:false}),upload.single('image'),asyncRoute(async(req,res)=>{
 if(!req.file)return res.status(400).json({error:'Choose an image to upload.'});
 // SVG is served as a download to prevent scripts in user-provided vector files.
 const url=`/uploads/${req.file.filename}`; await pool.query("UPDATE designs SET original_paths=original_paths || $1::jsonb,updated_at=now() WHERE id=$2 AND user_id=$3",[JSON.stringify([url]),req.body.designId,req.user.id]).catch(()=>{});
 res.status(201).json({url,originalName:req.file.originalname,size:req.file.size,mimeType:req.file.mimetype});
}));

app.post('/api/orders',requireAuth,asyncRoute(async(req,res)=>{
 const cart=Array.isArray(req.body.items)?req.body.items.slice(0,20):[],key=String(req.headers['idempotency-key']||'').slice(0,100),contact=req.body.contact||{};
 if(!cart.length||!key)return res.status(400).json({error:'Your basket or order reference is missing.'});
 if(!String(contact.name||'').trim()||!validEmail(cleanEmail(contact.email))||!String(contact.phone||'').trim()||!String(contact.address||'').trim()||!String(contact.emirate||'').trim())return res.status(400).json({error:'Complete your name, email, phone, address, and emirate.'});
 const client=await pool.connect();
 try{
  await client.query('BEGIN'); const existing=await client.query('SELECT id,total,status FROM orders WHERE idempotency_key=$1',[key]); if(existing.rowCount){await client.query('COMMIT');return res.json({order:existing.rows[0],duplicate:true});}
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[key]);
  const duplicate=await client.query('SELECT id,total,status FROM orders WHERE idempotency_key=$1',[key]);if(duplicate.rowCount){await client.query('COMMIT');return res.json({order:duplicate.rows[0],duplicate:true});}
  const prod=(await client.query('SELECT id,base_price,engraving_surcharge,active FROM products ORDER BY id LIMIT 1 FOR UPDATE')).rows[0]; if(!prod?.active)throw Object.assign(new Error('This product is currently unavailable.'),{status:409});
  const totalByColour=new Map(); let subtotal=0,lines=[];
  for(const item of cart){if(!colors.includes(item.colour))throw Object.assign(new Error('A selected colour is not available.'),{status:400}); const qty=Math.max(1,Math.min(10,Number.parseInt(item.quantity,10)||1)),mode=item.mode==='custom'?'custom':'standard'; const unit=Number(prod.base_price)+(mode==='custom'?Number(prod.engraving_surcharge):0); subtotal+=unit*qty;totalByColour.set(item.colour,(totalByColour.get(item.colour)||0)+qty);lines.push({colour:item.colour,quantity:qty,mode,designId:/^[0-9a-f-]{36}$/i.test(item.designId||'')?item.designId:null,unitPrice:unit,design:item.design||{}});}
  for(const [colour,qty] of totalByColour){const inv=await client.query('SELECT stock,available FROM inventory WHERE colour=$1 FOR UPDATE',[colour]);if(!inv.rowCount||!inv.rows[0].available||inv.rows[0].stock<qty)throw Object.assign(new Error(`${colour} is out of stock for that quantity.`),{status:409}); await client.query('UPDATE inventory SET stock=stock-$1 WHERE colour=$2',[qty,colour]);}
  let discount=0,discountCode=null;if(req.body.discountCode){discountCode=String(req.body.discountCode).trim().toLowerCase();const d=await client.query("SELECT * FROM discounts WHERE code=$1 AND active=true AND (starts_at IS NULL OR starts_at<=now()) AND (ends_at IS NULL OR ends_at>=now()) AND (max_uses IS NULL OR uses<max_uses) FOR UPDATE",[discountCode]);if(!d.rowCount)throw Object.assign(new Error('That discount code is not valid.'),{status:400});discount=Math.round(subtotal*d.rows[0].percent)/100;await client.query('UPDATE discounts SET uses=uses+1 WHERE code=$1',[discountCode]);}
  const contactInfo={name:String(contact.name).trim().slice(0,100),email:cleanEmail(contact.email),phone:String(contact.phone).trim().slice(0,30),address:String(contact.address).trim().slice(0,240),emirate:String(contact.emirate).trim().slice(0,60)};
  const order=await client.query('INSERT INTO orders(user_id,subtotal,discount_code,discount_amount,total,contact,lines,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,status,total,created_at',[req.user.id,subtotal,discountCode,discount,subtotal-discount,JSON.stringify(contactInfo),JSON.stringify(lines),key]);
  await client.query('INSERT INTO notifications(user_id,title,body) VALUES($1,$2,$3)',[req.user.id,'Order received',`Your test order #${order.rows[0].id} has been recorded.`]); await client.query('COMMIT');res.status(201).json({order:order.rows[0]});
 }catch(e){await client.query('ROLLBACK');return res.status(e.status||500).json({error:e.status?e.message:'Could not place the order. Please try again.'});}finally{client.release();}
}));
app.get('/api/orders',requireAuth,asyncRoute(async(req,res)=>{const q=req.user.role==='admin'?await pool.query('SELECT o.*,u.name AS customer_name,u.email AS customer_email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 500'):await pool.query('SELECT id,status,subtotal,discount_code,discount_amount,total,contact,lines,created_at,updated_at FROM orders WHERE user_id=$1 ORDER BY created_at DESC',[req.user.id]);res.json({orders:q.rows});}));
app.get('/api/orders/:id',requireAuth,asyncRoute(async(req,res)=>{const q=req.user.role==='admin'?await pool.query('SELECT o.*,u.name AS customer_name,u.email AS customer_email,u.phone AS customer_phone,u.address AS customer_address FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=$1',[req.params.id]):await pool.query('SELECT id,user_id,status,subtotal,discount_code,discount_amount,total,contact,lines,created_at,updated_at FROM orders WHERE id=$1',[req.params.id]);if(!q.rowCount|| (req.user.role!=='admin'&&Number(q.rows[0].user_id)!==Number(req.user.id)))return res.status(404).json({error:'Order not found.'});res.json({order:q.rows[0]});}));
app.get('/api/notifications',requireAuth,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT id,title,body,read_at,created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[req.user.id]);res.json({notifications:q.rows});}));

const ADMIN_EMAIL='abdullayehya12@gmail.com';
app.post('/api/admin/setup',loginLimiter,asyncRoute(async(req,res)=>{
 const email=cleanEmail(req.body.email),rawKey=String(req.body.setupKey||''),password=String(req.body.password||''),confirm=String(req.body.confirmPassword||'');
 if(email!==ADMIN_EMAIL||!validEmail(email))return res.status(400).json({error:'Use the owner email shown on this page.'});
 if(!/^[a-f0-9]{64}$/i.test(rawKey))return res.status(400).json({error:'The one-time setup key is invalid.'});
 if(password.length<12||password.length>200)return res.status(400).json({error:'Choose a password with at least 12 characters.'});
 if(password!==confirm)return res.status(400).json({error:'The passwords do not match.'});
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  if((await client.query("SELECT 1 FROM users WHERE role='admin' LIMIT 1")).rowCount)throw Object.assign(new Error('Admin setup has already been completed.'),{status:409});
  const boot=await client.query('SELECT token_hash,consumed_at FROM admin_bootstrap WHERE id=1 FOR UPDATE');
  if(!boot.rowCount||boot.rows[0].consumed_at)throw Object.assign(new Error('This one-time setup has already been used.'),{status:409});
  const supplied=Buffer.from(hash(rawKey),'hex'),expected=Buffer.from(boot.rows[0].token_hash,'hex');
  if(supplied.length!==expected.length||!crypto.timingSafeEqual(supplied,expected))throw Object.assign(new Error('The one-time setup key is invalid.'),{status:403});
  const passwordHash=await bcrypt.hash(password,12),existing=await client.query('SELECT id FROM users WHERE lower(email)=lower($1) FOR UPDATE',[ADMIN_EMAIL]);
  let user;
  if(existing.rowCount)user=await client.query("UPDATE users SET role='admin',password_hash=$1 WHERE id=$2 RETURNING id,name,email,role,phone,address",[passwordHash,existing.rows[0].id]);
  else user=await client.query("INSERT INTO users(name,email,password_hash,role) VALUES('TOPLINE Administrator',$1,$2,'admin') RETURNING id,name,email,role,phone,address",[ADMIN_EMAIL,passwordHash]);
  await client.query('UPDATE admin_bootstrap SET consumed_at=now() WHERE id=1');
  await client.query('INSERT INTO activity(actor_id,action,detail) VALUES($1,$2,$3)',[user.rows[0].id,'admin.first_setup',{email:ADMIN_EMAIL}]);
  const raw=token(),expires=new Date(Date.now()+1000*60*60*24*14);
  await client.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)',[hash(raw),user.rows[0].id,expires]);
  await client.query('COMMIT');
  res.cookie('tl_session',signToken(raw),{httpOnly:true,secure:process.env.COOKIE_SECURE==='true'||process.env.NODE_ENV==='production',sameSite:'strict',path:'/',expires});
  return res.status(201).json({ok:true,user:publicUser(user.rows[0])});
 }catch(e){await client.query('ROLLBACK');if(e.code==='23505')return res.status(409).json({error:'An account with that email already exists.'});if(e.status)return res.status(e.status).json({error:e.message});throw e;}finally{client.release();}
}));
app.get('/api/admin/overview',...authAdmin,asyncRoute(async(req,res)=>{
 const [stats,orders,inventory,customers,chart]=await Promise.all([
  pool.query("SELECT COUNT(*)::int AS orders,COUNT(*) FILTER(WHERE status='new')::int AS new_orders,COALESCE(SUM(total),0)::numeric(10,2) AS revenue,(SELECT COUNT(*)::int FROM users WHERE role='customer') AS customers FROM orders"),
  pool.query('SELECT o.id,o.status,o.total,o.created_at,u.name AS customer_name,u.email AS customer_email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 8'),
  pool.query('SELECT colour,stock,available FROM inventory ORDER BY array_position($1::text[],colour)',[colors]),
  pool.query('SELECT id,name,email,phone,created_at FROM users WHERE role=\'customer\' ORDER BY created_at DESC LIMIT 8'),
  pool.query("SELECT to_char(day,'YYYY-MM-DD') AS day,COALESCE(SUM(o.total),0)::numeric(10,2) AS revenue,COUNT(o.id)::int AS orders FROM generate_series(current_date-6,current_date,interval '1 day') day LEFT JOIN orders o ON date_trunc('day',o.created_at)=day GROUP BY day ORDER BY day")
 ]); const product=await pool.query('SELECT * FROM products ORDER BY id LIMIT 1');const discounts=await pool.query('SELECT * FROM discounts ORDER BY code'); res.json({stats:stats.rows[0],orders:orders.rows,inventory:inventory.rows,customers:customers.rows,chart:chart.rows,product:product.rows[0],discounts:discounts.rows});
}));
app.patch('/api/admin/product',...authAdmin,asyncRoute(async(req,res)=>{const price=Number(req.body.basePrice),surcharge=Number(req.body.engravingSurcharge);if(!Number.isFinite(price)||price<0||price>100000||!Number.isFinite(surcharge)||surcharge<0||surcharge>100000)return res.status(400).json({error:'Enter valid AED prices.'});const q=await pool.query('UPDATE products SET base_price=$1,engraving_surcharge=$2,updated_at=now() WHERE id=(SELECT id FROM products ORDER BY id LIMIT 1) RETURNING *',[price,surcharge]);await logActivity(req.user.id,'product.updated',{basePrice:price,engravingSurcharge:surcharge});res.json({product:q.rows[0]});}));
app.patch('/api/admin/inventory/:colour',...authAdmin,asyncRoute(async(req,res)=>{const stock=Number(req.body.stock),available=Boolean(req.body.available);if(!colors.includes(req.params.colour)||!Number.isInteger(stock)||stock<0||stock>100000)return res.status(400).json({error:'Enter a valid stock count.'});const q=await pool.query('UPDATE inventory SET stock=$1,available=$2 WHERE colour=$3 RETURNING *',[stock,available,req.params.colour]);await logActivity(req.user.id,'inventory.updated',{colour:req.params.colour,stock,available});res.json({inventory:q.rows[0]});}));
app.put('/api/admin/discounts/:code',...authAdmin,asyncRoute(async(req,res)=>{const code=String(req.params.code).toLowerCase().slice(0,40),percent=Number(req.body.percent),active=Boolean(req.body.active),maxUses=req.body.maxUses===''||req.body.maxUses==null?null:Number(req.body.maxUses);if(!/^[a-z0-9_-]{2,40}$/.test(code)||!Number.isInteger(percent)||percent<0||percent>100||(maxUses!==null&&(!Number.isInteger(maxUses)||maxUses<1)))return res.status(400).json({error:'Discount settings are invalid.'});const q=await pool.query('INSERT INTO discounts(code,percent,active,max_uses) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO UPDATE SET percent=EXCLUDED.percent,active=EXCLUDED.active,max_uses=EXCLUDED.max_uses RETURNING *',[code,percent,active,maxUses]);await logActivity(req.user.id,'discount.updated',{code,percent,active});res.json({discount:q.rows[0]});}));
app.patch('/api/admin/orders/:id',...authAdmin,asyncRoute(async(req,res)=>{const statuses=['new','in_production','ready','completed','cancelled'];const status=String(req.body.status||'');const note=String(req.body.privateNote||'').slice(0,2000);if(!statuses.includes(status))return res.status(400).json({error:'Order status is invalid.'});const client=await pool.connect();try{await client.query('BEGIN');const prior=await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[req.params.id]);if(!prior.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Order not found.'});}const old=prior.rows[0];if(old.status!=='cancelled'&&status==='cancelled'){for(const line of old.lines)await client.query('UPDATE inventory SET stock=stock+$1 WHERE colour=$2',[line.quantity,line.colour]);}else if(old.status==='cancelled'&&status!=='cancelled'){for(const line of old.lines){const inv=await client.query('SELECT stock,available FROM inventory WHERE colour=$1 FOR UPDATE',[line.colour]);if(!inv.rowCount||!inv.rows[0].available||inv.rows[0].stock<line.quantity)throw Object.assign(new Error(`Not enough ${line.colour} stock to reopen the order.`),{status:409});await client.query('UPDATE inventory SET stock=stock-$1 WHERE colour=$2',[line.quantity,line.colour]);}}const q=await client.query('UPDATE orders SET status=$1,private_note=$2,updated_at=now() WHERE id=$3 RETURNING *',[status,note,req.params.id]);await client.query('INSERT INTO notifications(user_id,title,body) VALUES($1,$2,$3)',[q.rows[0].user_id,'Order update',`Order #${q.rows[0].id} is now ${status.replace('_',' ')}.`]);await client.query('COMMIT');await logActivity(req.user.id,'order.updated',{orderId:q.rows[0].id,status});res.json({order:q.rows[0]});}catch(e){await client.query('ROLLBACK');if(e.status)return res.status(e.status).json({error:e.message});throw e;}finally{client.release();}}));
app.get('/api/admin/customers',...authAdmin,asyncRoute(async(req,res)=>{const q=await pool.query("SELECT u.id,u.name,u.email,u.phone,u.address,u.created_at,COUNT(o.id)::int AS orders,COALESCE(SUM(o.total),0)::numeric(10,2) AS spent FROM users u LEFT JOIN orders o ON o.user_id=u.id WHERE u.role='customer' GROUP BY u.id ORDER BY u.created_at DESC LIMIT 1000");res.json({customers:q.rows});}));
app.get('/api/admin/activity',...authAdmin,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT a.*,u.name AS actor_name FROM activity a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 200');res.json({activity:q.rows});}));
app.get('/api/admin/settings',...authAdmin,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT key,value FROM settings ORDER BY key');res.json({settings:Object.fromEntries(q.rows.map(r=>[r.key,r.value]))});}));
app.put('/api/admin/settings/:key',...authAdmin,asyncRoute(async(req,res)=>{const key=String(req.params.key).slice(0,60);if(!/^[a-z0-9_-]+$/.test(key))return res.status(400).json({error:'Setting key is invalid.'});const value=req.body.value;if(!['string','number','boolean','object'].includes(typeof value))return res.status(400).json({error:'Setting value is invalid.'});await pool.query('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value',[key,JSON.stringify(value)]);await logActivity(req.user.id,'setting.updated',{key});res.json({ok:true});}));
app.post('/api/admin/announcements',...authAdmin,asyncRoute(async(req,res)=>{const message=String(req.body.message||'').trim().slice(0,240);const active=Boolean(req.body.active);if(!message)return res.status(400).json({error:'Enter an announcement.'});await pool.query('INSERT INTO settings(key,value) VALUES(\'announcement\',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value',[JSON.stringify({message,active})]);await logActivity(req.user.id,'announcement.updated',{active});res.json({announcement:{message,active}});}));
app.get('/api/admin/notifications',...authAdmin,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT n.*,u.name AS customer_name FROM notifications n LEFT JOIN users u ON u.id=n.user_id ORDER BY n.created_at DESC LIMIT 200');res.json({notifications:q.rows});}));
app.get('/api/admin/export/orders.csv',...authAdmin,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT o.id,o.status,o.subtotal,o.discount_code,o.discount_amount,o.total,o.contact,o.created_at,u.name AS account_name,u.email AS account_email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC');const esc=v=>'"'+String(v??'').replaceAll('"','""')+'"';const rows=[['id','status','subtotal_aed','discount_code','discount_aed','total_aed','customer_name','email','phone','address','emirate','created_at'],...q.rows.map(o=>[o.id,o.status,o.subtotal,o.discount_code,o.discount_amount,o.total,o.contact.name,o.contact.email,o.contact.phone,o.contact.address,o.contact.emirate,o.created_at])];res.type('text/csv').attachment('topline-orders.csv').send(rows.map(row=>row.map(esc).join(',')).join('\r\n'));}));
app.get('/api/admin/report.csv',...authAdmin,asyncRoute(async(req,res)=>{const q=await pool.query("SELECT date_trunc('day',created_at)::date AS day,COUNT(*)::int AS orders,COALESCE(SUM(total),0)::numeric(10,2) AS revenue FROM orders GROUP BY 1 ORDER BY 1 DESC LIMIT 366");res.type('text/csv').attachment('topline-daily-report.csv').send('day,orders,revenue_aed\r\n'+q.rows.map(r=>`${r.day},${r.orders},${r.revenue}`).join('\r\n'));}));

app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'public/index.html')));
app.use((err,req,res,next)=>{console.error(`${new Date().toISOString()} ${req.method} ${req.path}`,err.stack||err);if(err instanceof multer.MulterError)return res.status(400).json({error:err.code==='LIMIT_FILE_SIZE'?'Images must be 6 MB or smaller.':'Upload could not be processed.'});if(err.message?.startsWith('Upload a '))return res.status(400).json({error:err.message});res.status(err.status||500).json({error:err.status?err.message:'Something went wrong. Please try again.'});});

(async()=>{
 await initializeDatabase(pool);
 await pool.query('DELETE FROM sessions WHERE expires_at<now()');

 app.listen(port,()=>console.log(`TOPLINE server listening on ${port}`));
})().catch(async error=>{console.error('TOPLINE startup failed during database initialization or admin setup:',error);await pool.end().catch(closeError=>console.error('Database pool shutdown failed:',closeError));process.exitCode=1;});

