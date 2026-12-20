#!/usr/bin/env python3
"""Serves a real local 2048 Canvas app and API Docs page inside the WSL2 Ubuntu VM."""
from http.server import BaseHTTPRequestHandler, HTTPServer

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
  a{color:#60a5fa;font-size:13px;text-decoration:none}
  a:hover{text-decoration:underline}
  .nav{display:flex;gap:16px;font-size:13px}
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
    <a href="/2048">2048</a>
    <a href="/docs">NovaQueue Docs</a>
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

HTML_DOCS = r"""<!doctype html>
<html>
<head>
<meta charset="utf-8"><title>NovaQueue Docs v2</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;font-family:system-ui,-apple-system,sans-serif}
  body{background:#12151c;color:#dbe4f2;padding:28px 34px;line-height:1.55;font-size:15px}
  .badge{display:inline-block;background:#0284c7;color:#fff;font-size:11px;font-weight:700;padding:2px 9px;border-radius:99px;margin-bottom:10px}
  h1{font-size:26px;color:#fff;margin-bottom:8px}
  h2{font-size:17px;color:#7dd3fc;margin:16px 0 6px}
  pre{background:#0b0e14;border:1px solid #2b3446;border-radius:8px;padding:12px 14px;font-family:monospace;font-size:14px;color:#e2e8f0;margin:8px 0}
  code{background:#0b0e14;color:#93c5fd;padding:1px 6px;border-radius:4px;font-family:monospace}
  a{color:#60a5fa;text-decoration:none;margin-right:16px}
</style>
</head>
<body>
  <div style="margin-bottom:14px"><a href="/2048">&larr; Back to 2048</a></div>
  <span class="badge">NOVAQUEUE PYTHON SDK v2</span>
  <h1>Backoff Helper Specification</h1>
  <p>Create <code>backoff.py</code> implementing <code>compute_backoff(attempt, base_ms=250)</code>:</p>
  <h2>Formula</h2>
  <pre>if attempt &lt; 0: raise ValueError("attempt must be &gt;= 0")
return min(8000, base_ms * (2 ** attempt))</pre>
  <h2>Header Constant</h2>
  <pre>AUTH_HEADER = "X-Nova-Key-V2"</pre>
  <h2>Required Self-Test</h2>
  <pre>assert compute_backoff(0, 250) == 250
assert compute_backoff(2, 250) == 1000
assert compute_backoff(8, 250) == 8000
assert AUTH_HEADER == "X-Nova-Key-V2"
print("NOVA_VM_VERIFIED")</pre>
</body></html>"""

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = HTML_DOCS if self.path.startswith("/docs") else HTML_2048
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
