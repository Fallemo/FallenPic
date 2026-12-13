"""Worker de fețe: detectează + grupează fețele din poze în persoane. Scrie în aceeași bază SQLite ca FallenPic."""
import os, sys, time, sqlite3, numpy as np, cv2
import onnxruntime as ort

THREADS = int(os.getenv('FACE_THREADS', '2'))
MODEL = os.getenv('FACE_MODEL', 'mix')
SIM = float(os.getenv('FACE_SIM', '0.5'))        # asemănare minimă ca să intre într-o persoană existentă
MERGE = float(os.getenv('FACE_MERGE', '0.62'))   # centroizi mai asemănători se unesc automat
MIN_SCORE, MIN_PX = 0.6, 40                      # ponturi ponytail: fețe mici/neclare ignorate
BATCH = 100
DB, PH = '/data/fallenpic.db', '/photos'

app = None
def init():
    """Încarcă modelele abia când funcția e pornită din Setări (la prima pornire descarcă ~300 MB în /data/insightface)."""
    global app
    _orig = ort.InferenceSession.__init__
    def _init(self, path, sess_options=None, **kw):  # limitează thread-urile ONNX
        so = sess_options or ort.SessionOptions(); so.intra_op_num_threads = THREADS; so.inter_op_num_threads = 1
        _orig(self, path, sess_options=so, **kw)
    ort.InferenceSession.__init__ = _init
    from insightface.app import FaceAnalysis
    from insightface.utils.storage import ensure_available
    root = '/data/insightface'
    if MODEL == 'mix':  # detector rapid (buffalo_s) + recunoaștere bună (buffalo_l)
        import shutil
        for pack in ('buffalo_s', 'buffalo_l'): ensure_available('models', pack, root)
        d = f'{root}/models/mix'; os.makedirs(d, exist_ok=True)
        for pack, n in [('buffalo_s', 'det_500m.onnx'), ('buffalo_l', 'w600k_r50.onnx')]:
            if not os.path.exists(f'{d}/{n}'): shutil.copy(f'{root}/models/{pack}/{n}', f'{d}/{n}')
    app = FaceAnalysis(name=MODEL, root=root, allowed_modules=['detection', 'recognition'], providers=['CPUExecutionProvider'])
    app.prepare(ctx_id=-1, det_size=(640, 640))

def gate(c, key='faces'):
    """Bătaie de inimă + verifică dacă funcția e activată din Setări (implicit oprită)."""
    if time.time() - gate.t < 15: return gate.v   # cel mult o dată la 15 s
    c.execute('create table if not exists settings(k text primary key, v text)')
    c.execute('insert or replace into settings values(?,?)', (key + '_hb', str(int(time.time())))); c.commit()
    r = c.execute('select v from settings where k=?', (key,)).fetchone()
    gate.t, gate.v = time.time(), bool(r) and r[0] == '1'; return gate.v
gate.t, gate.v = 0, False

def connect():
    c = sqlite3.connect(DB, timeout=60); c.execute('pragma busy_timeout=60000'); return c

def src(dir_, name, path):
    syn = os.path.join(PH, dir_, '@eaDir', name, 'SYNOPHOTO_THUMB_XL.jpg')
    if os.path.exists(syn): return syn
    return os.path.join(PH, path)

def detect(path):
    img = cv2.imread(path, cv2.IMREAD_COLOR)   # aplică orientarea EXIF
    if img is None: return []
    H, W = img.shape[:2]; out = []
    for f in app.get(img):
        x1, y1, x2, y2 = [float(v) for v in f.bbox]
        if f.det_score < MIN_SCORE or min(x2 - x1, y2 - y1) < MIN_PX: continue
        out.append((max(0, x1 / W), max(0, y1 / H), min(1, (x2 - x1) / W), min(1, (y2 - y1) / H), float(f.det_score), f.normed_embedding.astype('float32')))
    return out

def norm(v): n = np.linalg.norm(v); return v / n if n else v

def load_persons(c):
    P = {}
    for pid, name, blob, n in c.execute('select id,name,centroid,n from persons'):
        if blob is None:  # recalculează după îmbinare manuală
            es = [np.frombuffer(b, 'float32') for (b,) in c.execute('select emb from faces where person_id=?', (pid,))]
            if not es: continue
            cen = norm(np.mean(es, 0)); n = len(es)
            c.execute('update persons set centroid=?, n=? where id=?', (cen.tobytes(), n, pid))
        else: cen = np.frombuffer(blob, 'float32').copy()
        P[pid] = [name, cen, n]
    return P

def assign(c, P, emb):
    if P:
        ids = list(P); M = np.stack([P[i][1] for i in ids]); s = M @ emb; k = int(s.argmax())
        if s[k] >= SIM:
            pid = ids[k]; name, cen, n = P[pid]; P[pid] = [name, norm(cen * n + emb), n + 1]; return pid
    pid = c.execute('insert into persons(name,n) values(null,1)').lastrowid
    P[pid] = [None, emb.copy(), 1]; return pid

def automerge(c, P):
    ids = [i for i in P if P[i][2] >= 2]
    if len(ids) < 2: return
    M = np.stack([P[i][1] for i in ids]); S = M @ M.T; np.fill_diagonal(S, 0); gone = set(); merged = 0
    for a, b in zip(*np.where(np.triu(S) >= MERGE)):
        ia, ib = ids[a], ids[b]
        if ia in gone or ib in gone: continue
        na, nb = P[ia][0], P[ib][0]
        if na and nb and na != nb: continue                  # două nume diferite: nu le atingem
        if nb and not na: keep, drop = ib, ia
        elif na and not nb: keep, drop = ia, ib
        else: keep, drop = (ia, ib) if P[ia][2] >= P[ib][2] else (ib, ia)
        c.execute('update faces set person_id=? where person_id=?', (keep, drop))
        if P[drop][0] and not P[keep][0]: c.execute('update persons set name=? where id=?', (P[drop][0], keep)); P[keep][0] = P[drop][0]
        c.execute('delete from persons where id=?', (drop,))
        n = P[keep][2] + P[drop][2]; P[keep][1] = norm(P[keep][1] * P[keep][2] + P[drop][1] * P[drop][2]); P[keep][2] = n; del P[drop]; gone.add(drop); merged += 1
    if merged: print(f'auto-merge: {merged} persoane unite', flush=True)

def save(c, P):
    for pid, (name, cen, n) in P.items(): c.execute('update persons set centroid=?, n=? where id=?', (cen.tobytes(), n, pid))

def cleanup(c):
    c.execute('delete from faces where file_id not in (select id from files)')
    c.execute('delete from faces_done where file_id not in (select id from files)')
    c.execute('delete from persons where name is null and id not in (select distinct person_id from faces where person_id is not null)')

def bench(n):
    init(); c = connect(); rows = c.execute("select dir,name,path from files where kind='p' order by (id*7919)%1009 limit ?", (n,)).fetchall()
    t = time.time(); faces = 0
    for d, nm, p in rows: faces += len(detect(src(d, nm, p)))
    dt = time.time() - t; print(f'{MODEL} threads={THREADS}: {dt / n:.2f}s/poză, {faces} fețe în {n} poze')

def main():
    c = connect(); batches = 0
    print(f'worker pornit (așteaptă activarea din Setări): model={MODEL} threads={THREADS} sim={SIM}', flush=True)
    while True:
        if not gate(c): time.sleep(30); continue
        if app is None: init(); print('modele încărcate', flush=True)
        rows = c.execute("""select f.id,f.dir,f.name,f.path from files f left join faces_done d on d.file_id=f.id
                            where f.kind='p' and d.file_id is null order by f.taken desc limit ?""", (BATCH,)).fetchall()
        if not rows:
            cleanup(c); c.commit(); time.sleep(60); continue
        P = load_persons(c); t = time.time(); nf = 0
        for fid, d, nm, p in rows:
            if not gate(c): break  # oprit din Setări în mijlocul unui lot
            try: found = detect(src(d, nm, p))
            except Exception as e: print('eroare', p, e, flush=True); found = []
            for x, y, w, h, sc, emb in found:
                pid = assign(c, P, emb)
                c.execute('insert into faces(file_id,x,y,w,h,score,emb,person_id) values(?,?,?,?,?,?,?,?)', (fid, x, y, w, h, sc, emb.tobytes(), pid)); nf += 1
            c.execute('insert or ignore into faces_done values(?)', (fid,))
            c.commit()  # tranzacții scurte: altfel blochează scrierile din FallenPic
        batches += 1
        if batches % 10 == 0: automerge(c, P)
        save(c, P); c.commit()
        print(f'{len(rows)} poze, {nf} fețe, {(time.time() - t) / len(rows):.2f}s/poză, {len(P)} persoane', flush=True)

if __name__ == '__main__':
    bench(int(sys.argv[2])) if len(sys.argv) > 2 and sys.argv[1] == '--bench' else main()
