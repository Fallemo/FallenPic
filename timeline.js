// node timeline.js [fișier] — importă exportul Google Timeline (lista cu visit/activity/timelinePath) în tabelul tl(t,lat,lon), apoi reaplică locațiile.
// Format iOS/Android 2024+: [{startTime,endTime,visit|activity|timelinePath|timelineMemory}], coordonate „geo:lat,lon". Date sensibile: rămân doar în baza FallenPic.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import { applyGeo } from './geo.js';
const DATA = process.env.FP_DATA || '/data', file = process.argv[2] || DATA + '/timeline/Timeline.json';
const db = new Database(DATA + '/fallenpic.db');
const geo = s => { const m = /(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/.exec(s || ''); return m ? [+m[1], +m[2]] : null; };
const ms = s => Date.parse(s) / 1000;
const raw = JSON.parse(fs.readFileSync(file, 'utf8')), pts = [];
for (const e of raw) {
  const a = ms(e.startTime), b = ms(e.endTime);
  if (e.visit) { const p = geo(e.visit.topCandidate?.placeLocation); if (p) pts.push([a, ...p], [b, ...p]); }
  else if (e.activity) { const s = geo(e.activity.start), t = geo(e.activity.end); if (s) pts.push([a, ...s]); if (t) pts.push([b, ...t]); }
  else if (e.timelinePath) for (const q of e.timelinePath) { const p = geo(q.point); if (p) pts.push([a + 60 * (+q.durationMinutesOffsetFromStartTime || 0), ...p]); }
}
db.exec('drop table if exists tl; create table tl(t integer, lat real, lon real); create index tl_t on tl(t)');
const ins = db.prepare('insert into tl values(?,?,?)');
db.transaction(() => { for (const p of pts) if (Number.isFinite(p[0])) ins.run(Math.round(p[0]), p[1], p[2]); })();
let t0 = Infinity, t1 = -Infinity; for (const p of pts) { if (p[0] < t0) t0 = p[0]; if (p[0] > t1) t1 = p[0]; }
console.log('puncte importate:', pts.length, '| de la', new Date(t0 * 1000).toISOString().slice(0, 10), 'până la', new Date(t1 * 1000).toISOString().slice(0, 10));
applyGeo(db);
console.log(db.prepare("select gsrc, count(*) n from files where gsrc is not null group by gsrc").all());
