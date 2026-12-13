"""CLIP (ViT-B/32, ONNX quantizat): indexează pozele (embedding int8 în tabelul clip) + server HTTP /text?q= pentru căutare după conținut."""
import os, time, json, sqlite3, threading, urllib.request, numpy as np, cv2
import onnxruntime as ort
from tokenizers import Tokenizer
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

DB, PH, M = '/data/fallenpic.db', '/photos', '/data/clip'
THREADS = int(os.getenv('CLIP_THREADS', '1'))
BASE = 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/'
def pick(sess, name): return next((o.name for o in sess.get_outputs() if o.name == name), sess.get_outputs()[0].name)
def unit(v): n = np.linalg.norm(v); return v / n if n else v

def embed_img(img):
    h, w = img.shape[:2]; s = 224 / min(h, w)
    img = cv2.resize(img, (max(224, round(w * s)), max(224, round(h * s))), interpolation=cv2.INTER_CUBIC)
    h, w = img.shape[:2]; y, x = (h - 224) // 2, (w - 224) // 2
    a = (cv2.cvtColor(img[y:y + 224, x:x + 224], cv2.COLOR_BGR2RGB).astype('float32') / 255 - MEAN) / STD
    return unit(vis.run([VO], {'pixel_values': a.transpose(2, 0, 1)[None]})[0][0])

def embed_text(q):
    e = tok.encode(q); feed = {'input_ids': np.array([e.ids], dtype=np.int64)}
    if any(i.name == 'attention_mask' for i in txt.get_inputs()): feed['attention_mask'] = np.array([e.attention_mask], dtype=np.int64)
    return unit(txt.run([TO], feed)[0][0])

class H(BaseHTTPRequestHandler):
    def do_GET(self):
        u = urlparse(self.path); q = parse_qs(u.query).get('q', [''])[0]
        if u.path != '/text' or not q: self.send_response(404); self.end_headers(); return
        b = json.dumps({'emb': embed_text(q).tolist()}).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass


vis = txt = tok = VO = TO = None
MEAN, STD = np.array([0.48145466, 0.4578275, 0.40821073], 'float32'), np.array([0.26862954, 0.26130258, 0.27577711], 'float32')
def init():
    """Descarcă (o dată, ~100 MB) și încarcă modelul abia când funcția e pornită din Setări; apoi pornește serverul /text."""
    global vis, txt, tok, VO, TO
    os.makedirs(M, exist_ok=True)
    for f, out in [('onnx/vision_model_quantized.onnx', 'vision.onnx'), ('onnx/text_model_quantized.onnx', 'text.onnx'), ('tokenizer.json', 'tokenizer.json')]:
        if not os.path.exists(f'{M}/{out}'):
            print('descarc', f, flush=True); urllib.request.urlretrieve(BASE + f, f'{M}/{out}.part'); os.rename(f'{M}/{out}.part', f'{M}/{out}')
    so = ort.SessionOptions(); so.intra_op_num_threads = THREADS; so.inter_op_num_threads = 1
    vis = ort.InferenceSession(f'{M}/vision.onnx', so, providers=['CPUExecutionProvider'])
    txt = ort.InferenceSession(f'{M}/text.onnx', so, providers=['CPUExecutionProvider'])
    tok = Tokenizer.from_file(f'{M}/tokenizer.json'); tok.enable_padding(length=77, pad_id=49407, pad_token='<|endoftext|>'); tok.enable_truncation(77)
    VO, TO = pick(vis, 'image_embeds'), pick(txt, 'text_embeds')
    threading.Thread(target=lambda: ThreadingHTTPServer(('0.0.0.0', 8000), H).serve_forever(), daemon=True).start()

def connect():
    c = sqlite3.connect(DB, timeout=60); c.execute('pragma busy_timeout=60000')
    c.execute('create table if not exists clip(file_id integer primary key, emb blob)'); return c

def src(dir_, name, path):
    for sz in ('M', 'XL'):
        p = os.path.join(PH, dir_, '@eaDir', name, f'SYNOPHOTO_THUMB_{sz}.jpg')
        if os.path.exists(p): return p, cv2.IMREAD_COLOR
    return os.path.join(PH, path), cv2.IMREAD_REDUCED_COLOR_4   # original mare: decodare redusă

def gate(c, key='clip'):
    if time.time() - gate.t < 15: return gate.v   # cel mult o dată la 15 s
    c.execute('create table if not exists settings(k text primary key, v text)')
    c.execute('insert or replace into settings values(?,?)', (key + '_hb', str(int(time.time())))); c.commit()
    r = c.execute('select v from settings where k=?', (key,)).fetchone()
    gate.t, gate.v = time.time(), bool(r) and r[0] == '1'; return gate.v
gate.t, gate.v = 0, False

def main():
    c = connect(); print('worker pornit (așteaptă activarea din Setări)', flush=True)
    while True:
        if not gate(c): time.sleep(30); continue
        if vis is None: init(); print('model încărcat', flush=True)
        rows = c.execute("select id,dir,name,path from files f where kind='p' and not exists (select 1 from clip where file_id=f.id) order by taken desc limit 200").fetchall()
        if not rows: time.sleep(60); continue
        t0 = time.time()
        for fid, d, n, p in rows:
            if not gate(c): break
            try:
                path, fl = src(d, n, p); img = cv2.imread(path, fl)
                blob = b'' if img is None else np.round(embed_img(img) * 127).astype(np.int8).tobytes()
            except Exception as e:
                print('eroare', p, e, flush=True); blob = b''
            c.execute('insert or ignore into clip values(?,?)', (fid, blob)); c.commit()
        done = c.execute("select count(*) from clip").fetchone()[0]
        print(f'{len(rows)} poze, {(time.time() - t0) / len(rows):.2f}s/poză, {done} indexate', flush=True)

if __name__ == '__main__': main()
