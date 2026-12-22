// A deliberately crowded page. Every click is written to window.log.
const page =
  `<!doctype html><meta charset=utf-8><title>Opensky stress test</title>
<style>*{box-sizing:border-box}body{margin:0;font:13px Segoe UI;background:#fff;color:#111}
#tabs{display:flex}#tabs button{flex:1;min-width:0;overflow:hidden;white-space:nowrap;height:28px;padding:0 2px;border:1px solid #ccc;background:#eee}
#top{display:flex;gap:4px;padding:6px;flex-wrap:wrap}main{display:flex;height:calc(100vh - 110px)}
#list{width:60%;overflow:auto;border:1px solid #ccc}#list div{height:25px;display:flex;gap:6px;align-items:center}#list span{width:190px}
canvas{border:1px solid #ccc;flex:none;align-self:flex-start}</style>
<div id=tabs role=tablist></div><div id=top></div><main><div id=list></div><canvas id=c width=600 height=700 aria-hidden=true></canvas></main>
<script>
window.log=[];const say=(id,e)=>log.push({id,trusted:e.isTrusted});
for(let i=0;i<50;i++){const b=document.createElement("button");b.role="tab";b.textContent="Tab "+i+" report";b.onclick=e=>{say("tab"+i,e);document.querySelectorAll("[role=tab]").forEach(t=>t.ariaSelected=t===b)};tabs.append(b)}
for(const [i,t] of ["Save","भेजो नहीं, सहेजें","設定","Настройки","Résumé","الإعدادات","ตั้งค่า","설정","Ajustes","搜索结果"].entries()){const b=document.createElement("button");b.textContent=t;b.onclick=e=>say("lang"+i,e);top_.append(b)}
for(let i=0;i<400;i++){const d=document.createElement("div");d.innerHTML="<span>file-"+i+".pdf</span>";for(const a of ["Open","Edit","Share"]){const b=document.createElement("button");b.textContent=a;b.onclick=e=>say(a+i,e);d.append(b)}list.append(d)}
const g=c.getContext("2d");window.icons=[];window.words=[];g.fillStyle="#fafafa";g.fillRect(0,0,600,700);
const colors=["#c0392b","#2980b9","#27ae60","#8e44ad","#333"];
for(let r=0;r<6;r++)for(let k=0;k<9;k++){const x=40+k*62,y=40+r*52;g.fillStyle=colors[(r+k)%5];g.beginPath();if((r+k)%2)g.arc(x,y,8,0,7);else g.rect(x-8,y-8,16,16);g.fill();icons.push({x,y})}
g.fillStyle="#111";g.font="600 20px Segoe UI";["Inventory","New Game","Difficulty","Multiplayer","Leave Match"].forEach((t,i)=>{g.fillText(t,60,410+i*52);words.push({t,x:60,y:392+i*52,w:g.measureText(t).width,h:26})});
c.onclick=e=>{const p={x:e.offsetX,y:e.offsetY};const i=icons.findIndex(q=>Math.hypot(q.x-p.x,q.y-p.y)<=9);const w=words.find(q=>p.x>=q.x&&p.x<=q.x+q.w&&p.y>=q.y&&p.y<=q.y+q.h);say(i>=0?"icon"+i:w?"word:"+w.t:"canvas",e);if(i>=0||w){g.strokeStyle="#f39c12";g.lineWidth=2;const b=i>=0?{x:icons[i].x-13,y:icons[i].y-13,w:26,h:26}:w;g.strokeRect(b.x-2,b.y-2,b.w+4,b.h+4)}};
</script>`.replace("top_.append", "document.getElementById('top').append");

module.exports = page;
