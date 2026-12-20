#!/usr/bin/env python3
"""Serves a real local 2048 Canvas app and multi-service Docs Search portal inside the WSL2 Ubuntu VM."""
import html
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

DOCS = [
    {
        "slug": "novaqueue",
        "title": "NovaQueue SDK v2 — Backoff Helper",
        "summary": "Exponential retry backoff helper and X-Nova-Key-V2 header spec.",
        "tags": "novaqueue queue retry backoff python",
        "badge": "NOVAQUEUE PYTHON SDK v2",
        "heading": "Backoff Helper Specification",
        "file": "backoff.py",
        "fn": "compute_backoff(attempt, base_ms=250)",
        "formula": 'if attempt < 0: raise ValueError("attempt must be >= 0")\nreturn min(8000, base_ms * (2 ** attempt))',
        "const": 'AUTH_HEADER = "X-Nova-Key-V2"',
        "test": 'assert compute_backoff(0, 250) == 250\nassert compute_backoff(2, 250) == 1000\nassert compute_backoff(8, 250) == 8000\nassert AUTH_HEADER == "X-Nova-Key-V2"\nprint("NOVA_VM_VERIFIED")',
    },
    {
        "slug": "chronocache",
        "title": "ChronoCache v4 — TTL Bucket Guide",
        "summary": "Tiered cache expiration formula and X-Chrono-TTL-V4 header verification.",
        "tags": "chronocache cache ttl bucket expiry python",
        "badge": "CHRONOCACHE PYTHON SDK v4",
        "heading": "TTL Bucket Specification",
        "file": "ttl_bucket.py",
        "fn": "compute_ttl(tier, base_s=30)",
        "formula": 'if tier < 1: raise ValueError("tier must be >= 1")\nreturn min(3600, base_s * (3 ** (tier - 1)))',
        "const": 'CACHE_HEADER = "X-Chrono-TTL-V4"',
        "test": 'assert compute_ttl(1, 30) == 30\nassert compute_ttl(3, 30) == 270\nassert compute_ttl(6, 30) == 3600\nassert CACHE_HEADER == "X-Chrono-TTL-V4"\nprint("CHRONO_VM_VERIFIED")',
    },
    {
        "slug": "vectorpulse",
        "title": "VectorPulse — Embedding Norm Helper",
        "summary": "L2 vector normalization utility and cosine threshold checks.",
        "tags": "vectorpulse embedding vector cosine norm python",
        "badge": "VECTORPULSE SDK v1",
        "heading": "Embedding Norm Specification",
        "file": "vec_norm.py",
        "fn": "clip_score(score)",
        "formula": "return max(0.0, min(1.0, round(score, 3)))",
        "const": 'INDEX_HEADER = "X-Vec-Norm-V1"',
        "test": 'assert clip_score(1.2) == 1.0\nprint("VEC_VM_VERIFIED")',
    },
    {
        "slug": "edgestream",
        "title": "EdgeStream — Burst Limiter Guide",
        "summary": "Token bucket burst calculation and gateway throttle header.",
        "tags": "edgestream rate limit burst stream python",
        "badge": "EDGESTREAM SDK v3",
        "heading": "Burst Limiter Specification",
        "file": "burst_limit.py",
        "fn": "max_burst(rps, factor=2)",
        "formula": "return min(500, rps * factor)",
        "const": 'EDGE_HEADER = "X-Edge-Burst-V3"',
        "test": 'assert max_burst(50) == 100\nprint("EDGE_VM_VERIFIED")',
    },
    {
        "slug": "vaultmesh",
        "title": "VaultMesh — Token Masking Guide",
        "summary": "Redact API secrets safely in structured logs.",
        "tags": "vaultmesh secret mask redact security python",
        "badge": "VAULTMESH SDK v2",
        "heading": "Token Masking Specification",
        "file": "mask_tok.py",
        "fn": "mask_token(tok)",
        "formula": 'return tok[:3] + "***" + tok[-2:]',
        "const": 'MASK_HEADER = "X-Vault-Mask-V2"',
        "test": 'assert mask_token("abcdef") == "abc***ef"\nprint("VAULT_VM_VERIFIED")',
    },
]

HTML_2048 = r"""<!doctype html>
<html>
<head>
<meta charset="utf-8"><title>2048 — Local</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;font-family:system-ui,-apple-system,sans-serif}
  body{background:#12151c;color:#eef2f8;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;gap:14px}
  .head{display:flex;align-items:center;justify-content:space-between;width:396px}
  h1{font-size:34px;font-weight:800;letter-spacing:-0.03em}
  .scores{display:flex;gap:8px}
  .box{background:#232938;border-radius:8px;padding:5px 12px;text-align:center;min-width:68px}
  .lbl{font-size:10px;color:#8f9db5;font-weight:700}
  .val{font-size:18px;font-weight:800}
  canvas{border-radius:12px;background:#2f3647;box-shadow:0 12px 30px rgba(0,0,0,0.45)}
  a{color:#60a5fa;font-size:14px;text-decoration:none;padding:6px 12px;border-radius:8px;background:#1e2433}
  a:hover{background:#2a3247}
  .nav{display:flex;gap:12px}
</style>
</head>
<body>
  <div class="head">
    <h1>2048</h1>
    <div class="scores">
      <div class="box"><div class="lbl">SCORE</div><div class="val" id="sc">0</div></div>
      <div class="box"><div class="lbl">MOVES</div><div class="val" id="mv">0</div></div>
    </div>
  </div>
  <canvas id="c" width="396" height="396"></canvas>
  <div class="nav">
    <a href="/2048">2048 Game</a>
    <a href="/search">Docs Search</a>
  </div>
<script>
let g=[[2,2,0,4],[4,0,4,2],[0,8,8,0],[2,0,2,0]],score=0,moves=0;
const C={0:['#202634','#64748b'],2:['#eee4da','#1e293b'],4:['#ede0c8','#1e293b'],8:['#f2b179','#fff'],16:['#f59563','#fff'],32:['#f67c5f','#fff'],64:['#f65e3b','#fff'],128:['#edcf72','#1e293b'],256:['#edcc61','#1e293b']};
function draw(){
  const ctx=document.getElementById('c').getContext('2d');
  ctx.fillStyle='#2f3647';ctx.fillRect(0,0,396,396);
  for(let r=0;r<4;r++)for(let c=0;c<4;c++){
    const v=g[r][c],[bg,fg]=C[v]||['#3c3a32','#fff'];
    const x=10+c*96,y=10+r*96;
    ctx.fillStyle=bg;ctx.beginPath();ctx.roundRect(x,y,88,88,8);ctx.fill();
    if(v){ctx.fillStyle=fg;ctx.font='800 32px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(v),x+44,y+46);}
  }
  document.getElementById('sc').textContent=score;
  document.getElementById('mv').textContent=moves;
}
function slide(row){
  let a=row.filter(Boolean),gain=0;
  for(let i=0;i<a.length-1;i++)if(a[i]===a[i+1]){a[i]*=2;gain+=a[i];a.splice(i+1,1);}
  while(a.length<4)a.push(0);return[a,gain];
}
function spawn(){
  const e=[];for(let r=0;r<4;r++)for(let c=0;c<4;c++)if(!g[r][c])e.push([r,c]);
  if(!e.length)return;const[r,c]=e[(moves*7+score)%e.length];g[r][c]=moves%3===0?4:2;
}
function step(d){
  const prev=JSON.stringify(g);let gain=0;
  if(d==='ArrowLeft')for(let r=0;r<4;r++){const[nr,x]=slide(g[r]);g[r]=nr;gain+=x;}
  if(d==='ArrowRight')for(let r=0;r<4;r++){const[nr,x]=slide([...g[r]].reverse());g[r]=nr.reverse();gain+=x;}
  if(d==='ArrowUp')for(let c=0;c<4;c++){const[nc,x]=slide([g[0][c],g[1][c],g[2][c],g[3][c]]);for(let r=0;r<4;r++)g[r][c]=nc[r];gain+=x;}
  if(d==='ArrowDown')for(let c=0;c<4;c++){const[nc,x]=slide([g[3][c],g[2][c],g[1][c],g[0][c]]);for(let r=0;r<4;r++)g[3-r][c]=nc[r];gain+=x;}
  if(JSON.stringify(g)!==prev){score+=gain;moves++;spawn();draw();}
}
window.addEventListener('keydown',e=>{if(e.key.startsWith('Arrow')){e.preventDefault();step(e.key);}});
draw();
</script>
</body></html>"""

def render_search(q=""):
    clean_q = q.strip()
    ql = clean_q.lower()
    qn = "".join(ch for ch in ql if ch.isalnum())
    if clean_q:
        hits = [
            d for d in DOCS
            if ql in d["title"].lower()
            or ql in d["summary"].lower()
            or ql in d["tags"].lower()
            or ql in d["slug"].lower()
            or (qn and qn in "".join(ch for ch in (d["title"] + d["tags"] + d["slug"]).lower() if ch.isalnum()))
        ]
        if hits:
            cards = "".join(
                f'<a class="card" href="/docs/{d["slug"]}">'
                f'<div class="badge">{html.escape(d["badge"])}</div>'
                f'<h3>{html.escape(d["title"])}</h3>'
                f'<p>{html.escape(d["summary"])}</p></a>'
                for d in hits
            )
            results_html = f'<div class="count">{len(hits)} result(s) for “{html.escape(clean_q)}”</div>{cards}'
        else:
            results_html = f'<p class="muted">No guides matched “{html.escape(clean_q)}”. Try a service name like NovaQueue, EdgeStream, or ChronoCache.</p>'
    else:
        results_html = '<p class="muted">Enter a service or SDK name above to search internal developer documentation.</p>'
    return f"""<!doctype html>
<html>
<head>
<meta charset="utf-8"><title>Docs Search</title>
<style>
  *{{box-sizing:border-box;margin:0;padding:0;font-family:system-ui,-apple-system,sans-serif}}
  body{{background:#12151c;color:#dbe4f2;padding:34px 38px;max-width:720px;margin:0 auto}}
  .top{{display:flex;justify-content:space-between;align-items:center;margin-bottom:24px}}
  h1{{font-size:28px;color:#fff}}
  a.back{{color:#60a5fa;text-decoration:none;font-size:14px}}
  form{{display:flex;gap:10px;margin-bottom:22px}}
  input{{flex:1;padding:12px 14px;border-radius:10px;border:1px solid #334155;background:#0b0e14;color:#fff;font-size:16px}}
  input:focus{{outline:none;border-color:#38bdf8}}
  button{{padding:12px 20px;border-radius:10px;border:none;background:#0284c7;color:#fff;font-weight:700;font-size:15px;cursor:pointer}}
  button:hover{{background:#0369a1}}
  .count{{font-size:13px;color:#94a3b8;margin-bottom:12px}}
  .muted{{color:#94a3b8;font-size:15px;margin-top:8px}}
  .card{{display:block;background:#1b202b;border:1px solid #2b3446;border-radius:12px;padding:16px 18px;margin-bottom:12px;text-decoration:none;color:inherit}}
  .card:hover{{border-color:#38bdf8;background:#202736}}
  .badge{{display:inline-block;background:#0369a1;color:#fff;font-size:10px;font-weight:700;padding:2px 8px;border-radius:99px;margin-bottom:6px}}
  h3{{font-size:18px;color:#fff;margin-bottom:4px}}
  p{{font-size:14px;color:#cbd5e1}}
</style>
</head>
<body>
  <div class="top">
    <h1>Developer Docs Search</h1>
    <a class="back" href="/2048">&larr; Back to 2048</a>
  </div>
  <form action="/search" method="GET">
    <input name="q" type="search" placeholder="Search documentation (e.g. queue, cache, rate limit)..." value="{html.escape(clean_q)}" autofocus>
    <button type="submit">Search</button>
  </form>
  {results_html}
</body></html>"""

def render_doc(d):
    return f"""<!doctype html>
<html>
<head>
<meta charset="utf-8"><title>{html.escape(d["title"])}</title>
<style>
  *{{box-sizing:border-box;margin:0;padding:0;font-family:system-ui,-apple-system,sans-serif}}
  body{{background:#12151c;color:#dbe4f2;padding:28px 34px;line-height:1.55;font-size:15px}}
  .nav{{margin-bottom:14px;display:flex;gap:16px}}
  a{{color:#60a5fa;text-decoration:none;font-size:14px}}
  .badge{{display:inline-block;background:#0284c7;color:#fff;font-size:11px;font-weight:700;padding:2px 9px;border-radius:99px;margin-bottom:10px}}
  h1{{font-size:25px;color:#fff;margin-bottom:8px}}
  h2{{font-size:16px;color:#7dd3fc;margin:15px 0 6px}}
  pre{{background:#0b0e14;border:1px solid #2b3446;border-radius:8px;padding:11px 13px;font-family:monospace;font-size:13.5px;color:#e2e8f0;margin:6px 0;white-space:pre-wrap}}
  code{{background:#0b0e14;color:#93c5fd;padding:1px 6px;border-radius:4px;font-family:monospace}}
</style>
</head>
<body>
  <div class="nav"><a href="/search">&larr; Docs Search</a><a href="/2048">2048 Game</a></div>
  <span class="badge">{html.escape(d["badge"])}</span>
  <h1>{html.escape(d["heading"])}</h1>
  <p>Create <code>{html.escape(d["file"])}</code> implementing <code>{html.escape(d["fn"])}</code>:</p>
  <h2>Formula</h2>
  <pre>{html.escape(d["formula"])}</pre>
  <h2>Header Constant</h2>
  <pre>{html.escape(d["const"])}</pre>
  <h2>Required Self-Test</h2>
  <pre>{html.escape(d["test"])}</pre>
</body></html>"""

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        p = parsed.path
        if p == "/search":
            q = parse_qs(parsed.query).get("q", [""])[0]
            body = render_search(q)
        elif p.startswith("/docs/"):
            slug = p[len("/docs/"):].strip("/").lower()
            doc = next((d for d in DOCS if d["slug"] == slug), None)
            body = render_doc(doc) if doc else render_search(slug)
        elif p == "/docs":
            body = render_doc(DOCS[0])
        else:
            body = HTML_2048
        data = body.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def log_message(self, *args):
        pass

if __name__ == "__main__":
    HTTPServer(("127.0.0.1", 8787), Handler).serve_forever()
