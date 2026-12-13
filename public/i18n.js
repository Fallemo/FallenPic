// Mini-i18n: textele din cod sunt în română (limba originală); pentru alte limbi, i18n/<lang>.json are
//   { "exact": { "text întreg": "translation", "{} pattern {}": "…{1}…{2}" }, "phrases": { "cuvânt": "word" } }
// Traducerea se aplică pe nodurile text / atributele title, placeholder din pagină (și la fiecare modificare a paginii).
(() => {
  const LOCALES = { en: 'en-GB', ro: 'ro-RO' };
  let exact = new Map(), pats = [], phr = [], on = false;
  const miss = new Set(), seen = new WeakMap();
  const compile = k => new RegExp('^' + k.split(/(\{\})/).map(p => p === '{}' ? '(.+?)' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + '$', 's');
  function tr(s) {
    if (!on || !s) return s;
    const t = s.trim(); if (!t || !/[A-Za-zĂÂÎȘȚăâîșț]{2}/.test(t)) return s;
    const lead = s.slice(0, s.indexOf(t)), trail = s.slice(s.indexOf(t) + t.length);
    let r = exact.get(t);
    if (r == null) for (const [re, to] of pats) { const m = re.exec(t); if (m) { r = to.replace(/\{(\d)\}/g, (_, i) => m[+i] ?? ''); break; } }
    if (r == null && phr.length) { let x = t; for (const [re, to] of phr) x = x.replace(re, to); if (x !== t) r = x; }
    if (r == null) { if (location.search.includes('i18n-debug')) { miss.add(t); window.__i18nMiss = [...miss]; } return s; }
    return lead + r + trail;
  }
  window.t = (s, vars) => { let r = tr(s); if (vars) r = r.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? ''); return r; };
  const walk = n => {
    if (n.nodeType === 3) { if (seen.get(n) === n.nodeValue) return; const v = tr(n.nodeValue); seen.set(n, v); if (v !== n.nodeValue) n.nodeValue = v; return; }
    if (n.nodeType !== 1 || /^(SCRIPT|STYLE|TEXTAREA)$/.test(n.tagName)) return;
    for (const a of ['title', 'placeholder', 'aria-label']) { const v = n.getAttribute?.(a); if (v) { const x = tr(v); if (x !== v) n.setAttribute(a, x); } }
    n.childNodes.forEach(walk);
  };
  window.i18nReady = (async () => {
    let pub = {}; try { pub = await fetch('/api/public').then(r => r.json()); } catch {}
    const lang = localStorage.lang || pub.lang || 'en'; window.PUBLIC = pub; window.LANG = lang; window.LOC = LOCALES[lang] || lang;
    document.documentElement.lang = lang;
    if (lang === 'ro') return;                       // textele din cod sunt deja în română
    try {
      const d = await fetch(`/i18n/${lang}.json`).then(r => r.json());
      exact = new Map(Object.entries(d.exact || {}).filter(([k]) => !k.includes('{}')));
      pats = Object.entries(d.exact || {}).filter(([k]) => k.includes('{}')).map(([k, v]) => [compile(k), v]);
      phr = Object.entries(d.phrases || {}).sort((a, b) => b[0].length - a[0].length).map(([k, v]) => [new RegExp('(?<![\\p{L}\\p{N}])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'giu'), v]);
      on = true; document.title = tr(document.title);
    } catch { return; }
    walk(document.body);
    new MutationObserver(ms => { for (const m of ms) { if (m.type === 'childList') m.addedNodes.forEach(walk); else if (m.type === 'characterData') walk(m.target); else walk(m.target); } })
      .observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['title', 'placeholder'] });
  })();
})();
