// Locații deduse pentru poze fără GPS: (1) regulă pe folder din tabelul places, (2) mediana pozelor cu GPS din același folder.
// Nu scrie nimic în fișiere (montate read-only), doar în baza FallenPic; gsrc: 'p' = regulă, 'd' = vecini.
export function applyGeo(db) {
  const med = a => { a = a.slice().sort((x, y) => x - y); return a[a.length >> 1]; };
  db.transaction(() => {
    db.exec("update files set lat=null, lon=null, gsrc=null where gsrc in ('p','d','t')");
    const look = tlLookup(db); // Timeline Google (tabelul tl, dacă a fost importat): prioritate peste regulile pe folder, sub GPS-ul din poză
    if (look) { const up = db.prepare("update files set lat=?, lon=?, gsrc='t' where id=?"); for (const r of db.prepare("select id, taken from files where lat is null and taken is not null").all()) { const p = look(r.taken); if (p) up.run(p[0], p[1], r.id); } }
    // prefix = folder + subfoldere; cu '$' la final = doar folderul. cond (opțional) = SQL pe ora locală @t = 'YYYY-MM-DD HH:MM' (fișier făcut de mână, de încredere)
    // '!' la început de prefix = suprascrie și GPS-ul din poză (pt. GPS evident greșit; gsrc 'f', rămâne până se schimbă fișierul)
    const T = "strftime('%Y-%m-%d %H:%M', taken, 'unixepoch', 'localtime')";
    for (const p of db.prepare('select * from places order by length(prefix) desc, cond is null').all()) {
      const fo = p.prefix.startsWith('!'), ex = p.prefix.endsWith('$'), pre = p.prefix.slice(+fo, ex ? -1 : undefined),
        c = p.cond ? ` and (${p.cond.replaceAll('@t', T)})` : '';
      db.prepare(`update files set lat=?, lon=?, gsrc='${fo ? 'f' : 'p'}' where ${fo ? '1' : 'lat is null'} and (dir=? ${ex ? '' : 'or (substr(dir,1,?)=? and substr(dir,?,1)=\'/\')'})${c}`)
        .run(...[p.lat, p.lon, pre, ...(ex ? [] : [pre.length, pre, pre.length + 1])]);
    }
    const tot = new Map(db.prepare('select dir, count(*) n from files group by dir').all().map(r => [r.dir, r.n]));
    const byDir = new Map();
    for (const r of db.prepare("select id, dir, lat, lon from files where gsrc is null and lat is not null and not (lat=0 and lon=0)").all()) {
      const e = byDir.get(r.dir) || byDir.set(r.dir, { la: [], lo: [], ids: [] }).get(r.dir); e.la.push(r.lat); e.lo.push(r.lon); e.ids.push(r.id);
    }
    const nb = db.prepare("update files set lat=?, lon=?, gsrc='d' where dir=? and lat is null");
    for (const [d, e] of byDir) { // doar foldere cu ≥3 poze GPS, ≥50% acoperire și puncte strânse (≤0.5° de mediană) — altfel e un folder „mixt"
      const la = med(e.la), lo = med(e.lo), near = e.la.filter((x, i) => Math.abs(x - la) < .5 && Math.abs(e.lo[i] - lo) < .5).length;
      if (e.la.length >= 3 && e.la.length >= tot.get(d) / 2 && near >= e.la.length * .8) nb.run(la, lo, d);
    }
  })();
}

// poziția la momentul T (epoch): interpolare între două puncte vecine dacă sunt apropiate în timp (≤45 min, ≤20 km) sau staționare (≤300 m, ≤6 h); altfel nimic
function tlLookup(db) {
  if (!db.prepare("select 1 from sqlite_master where name='tl'").get()) return null;
  const rows = db.prepare('select t, lat, lon from tl order by t').raw().all(); if (!rows.length) return null;
  const km = (a, b) => Math.hypot((a[1] - b[1]) * 111, (a[2] - b[2]) * 111 * Math.cos(a[1] * Math.PI / 180));
  return T => {
    let lo = 0, hi = rows.length; while (lo < hi) { const m = (lo + hi) >> 1; rows[m][0] <= T ? lo = m + 1 : hi = m; }
    const p0 = rows[lo - 1], p1 = rows[lo]; if (!p0 || !p1) return null;
    const gap = p1[0] - p0[0], d = km(p0, p1);
    if (d <= .3 && gap <= 6 * 3600) return [p0[1], p0[2]];
    if (gap <= 2700 && d <= 20) { const f = gap ? (T - p0[0]) / gap : 0; return [p0[1] + (p1[1] - p0[1]) * f, p0[2] + (p1[2] - p0[2]) * f]; }
    return null;
  };
}
