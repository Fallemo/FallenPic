// Data din numele fișierului (2006-08-29 13.00.49.jpg, IMG_20190812_101010.jpg) -> epoch secunde sau null
export function parseName(name) {
  const m = name.match(/(?<![0-9])((?:19|20)\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[ _T.-]?([01]\d|2[0-3])[.:_-]?([0-5]\d)[.:_-]?([0-5]\d))?(?![0-9])/);
  if (!m) return null;
  const [, y, mo, d, h = 0, mi = 0, s = 0] = m;
  const t = new Date(+y, +mo - 1, +d, +h, +mi, +s);
  return t.getTime() > Date.now() + 864e5 ? null : Math.floor(t / 1000);
}
// fișierul p e în folderul scope (sau scope '' = tot)?
export const within = (p, scope) => scope === '' || p.startsWith(scope + '/');
