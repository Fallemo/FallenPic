import express from 'express';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import exifr from 'exifr';
import archiver from 'archiver';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { parseName, within } from './lib.js';
import { applyGeo } from './geo.js';

const VERSION = '1.0.0';
const PHOTOS = process.env.FP_PHOTOS || '/photos';
const DATA = process.env.FP_DATA || '/data';
const PASS = process.env.FP_PASSWORD; // opțional (mod vechi): fără el, parola se alege la prima pornire, în asistent
fs.mkdirSync(DATA + '/cache', { recursive: true });

// ---------- DB ----------
const db = new Database(DATA + '/fallenpic.db');
db.pragma('journal_mode = WAL');
db.exec(`
create table if not exists files(id integer primary key, path text unique not null, dir text not null, name text not null,
  kind text not null, size integer, mtime integer, taken integer, w integer, h integer, lat real, lon real);
create index if not exists f_dir on files(dir);
create index if not exists f_taken on files(taken);
create table if not exists dirs(path text primary key, parent text not null);
create index if not exists d_parent on dirs(parent);
create index if not exists f_lat on files(lat);
create table if not exists persons(id integer primary key, name text, hidden integer default 0, centroid blob, n integer default 0);
create table if not exists faces(id integer primary key, file_id integer not null, x real, y real, w real, h real, score real, emb blob, person_id integer);
create index if not exists fc_file on faces(file_id);
create index if not exists fc_person on faces(person_id);
create table if not exists faces_done(file_id integer primary key);
create table if not exists places(prefix text, q text, lat real, lon real, cond text);
create table if not exists albums(id integer primary key, name text not null, created integer);
create table if not exists album_items(album_id integer not null, file_id integer not null, added integer, primary key(album_id, file_id));
create index if not exists ai_file on album_items(file_id);
insert or ignore into albums(id, name, created) values(1, 'Favorite', strftime('%s','now'));
create table if not exists clip(file_id integer primary key, emb blob);
create table if not exists shares(token text primary key, kind text, scope text, title text, expires integer, pw text, dl integer, created integer);
create table if not exists uploads(id text primary key, name text not null, size integer, sha256 text, created integer);
create index if not exists up_sha on uploads(sha256);
`);
try { db.exec('alter table files add column gsrc text'); } catch {}
db.exec('create table if not exists settings(k text primary key, v text)');
// ---------- setări (în baza de date; se schimbă din aplicație) ----------
const getS = (k, d = null) => db.prepare('select v from settings where k=?').get(k)?.v ?? d;
const setS = (k, v) => db.prepare('insert or replace into settings values(?,?)').run(k, String(v));
const SECRET = process.env.FP_SECRET || getS('secret') || (setS('secret', crypto.randomBytes(32).toString('hex')), getS('secret'));
const needsSetup = () => !getS('pwhash') && !PASS;
const ready = () => !needsSetup() && (getS('wizard_done') === '1' || !!PASS); // scanarea începe abia după asistent
const SETUP_CODE = process.env.FP_SETUP_CODE || crypto.randomBytes(4).toString('hex');
const geoOn = () => getS('geo', '0') === '1' && !process.env.FP_NOGEO;
const LANG = () => getS('lang', 'en');
const excluded = () => JSON.parse(getS('exclude', '[]'));
const q = {
  file: db.prepare('select * from files where id=?'),
  count: db.prepare('select count(*) c, min(taken) a, max(taken) b from files where path>=? and path<?'),
  nth: db.prepare('select id from files where path>=? and path<? order by path limit 1 offset ?'),
  nthp: db.prepare("select id,w,h from files where path>=? and path<? and kind='p' order by path limit 1 offset ?"),
  inDir: db.prepare('select * from files where dir=? order by taken, name'),
  subdirs: db.prepare('select path from dirs where parent=?'),
  range: db.prepare('select * from files where path>=? and path<? order by dir, taken, name'),
  sel: db.prepare('select * from files where id in (select value from json_each(?)) order by dir, taken, name'),
};
const range = p => (p ? [p + '/', p + '0'] : ['', '￿']); // '0' = '/'+1 -> prefix scan pe index
const item = r => ({ id: r.id, n: r.name, k: r.kind, w: r.w, h: r.h, t: r.taken, p: r.path, la: r.lat == null ? undefined : +r.lat.toFixed(5), lo: r.lon == null ? undefined : +r.lon.toFixed(5), g: r.gsrc ? 1 : undefined });

// ---------- scan ----------
const EXT = { jpg: 'p', jpeg: 'p', png: 'p', gif: 'p', webp: 'p', heic: 'p', arw: 'p', mp4: 'v', mov: 'v', m4v: 'v', '3gp': 'v', avi: 'v', mkv: 'v' };
let scan = { running: false, done: 0, total: 0, last: 0 };
const dirCache = new Map();

async function meta(p, st) {
  const name = path.basename(p), ext = name.split('.').pop().toLowerCase(), kind = EXT[ext];
  let taken = null, w = 0, h = 0, lat = null, lon = null;
  if (kind === 'p') {
    try {
      const x = await exifr.parse(path.join(PHOTOS, p), { tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: false, jfif: false, translateValues: false });
      if (x) {
        const d = x.DateTimeOriginal || x.CreateDate;
        if (d instanceof Date && d.getFullYear() >= 1990) taken = Math.floor(d / 1000);
        w = x.ExifImageWidth || x.ImageWidth || 0; h = x.ExifImageHeight || x.ImageHeight || 0;
        if (x.Orientation >= 5) [w, h] = [h, w];
        if (typeof x.latitude === 'number') { lat = x.latitude; lon = x.longitude; }
      }
    } catch { /* fără EXIF */ }
  }
  taken ??= parseName(name) ?? Math.floor(st.mtimeMs / 1000);
  return { path: p, dir: path.dirname(p) === '.' ? '' : path.dirname(p), name, kind, size: st.size, mtime: Math.floor(st.mtimeMs / 1000), taken, w, h, lat, lon };
}

async function runScan() {
  if (scan.running) return;
  scan = { running: true, done: 0, total: 0, last: scan.last };
  try {
    const EXC = excluded(), known = new Map(db.prepare('select path,mtime,size from files').all().map(r => [r.path, r]));
    const present = [], stack = [''];
    while (stack.length) {
      const rel = stack.pop();
      let ents; try { ents = await fs.promises.readdir(path.join(PHOTOS, rel), { withFileTypes: true }); } catch { continue; }
      for (const e of ents) {
        if (/^[@#.]/.test(e.name)) continue; // @eaDir, #recycle, ascunse
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) { if (!EXC.some(x => r === x || r.startsWith(x + '/'))) stack.push(r); }
        else if (e.isFile() && EXT[e.name.split('.').pop().toLowerCase()]) present.push(r);
      }
    }
    scan.total = present.length;
    const ins = db.prepare(`insert into files(path,dir,name,kind,size,mtime,taken,w,h,lat,lon) values(@path,@dir,@name,@kind,@size,@mtime,@taken,@w,@h,@lat,@lon)
      on conflict(path) do update set kind=@kind,size=@size,mtime=@mtime,taken=@taken,w=@w,h=@h,lat=@lat,lon=@lon,gsrc=null`);
    const flush = db.transaction(rs => { for (const r of rs) ins.run(r); });
    const rows = []; let i = 0;
    const worker = async () => {
      while (i < present.length) {
        const p = present[i++];
        try {
          const st = await fs.promises.stat(path.join(PHOTOS, p)), k = known.get(p);
          if (!(k && k.mtime === Math.floor(st.mtimeMs / 1000) && k.size === st.size)) {
            rows.push(await meta(p, st));
            if (rows.length >= 300) flush(rows.splice(0));
          }
        } catch (e) { console.error('scan', p, e.message); }
        scan.done++;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    flush(rows);
    if (present.length) { // nu șterge nimic dacă mount-ul e gol
      const set = new Set(present), del = db.prepare('delete from files where path=?');
      let removed = false;
      db.transaction(() => { for (const p of known.keys()) if (!set.has(p)) { del.run(p); removed = true; } })();
      if (removed) {
        db.exec('delete from clip where file_id not in (select id from files); delete from album_items where file_id not in (select id from files);');
        CM = { t: 0 };
      }
    }
    const dirs = new Set();
    for (const p of present) { let d = path.dirname(p); while (d !== '.' && !dirs.has(d)) { dirs.add(d); d = path.dirname(d); } }
    const di = db.prepare('insert into dirs values(?,?)');
    db.transaction(() => { db.exec('delete from dirs'); for (const d of dirs) di.run(d, path.dirname(d) === '.' ? '' : path.dirname(d)); })();
    applyGeo(db);
    try { db.pragma('wal_checkpoint(PASSIVE)'); } catch {}
    dirCache.clear();
    scan.last = Date.now();
  } catch (e) { console.error('scan failed', e); }
  scan.running = false;
}

// ---------- auth ----------
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const safeEq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const mk = (name, ttl) => { const e = Date.now() + ttl; return `${e}.${sign(name + e)}`; };
const ok = (name, v) => { if (!v) return false; const [e, s] = v.split('.'); return +e > Date.now() && !!s && safeEq(s, sign(name + e)); };
const cookies = r => Object.fromEntries((r.headers.cookie || '').split(/;\s*/).filter(Boolean).map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
const hashPw = p => { const s = crypto.randomBytes(8).toString('hex'); return s + ':' + crypto.scryptSync(p, s, 32).toString('hex'); };
const checkPw = (p, h) => { const [s, x] = h.split(':'); return safeEq(crypto.scryptSync(p, s, 32).toString('hex'), x); };
const fails = new Map(); // ip -> {n, t}
const blocked = ip => { const f = fails.get(ip); return f && f.n >= 10 && Date.now() - f.t < 600000; };
const fail = ip => {
  const now = Date.now(), f = fails.get(ip);
  if (fails.size > 1000) for (const [k, v] of fails) if (now - v.t >= 600000) fails.delete(k);
  fails.set(ip, { n: (f && now - f.t < 600000 ? f.n : 0) + 1, t: now });
};
const setCookie = (req, res, name, ttl) =>
  res.cookie(name, mk(name === 'fp' ? 'fp' : name.replace('_', ''), ttl), { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: ttl, path: '/' });

const app = express();
app.set('trust proxy', 1); // un singur hop (nginx-ul DSM): req.ip = adresa din dreapta în X-Forwarded-For, nu una falsificată de client
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY' });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.use(express.json());
app.use(express.static('public'));
app.use('/vendor/leaflet', express.static('node_modules/leaflet/dist'));
const indexHtml = path.resolve('public/index.html');
app.get('/s/:t', (_, r) => r.sendFile(indexHtml));

const owner = (req, res, next) => ok('fp', cookies(req).fp) ? next() : res.status(401).json({ error: 'auth' });

app.post('/api/login', async (req, res) => {
  if (blocked(req.ip)) return res.status(429).json({ error: 'prea multe încercări' });
  const h = getS('pwhash'), pw = req.body.password;
  const good = typeof pw === 'string' && (h ? checkPw(pw, h) : !!PASS && safeEq(sign(pw), sign(PASS)));
  if (!good) { fail(req.ip); await new Promise(r => setTimeout(r, 1000)); return res.status(401).json({ error: 'parolă greșită' }); }
  fails.delete(req.ip);
  setCookie(req, res, 'fp', 30 * 864e5);
  res.json({});
});

// ---------- livrare fișiere (comun owner / share) ----------
const SZ = { sm: ['SM', 240], m: ['M', 480], xl: ['XL', 1600] };
const ex = p => fs.promises.access(p).then(() => true, () => false);
// ---------- video: thumbnail (ffmpeg) + conversie H.264 pentru formate care nu merg în browser ----------
const execP = (cmd, args, opt) => new Promise((ok, no) => execFile('nice', ['-n', '19', cmd, ...args], { timeout: 30000, ...opt }, (e, out) => e ? no(e) : ok(out)));
let slots = 2; const waitq = [];
const limit = async fn => { while (slots < 1) await new Promise(r => waitq.push(r)); slots--; try { return await fn(); } finally { slots++; waitq.shift()?.(); } };
const badThumb = new Set();
const frame = (f, out, px, ss) => execP('ffmpeg', ['-v', 'error', '-ss', ss, '-i', path.join(PHOTOS, f.path), '-frames:v', '1', '-vf', `scale=${px}:${px}:force_original_aspect_ratio=decrease`, '-q:v', '4', '-y', out]).then(() => fs.existsSync(out), () => false);
const vstate = new Map(), vcache = id => path.join(DATA, 'cache', `v${id}.mp4`);
let vq = Promise.resolve();
async function vstateOf(f) {
  let s = vstate.get(f.id); if (s) return s;
  if (await ex(vcache(f.id))) { vstate.set(f.id, 'ready'); return 'ready'; }
  try {
    const rows = (await execP('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,codec_type', '-of', 'csv=p=0', path.join(PHOTOS, f.path)])).trim().split('\n').map(l => l.split(','));
    const v = rows.find(r => r[1] === 'video'), a = rows.filter(r => r[1] === 'audio');
    if (v && ['mp4', 'mov', 'm4v', 'webm'].includes(f.name.split('.').pop().toLowerCase())) s = 'direct'; // convertim doar containere pe care browserul sigur nu le știe (3gp, avi, wmv…)
    else if (!v) s = 'failed';
    else {
      s = 'pending'; // o conversie pe rând, prioritate minimă; rezultatul rămâne în data/cache
      vq = vq.then(async () => {
        const tmp = vcache(f.id) + '.part.mp4';
        try {
          await execP('ffmpeg', ['-v', 'error', '-i', path.join(PHOTOS, f.path), '-vf', "scale='min(1280,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-pix_fmt', 'yuv420p', '-threads', '2', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-y', tmp], { timeout: 3600000 });
          fs.renameSync(tmp, vcache(f.id)); vstate.set(f.id, 'ready');
        } catch (e) { console.error('conversie video', f.path, e.message); fs.rmSync(tmp, { force: true }); vstate.set(f.id, 'failed'); }
      });
    }
  } catch { s = 'failed'; }
  vstate.set(f.id, s); return s;
}
async function sendVideo(req, res, f) { const c = vcache(f.id); (await ex(c)) ? res.sendFile(c) : sendOrig(req, res, f); }

async function thumbPath(f, size) {
  const s = SZ[size]; if (!s) return null;
  const syn = path.join(PHOTOS, f.dir, '@eaDir', f.name, `SYNOPHOTO_THUMB_${s[0]}.jpg`); // thumbnail-urile Synology Photos
  if (await ex(syn)) return syn;
  const c = path.join(DATA, 'cache', `${f.id}-${size}.jpg`);
  if (f.kind === 'v') {
    if (badThumb.has(f.id)) return null;
    if (!(await ex(c))) {
      const tmp = c + '.' + crypto.randomBytes(4).toString('hex') + '.jpg';
      const ok = await limit(async () => (await frame(f, tmp, s[1], '1')) || (await frame(f, tmp, s[1], '0')));
      if (!ok) { badThumb.add(f.id); return null; }
      fs.renameSync(tmp, c);
    }
    return c;
  }
  if (f.kind !== 'p') return null;
  if (!(await ex(c))) {
    const tmp = c + '.' + crypto.randomBytes(4).toString('hex');
    try {
      await sharp(path.join(PHOTOS, f.path), { failOn: 'none' }).rotate().resize(s[1], s[1], { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toFile(tmp);
      fs.renameSync(tmp, c);
    } catch { return null; }
  }
  return c;
}
async function sendThumb(res, f, size) {
  if (!SZ[size]) return res.sendStatus(400);
  res.set('Cache-Control', 'private, max-age=2592000');
  const p = await thumbPath(f, size);
  p ? res.sendFile(p) : res.sendStatus(404);
}
function sendOrig(req, res, f) {
  if (req.query.dl) res.attachment(f.name);
  res.sendFile(path.join(PHOTOS, f.path));
}
const fileOr404 = (req, res) => { const f = q.file.get(+req.params.id); if (!f) res.sendStatus(404); return f; };

app.get('/t/:id/:size', owner, (req, res) => { const f = fileOr404(req, res); if (f) sendThumb(res, f, req.params.size); });
app.get('/o/:id', owner, (req, res) => { const f = fileOr404(req, res); if (f) sendOrig(req, res, f); });

// ---------- owner API ----------
app.use('/api', (req, res, next) => (req.path.startsWith('/s/') || req.path.startsWith('/upload') || ['/login', '/public', '/setup'].includes(req.path)) ? next() : owner(req, res, next));

app.get('/api/me', (_, res) => res.json({}));
// ---------- asistent de prima pornire + setări ----------
const hbOk = k => Date.now() / 1000 - (+getS(k + '_hb', 0)) < 180; // worker-ul AI își scrie „bătaia" în setări
const aiState = () => ({
  faces: { on: getS('faces', '0') === '1', present: hbOk('faces'), done: db.prepare('select count(*) c from faces_done').get().c, total: db.prepare("select count(*) c from files where kind='p'").get().c, persons: db.prepare('select count(*) c from persons').get().c },
  clip: { on: getS('clip', '0') === '1', present: hbOk('clip'), done: db.prepare('select count(*) c from clip').get().c, total: db.prepare("select count(*) c from files where kind='p'").get().c },
});
app.get('/api/public', (_, res) => res.json({ setup: needsSetup(), lang: LANG(), version: VERSION }));
app.post('/api/setup', async (req, res) => {
  if (!needsSetup()) return res.sendStatus(403);
  if (blocked(req.ip)) return res.status(429).json({ error: 'prea multe încercări' });
  const b = req.body || {};
  if (typeof b.code !== 'string' || !safeEq(b.code.trim(), SETUP_CODE)) { fail(req.ip); await new Promise(r => setTimeout(r, 1000)); return res.status(401).json({ error: 'cod de configurare greșit' }); }
  if (typeof b.password !== 'string' || b.password.length < 8) return res.status(400).json({ error: 'parola trebuie să aibă cel puțin 8 caractere' });
  setS('pwhash', hashPw(b.password)); if (['en', 'ro'].includes(b.lang)) setS('lang', b.lang);
  fails.delete(req.ip); setCookie(req, res, 'fp', 30 * 864e5); res.json({});
});
app.get('/api/settings', (_, res) => res.json({
  lang: LANG(), geo: geoOn(), geoForced: !!process.env.FP_NOGEO, exclude: excluded(), scanHours: +getS('scan_hours', 6), done: getS('wizard_done') === '1' || !!PASS, ai: aiState(), version: VERSION, ha: !!HAKEY }));
app.post('/api/settings', (req, res) => {
  const b = req.body || {};
  if ('lang' in b && ['en', 'ro'].includes(b.lang)) setS('lang', b.lang);
  if ('faces' in b) setS('faces', b.faces ? 1 : 0);
  if ('clip' in b) setS('clip', b.clip ? 1 : 0);
  if ('geo' in b) setS('geo', b.geo ? 1 : 0);
  if ('scanHours' in b) setS('scan_hours', Math.min(168, Math.max(1, +b.scanHours || 6)));
  if (Array.isArray(b.exclude)) { setS('exclude', JSON.stringify([...new Set(b.exclude.map(x => String(x).replace(/^\/+|\/+$/g, '')).filter(x => x && !x.includes('..')))])); rescanSoon(); }
  if (b.done) { setS('wizard_done', 1); rescanSoon(); }
  res.json({});
});
app.post('/api/password', async (req, res) => {
  const h = getS('pwhash'), b = req.body || {};
  if (typeof b.new !== 'string' || b.new.length < 8) return res.status(400).json({ error: 'parola trebuie să aibă cel puțin 8 caractere' });
  if (blocked(req.ip)) return res.status(429).json({ error: 'prea multe încercări' });
  if (typeof b.old !== 'string' || !(h ? checkPw(b.old, h) : !!PASS && safeEq(sign(b.old), sign(PASS)))) { fail(req.ip); await new Promise(r => setTimeout(r, 1000)); return res.status(401).json({ error: 'parolă greșită' }); }
  setS('pwhash', hashPw(b.new)); res.json({});
});
app.get('/api/fs', async (req, res) => { // lista subfolderelor din folderul montat (pentru asistent); fără ieșire din /photos
  const rel = String(req.query.path || '').replace(/^\/+|\/+$/g, ''); if (rel.split('/').includes('..')) return res.sendStatus(400);
  try {
    const ents = await fs.promises.readdir(path.join(PHOTOS, rel), { withFileTypes: true });
    res.json({ path: rel, dirs: ents.filter(e => e.isDirectory() && !/^[@#.]/.test(e.name)).map(e => (rel ? rel + '/' : '') + e.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) });
  } catch { res.status(404).json({ error: 'folder inexistent' }); }
});
let rsT; const rescanSoon = () => { clearTimeout(rsT); rsT = setTimeout(runScan, 1500); };

app.get('/api/status', (_, res) => res.json({ ...scan, files: db.prepare('select count(*) c from files').get().c,
  faces: { done: db.prepare('select count(*) c from faces_done').get().c, total: db.prepare("select count(*) c from files where kind='p'").get().c }, ai: aiState() }));
app.post('/api/rescan', (_, res) => { runScan(); res.json({}); });

function dirInfo(p) {
  let d = dirCache.get(p); if (d) return d;
  const [lo, hi] = range(p), cr = q.count.get(lo, hi), count = cr.c;
  const ids = new Set(); for (let k = 0; k < 4 && count; k++) { const r = q.nth.get(lo, hi, Math.floor(count * k / 4)); if (r) ids.add(r.id); }
  let cover = null; // o singură poză reprezentativă: din 6 eșantioane, prima orizontală și mare
  for (let k = 0; k < 6 && count; k++) { const r = q.nthp.get(lo, hi, Math.floor(count * k / 6)); if (r && (!cover || (r.w > r.h) * 1e9 + r.w * r.h > (cover.w > cover.h) * 1e9 + cover.w * cover.h)) cover = r; }
  d = { count, from: cr.a, to: cr.b, covers: [...ids], cover: cover?.id ?? null }; dirCache.set(p, d); return d;
}
const browse = p => ({
  path: p, info: dirInfo(p),
  dirs: q.subdirs.all(p).map(r => ({ path: r.path, name: path.basename(r.path), ...dirInfo(r.path) }))
    .sort((a, b) => a.name.localeCompare(b.name, LANG(), { numeric: true })),
  files: q.inDir.all(p).map(item),
});
app.get('/api/browse', (req, res) => res.json(browse(String(req.query.path || ''))));

app.get('/api/timeline', (req, res) => {
  const [t, i] = String(req.query.c || '9999999999_9999999999').split('_').map(Number);
  const rows = db.prepare('select * from files where taken<? or (taken=? and id<?) order by taken desc, id desc limit 400').all(t, t, i);
  const last = rows[rows.length - 1];
  res.json({ items: rows.map(item), next: rows.length === 400 ? `${last.taken}_${last.id}` : null });
});
app.get('/api/months', (_, res) => res.json(db.prepare("select strftime('%Y-%m',taken,'unixepoch','localtime') ym, count(*) n from files group by ym order by ym desc").all()));

// pagina principală: poze random pentru hero + „în această zi”
app.get('/api/home', (_, res) => {
  const wide = db.prepare("select * from files where kind='p' and w>=1600 and w>h*1.3 order by random() limit 30").all();
  const rand = wide.length >= 10 ? wide : db.prepare("select * from files where kind='p' order by random() limit 30").all();
  const now = new Date(), md = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const otd = db.prepare("select * from files where strftime('%m-%d',taken,'unixepoch','localtime')=? and strftime('%Y',taken,'unixepoch','localtime')<? order by taken desc")
    .all(md, String(now.getFullYear()));
  const perYear = new Map(); // o poză pe an, aleasă la întâmplare
  for (const r of otd) { const y = new Date(r.taken * 1000).getFullYear(), p = perYear.get(y) || []; p.push(r); perYear.set(y, p); }
  otd.splice(0, otd.length, ...[...perYear.values()].map(p => p[Math.floor(Math.random() * p.length)]));
  const st = db.prepare("select count(*) n, sum(kind='v') v, min(case when taken>=631152000 then taken end) a, max(taken) b from files").get();
  res.json({ rand: rand.map(item), otd: otd.map(item), stats: st });
});

app.get('/api/search', (req, res) => {
  const terms = String(req.query.q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  if (!terms.length) return res.json({ dirs: [], files: [] });
  const where = col => terms.map(() => `lower(${col}) like ? escape '\\'`).join(' and ');
  const args = terms.map(t => '%' + t.replace(/[\\%_]/g, '\\$&') + '%');
  res.json({
    dirs: db.prepare(`select path from dirs where ${where('path')} order by path limit 30`).all(...args).map(r => r.path),
    files: db.prepare(`select * from files where ${where('path')} order by taken desc limit 80`).all(...args).map(item),
  });
});

// ---------- albume + favorite (album 1 = Favorite) ----------
const ids = a => [...new Set((Array.isArray(a) ? a : []).map(Number).filter(Number.isInteger))].slice(0, 5000);
const album = id => db.prepare('select * from albums where id=?').get(id);
app.get('/api/fav', (_, res) => res.json({ ids: db.prepare('select file_id from album_items where album_id=1').all().map(r => r.file_id) }));
app.get('/api/albums', (req, res) => {
  const file = +req.query.file || 0;
  res.json(db.prepare('select * from albums order by id=1 desc, created desc, id desc').all().map(a => ({
    id: a.id, name: a.name, n: db.prepare('select count(*) c from album_items where album_id=?').get(a.id).c,
    covers: db.prepare('select file_id from album_items where album_id=? order by added desc, rowid desc limit 1').all(a.id).map(r => r.file_id),
    has: file ? !!db.prepare('select 1 from album_items where album_id=? and file_id=?').get(a.id, file) : false })));
});
app.post('/api/albums', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80); if (!name) return res.status(400).json({ error: 'nume gol' });
  res.json({ id: db.prepare('insert into albums(name, created) values(?, ?)').run(name, Math.floor(Date.now() / 1000)).lastInsertRowid });
});
app.post('/api/albums/:id', (req, res) => { // redenumire
  const a = album(+req.params.id), name = String(req.body?.name || '').trim().slice(0, 80); if (!a || a.id === 1 || !name) return res.sendStatus(400);
  db.prepare('update albums set name=? where id=?').run(name, a.id); res.json({});
});
app.delete('/api/albums/:id', (req, res) => {
  const a = album(+req.params.id); if (!a || a.id === 1) return res.sendStatus(400);
  db.transaction(() => { db.prepare('delete from album_items where album_id=?').run(a.id); db.prepare('delete from albums where id=?').run(a.id); })(); res.json({});
});
app.get('/api/albums/:id', (req, res) => {
  const a = album(+req.params.id); if (!a) return res.sendStatus(404);
  const items = db.prepare('select files.* from album_items join files on files.id=album_items.file_id where album_id=? order by files.taken, files.id').all(a.id).map(item);
  res.json({ id: a.id, name: a.name, n: items.length, items });
});
app.post('/api/albums/:id/items', (req, res) => {
  const a = album(+req.params.id), l = ids(req.body?.ids); if (!a || !l.length) return res.sendStatus(400);
  const r = db.prepare("insert or ignore into album_items select ?, id, ? from files where id in (select value from json_each(?))").run(a.id, Math.floor(Date.now() / 1000), JSON.stringify(l));
  res.json({ added: r.changes });
});
app.delete('/api/albums/:id/items', (req, res) => {
  const a = album(+req.params.id), l = ids(req.body?.ids); if (!a || !l.length) return res.sendStatus(400);
  res.json({ removed: db.prepare('delete from album_items where album_id=? and file_id in (select value from json_each(?))').run(a.id, JSON.stringify(l)).changes });
});

// ---------- locuri: poze grupate pe zone de ~11 km, numite prin reverse geocoding (cache rgeo; numele lipsă se completează în fundal) ----------
const cellsQ = () => db.prepare(`select cast(round(lat*10) as integer) a, cast(round(lon*10) as integer) b, count(*) n, avg(lat) lat, avg(lon) lon, min(taken) t0, max(taken) t1,
  id, max(case when kind='p' then w*h end) px from files where lat is not null and not (lat=0 and lon=0) group by a, b`).all();
const cachedName = (lat, lon) => db.prepare('select name from rgeo where k=?').get(lat.toFixed(2) + ',' + lon.toFixed(2))?.name || null;
let filling = false;
async function fillPlaces() {
  if (filling || !geoOn()) return; filling = true;
  try { for (const c of cellsQ()) if (!cachedName(c.lat, c.lon)) await placeName(c.lat, c.lon); } catch (e) { console.error('fillPlaces', e.message); }
  filling = false;
}
const rgeoMap = () => new Map(db.prepare('select k, name from rgeo').all().map(r => [r.k, r.name]));
app.get('/api/places', (_, res) => {
  const g = new Map(), rg = rgeoMap(); let pending = 0;
  for (const c of cellsQ()) {
    const nm = rg.get(c.lat.toFixed(2) + ',' + c.lon.toFixed(2)) || null; if (!nm) { pending += c.n; continue; }
    const p = g.get(nm) || g.set(nm, { name: nm, n: 0, t0: c.t0, t1: c.t1, cover: c.id, px: 0 }).get(nm);
    p.n += c.n; p.t0 = Math.min(p.t0 || 1e12, c.t0 || 1e12); p.t1 = Math.max(p.t1, c.t1);
    if ((c.px || 0) > p.px) { p.px = c.px; p.cover = c.id; }
  }
  fillPlaces();
  res.json({ pending, places: [...g.values()].sort((a, b) => b.n - a.n).map(({ px, ...r }) => r) });
});
app.get('/api/places/photos', (req, res) => {
  const name = String(req.query.name || ''), rg = rgeoMap(), cs = cellsQ().filter(c => rg.get(c.lat.toFixed(2) + ',' + c.lon.toFixed(2)) === name); if (!cs.length) return res.json([]);
  const where = cs.map(() => '(lat>=? and lat<? and lon>=? and lon<?)').join(' or '), args = cs.flatMap(c => [(c.a - .5) / 10, (c.a + .5) / 10, (c.b - .5) / 10, (c.b + .5) / 10]);
  res.json(db.prepare(`select * from files where ${where} order by taken, id limit 10000`).all(...args).map(item));
});

// ---------- căutare după conținut (CLIP): textul → embedding în containerul clip, scor = produs scalar cu embedding-urile int8 din baza de date ----------
const RO = { plaja: 'beach', plaje: 'beach', apus: 'sunset', rasarit: 'sunrise', pisica: 'cat', pisici: 'cats', pisoi: 'kitten', caine: 'dog', caini: 'dogs', tort: 'cake', mare: 'sea', marea: 'sea', munte: 'mountain', munti: 'mountains', zapada: 'snow', iarna: 'winter', vara: 'summer', toamna: 'autumn', primavara: 'spring', masina: 'car', masini: 'cars', copil: 'child', copii: 'children', bebelus: 'baby', mancare: 'food', cafea: 'coffee', bere: 'beer', vin: 'wine', floare: 'flower', flori: 'flowers', padure: 'forest', lac: 'lake', rau: 'river', cascada: 'waterfall', oras: 'city', noapte: 'night', soare: 'sun', ploaie: 'rain', nori: 'clouds', cer: 'sky', biserica: 'church', castel: 'castle', pod: 'bridge', strada: 'street', casa: 'house', bloc: 'apartment building', avion: 'airplane', tren: 'train', barca: 'boat', vapor: 'ship', nunta: 'wedding', petrecere: 'party', artificii: 'fireworks', fotbal: 'football', bicicleta: 'bicycle', trotineta: 'electric scooter', calculator: 'computer', telefon: 'phone', hartie: 'paper document', document: 'document', bani: 'money', om: 'man', barbat: 'man', femeie: 'woman', fata: 'girl', baiat: 'boy', grup: 'group of people', prieteni: 'friends', familie: 'family', craciun: 'christmas', brad: 'christmas tree', revelion: 'new year fireworks', paste: 'easter', ou: 'egg', oua: 'eggs', desert: 'dessert', salata: 'salad', supa: 'soup', carne: 'meat', peste: 'fish', fructe: 'fruit', legume: 'vegetables', animal: 'animal', animale: 'animals', pasare: 'bird', cal: 'horse', vaca: 'cow', oaie: 'sheep', schi: 'skiing', drumetie: 'hiking', cort: 'tent', foc: 'fire', gradina: 'garden', arbore: 'tree', copac: 'tree', iarba: 'grass', deal: 'hill', vale: 'valley', desert_: 'desert', piscina: 'swimming pool', hotel: 'hotel', camera: 'room', pat: 'bed', bucatarie: 'kitchen', baie: 'bathroom', ecran: 'computer screen', tastatura: 'keyboard', consola: 'game console', jocuri: 'video game', scooter: 'electric scooter', moto: 'motorcycle', motocicleta: 'motorcycle', camion: 'truck', autobuz: 'bus', metrou: 'subway', gara: 'train station', aeroport: 'airport', muzeu: 'museum', statuie: 'statue', ruine: 'ruins', cimitir: 'cemetery', spital: 'hospital', scoala: 'school', birou: 'office', concert: 'concert', scena: 'stage', teatru: 'theater', cinema: 'cinema', pozitie: 'pose', zambet: 'smile', ras: 'laughing', pahar: 'glass', sticla: 'bottle', cadou: 'gift', balon: 'balloon', baloane: 'balloons', lumanari: 'candles', haine: 'clothes', pantofi: 'shoes', ochelari: 'glasses', palarie: 'hat', tatuaj: 'tattoo' };
const toEn = q => LANG() !== 'ro' ? q.trim() : q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter(Boolean).map(w => RO[w] || w).join(' ');
let CM = { t: 0 };
function clipMatrix() {
  if (CM.mat && Date.now() - CM.t < 120000) return CM;
  const rows = db.prepare('select file_id, emb from clip where length(emb)=512').all(), buf = Buffer.alloc(rows.length * 512);
  rows.forEach((r, i) => r.emb.copy(buf, i * 512));
  return CM = { t: Date.now(), ids: rows.map(r => r.file_id), mat: new Int8Array(buf.buffer, buf.byteOffset, buf.length) };
}
app.get('/api/clip', async (req, res) => {
  if (getS('clip', '0') !== '1') return res.status(400).json({ error: 'căutarea AI e oprită (Setări)' });
  const q = String(req.query.q || '').trim().slice(0, 100), en = toEn(q); if (!en) return res.json({ items: [], indexed: 0, total: 0, en });
  let emb; try { emb = (await (await fetch('http://clip:8000/text?q=' + encodeURIComponent('a photo of ' + en), { signal: AbortSignal.timeout(20000) })).json()).emb; }
  catch { return res.status(503).json({ error: 'serviciul de căutare AI pornește (descarcă modelul la prima rulare); încearcă peste un minut' }); }
  const { ids, mat } = clipMatrix(), K = 400, hi = [], hs = [];
  for (let i = 0; i < ids.length; i++) {
    let s = 0; const o = i * 512; for (let k = 0; k < 512; k++) s += mat[o + k] * emb[k];
    if (hs.length < K) {
      let c = hs.length; hi.push(i); hs.push(s);
      while (c > 0) { const p = (c - 1) >> 1; if (hs[p] <= hs[c]) break; [hs[p], hs[c]] = [hs[c], hs[p]]; [hi[p], hi[c]] = [hi[c], hi[p]]; c = p; }
    } else if (s > hs[0]) {
      hs[0] = s; hi[0] = i; let c = 0;
      for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < K && hs[l] < hs[m]) m = l; if (r < K && hs[r] < hs[m]) m = r; if (m === c) break; [hs[m], hs[c]] = [hs[c], hs[m]]; [hi[m], hi[c]] = [hi[c], hi[m]]; c = m; }
    }
  }
  const top = hi.map((idx, j) => [idx, hs[j]]).sort((a, b) => b[1] - a[1]).map(x => ids[x[0]]);
  const byId = new Map(db.prepare('select * from files where id in (select value from json_each(?))').all(JSON.stringify(top)).map(r => [r.id, r]));
  res.json({ items: top.map(id => byId.get(id)).filter(Boolean).map(item), indexed: ids.length, total: db.prepare("select count(*) c from files where kind='p'").get().c, en });
});

// ---------- hartă ----------
const GEO = "lat is not null and not (lat=0 and lon=0) and lat between ? and ? and lon between ? and ?";
const bbox = r => ['s', 'n', 'w', 'e'].map(k => +r.query[k]);
app.get('/api/geo', (req, res) => {
  const b = bbox(req); if (b.some(Number.isNaN)) return res.sendStatus(400);
  const z = Math.min(19, Math.max(1, +req.query.z || 5)), c = 360 / 2 ** z / 4; // celulă ~64px
  const rows = db.prepare(`select cast((lat+90)/? as integer) gy, cast((lon+180)/? as integer) gx, count(*) n, avg(lat) lat, avg(lon) lon, min(lat) a, min(lon) b, max(lat) c2, max(lon) d, id, max(taken) mt
    from files where ${GEO} group by gy, gx limit 500`).all(c, c, ...b);
  res.json({ clusters: rows.map(r => ({ id: r.id, n: r.n, lat: r.lat, lon: r.lon, x: [r.a, r.b, r.c2, r.d], b: [r.gy * c - 90, r.gx * c - 180, (r.gy + 1) * c - 90, (r.gx + 1) * c - 180] })) });
});
// ---------- info poză + nume loc (reverse geocoding Nominatim, rotunjit la ~1km, cache; FP_NOGEO=1 îl oprește) ----------
db.exec('create table if not exists rgeo(k text primary key, name text)');
let rgq = Promise.resolve();
const placeName = (lat, lon) => {
  if (!geoOn()) return null;
  const k = lat.toFixed(2) + ',' + lon.toFixed(2), hit = db.prepare('select name from rgeo where k=?').get(k);
  if (hit) return hit.name;
  return rgq = rgq.catch(() => {}).then(async () => {
    const r = await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=14&accept-language=${LANG()}&lat=${k.split(',')[0]}&lon=${k.split(',')[1]}`, { headers: { 'User-Agent': 'fallenpic-self-hosted' } })).json();
    const a = r.address || {}, name = [a.village || a.town || a.city || a.suburb || a.hamlet || a.municipality, a.county || a.state, a.country].filter(Boolean).join(', ') || null;
    if (name) db.prepare('insert or replace into rgeo values(?,?)').run(k, name);
    await new Promise(r => setTimeout(r, 1100)); return name;
  }).catch(() => null);
};
app.get('/api/info/:id', async (req, res) => {
  const f = q.file.get(+req.params.id); if (!f) return res.sendStatus(404);
  let x = {}; if (f.kind === 'p') try { x = await exifr.parse(path.join(PHOTOS, f.path), { tiff: true, exif: true, gps: false, xmp: false, icc: false, iptc: false, jfif: false }) || {}; } catch {}
  const cam = [x.Make, x.Model].filter(Boolean).join(' ').replace(/^(\S+) \1/i, '$1') || null;
  const exp = [x.FocalLength && `${Math.round(x.FocalLength)}mm`, x.FNumber && `f/${x.FNumber}`, x.ExposureTime && (x.ExposureTime < 1 ? `1/${Math.round(1 / x.ExposureTime)}s` : `${x.ExposureTime}s`), x.ISO && `ISO ${x.ISO}`].filter(Boolean).join(' · ') || null;
  res.json({ people: db.prepare("select distinct p.id, p.name from faces fc join persons p on p.id=fc.person_id where fc.file_id=? and p.hidden=0 and p.name is not null and p.name<>''").all(f.id), size: f.size, w: f.w, h: f.h, cam, lens: x.LensModel || null, exp, lat: f.lat, lon: f.lon, g: f.gsrc ? 1 : 0, place: f.lat != null && !(f.lat === 0 && f.lon === 0) ? await placeName(f.lat, f.lon) : null });
});
app.get('/api/geo/photos', (req, res) => {
  const b = bbox(req); if (b.some(Number.isNaN)) return res.sendStatus(400);
  res.json(db.prepare(`select * from files where ${GEO} order by taken, id limit 400`).all(...b).map(item));
});
app.get('/api/geo/bounds', (_, res) => { // percentile 3-97 ca să nu ne strice outlier-ii
  const W = "lat is not null and not (lat=0 and lon=0)", n = db.prepare(`select count(*) c from files where ${W}`).get().c;
  if (!n) return res.json(null);
  const pick = (col, k) => db.prepare(`select ${col} v from files where ${W} order by ${col} limit 1 offset ?`).get(Math.floor(n * k)).v;
  res.json([pick('lat', .03), pick('lon', .03), pick('lat', .97), pick('lon', .97)]);
});

// ---------- persoane (fețe) ----------
app.get('/face/:id', owner, async (req, res) => {
  const fc = db.prepare('select id,file_id,x,y,w,h from faces where id=?').get(+req.params.id); if (!fc) return res.sendStatus(404);
  res.set('Cache-Control', 'private, max-age=2592000');
  const c = path.join(DATA, 'cache', `face-${fc.id}.jpg`);
  if (await ex(c)) return res.sendFile(c);
  const f = q.file.get(fc.file_id), src = f && await thumbPath(f, 'xl'); if (!src) return res.sendStatus(404);
  try {
    const { width: W, height: H } = await sharp(src).metadata();
    const side = Math.max(fc.w * W, fc.h * H) * 1.9, cx = (fc.x + fc.w / 2) * W, cy = (fc.y + fc.h / 2) * H;
    const left = Math.max(0, Math.round(cx - side / 2)), top = Math.max(0, Math.round(cy - side / 2));
    const sz = Math.max(8, Math.min(Math.round(side), W - left, H - top));
    await sharp(src).extract({ left, top, width: sz, height: sz }).resize(220, 220).jpeg({ quality: 85 }).toFile(c);
    res.sendFile(c);
  } catch { res.sendStatus(404); }
});
const COVER = "(select f2.id from faces f2 where f2.person_id=p.id order by f2.score*f2.w*f2.h desc limit 1)";
app.get('/api/people', (req, res) => {
  const min = Math.max(1, +req.query.min || 3);
  res.json(db.prepare(`select p.id, p.name, count(f.id) n, ${COVER} face from persons p join faces f on f.person_id=p.id
    where p.hidden=0 group by p.id having n>=? order by (p.name is not null) desc, n desc limit 400`).all(min));
});
app.get('/api/people/:id', (req, res) => {
  const p = db.prepare(`select p.id, p.name, p.hidden, ${COVER} face from persons p where p.id=?`).get(+req.params.id); if (!p) return res.sendStatus(404);
  const w = +req.query.with || 0; // „împreună cu": doar pozele în care apare și cealaltă persoană
  const items = db.prepare(`select distinct files.* from faces join files on files.id=faces.file_id where faces.person_id=? ${w ? 'and files.id in (select file_id from faces where person_id=?)' : ''} order by files.taken desc limit 5000`).all(...(w ? [p.id, w] : [p.id])).map(item);
  res.json({ ...p, n: items.length, items });
});
app.get('/api/people/:id/with', (req, res) => res.json(db.prepare(`select p.id, p.name, ${COVER} face, count(distinct f1.file_id) n from faces f1 join faces f2 on f2.file_id=f1.file_id and f2.person_id<>f1.person_id
  join persons p on p.id=f2.person_id where f1.person_id=? and p.hidden=0 group by p.id order by n desc limit 14`).all(+req.params.id)));
// îmbină persoanele `ids` în `into` (fețele se mută; centroidul se recalculează în worker)
function mergePersons(ids, into) {
  const others = ids.filter(i => i !== into);
  db.transaction(() => {
    for (const o of others) {
      db.prepare('update faces set person_id=? where person_id=?').run(into, o);
      const nm = db.prepare('select name from persons where id=?').get(o)?.name;
      if (nm) db.prepare('update persons set name=? where id=? and name is null').run(nm, into);
      db.prepare('delete from persons where id=?').run(o);
    }
    db.prepare('update persons set centroid=null where id=?').run(into);
  })();
}
app.post('/api/people/merge', (req, res) => {
  const ids = (req.body.ids || []).map(Number).filter(Number.isInteger), into = +req.body.into;
  if (!ids.length || !Number.isInteger(into)) return res.sendStatus(400);
  mergePersons(ids, into);
  res.json({});
});
app.post('/api/people/:id', (req, res) => {
  const b = req.body || {}, id = +req.params.id; let kept = id, merged = 0;
  if ('name' in b) {
    const name = String(b.name || '').trim().slice(0, 80) || null;
    db.prepare('update persons set name=? where id=?').run(name, id);
    if (name) { // același nume = aceeași persoană: se îmbină automat, rămâne cea cu cele mai multe fețe
      const same = db.prepare('select p.id, (select count(*) from faces f where f.person_id=p.id) n from persons p where lower(p.name)=lower(?)').all(name);
      if (same.length > 1) { kept = same.sort((a, c) => c.n - a.n || a.id - c.id)[0].id; mergePersons(same.map(x => x.id), kept); merged = same.length - 1; }
    }
  }
  if ('hidden' in b) db.prepare('update persons set hidden=? where id=?').run(b.hidden ? 1 : 0, kept);
  res.json({ id: kept, merged });
});

// ---------- share-uri (owner) ----------
app.get('/api/shares', (_, res) => res.json(db.prepare('select token,kind,scope,title,expires,dl,created,pw is not null as locked from shares order by created desc').all()
  .map(s => ({ ...s, count: s.kind === 'dir' ? dirInfo(s.scope).count : JSON.parse(s.scope).length }))));

app.post('/api/shares', (req, res) => {
  const b = req.body || {}, days = Math.max(0, Math.min(3650, +b.days || 0));
  let scope;
  if (b.kind === 'dir') {
    scope = String(b.scope || '');
    if (scope && !db.prepare('select 1 from dirs where path=?').get(scope)) return res.status(400).json({ error: 'folder inexistent' });
  } else if (b.kind === 'sel' && Array.isArray(b.ids) && b.ids.length && b.ids.length <= 5000) {
    scope = JSON.stringify(b.ids.map(Number).filter(Number.isInteger));
  } else return res.status(400).json({ error: 'cerere invalidă' });
  const token = crypto.randomBytes(12).toString('base64url');
  db.prepare('insert into shares values(?,?,?,?,?,?,?,?)').run(token, b.kind, scope, String(b.title || 'Poze').slice(0, 120),
    days ? Math.floor(Date.now() / 1000) + days * 86400 : null, b.password ? hashPw(String(b.password)) : null, b.dl === false ? 0 : 1, Math.floor(Date.now() / 1000));
  res.json({ token });
});
app.delete('/api/shares/:t', (req, res) => { db.prepare('delete from shares where token=?').run(req.params.t); idsMemo.delete(req.params.t); res.json({}); });

// ---------- share-uri (public, pe token) ----------
const idsMemo = new Map();
const idsOf = s => { let v = idsMemo.get(s.token); if (!v) idsMemo.set(s.token, v = new Set(JSON.parse(s.scope))); return v; };
const inShare = (s, f) => s.kind === 'dir' ? within(f.path, s.scope) : idsOf(s).has(f.id);
const shareFiles = s => s.kind === 'dir' ? q.range.all(...range(s.scope)) : q.sel.all(s.scope);

function share(req, res, next) {
  const s = db.prepare('select * from shares where token=?').get(req.params.t);
  if (!s || (s.expires && s.expires < Date.now() / 1000)) return res.status(404).json({ error: 'link expirat sau inexistent' });
  req.share = s;
  const open = /\/(unlock|meta)$/.test(req.path);
  if (s.pw && !open && !ok('sp' + s.token, cookies(req)['sp_' + s.token])) return res.status(401).json({ error: 'locked' });
  next();
}
const sharedFile = (req, res) => { const f = q.file.get(+req.params.id); if (!f || !inShare(req.share, f)) { res.sendStatus(404); return null; } return f; };

app.use('/api/s/:t', share);
app.get('/api/s/:t/meta', (req, res) => {
  const s = req.share;
  res.json({ title: s.title, dl: !!s.dl, locked: !!s.pw && !ok('sp' + s.token, cookies(req)['sp_' + s.token]) });
});
app.post('/api/s/:t/unlock', async (req, res) => {
  const s = req.share;
  if (blocked(req.ip)) return res.status(429).json({ error: 'prea multe încercări' });
  if (!s.pw || typeof req.body.password !== 'string' || !checkPw(req.body.password, s.pw)) { fail(req.ip); await new Promise(r => setTimeout(r, 1000)); return res.status(401).json({ error: 'parolă greșită' }); }
  fails.delete(req.ip);
  setCookie(req, res, 'sp_' + s.token, 7 * 864e5);
  res.json({});
});
app.get('/api/s/:t/items', (req, res) => {
  const s = req.share, base = s.kind === 'dir' ? s.scope : '';
  res.json(shareFiles(s).map(r => ({ ...item(r), la: undefined, lo: undefined, g: undefined, p: base ? r.path.slice(base.length + 1) : r.path })));
});
app.get('/api/s/:t/zip', (req, res) => {
  const s = req.share; if (!s.dl) return res.sendStatus(403);
  const base = s.kind === 'dir' ? s.scope : '';
  res.attachment(s.title.replace(/[^\w.-]+/g, '_') + '.zip');
  const z = archiver('zip', { store: true }); // pozele sunt deja comprimate
  z.on('error', () => res.destroy());
  z.pipe(res);
  for (const f of shareFiles(s)) z.file(path.join(PHOTOS, f.path), { name: base ? f.path.slice(base.length + 1) : f.path });
  z.finalize();
});
app.get('/st/:t/:id/:size', share, (req, res) => { const f = sharedFile(req, res); if (f) sendThumb(res, f, req.params.size); });
app.get('/so/:t/:id', share, (req, res) => {
  const f = sharedFile(req, res); if (!f) return;
  if (f.kind !== 'v' && !req.share.dl) return res.sendStatus(403);
  sendOrig(req, res, f);
});

app.get('/api/s/:t/vs/:id', async (req, res) => { const f = sharedFile(req, res); if (f) res.json({ state: await vstateOf(f) }); });
app.get('/svp/:t/:id', share, (req, res) => { const f = sharedFile(req, res); if (f) sendVideo(req, res, f); });
app.get('/api/vs/:id', async (req, res) => { const f = fileOr404(req, res); if (f) res.json({ state: await vstateOf(f) }); });
app.get('/vp/:id', owner, (req, res) => { const f = fileOr404(req, res); if (f) sendVideo(req, res, f); });

// ---------- Home Assistant: imagini cu legendă pentru Nest Hub. Doar din rețeaua locală + cheie FP_HA_KEY ----------
// /ha/potd.jpg = poza „în această zi"; /ha/frame.jpg = ramă foto: album „Nest" > favorite (≥10) > foldere de vacanță/peisaje
const HAKEY = process.env.FP_HA_KEY, xml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const haOk = req => HAKEY && safeEq(String(req.query.key || ''), HAKEY) && /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$/.test(req.ip);
async function haCard(res, f, line1, line2) {
  const src = f && await thumbPath(f, 'xl'); if (!src) return res.sendStatus(404);
  const svg = `<svg width="1280" height="750" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".78"/></linearGradient></defs>
    <rect x="0" y="470" width="1280" height="280" fill="url(#g)"/><text x="48" y="672" font-family="DejaVu Sans" font-size="46" font-weight="bold" fill="#fff">${xml(line1)}</text>
    <text x="48" y="716" font-family="DejaVu Sans" font-size="26" fill="#d0d4da">${xml(line2)}</text></svg>`;
  try {
    const base = await sharp(src, { failOn: 'none' }).rotate().toBuffer(), m = await sharp(base).metadata();
    let img; // orizontală → umple ecranul (decupaj pe zona interesantă); verticală → întreagă, pe fundal estompat
    if (m.width / m.height >= 1.45) img = sharp(base).resize(1280, 750, { fit: 'cover', position: sharp.strategy.attention });
    else img = sharp(base).resize(1280, 750, { fit: 'cover' }).blur(30).modulate({ brightness: .45 }).composite([{ input: await sharp(base).resize(1280, 750, { fit: 'inside' }).toBuffer(), gravity: 'center' }]);
    const out = await sharp(await img.jpeg().toBuffer()).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 85 }).toBuffer();
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }).send(out);
  } catch (e) { console.error('haCard', e.message); res.sendStatus(500); }
}
const placeOf = f => (f.lat != null && cachedName(f.lat, f.lon)?.split(', ')[0]) || path.basename(f.dir || '');
app.get('/ha/potd.jpg', async (req, res) => {
  if (!haOk(req)) return res.sendStatus(404);
  const now = new Date(), md = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const f = db.prepare("select * from files where kind='p' and w>h and w>=1000 and strftime('%m-%d',taken,'unixepoch','localtime')=? and strftime('%Y',taken,'unixepoch','localtime')<? order by random() limit 1").get(md, String(now.getFullYear()))
    || db.prepare("select * from files where kind='p' and w>=1600 and w>h*1.3 order by random() limit 1").get();
  if (!f) return res.sendStatus(404);
  const t = new Date(f.taken * 1000), y = now.getFullYear() - t.getFullYear(), place = placeOf(f);
  haCard(res, f, (y > 0 ? (LANG() === 'ro' ? `Acum ${y} ${y === 1 ? 'an' : 'ani'}` : `${y} year${y === 1 ? '' : 's'} ago`) : t.toLocaleDateString(dloc(), { month: 'long', year: 'numeric' })) + (place ? ' · ' + place : ''), t.toLocaleDateString(dloc(), { day: 'numeric', month: 'long', year: 'numeric' }));
});
const FRAME_SKIP = (process.env.FP_FRAME_SKIP || '').split(',').filter(Boolean); // foldere de nivel 1 excluse din rama foto, ex. FP_FRAME_SKIP=Documents,Receipts
const dloc = () => LANG() === 'ro' ? 'ro-RO' : 'en-GB';
app.get('/ha/frame.jpg', async (req, res) => {
  if (!haOk(req)) return res.sendStatus(404);
  const base = "select files.* from files where kind='p' and w>=1200 and lower(name) not like '%.png' and lower(name) not like 'screenshot%'";
  const nest = db.prepare("select id from albums where lower(name)='nest'").get();
  const f = (nest && db.prepare(`${base} and id in (select file_id from album_items where album_id=?) order by random() limit 1`).get(nest.id))
    || db.prepare(`${base} and substr(dir,1,instr(dir||'/','/')-1) not in (select value from json_each(?)) order by random() limit 1`).get(JSON.stringify(FRAME_SKIP));
  if (!f) return res.sendStatus(404);
  const t = new Date(f.taken * 1000);
  haCard(res, f, placeOf(f) || t.toLocaleDateString(dloc(), { month: 'long', year: 'numeric' }), t.toLocaleDateString(dloc(), { month: 'long', year: 'numeric' }));
});

// ---------- Camera Uploads (iOS app / Shortcuts -> FP_UPLOADS, default /uploads) ----------
const UPLOADS = process.env.FP_UPLOADS || '/uploads';
const UPLOAD_KEY = process.env.FP_UPLOAD_KEY || '';
const UP_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'dng', 'arw', 'mp4', 'mov', 'm4v', '3gp', 'avi', 'mkv']);
const uploadOk = (req, res, next) => {
  if (ok('fp', cookies(req).fp)) return next();
  const h = String(req.headers['x-upload-key'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  if (UPLOAD_KEY && h && safeEq(h, UPLOAD_KEY)) return next();
  res.status(401).json({ error: 'auth' });
};
app.get('/api/upload/status', uploadOk, (_, res) => {
  const ready = fs.existsSync(UPLOADS);
  const count = db.prepare('select count(*) c from uploads').get().c;
  const recent = db.prepare('select name, size, created from uploads order by created desc limit 20').all();
  res.json({ ready, count, recent });
});
app.post('/api/upload/check', uploadOk, (req, res) => {
  const b = req.body || {};
  const idList = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 5000) : [];
  const nameList = Array.isArray(b.names) ? b.names.map(String).slice(0, 5000) : [];
  const existing = idList.length
    ? db.prepare('select id from uploads where id in (select value from json_each(?))').all(JSON.stringify(idList)).map(r => r.id)
    : [];
  const existingNames = [];
  if (nameList.length && fs.existsSync(UPLOADS)) {
    let onDisk; try { onDisk = new Set(fs.readdirSync(UPLOADS).map(x => x.toLowerCase())); } catch { onDisk = new Set(); }
    const inDb = new Set(db.prepare('select lower(name) n from uploads').all().map(r => r.n));
    for (const n of nameList) { const lo = n.toLowerCase(); if (onDisk.has(lo) || inDb.has(lo)) existingNames.push(n); }
  }
  res.json({ existing, existingNames });
});
app.post('/api/upload', uploadOk, async (req, res) => {
  if (!fs.existsSync(UPLOADS)) return res.status(503).json({ error: 'upload folder unavailable' });
  const rawName = path.basename(String(req.headers['x-filename'] || req.query.name || '')).replace(/[^\w.\- ()+]/g, '_');
  const ext = rawName.includes('.') ? rawName.split('.').pop().toLowerCase() : '';
  if (!rawName || rawName.startsWith('.') || !UP_EXT.has(ext)) return res.status(400).json({ error: 'invalid filename or extension' });
  const assetId = String(req.headers['x-asset-id'] || '').slice(0, 200);
  const taken = Number(req.headers['x-taken'] || 0);
  if (assetId && db.prepare('select 1 from uploads where id=?').get(assetId)) return res.json({ status: 'duplicate', name: rawName });
  const tmp = path.join(UPLOADS, '.tmp-' + crypto.randomBytes(6).toString('hex'));
  const hash = crypto.createHash('sha256'), ws = fs.createWriteStream(tmp);
  let size = 0;
  try {
    await new Promise((resolve, reject) => {
      req.on('data', chunk => { size += chunk.length; hash.update(chunk); });
      req.on('error', reject); ws.on('error', reject); ws.on('finish', resolve);
      req.pipe(ws);
    });
  } catch {
    fs.rmSync(tmp, { force: true });
    return res.status(400).json({ error: 'upload interrupted' });
  }
  if (!size) { fs.rmSync(tmp, { force: true }); return res.status(400).json({ error: 'empty file' }); }
  const sha = hash.digest('hex');
  const dup = db.prepare('select name from uploads where sha256=? limit 1').get(sha);
  const exactPath = path.join(UPLOADS, rawName);
  const exactDisk = fs.existsSync(exactPath) && fs.statSync(exactPath).size === size;
  if (dup || exactDisk) {
    fs.rmSync(tmp, { force: true });
    const kept = dup ? dup.name : rawName;
    if (assetId) db.prepare('insert or ignore into uploads values(?,?,?,?,?)').run(assetId, kept, size, sha, Math.floor(Date.now() / 1000));
    return res.json({ status: 'duplicate', name: kept });
  }
  let finalName = rawName, n = 1;
  const stem = rawName.slice(0, -(ext.length + 1)), dotExt = rawName.slice(-(ext.length + 1));
  while (fs.existsSync(path.join(UPLOADS, finalName))) finalName = `${stem}_${n++}${dotExt}`;
  const dest = path.join(UPLOADS, finalName);
  fs.renameSync(tmp, dest);
  try { fs.chmodSync(dest, 0o666); } catch {}
  if (Number.isFinite(taken) && taken > 631152000 && taken < Date.now() / 1000 + 86400) {
    try { fs.utimesSync(dest, taken, taken); } catch {}
  }
  const key = assetId || ('sha:' + sha);
  db.prepare('insert or replace into uploads values(?,?,?,?,?)').run(key, finalName, size, sha, Math.floor(Date.now() / 1000));
  res.status(201).json({ status: 'ok', name: finalName, size, sha256: sha });
});

app.listen(3000, () => {
  console.log('FallenPic ' + VERSION + ' listening on :3000');
  if (needsSetup()) console.log(`\n=====================================================\n FIRST RUN — open the app in your browser and enter this setup code:\n\n     ${SETUP_CODE}\n=====================================================\n`);
});
if (ready()) runScan().then(fillPlaces);
setInterval(() => { if (ready() && !scan.running && Date.now() - scan.last > +getS('scan_hours', 6) * 3600e3) runScan().then(fillPlaces); }, 600000);
