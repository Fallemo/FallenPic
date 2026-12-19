const $ = (s, e = document) => e.querySelector(s);
const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SHARE = location.pathname.startsWith('/s/') ? location.pathname.split('/')[2] : null;
const A = SHARE ? `/api/s/${SHARE}` : '/api';
const thumb = (id, s) => SHARE ? `/st/${SHARE}/${id}/${s}` : `/t/${id}/${s}`;
const orig = (id, dl) => (SHARE ? `/so/${SHARE}/${id}` : `/o/${id}`) + (dl ? '?dl=1' : '');
const fmtDate = t => new Date(t * 1000).toLocaleString(LOC, { dateStyle: 'long', timeStyle: 'short' });
const main = $('#main');
const yr = t => new Date(t * 1000).getFullYear();
const rangeTxt = (a, b) => !a ? '' : yr(a) === yr(b) ? String(yr(a)) : `${yr(a)} – ${yr(b)}`;
const MS = ['Ian', 'Feb', 'Mar', 'Apr', 'Mai', 'Iun', 'Iul', 'Aug', 'Sep', 'Oct', 'Noi', 'Dec'];
let shareMeta = null;
if (SHARE) document.body.classList.add('share');

async function api(u, opt) {
  const r = await fetch(u, opt);
  if (r.status === 401) { SHARE ? askSharePw() : askLogin(); throw new Error('auth'); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
  return r.json();
}
const post = (u, body) => api(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// ---------- login / parolă share ----------
function passForm(title, url, done) {
  main.innerHTML = `<div class="center"><h1>Fallen<b>Pic</b></h1><p>${esc(title)}</p><input id="pw" type="password" placeholder="Parola" autofocus><div class="err" id="err"></div><button class="pri" id="go">Intră</button></div>`;
  const go = async () => {
    try { await post(url, { password: $('#pw').value }); done(); } catch (e) { $('#err').textContent = e.message; }
  };
  $('#go').onclick = go; $('#pw').onkeydown = e => { if (e.key === 'Enter') go(); };
}
const askLogin = () => passForm('Autentificare', '/api/login', () => location.reload());
const askSharePw = () => passForm('Galeria e protejată cu parolă', `${A}/unlock`, () => location.reload());

// ---------- grid justified ----------
const grids = new Set();
function addGrid(parent, items, ctx) {
  const g = el('div', 'grid'); g._items = items; g._ctx = ctx; parent.append(g); grids.add(g); drawGrid(g); return g;
}
function drawGrid(g) {
  const W = g.clientWidth; if (!W) return;
  const gap = 4, T = innerWidth < 640 ? 120 : 210; g.innerHTML = '';
  let row = [], sum = 0;
  const flush = last => {
    let h = (W - gap * (row.length - 1)) / sum; if (last && h > T * 1.25) h = T;
    const r = el('div', 'row');
    for (const it of row) r.append(tile(it, Math.floor(h * it._r), Math.round(h), g._ctx));
    g.append(r); row = []; sum = 0;
  };
  for (const it of g._items) {
    it._r = Math.min(2.5, Math.max(0.6, it.w && it.h ? it.w / it.h : 1.5));
    row.push(it); sum += it._r;
    if (sum * T + gap * (row.length - 1) >= W) flush(false);
  }
  if (row.length) flush(true);
}
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => grids.forEach(g => g.isConnected ? drawGrid(g) : grids.delete(g)), 150); });

const FAV = new Set();
const loadFav = () => api('/api/fav').then(d => d.ids.forEach(i => FAV.add(i)));
const send = (method, u, body) => api(u, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function favBadge(id) { document.querySelectorAll(`.tile[data-id="${id}"]`).forEach(t => { t.querySelector('.fv')?.remove(); if (FAV.has(id)) t.append(el('span', 'fv', '★')); }); }
let toastT;
function toast(msg) { let t = $('#toast'); if (!t) { t = el('div'); t.id = 'toast'; document.body.append(t); } t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2200); }
async function toggleFav(it) {
  const on = !FAV.has(it.id); on ? FAV.add(it.id) : FAV.delete(it.id); favBadge(it.id);
  if ($('#lbfav')) $('#lbfav').textContent = on ? '★' : '☆';
  try { await send(on ? 'POST' : 'DELETE', '/api/albums/1/items', { ids: [it.id] }); toast(t(on ? '★ Adăugat la favorite' : 'Scos de la favorite')); }
  catch { on ? FAV.delete(it.id) : FAV.add(it.id); favBadge(it.id); toast(t('Nu s-a putut salva')); }
}
async function addTo(aid, idList) { await post(`/api/albums/${aid}/items`, { ids: idList }); if (aid === 1) idList.forEach(i => { FAV.add(i); favBadge(i); }); }
async function albumPicker(idList) {
  const m = $('#modal'), b = $('#modalbox'); m.hidden = false;
  const l = await api('/api/albums' + (idList.length === 1 ? '?file=' + idList[0] : ''));
  b.innerHTML = `<h3>Adaugă în album</h3><div class="alist"></div><div class="acts"><button id="anew">＋ Album nou</button><button id="ax">Închide</button></div>`;
  for (const a of l) {
    const r = el('button', 'arow' + (a.has ? ' has' : ''), `<span>${a.id === 1 ? '★ ' : ''}${esc(a.name)}</span><small>${a.has ? '✓ deja' : a.n}</small>`);
    r.onclick = async () => { await addTo(a.id, idList); closeModal(); toast(t('Adăugat în „{n}"', { n: a.name })); }; $('.alist', b).append(r);
  }
  $('#ax').onclick = closeModal;
  $('#anew').onclick = async () => { const n = prompt(t('Numele albumului:')); if (!n?.trim()) return; const r = await post('/api/albums', { name: n }); await addTo(r.id, idList); closeModal(); toast(t('Adăugat în „{n}"', { n: n.trim() })); };
}

const sel = new Map();
let selMode = false;
const setSelMode = on => { selMode = on; document.body.classList.toggle('selmode', on); $('#selbtn')?.classList.toggle('on', on); };
$('#selbtn').onclick = () => { setSelMode(!selMode); if (!selMode) $('#selclear').click(); };
function tile(it, w, h, ctx) {
  const t = el('div', 'tile' + (sel.has(it.id) ? ' sel' : '')); t.style.width = w + 'px'; t.style.height = h + 'px';
  const im = el('img'); im.loading = 'lazy'; im.decoding = 'async'; im.src = thumb(it.id, h > 150 ? 'm' : 'sm'); im.alt = '';
  im.onload = () => im.classList.add('ld'); im.onerror = () => t.classList.add('noimg');
  t.append(im); t.dataset.id = it.id;
  if (FAV.has(it.id)) t.append(el('span', 'fv', '★'));
  if (it.k === 'v') t.append(el('span', 'vb', '▶'));
  if (!SHARE) { const ck = el('span', 'ck', '✓'); ck.onclick = e => { e.stopPropagation(); toggleSel(it, t); }; t.append(ck); }
  // țin apăsat (sau butonul ☑ din bara de sus) = selectare; un tap simplu deschide poza
  let lp = null, fired = false, p0 = null;
  const stop = () => { clearTimeout(lp); lp = null; };
  if (!SHARE) {
    t.addEventListener('pointerdown', e => { if (e.button > 0) return; fired = false; p0 = [e.clientX, e.clientY]; stop(); lp = setTimeout(() => { fired = true; navigator.vibrate?.(15); toggleSel(it, t); }, 450); });
    t.addEventListener('pointermove', e => { if (lp && Math.hypot(e.clientX - p0[0], e.clientY - p0[1]) > 10) stop(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => t.addEventListener(ev, stop));
    t.addEventListener('contextmenu', e => e.preventDefault());
  }
  t.onclick = () => { if (fired) { fired = false; return; } (sel.size || selMode) ? toggleSel(it, t) : openLB(ctx.list, it._i); };
  return t;
}
function toggleSel(it, t) {
  sel.has(it.id) ? sel.delete(it.id) : sel.set(it.id, it);
  t.classList.toggle('sel', sel.has(it.id)); updSel();
}
function updSel() {
  document.body.classList.toggle('selecting', sel.size > 0);
  $('#selbar').hidden = !sel.size; $('#selrm').hidden = !curAlbum; $('#selcount').textContent = `${sel.size} selectate`;
}
$('#selclear').onclick = () => { setSelMode(false); sel.clear(); document.querySelectorAll('.tile.sel').forEach(t => t.classList.remove('sel')); updSel(); };
let curAlbum = null;
$('#selfav').onclick = async () => { const l = [...sel.keys()]; await addTo(1, l); toast(t('★ {n} adăugate la favorite', { n: l.length })); $('#selclear').click(); };
$('#selalb').onclick = () => albumPicker([...sel.keys()]);
$('#selrm').onclick = async () => { const l = [...sel.keys()], a = curAlbum; await send('DELETE', `/api/albums/${a}/items`, { ids: l }); if (a === 1) l.forEach(i => FAV.delete(i)); $('#selclear').click(); viewAlbum(a); };
$('#selshare').onclick = () => shareDialog({ kind: 'sel', ids: [...sel.keys()], title: 'Poze' });

// ---------- lightbox ----------
let LB = { list: [], i: 0 }, stRange = [0, 0];
function renderStrip() {
  const st = $('#lbstrip'), fr = document.createDocumentFragment(), n = LB.list.length;
  const a = n > 300 ? Math.max(0, LB.i - 120) : 0, b = n > 300 ? Math.min(n, LB.i + 120) : n;
  st.innerHTML = ''; stOn = null; stRange = [a, b];
  for (let i = a; i < b; i++) {
    const t = el('div', 'sti'), im = el('img'); t.dataset.i = i; im.loading = 'lazy'; im.alt = ''; im.src = thumb(LB.list[i].id, 'sm'); t.append(im); fr.append(t);
  }
  st.append(fr);
}
function openLB(list, i) {
  LB = { list, i }; legend();
  renderStrip(); $('#lb').hidden = false; document.body.style.overflow = 'hidden'; showLB();
}
function closeLB() { vseq++; $('#lbmedia video')?.pause(); slideshow(false); $('#lb').hidden = true; $('#lbcard').hidden = true; cardSeq++; $('#lbmedia').innerHTML = ''; $('#lbstrip').innerHTML = ''; document.body.style.overflow = ''; }
function showLB() {
  const it = LB.list[LB.i]; if (!it) return;
  Z = { s: 1, x: 0, y: 0 }; vseq++; // oprește orice vplay() în curs (altfel un video pornit pe poza anterioară continuă în fundal)
  const box = $('#lbmedia'); box.querySelector('video')?.pause(); box.innerHTML = '';
  $('#lbbg').style.backgroundImage = `url(${thumb(it.id, 'sm')})`;
  if (it.k === 'v') vplay(it, box);
  else { const im = el('img'); im.src = thumb(it.id, 'xl'); im.onerror = () => { im.replaceWith(el('div', 'empty', 'Fără previzualizare (RAW?)')); }; box.append(im); }
  for (const d of [1, 2, -1, -2]) { const n = LB.list[LB.i + d]; if (n && n.k === 'p') new Image().src = thumb(n.id, 'xl'); }
  const dir = it.p.includes('/') ? it.p.slice(0, it.p.lastIndexOf('/')) : '';
  $('#lbinfo').innerHTML = `<b>${LB.i + 1} / ${LB.list.length}</b> · ${it.t ? fmtDate(it.t) : ''} · ${SHARE ? esc(it.p) : `<a href="#/f/${encodeURIComponent(dir)}">${esc(it.p)}</a>`}`;
  $('#lbinfo a')?.addEventListener('click', closeLB);
  $('#lbactions').innerHTML = `<button id="lbss" title="Slideshow (spațiu)">▶</button><button id="lbs" title="Lista poze (t)">▦</button>` + (SHARE ? '' : `<button id="lbfav" title="Favorit (f)">${FAV.has(it.id) ? '★' : '☆'}</button><button id="lbalb" title="Adaugă în album">＋ Album</button><button id="lbsh" title="Creează link de partajare pentru acest fișier">🔗 Partajează</button><button id="lbi" title="Detalii (i)">ⓘ</button>`) + ((!SHARE || shareMeta?.dl) ? `<a href="${orig(it.id, 1)}"><button>⬇ Descarcă</button></a>` : '');
  $('#lbs').onclick = toggleStrip; $('#lbss').onclick = e => { e.stopPropagation(); slideshow(true); };
  if (!SHARE) { $('#lbfav').onclick = () => toggleFav(it); $('#lbalb').onclick = () => albumPicker([it.id]);
    $('#lbsh').onclick = () => shareDialog({ kind: 'sel', ids: [it.id], title: it.n.replace(/\.[^.]+$/, '') });
    $('#lbi').onclick = () => { localStorage.fpinfo = infoOff() ? '1' : '0'; showCard(); }; showCard(); }
  $('#lbprev').hidden = LB.i === 0; $('#lbnext').hidden = LB.i === LB.list.length - 1;
  markStrip();
}
// lista de poze pe stânga: click = deschide poza, scroll peste ea = derulează lista (tasta t o ascunde)
let stOn = null;
function markStrip() {
  const on = localStorage.fpstrip !== '0' && LB.list.length > 1, st = $('#lbstrip');
  $('#lb').classList.toggle('ls', on); if (!on) return;
  if (LB.list.length > 300 && (LB.i < stRange[0] + 20 && stRange[0] > 0 || LB.i >= stRange[1] - 20 && stRange[1] < LB.list.length)) renderStrip();
  stOn?.classList.remove('on'); stOn = st.children[LB.i - stRange[0]]; if (!stOn) return; stOn.classList.add('on');
  st.scrollTop = stOn.offsetTop - st.clientHeight / 2 + stOn.offsetHeight / 2;
}
$('#lbstrip').onclick = e => { const t = e.target.closest('.sti'); if (t) { LB.i = +t.dataset.i; showLB(); } };
const toggleStrip = () => { localStorage.fpstrip = localStorage.fpstrip === '0' ? '1' : '0'; markStrip(); };
// ---- slideshow: spațiu / ▶ ; fullscreen, 4s pe poză, sare peste videoclipuri, Esc sau click oprește ----
let ssT = null;
function slideshow(on = !ssT) {
  clearInterval(ssT); ssT = null; $('#lb').classList.toggle('ss', on);
  if (on) {
    document.documentElement.requestFullscreen?.().catch(() => {});
    ssT = setInterval(() => { let n = LB.i; for (let k = 0; k < LB.list.length; k++) { n = (n + 1) % LB.list.length; if (LB.list[n].k !== 'v') break; } LB.i = n; showLB(); }, 4000);
  } else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && ssT) slideshow(false); });
$('#lb').addEventListener('click', () => { if (ssT) slideshow(false); });
let vseq = 0;
async function vplay(it, box) {
  const my = ++vseq, v = el('video'), msg = el('div', 'empty'), src = SHARE ? `/svp/${SHARE}/${it.id}` : `/vp/${it.id}`; v.controls = true; v.playsInline = true; box.append(msg);
  const dl = (!SHARE || shareMeta?.dl) ? ` <a href="${orig(it.id, 1)}">⬇ Descarcă originalul</a>` : '';
  let st = (await api(`${A}/vs/${it.id}`).catch(() => ({ state: 'failed' }))).state;
  if (my !== vseq) return;
  if (st === 'pending') { // încearcă originalul pe loc (multe .mov/.avi merg direct); dacă browserul nu poate, așteaptă conversia
    msg.innerHTML = '⏳ Se pregătește videoclipul pentru redare… (o dată; poate dura câteva minute pentru fișiere mari)' + dl;
    v.src = src; v.autoplay = true; msg.after(v);
    let bad = false; v.onerror = () => { bad = true; v.remove(); };
    while (st === 'pending') {
      await new Promise(r => setTimeout(r, 2500)); if (my !== vseq) return;
      if (!bad && v.readyState >= 2) { msg.remove(); return; }
      st = (await api(`${A}/vs/${it.id}`).catch(() => ({ state: 'failed' }))).state;
    }
    if (my !== vseq) return; v.onerror = null; v.pause(); v.remove();
  }
  if (st === 'failed') { msg.innerHTML = 'Formatul nu poate fi redat în browser.' + dl; return; }
  msg.remove(); v.src = src; v.autoplay = true; box.append(v);
}
let cardT, cardSeq = 0;
const infoOff = () => matchMedia('(max-width:700px)').matches ? localStorage.fpinfo !== '1' : localStorage.fpinfo === '0'; // pe telefon cardul e ascuns până apeși ⓘ
function showCard() {
  const c = $('#lbcard'); clearTimeout(cardT); c.hidden = true;
  const it = LB.list[LB.i]; if (!it || infoOff()) return;
  const my = ++cardSeq;
  cardT = setTimeout(async () => {
    let d; try { d = await api('/api/info/' + it.id); } catch { return; }
    if (my !== cardSeq || $('#lb').hidden) return;
    const mb = d.size ? (d.size / 1048576).toFixed(1) + ' MB' : '', row = (i, t) => t ? `<div><i>${i}</i><span>${t}</span></div>` : '';
    const loc = d.lat != null && !(d.lat === 0 && d.lon === 0)
      ? `<div><i>📍</i><span>${d.place ? `<b>${esc(d.place)}</b><br>` : ''}<a target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lon}#map=15/${d.lat}/${d.lon}">${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}</a>${d.g ? '<br><em>aproximativ — dedus din folder</em>' : ''}</span></div>` : '';
    const ppl = d.people?.length ? `<div><i>👤</i><span>${d.people.map(x => `<a href="#/people/${x.id}" data-p>${esc(x.name)}</a>`).join(', ')}</span></div>` : '';
    c.innerHTML = row('🕒', it.t ? fmtDate(it.t) : '') + ppl + loc + row('📷', [d.cam, d.lens].filter(Boolean).map(esc).join('<br>')) + row('⚙', esc(d.exp || '')) + row('🖼', [d.w && `${d.w} × ${d.h}`, mb].filter(Boolean).join(' · '));
    c.querySelectorAll('a[data-p]').forEach(a => a.addEventListener('click', closeLB)); c.hidden = !c.innerHTML;
  }, 150);
}
// ---- zoom: Ctrl+scroll / +,- / dublu-click, drag = mutare ----
let Z = { s: 1, x: 0, y: 0 };
const zimg = () => $('#lbmedia img');
function zApply() {
  const im = zimg(); if (!im) return;
  const r = $('#lbmedia').getBoundingClientRect(), mx = Math.max(0, (im.offsetWidth * Z.s - r.width) / 2), my = Math.max(0, (im.offsetHeight * Z.s - r.height) / 2);
  Z.x = Math.max(-mx, Math.min(mx, Z.x)); Z.y = Math.max(-my, Math.min(my, Z.y));
  im.style.transform = Z.s === 1 ? '' : `translate(${Z.x}px,${Z.y}px) scale(${Z.s})`; im.classList.toggle('zoomed', Z.s > 1);
  const it = LB.list[LB.i];
  if (Z.s > 1.3 && !im.dataset.hi && it.k === 'p') { im.dataset.hi = 1; const h = new Image(); h.onload = () => { if (im.isConnected) im.src = h.src; }; h.src = orig(it.id); } // original, ca să nu se vadă pixelat
}
function zoomAt(cx, cy, f) {
  if (!zimg()) return;
  const r = $('#lbmedia').getBoundingClientRect(), s2 = Math.min(10, Math.max(1, Z.s * f)), ox = cx - (r.left + r.width / 2), oy = cy - (r.top + r.height / 2);
  Z.x = ox - (ox - Z.x) * s2 / Z.s; Z.y = oy - (oy - Z.y) * s2 / Z.s; Z.s = s2; if (s2 === 1) Z.x = Z.y = 0; zApply();
}
const zMid = f => { const r = $('#lbmedia').getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, f); };
let drag = null;
$('#lbmedia').addEventListener('mousedown', e => { if (Z.s > 1 && e.button === 0 && e.target.tagName === 'IMG') { drag = { x: e.clientX - Z.x, y: e.clientY - Z.y }; e.preventDefault(); } });
addEventListener('mousemove', e => { if (drag) { Z.x = e.clientX - drag.x; Z.y = e.clientY - drag.y; zApply(); } });
addEventListener('mouseup', () => { drag = null; });
$('#lbmedia').addEventListener('dblclick', e => { if (e.target.tagName === 'IMG') Z.s > 1 ? zoomAt(0, 0, 1 / Z.s) : zoomAt(e.clientX, e.clientY, 3); });
function legend() {
  const l = $('#lblegend'), k = (...a) => a.map(x => `<kbd>${x}</kbd>`).join(' ');
  l.hidden = localStorage.fpleg === '0';
  l.innerHTML = `<div><span>${k('←', '→')} sau scroll</span>poza următoare / anterioară</div><div><span>${k('Ctrl')} + scroll &nbsp;${k('+', '−')}</span>zoom</div><div><span>dublu-click</span>zoom rapid / revenire</div><div><span>trage cu mouse-ul</span>mută poza mărită</div><div><span>${k('0')}</span>mărime normală</div><div><span>${k('spațiu')}</span>slideshow</div><div><span>${k('t')}</span>lista de poze din stânga</div>${SHARE ? '' : `<div><span>${k('f')}</span>favorit ★</div><div><span>${k('i')}</span>detalii (loc, aparat)</div>`}<div><span>${k('Esc')}</span>închide</div><div><span>${k('?')}</span>ascunde legenda</div>`;
}
const toggleLegend = () => { localStorage.fpleg = localStorage.fpleg === '0' ? '1' : '0'; legend(); };
const step = d => { const n = LB.i + d; if (n >= 0 && n < LB.list.length) { LB.i = n; showLB(); } };
$('#lbprev').onclick = () => step(-1); $('#lbnext').onclick = () => step(1); $('#lbclose').onclick = closeLB;
$('#lbmedia').onclick = e => { if (e.target.id === 'lbmedia') closeLB(); };
let wacc = 0, wt = 0; // o crestătură de mouse (~100) = o poză, instant; trackpad-ul acumulează
$('#lb').addEventListener('wheel', e => {
  if (e.target.closest('#lbstrip')) return; // lista din stânga se derulează normal
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) { zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 33 : 1) * .002)); return; }
  const d = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * (e.deltaMode === 1 ? 33 : 1), now = Date.now();
  if (now - wt > 200) wacc = 0; wt = now; wacc += d;
  if (Math.abs(wacc) >= 50) { step(wacc > 0 ? 1 : -1); wacc = 0; }
}, { passive: false });
// ---- touch: pinch = zoom, un deget pe poza mărită = mută; pe poza normală poza urmărește degetul: stânga/dreapta = următoarea/anterioara, în jos = închide; dublu-tap = zoom ----
let tp = null, lastTap = 0;
const tdist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), tmid = t => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
$('#lb').addEventListener('touchstart', e => {
  if (e.target.closest('#lbstrip,#lbbar,#lbtop,#lbcard')) { tp = null; return; }
  if (e.target.tagName === 'VIDEO') { const r = e.target.getBoundingClientRect(); if (e.touches[0].clientY > r.bottom - 80 || e.touches.length > 1) { tp = null; return; } } // bara de control a playerului rămâne a lui; în rest, swipe-ul merge și pe video
  if (e.touches.length === 2) tp = { d: tdist(e.touches), moved: true };
  else if (e.touches.length === 1) tp = { x: e.touches[0].clientX, y: e.touches[0].clientY, px: e.touches[0].clientX - Z.x, py: e.touches[0].clientY - Z.y, moved: false, axis: null };
}, { passive: true });
$('#lb').addEventListener('touchmove', e => {
  if (!tp || !(zimg() || $('#lbmedia video'))) return;
  const m = $('#lbmedia');
  if (e.touches.length === 2 && tp.d) { const d = tdist(e.touches), [cx, cy] = tmid(e.touches); zoomAt(cx, cy, d / tp.d); tp.d = d; e.preventDefault(); }
  else if (e.touches.length === 1 && tp.px != null) {
    const t = e.touches[0];
    if (Z.s > 1) { Z.x = t.clientX - tp.px; Z.y = t.clientY - tp.py; tp.moved = true; zApply(); e.preventDefault(); return; }
    const dx = t.clientX - tp.x, dy = t.clientY - tp.y;
    if (!tp.axis && Math.hypot(dx, dy) > 8) tp.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (!tp.axis) return;
    tp.moved = true; tp.dx = dx; tp.dy = dy; m.style.transition = 'none';
    m.style.transform = tp.axis === 'x' ? `translateX(${dx}px)` : `translateY(${Math.max(0, dy)}px) scale(${1 - Math.min(.25, Math.max(0, dy) / 1200)})`;
    e.preventDefault();
  }
}, { passive: false });
$('#lb').addEventListener('touchend', e => {
  if (!tp || e.touches.length) return; const t = e.changedTouches[0], was = tp, m = $('#lbmedia'); tp = null;
  if (was.axis) {
    const dx = was.dx || 0, dy = was.dy || 0, n = LB.i + (dx < 0 ? 1 : -1); m.style.transition = 'transform .18s ease-out';
    if (was.axis === 'x' && Math.abs(dx) > 70 && n >= 0 && n < LB.list.length) { m.style.transform = `translateX(${dx < 0 ? -105 : 105}vw)`; setTimeout(() => { m.style.transition = 'none'; m.style.transform = ''; step(dx < 0 ? 1 : -1); }, 170); }
    else if (was.axis === 'y' && dy > 110) { m.style.transition = 'none'; m.style.transform = ''; closeLB(); }
    else m.style.transform = '';
    return;
  }
  if (was.moved || was.x == null) return;
  if (Math.abs(t.clientX - was.x) < 10 && Math.abs(t.clientY - was.y) < 10 && e.target.tagName === 'IMG') { const now = Date.now(); if (now - lastTap < 300) { Z.s > 1 ? zoomAt(0, 0, 1 / Z.s) : zoomAt(t.clientX, t.clientY, 3); lastTap = 0; } else lastTap = now; }
});
addEventListener('keydown', e => {
  if (!$('#lb').hidden) { if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'Escape') closeLB(); else if (e.key === 'i' && !SHARE) $('#lbi')?.click(); else if (e.key === '+' || e.key === '=') zMid(1.4); else if (e.key === '-') zMid(1 / 1.4); else if (e.key === '0') zoomAt(0, 0, 1 / Z.s); else if (e.key === 'f' && !SHARE) toggleFav(LB.list[LB.i]); else if (e.key === 't') toggleStrip(); else if (e.key === ' ' && LB.list[LB.i]?.k !== 'v') { e.preventDefault(); slideshow(); } else if (e.key === '?') toggleLegend(); return; }
  if (e.key === 'Escape') { closeModal(); closeSearch(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !SHARE) { e.preventDefault(); openSearch(); }
});

// ---------- vederea Foldere ----------
async function viewFolder(p) {
  const [d, home] = await Promise.all([api(`${A}/browse?path=${encodeURIComponent(p)}`), p || SHARE ? null : api('/api/home').catch(() => null)]);
  main.innerHTML = '';
  const parts = p ? p.split('/') : [];
  if (home && home.rand.length) main.append(hero(home));
  const c = el('div', 'crumbs', p ? `<a href="#/f/">Acasă</a>` : '');
  parts.forEach((n, i) => c.append(el('span', 'sep', '/'), (() => { const a = el('a', '', esc(n)); a.href = '#/f/' + encodeURIComponent(parts.slice(0, i + 1).join('/')); return a; })()));
  c.append(el('span', 'sp'));
  const sb = el('button', '', '🔗 Partajează folderul'); sb.onclick = () => shareDialog({ kind: 'dir', scope: p, title: parts.at(-1) || 'Poze' });
  if (p) { c.append(sb); main.append(c); }
  if (p) main.append(el('h1', 'ft', `${esc(parts.at(-1))}<small>${d.info.count.toLocaleString(LOC)} fișiere · ${rangeTxt(d.info.from, d.info.to)}</small>`));
  if (home?.otd.length) {
    main.append(el('h2', 'sec', '✨ În această zi'));
    const st = el('div', 'strip'); home.otd.forEach((f, i) => f._i = i);
    for (const f of home.otd) { const a = el('div', 'memo'); a.innerHTML = `<img src="${thumb(f.id, 'm')}" loading="lazy" alt=""><span>acum ${new Date().getFullYear() - yr(f.t)} ${new Date().getFullYear() - yr(f.t) === 1 ? 'an' : 'ani'}</span>`; a.onclick = async () => { // click pe o amintire: scroll/săgețile merg prin folderul din ziua aceea, nu prin celelalte ani
      try {
        const dir = f.p.includes('/') ? f.p.slice(0, f.p.lastIndexOf('/')) : '', fl = (await api(`/api/browse?path=${encodeURIComponent(dir)}`)).files, i = fl.findIndex(x => x.id === f.id);
        if (i >= 0) { fl.forEach((x, n) => x._i = n); return openLB(fl, i); }
      } catch { /* cădem pe lista „în această zi” */ }
      openLB(home.otd, f._i);
    }; st.append(a); }
    main.append(st);
  }
  if (d.dirs.length) {
    if (!p) main.append(el('h2', 'sec', 'Foldere'));
    const g = el('div', 'dirs');
    for (const x of d.dirs) {
      const a = el('a', 'card'); a.href = '#/f/' + encodeURIComponent(x.path);
      const m = el('div', 'mosaic'); for (const id of [x.cover ?? x.covers[0]].filter(Boolean)) { const im = el('img'); im.loading = 'lazy'; im.src = thumb(id, 'sm'); im.alt = ''; im.onload = () => im.classList.add('ld'); m.append(im); }
      a.append(m, el('div', 'cap', `<b>${esc(x.name)}</b><small>${x.count.toLocaleString(LOC)} fișiere${x.from ? ' · ' + rangeTxt(x.from, x.to) : ''}</small>`)); g.append(a);
    }
    main.append(g);
  }
  d.files.forEach((f, i) => f._i = i);
  if (d.files.length) { if (d.dirs.length) main.append(el('h2', 'sec', 'Poze din acest folder')); addGrid(main, d.files, { list: d.files }); }
  else if (!d.dirs.length) {
    main.append(el('div', 'empty', p || SHARE ? 'Folder gol' : 'Se indexează pozele… pagina se actualizează singură. Dacă rămâne goală, verifică folderul montat și Setările (⚙).'));
    if (!p && !SHARE) { const to = setTimeout(() => location.hash === '#/f/' || !location.hash ? route() : 0, 4000); main._stop = () => clearTimeout(to); }
  }
}
function hero(h) {
  const f = h.rand[0], s = h.stats, e = el('section', 'hero');
  e.innerHTML = `<div class="hbg" style="background-image:url(${thumb(f.id, 'xl')})"></div><div class="hshade"></div>
    <div class="hc"><h1>Amintirile <b>tale</b></h1><p>${(s.n - s.v).toLocaleString(LOC)} poze · ${s.v.toLocaleString(LOC)} videoclipuri · ${rangeTxt(s.a, s.b)}</p>
    <div class="hb"><button class="pri" id="hsur">🎲 Surprinde-mă</button><button id="htl">Timeline</button></div></div>
    <a class="hcap" href="#/f/${encodeURIComponent(f.p.includes('/') ? f.p.slice(0, f.p.lastIndexOf('/')) : '')}">${esc(f.p.split('/').slice(-2, -1)[0] || '')}</a>`;
  h.rand.forEach((x, i) => x._i = i);
  e.querySelector('#hsur').onclick = () => openLB(h.rand, 0);
  e.querySelector('#htl').onclick = () => { location.hash = '#/t'; };
  return e;
}

// ---------- Timeline ----------
async function viewTimeline(from) {
  main.innerHTML = ''; const items = [], groups = []; let cursor = from || '', loading = false, done = false;
  const ctx = { list: items }, sentinel = el('div'); sentinel.style.height = '1px';
  main.append(sentinel);
  const mk = t => { const d = new Date(t * 1000); return `${d.getFullYear()}-${d.getMonth()}`; };
  async function more() {
    if (loading || done) return; loading = true;
    try {
      const d = await api(`/api/timeline?c=${cursor}`), touched = new Set();
      for (const it of d.items) {
        it._i = items.length; items.push(it);
        const k = mk(it.t); let g = groups.at(-1);
        if (!g || g.k !== k) {
          const h = el('h2', 'mh', new Date(it.t * 1000).toLocaleDateString(LOC, { month: 'long', year: 'numeric' })); h.dataset.ym = `${new Date(it.t * 1000).getFullYear()}-${String(new Date(it.t * 1000).getMonth() + 1).padStart(2, '0')}`;
          const box = el('div'); sentinel.before(h, box); g = { k, items: [], box, grid: null }; groups.push(g);
        }
        g.items.push(it); touched.add(g);
      }
      for (const g of touched) g.grid ? drawGrid(g.grid) : (g.grid = addGrid(g.box, g.items, ctx));
      cursor = d.next; if (!d.next) { done = true; if (!items.length) main.append(el('div', 'empty', 'Nicio poză indexată încă')); }
    } catch { /* auth */ }
    loading = false; io.unobserve(sentinel); if (!done) io.observe(sentinel);
  }
  const io = new IntersectionObserver(es => es[0].isIntersecting && more(), { rootMargin: '1500px' });
  more();
  let raf = 0;
  const track = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
    let cur; for (const h of main.querySelectorAll('.mh')) { if (h.getBoundingClientRect().top < 150) cur = h.dataset.ym; else break; }
    document.querySelectorAll('#years .cur,#years .open').forEach(x => x.classList.remove('cur', 'open'));
    if (cur) { document.querySelector(`#years [data-ym="${cur}"]`)?.classList.add('cur'); document.querySelector(`#years [data-y="${cur.slice(0, 4)}"]`)?.classList.add('open'); }
  }); };
  addEventListener('scroll', track, { passive: true });
  main._stop = () => { io.disconnect(); removeEventListener('scroll', track); };
}
async function loadYears() {
  const ms = await api('/api/months'), box = $('#years'); box.innerHTML = ''; const by = new Map();
  for (const m of ms) { const y = m.ym.slice(0, 4); (by.get(y) || by.set(y, []).get(y)).push(m); }
  for (const [y, list] of by) {
    const d = el('div', 'y'); d.dataset.y = y;
    const a = el('a', 'yl', y); a.href = '#/t/' + Math.floor(new Date(+y + 1, 0, 1) / 1000) + '_9999999999'; d.append(a);
    const box2 = el('div', 'ms');
    for (const m of list) {
      const mo = +m.ym.slice(5); const l = el('a', '', MS[mo - 1]); l.dataset.ym = m.ym; l.title = `${m.n} fișiere`;
      l.href = '#/t/' + Math.floor(new Date(+y, mo, 1) / 1000) + '_9999999999'; box2.append(l);
    }
    d.append(box2); box.append(d);
  }
}

// ---------- Hartă ----------
let LP;
const loadLeaflet = () => LP ||= new Promise((ok, err) => {
  const l = el('link'); l.rel = 'stylesheet'; l.href = '/vendor/leaflet/leaflet.css'; document.head.append(l);
  const s = el('script'); s.src = '/vendor/leaflet/leaflet.js'; s.onload = ok; s.onerror = err; document.head.append(s);
});
async function viewMap() {
  await loadLeaflet(); main.innerHTML = '<div id="map"></div>';
  const map = L.map('map', { minZoom: 2 });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: 19 }).addTo(map);
  const layer = L.layerGroup().addTo(map), bd = await api('/api/geo/bounds');
  bd ? map.fitBounds([[bd[0], bd[1]], [bd[2], bd[3]]]) : map.setView([45.9, 25], 6);
  let seq = 0;
  async function load() {
    const my = ++seq, b = map.getBounds();
    const d = await api(`/api/geo?s=${b.getSouth()}&n=${b.getNorth()}&w=${b.getWest()}&e=${b.getEast()}&z=${map.getZoom()}`);
    if (my !== seq) return; layer.clearLayers();
    for (const c of d.clusters) {
      const m = L.marker([c.lat, c.lon], { icon: L.divIcon({ className: '', iconSize: [56, 56], iconAnchor: [28, 28], html: `<div class="gp${c.n === 1 ? ' one' : ''}"><img src="${thumb(c.id, 'sm')}" alt=""><b>${c.n}</b></div>` }) });
      m.on('click', async () => {
        // zoom doar dacă pozele chiar sunt răspândite (>40px) și zoomul le poate despărți; altfel se deschide direct
        const p1 = map.latLngToContainerPoint([c.x[0], c.x[1]]), p2 = map.latLngToContainerPoint([c.x[2], c.x[3]]);
        if (c.n > 1 && Math.max(Math.abs(p1.x - p2.x), Math.abs(p1.y - p2.y)) > 40 && map.getZoom() < 18) map.fitBounds([[c.x[0], c.x[1]], [c.x[2], c.x[3]]], { maxZoom: 18, padding: [60, 60] });
        else { const l = await api(`/api/geo/photos?s=${c.b[0]}&w=${c.b[1]}&n=${c.b[2]}&e=${c.b[3]}`); l.forEach((f, i) => f._i = i); openLB(l, 0); }
      });
      layer.addLayer(m);
    }
  }
  map.on('moveend', load); load(); main._stop = () => map.remove();
}

// ---------- Persoane ----------
let pmerge = false; const psel = new Set();
async function viewPeople() {
  const [d, st] = await Promise.all([api('/api/people'), api('/api/status')]);
  main.innerHTML = ''; const f = st.faces, pct = f.total ? Math.round(100 * f.done / f.total) : 0;
  const bar = el('div', 'ptools', `<span>${f.done.toLocaleString(LOC)} / ${f.total.toLocaleString(LOC)} poze analizate (${pct}%) · ${d.length} persoane</span>`);
  const mb = el('button', '', pmerge ? 'Gata' : 'Îmbină / ascunde'); bar.append(mb);
  const go = el('button', 'pri', 'Îmbină selectate'), hide = el('button', '', 'Ascunde selectate'); go.hidden = hide.hidden = true; bar.append(go, hide); main.append(bar);
  const g = el('div', 'people'); main.append(g);
  if (!d.length) g.replaceWith(el('div', 'empty', f.done ? 'Nicio persoană găsită încă.' : 'Analiza fețelor nu a pornit încă sau abia începe. Revino în câteva minute.'));
  const upd = () => { go.hidden = hide.hidden = !(pmerge && psel.size); go.textContent = `Îmbină selectate (${psel.size})`; };
  for (const p of d) {
    const c = el('div', 'pcard' + (psel.has(p.id) ? ' sel' : ''));
    c.innerHTML = `<div class="av"><img src="/face/${p.face}" loading="lazy" alt=""></div><b class="${p.name ? '' : 'nn'}">${p.name ? esc(p.name) : 'Fără nume'}</b><small>${p.n} poze</small>`;
    c.onclick = () => { if (!pmerge) { location.hash = '#/people/' + p.id; return; } psel.has(p.id) ? psel.delete(p.id) : psel.add(p.id); c.classList.toggle('sel'); upd(); };
    g.append(c);
  }
  mb.onclick = () => { pmerge = !pmerge; psel.clear(); viewPeople(); };
  go.onclick = async () => { const ids = [...psel], into = d.filter(p => psel.has(p.id)).sort((a, b) => (!!b.name - !!a.name) || b.n - a.n)[0].id; await post('/api/people/merge', { ids, into }); psel.clear(); viewPeople(); };
  hide.onclick = async () => { for (const id of psel) await post('/api/people/' + id, { hidden: true }); psel.clear(); viewPeople(); };
  upd();
}
async function viewPerson(id, withId) {
  const [p, ws] = await Promise.all([api(`/api/people/${id}${withId ? '?with=' + withId : ''}`), api(`/api/people/${id}/with`)]); main.innerHTML = '';
  const h = el('div', 'ptools'); h.innerHTML = `<a href="#/people">← Persoane</a>`; main.append(h);
  const wn = ws.find(x => x.id === withId);
  const t = el('h1', 'ft', `<span style="display:inline-block;width:64px;height:64px;border-radius:50%;overflow:hidden;vertical-align:middle;margin-right:14px"><img src="/face/${p.face}" style="width:100%;height:100%;object-fit:cover"></span><span class="pn" style="cursor:text">${p.name ? esc(p.name) : '<span style="color:var(--acc)">Adaugă un nume</span>'}</span><small>${p.n} poze${withId ? ' · împreună cu ' + esc(wn?.name || 'persoana aleasă') : ''}</small>`);
  t.querySelector('.pn').onclick = async () => { const n = prompt(t('Numele persoanei:'), p.name || ''); if (n !== null) { const r = await post('/api/people/' + id, { name: n }); if (r.merged) toast(t('Unită automat cu altă persoană cu același nume')); r.id !== id ? location.hash = '#/people/' + r.id : viewPerson(id, withId); } };
  main.append(t);
  if (ws.length) {
    const r = el('div', 'withrow', '<span>Împreună cu:</span>');
    for (const x of ws) {
      const a = el('a', 'wchip' + (x.id === withId ? ' on' : ''), `<img src="/face/${x.face}" alt=""><b>${x.name ? esc(x.name) : '?'}</b><small>${x.n}</small>`);
      a.href = x.id === withId ? `#/people/${id}` : `#/people/${id}/with/${x.id}`; r.append(a);
    }
    main.append(r);
  }
  if (!p.items.length) return main.append(el('div', 'empty', 'Nicio poză cu amândoi.'));
  p.items.forEach((f, i) => f._i = i); addGrid(main, p.items, { list: p.items });
}

// ---------- căutare după conținut (CLIP) ----------
async function viewAi(q) {
  main.innerHTML = '<div class="empty">Caut…</div>';
  let d; try { d = await api('/api/clip?q=' + encodeURIComponent(q)); } catch (e) { return main.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  main.innerHTML = ''; const pct = d.total ? Math.round(100 * d.indexed / d.total) : 0;
  main.append(el('div', 'ptools', `<a href="#/f/">← Acasă</a>`), el('h1', 'ft', `✨ ${esc(q)}<small>${d.en && d.en !== q.toLowerCase() ? 'căutat ca „' + esc(d.en) + '" · ' : ''}${d.indexed.toLocaleString(LOC)} / ${d.total.toLocaleString(LOC)} poze analizate (${pct}%)${pct < 100 ? ' — rezultatele se completează pe măsură ce se analizează' : ''}</small>`));
  if (!d.items.length) return main.append(el('div', 'empty', 'Nimic încă — analiza pozelor abia a început.'));
  d.items.forEach((f, i) => f._i = i); addGrid(main, d.items, { list: d.items });
}

// ---------- Locuri ----------
async function viewPlaces() {
  const d = await api('/api/places'); main.innerHTML = '';
  const bar = el('div', 'ptools'), q = el('input'); q.placeholder = 'Caută un loc…'; q.style.maxWidth = '320px'; bar.append(q);
  if (d.pending) bar.append(el('span', '', `Se denumesc încă ${d.pending.toLocaleString(LOC)} poze (durează câteva minute, revino)`));
  main.append(bar);
  const g = el('div', 'dirs');
  for (const p of d.places) {
    const [t, ...rest] = p.name.split(', '), c = el('a', 'card'), m = el('div', 'mosaic'); c.href = '#/place/' + encodeURIComponent(p.name); c.dataset.n = p.name.toLowerCase();
    const im = el('img'); im.loading = 'lazy'; im.src = thumb(p.cover, 'm'); im.alt = ''; im.onload = () => im.classList.add('ld'); m.append(im);
    c.append(m, el('div', 'cap', `<b>${esc(t)}</b><small>${esc(rest.slice(0, 2).join(', '))} · ${p.n.toLocaleString(LOC)} · ${rangeTxt(p.t0, p.t1)}</small>`)); g.append(c);
  }
  main.append(g);
  q.oninput = () => g.querySelectorAll('.card').forEach(c => { c.hidden = !c.dataset.n.includes(q.value.trim().toLowerCase()); });
}
async function viewPlace(name) {
  const l = await api('/api/places/photos?name=' + encodeURIComponent(name)); main.innerHTML = '';
  main.append(el('div', 'ptools', `<a href="#/places">← Locuri</a>`), el('h1', 'ft', `📍 ${esc(name.split(', ')[0])}<small>${esc(name.split(', ').slice(1).join(', '))} · ${l.length.toLocaleString(LOC)} poze${l.length === 10000 ? '+' : ''}</small>`));
  l.forEach((f, i) => f._i = i); addGrid(main, l, { list: l });
}

// ---------- Albume + favorite ----------
async function viewAlbums() {
  const l = await api('/api/albums'); main.innerHTML = '';
  const bar = el('div', 'ptools'), nb = el('button', 'pri', '＋ Album nou'); bar.append(nb); main.append(bar);
  nb.onclick = async () => { const n = prompt(t('Numele albumului:')); if (n?.trim()) { const r = await post('/api/albums', { name: n }); location.hash = '#/album/' + r.id; } };
  const g = el('div', 'dirs');
  for (const a of l) {
    const c = el('a', 'card'), m = el('div', 'mosaic'); c.href = '#/album/' + a.id;
    if (a.covers[0]) { const im = el('img'); im.src = thumb(a.covers[0], 'm'); im.alt = ''; im.onload = () => im.classList.add('ld'); m.append(im); } else m.append(el('div', 'noc', a.id === 1 ? '★' : '🖼'));
    c.append(m, el('div', 'cap', `<b>${a.id === 1 ? '★ ' : ''}${esc(a.name)}</b><small>${a.n} ${a.n === 1 ? 'poză' : 'poze'}</small>`)); g.append(c);
  }
  main.append(g);
}
async function viewAlbum(id) {
  const a = await api('/api/albums/' + id); curAlbum = id; main.innerHTML = '';
  const h = el('div', 'ptools', `<a href="#/albums">← Albume</a><span style="flex:1"></span>`);
  if (a.n) { const sb = el('button', '', '🔗 Partajează'); sb.onclick = () => shareDialog({ kind: 'sel', ids: a.items.map(f => f.id), title: a.name }); h.append(sb); }
  if (id !== 1) {
    const rb = el('button', '', 'Redenumește'), db = el('button', '', 'Șterge albumul');
    rb.onclick = async () => { const n = prompt(t('Numele albumului:'), a.name); if (n?.trim()) { await post('/api/albums/' + id, { name: n }); viewAlbum(id); } };
    db.onclick = async () => { if (confirm(t('Ștergi albumul „{n}"? Pozele rămân în foldere.', { n: a.name }))) { await send('DELETE', '/api/albums/' + id); location.hash = '#/albums'; } };
    h.append(rb, db);
  }
  main.append(h, el('h1', 'ft', `${id === 1 ? '★ ' : ''}${esc(a.name)}<small>${a.n} ${a.n === 1 ? 'poză' : 'poze'}</small>`));
  if (!a.n) return main.append(el('div', 'empty', 'Album gol. Deschide o poză și apasă ★ sau ＋ Album, ori selectează mai multe poze.'));
  a.items.forEach((f, i) => f._i = i); addGrid(main, a.items, { list: a.items });
}

// ---------- Share-uri (owner) ----------
async function viewShares() {
  const l = await api('/api/shares'); main.innerHTML = '<h2 class="sec" style="margin-top:0">Linkuri partajate</h2>';
  if (!l.length) main.append(el('div', 'empty', 'Niciun link. Selectează poze sau folosește „Partajează folderul”.'));
  for (const s of l) {
    const url = `${location.origin}/s/${s.token}`, r = el('div', 'shr');
    const exp = s.expires ? (s.expires * 1000 < Date.now() ? 'expirat' : 'expiră ' + new Date(s.expires * 1000).toLocaleDateString(LOC)) : 'fără expirare';
    r.innerHTML = `<div class="t"><b>${esc(s.title)}</b><small>${s.count} fișiere · ${exp}${s.locked ? ' · 🔒 parolă' : ''}${s.dl ? '' : ' · fără descărcare'}</small><br><small><a href="${url}" target="_blank">${url}</a></small></div>`;
    const c = el('button', '', 'Copiază'); c.onclick = () => copy(url, c);
    const d = el('button', '', 'Șterge'); d.onclick = async () => { if (confirm(t('Ștergi linkul? Cei care îl au nu vor mai putea deschide galeria.'))) { await api('/api/shares/' + s.token, { method: 'DELETE' }); viewShares(); } };
    r.append(c, d); main.append(r);
  }
}
function copy(text, btn) {
  const done = () => { const o = btn.dataset.o || btn.textContent; btn.dataset.o = o; btn.textContent = 'Copiat ✓'; setTimeout(() => btn.textContent = o, 1500); };
  let ok = false; // execCommand merge și pe http (navigator.clipboard cere https)
  try { const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select(); ok = document.execCommand('copy'); t.remove(); } catch { /* */ }
  if (ok) return done() || true;
  navigator.clipboard?.writeText(text).then(done, () => prompt(t('Copiază:'), text)) ?? prompt(t('Copiază:'), text);
  return false;
}
function shareDialog(base) {
  const m = $('#modal'), b = $('#modalbox'); m.hidden = false;
  b.innerHTML = `<h3>Partajează ${base.kind === 'sel' ? (base.ids.length === 1 ? 'fișierul' : base.ids.length + ' poze') : 'folderul'}</h3>
    <label>Titlu (îl vede cel care primește linkul)</label><input id="st" value="${esc(base.title)}">
    <label>Valabil</label><select id="sd"><option value="7">7 zile</option><option value="30" selected>30 de zile</option><option value="90">90 de zile</option><option value="0">Fără expirare</option></select>
    <label>Parolă (opțional)</label><input id="sp" placeholder="lasă gol pentru fără parolă">
    <div class="chk"><input type="checkbox" id="sdl" checked><label style="margin:0">Permite descărcarea (originale + ZIP)</label></div>
    <div class="acts"><button id="sc">Anulează</button><button class="pri" id="sg">Creează link</button></div>`;
  $('#sc').onclick = closeModal;
  $('#sg').onclick = async () => {
    try {
      const r = await post('/api/shares', { ...base, title: $('#st').value, days: +$('#sd').value, password: $('#sp').value, dl: $('#sdl').checked });
      const url = `${location.origin}/s/${r.token}`;
      b.innerHTML = `<h3>Link gata ✓</h3><input id="su" value="${url}" readonly><p id="sm" style="color:var(--mut);margin:8px 0 0"></p><div class="acts"><button id="sx">Închide</button><button class="pri" id="scp">Copiază</button></div>`;
      $('#su').select(); $('#sx').onclick = closeModal; $('#scp').onclick = e => copy(url, e.target);
      if (copy(url, $('#scp'))) $('#sm').textContent = 'Linkul a fost copiat automat în clipboard.';
      $('#selclear').click();
    } catch (e) { alert(t(e.message)); }
  };
}
const closeModal = () => { $('#modal').hidden = true; };
$('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };

// ---------- căutare ----------
function openSearch() { $('#search').hidden = false; $('#q').value = ''; $('#results').innerHTML = ''; $('#q').focus(); }
const closeSearch = () => { $('#search').hidden = true; };
$('#searchbtn').onclick = openSearch;
$('#search').onclick = e => { if (e.target.id === 'search') closeSearch(); };
let st;
$('#q').onkeydown = e => { if (e.key === 'Enter' && $('#q').value.trim()) { if (!window.FEAT?.ai.clip.on) return; const v = $('#q').value.trim(); closeSearch(); location.hash = '#/ai/' + encodeURIComponent(v); } };
$('#q').oninput = () => { clearTimeout(st); st = setTimeout(async () => {
  const q = $('#q').value.trim(), r = $('#results'); if (!q) { r.innerHTML = ''; return; }
  const d = await api('/api/search?q=' + encodeURIComponent(q)); r.innerHTML = '';
  if (d.dirs.length) {
    r.append(el('h4', '', 'Foldere')); const l = el('div', 'dl');
    for (const p of d.dirs) { const a = el('a', '', '📁 ' + esc(p)); a.href = '#/f/' + encodeURIComponent(p); a.onclick = closeSearch; l.append(a); }
    r.append(l);
  }
  if (d.files.length) { r.append(el('h4', '', 'Poze')); d.files.forEach((f, i) => f._i = i); addGrid(r, d.files, { list: d.files }); }
  if (!d.dirs.length && !d.files.length) r.append(el('div', 'empty', 'Nimic găsit'));
}, 200); };

// ---------- galerie share (public) ----------
async function viewShare() {
  shareMeta = await api(`${A}/meta`); document.title = shareMeta.title + ' · FallenPic';
  if (shareMeta.locked) return askSharePw();
  const items = await api(`${A}/items`); items.forEach((f, i) => f._i = i);
  main.innerHTML = '';
  const dates = items.map(i => i.t).filter(Boolean), h = el('section', 'hero small');
  h.innerHTML = `${items.length ? `<div class="hbg" style="background-image:url(${thumb(items[Math.floor(items.length / 3)].id, 'xl')})"></div>` : ''}<div class="hshade"></div>
    <div class="hc"><h1>${esc(shareMeta.title)}</h1><p>${items.length} fișiere${dates.length ? ' · ' + rangeTxt(Math.min(...dates), Math.max(...dates)) : ''}</p><div class="hb"></div></div>`;
  if (shareMeta.dl) { const z = el('a'); z.href = `${A}/zip`; z.innerHTML = '<button class="pri">⬇ Descarcă tot (ZIP)</button>'; h.querySelector('.hb').append(z); }
  main.append(h);
  const ctx = { list: items }, secs = new Map();
  for (const f of items) { const d = f.p.includes('/') ? f.p.slice(0, f.p.lastIndexOf('/')) : ''; (secs.get(d) || secs.set(d, []).get(d)).push(f); }
  if (items.length === 1) openLB(items, 0); // link către un singur fișier: se deschide direct (video cu player)
  for (const [d, fs] of secs) { if (secs.size > 1) main.append(el('h2', 'sec', esc(d || 'Poze'))); addGrid(main, fs, ctx); }
}

// ---------- router ----------
async function route() {
  main._stop?.(); main._stop = null; grids.clear(); curAlbum = null; updSel();
  const h = decodeURIComponent(location.hash.slice(1)) || '/f/';
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', h.startsWith('/' + a.dataset.t)));
  $('#years').hidden = !h.startsWith('/t'); main.style.paddingRight = h.startsWith('/t') ? '' : '16px'; scrollTo(0, 0);
  try {
    if (h.startsWith('/t')) { const c = h.slice(3); await viewTimeline(c); }
    else if (h.startsWith('/map')) await viewMap();
    else if (h.startsWith('/people/')) { const m = h.match(/^\/people\/(\d+)(?:\/with\/(\d+))?/); await viewPerson(+m[1], m[2] ? +m[2] : 0); }
    else if (h.startsWith('/people')) await viewPeople();
    else if (h.startsWith('/ai/')) await viewAi(h.slice(4));
    else if (h.startsWith('/places')) await viewPlaces();
    else if (h.startsWith('/place/')) await viewPlace(h.slice(7));
    else if (h.startsWith('/albums')) await viewAlbums();
    else if (h.startsWith('/album/')) await viewAlbum(+h.slice(7));
    else if (h.startsWith('/shares')) await viewShares();
    else if (h.startsWith('/settings')) await viewSettings();
    else await viewFolder(h.slice(3));
  } catch (e) { if (e.message !== 'auth') main.innerHTML = `<div class="empty">Eroare: ${esc(t(e.message))}</div>`; }
}
async function poll() {
  try {
    const s = await api('/api/status');
    $('#status').textContent = s.running ? `Indexare ${s.done.toLocaleString(LOC)} / ${s.total.toLocaleString(LOC)}` : `${s.files.toLocaleString(LOC)} fișiere`;
    setTimeout(poll, s.running ? 3000 : 60000);
  } catch { /* nelogat */ }
}

// ---------- pornire: limbă → (asistent prima pornire) → autentificare → setări → aplicație ----------
const ftr = (key) => document.querySelector(`#tabs a[data-t="${key}"]`);
function applyFeatures(st) {
  window.FEAT = st;
  ftr('people').hidden = !(st.ai.faces.on || st.ai.faces.persons > 0);
  ftr('place').hidden = !st.geo;
}
async function start() {
  const st = await api('/api/settings');
  if (!st.done) return wizard(st, true);
  applyFeatures(st); if (!window._hc) { window._hc = 1; addEventListener('hashchange', route); }
  loadFav().catch(() => {}); route(); loadYears().catch(() => {}); poll();
}
(async () => {
  await i18nReady;
  if (SHARE) { viewShare().catch(e => { if (e.message !== 'auth') main.innerHTML = `<div class="empty">${esc(t(e.message))}</div>`; }); return; }
  if (PUBLIC.setup) return wizardSetup();
  try { await api('/api/me'); } catch { return; }   // 401 → apare formularul de autentificare
  start().catch(e => { if (e.message !== 'auth') main.innerHTML = `<div class="empty">${esc(t('Eroare'))}: ${esc(t(e.message))}</div>`; });
})();

// ---------- prima pornire: parolă + cod din log ----------
function wizardSetup() {
  document.body.classList.add('wiz'); $('#top').hidden = true;
  main.innerHTML = `<div class="wz"><h1>Fallen<b>Pic</b></h1><h2>Bun venit! Hai să configurăm galeria.</h2>
    <label>Limba<select id="wl"><option value="en">English</option><option value="ro">Română</option></select></label>
    <label>Cod de configurare<input id="wc" autocomplete="off" placeholder="8 caractere"><small>Îl găsești în log-ul containerului: <code>docker logs fallenpic</code></small></label>
    <label>Alege o parolă (minim 8 caractere)<input id="wp" type="password" autocomplete="new-password"></label>
    <label>Repetă parola<input id="wp2" type="password" autocomplete="new-password"></label>
    <div class="err" id="err"></div><button class="pri" id="go">Continuă</button></div>`;
  $('#wl').value = window.LANG || 'en';
  $('#wl').onchange = () => { localStorage.lang = $('#wl').value; location.reload(); };
  const go = async () => {
    if ($('#wp').value !== $('#wp2').value) { $('#err').textContent = t('Parolele nu coincid'); return; }
    try { await post('/api/setup', { code: $('#wc').value, password: $('#wp').value, lang: $('#wl').value }); localStorage.lang = $('#wl').value; location.reload(); }
    catch (e) { $('#err').textContent = t(e.message); }
  };
  $('#go').onclick = go; main.querySelectorAll('input').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') go(); });
}

// ---------- asistent (foldere + funcții) / Setări: același formular ----------
async function wizard(st, first) {
  if (first) { document.body.classList.add('wiz'); $('#top').hidden = true; }
  const excl = new Set(st.exclude), on = { faces: st.ai.faces.on, clip: st.ai.clip.on, geo: st.geo };
  main.innerHTML = `<div class="wz wide"><h1>${first ? 'Fallen<b>Pic</b>' : 'Setări'}</h1>${first ? '<h2>Ce vrei să arate galeria?</h2>' : ''}
    <section><h3>Foldere incluse</h3><p class="mut">Folderul tău de poze e montat în container. Debifează ce nu vrei în galerie (capturi de ecran, documente…). Se aplică la următoarea scanare.</p><div id="tree" class="tree"></div></section>
    <section><h3>Funcții opționale <small class="mut">(oprite implicit)</small></h3>
      <label class="ck"><input type="checkbox" id="f1"> <b>Recunoaștere fețe</b><small>Grupează fețele din poze în persoane. Rulează în fundal și poate încărca procesorul zile întregi la biblioteci mari. Necesită containerul „faces”.</small></label>
      <div class="hint" id="h1"></div>
      <label class="ck"><input type="checkbox" id="f2"> <b>Căutare AI (după descriere)</b><small>Cauți „plajă apus” sau „tort”. Indexarea e lentă și descarcă ~100 MB. Necesită containerul „clip”.</small></label>
      <div class="hint" id="h2"></div>
      <label class="ck"><input type="checkbox" id="f3"> <b>Nume de locuri</b><small>Trimite coordonate rotunjite (~1 km) către Nominatim / OpenStreetMap ca să afle numele locurilor din poze. Fără asta, harta merge oricum.</small></label></section>
    <section><h3>Limbă</h3><select id="lng"><option value="en">English</option><option value="ro">Română</option></select></section>
    ${first ? '' : `<section><h3>Scanare automată</h3><label>La fiecare <input id="sh" type="number" min="1" max="168" style="width:80px"> ore</label></section>
    <section><h3>Schimbă parola</h3><label>Parola actuală<input id="op" type="password"></label><label>Parola nouă (minim 8 caractere)<input id="np" type="password"></label><button id="cp">Schimbă parola</button><div class="err" id="perr"></div></section>
    <section><h3>Despre</h3><p class="mut">FallenPic ${esc(st.version)} · ${st.ha ? 'Home Assistant: activ' : 'Home Assistant: oprit'}</p></section>`}
    <div class="err" id="err"></div><div class="acts"><button class="pri" id="save">${first ? 'Pornește indexarea' : 'Salvează'}</button></div></div>`;
  $('#f1').checked = on.faces; $('#f2').checked = on.clip; $('#f3').checked = on.geo; $('#lng').value = window.LANG || st.lang;
  if ($('#sh')) $('#sh').value = st.scanHours;
  const hint = () => {
    $('#h1').textContent = $('#f1').checked && !st.ai.faces.present ? t('Containerul „faces” nu rulează. Pornește-l: docker compose --profile ai up -d') : '';
    $('#h2').textContent = $('#f2').checked && !st.ai.clip.present ? t('Containerul „clip” nu rulează. Pornește-l: docker compose --profile ai up -d') : '';
  }; $('#f1').onchange = $('#f2').onchange = hint; hint();
  // arbore de foldere (încărcare la cerere)
  const tree = $('#tree');
  async function level(parent, ul, dim) {
    const d = await api('/api/fs?path=' + encodeURIComponent(parent));
    if (!d.dirs.length && !parent) ul.innerHTML = `<div class="mut">${esc(t('Nu am găsit niciun subfolder în folderul montat.'))}</div>`;
    for (const p of d.dirs) {
      const li = el('div', 'tn'), name = p.split('/').pop(), off = dim || excl.has(p);
      li.innerHTML = `<div class="tr ${off ? 'off' : ''}"><button class="tg" title="${esc(t('Deschide'))}">▸</button><label><input type="checkbox" ${off ? '' : 'checked'}> ${esc(name)}</label></div><div class="sub" hidden></div>`;
      const cb = li.querySelector('input'), sub = li.querySelector('.sub'), row = li.querySelector('.tr');
      cb.onchange = () => { cb.checked ? excl.delete(p) : excl.add(p); row.classList.toggle('off', !cb.checked); sub.querySelectorAll('.tr').forEach(r => r.classList.toggle('off', !cb.checked || excl.has(r.dataset.p))); };
      row.dataset.p = p;
      li.querySelector('.tg').onclick = async e => { const b = e.target; if (!sub.dataset.l) { sub.dataset.l = 1; await level(p, sub, !cb.checked); } sub.hidden = !sub.hidden; b.textContent = sub.hidden ? '▸' : '▾'; };
      ul.append(li);
    }
  }
  level('', tree, false).catch(() => {});
  if ($('#cp')) $('#cp').onclick = async () => { try { await post('/api/password', { old: $('#op').value, new: $('#np').value }); $('#perr').textContent = ''; toast(t('Parola a fost schimbată')); $('#op').value = $('#np').value = ''; } catch (e) { $('#perr').textContent = t(e.message); } };
  $('#save').onclick = async () => {
    try {
      const body = { exclude: [...excl], faces: $('#f1').checked, clip: $('#f2').checked, geo: $('#f3').checked, lang: $('#lng').value };
      if (first) body.done = true; if ($('#sh')) body.scanHours = +$('#sh').value;
      await post('/api/settings', body); localStorage.lang = $('#lng').value;
      first || $('#lng').value !== window.LANG ? location.reload() : (toast(t('Salvat')), start());
      if (first) location.hash = '#/f/';
    } catch (e) { $('#err').textContent = t(e.message); }
  };
}
const viewSettings = async () => wizard(await api('/api/settings'), false);
