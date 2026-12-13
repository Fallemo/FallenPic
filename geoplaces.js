// node geoplaces.js : citește data/places.tsv, geocodează (Nominatim, 1/s, cache în data/geocache.json), umple tabelul places și aplică.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import { applyGeo } from './geo.js';
const DATA = process.env.FP_DATA || '/data', db = new Database(DATA + '/fallenpic.db');
db.exec('drop table if exists places; create table places(prefix text, q text, lat real, lon real, cond text)');
const cf = DATA + '/geocache.json', cache = fs.existsSync(cf) ? JSON.parse(fs.readFileSync(cf)) : {};
const rows = fs.readFileSync(DATA + '/places.tsv', 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#')).map(l => l.split('\t'));
for (const q of new Set(rows.map(r => r[1]))) {
  if (q in cache) continue;
  const r = await (await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q), { headers: { 'User-Agent': 'fallenpic-self-hosted' } })).json();
  cache[q] = r[0] ? [+r[0].lat, +r[0].lon, r[0].display_name] : null;
  console.log(q, '->', cache[q] ? cache[q][2] : 'NEGĂSIT');
  fs.writeFileSync(cf, JSON.stringify(cache, null, 1)); await new Promise(r => setTimeout(r, 1100));
}
db.transaction(() => { const ins = db.prepare('insert into places values(?,?,?,?,?)');
  for (const [p, q, c] of rows) if (cache[q]) ins.run(p, q, cache[q][0], cache[q][1], c || null); })();
applyGeo(db);
console.log('gata:', db.prepare("select gsrc, count(*) n from files where gsrc is not null group by gsrc").all());
