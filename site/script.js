
document.documentElement.classList.add('js');
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
const cssv=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();

function setTheme(){} 
document.addEventListener('click',e=>{
  const a=e.target.closest('a[href^="#v-"]');
  if(a){e.preventDefault();const t=document.querySelector(a.getAttribute('href'));if(t)t.scrollIntoView({behavior:RM?'auto':'smooth'})}
});
/* facetas do fundo */
(function(){
  const host=$('#facets');let s=7;const r=()=>(s=(s*16807)%2147483647)/2147483647;
  const W=1440,H=620,cols=12,rows=6,cw=W/cols,ch=H/rows,pts=[];
  for(let y=0;y<=rows;y++){pts[y]=[];for(let x=0;x<=cols;x++)pts[y][x]=[x*cw+(x&&x<cols?(r()-.5)*cw*.56:0),y*ch+(y&&y<rows?(r()-.5)*ch*.56:0)]}
  const col=['var(--facet-a)','var(--facet-b)','var(--facet-c)'];let o='';
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
    const a=pts[y][x],b=pts[y][x+1],c=pts[y+1][x],d=pts[y+1][x+1];
    o+=`<polygon points="${a} ${b} ${c}" fill="${col[Math.floor(r()*3)]}"/><polygon points="${b} ${d} ${c}" fill="${col[Math.floor(r()*3)]}"/>`;
  }
  host.innerHTML=`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><g id="fg">${o}</g></svg>`;
  if(!RM){let t0=performance.now();(function f(t){const k=(t-t0)/1000;$('#fg').style.transform=`translate(${Math.sin(k/9)*10}px,${Math.cos(k/11)*6}px)`;requestAnimationFrame(f)})(t0)}
  addEventListener('scroll',()=>{if(!RM)host.style.transform=`translateY(${scrollY*.15}px)`},{passive:true});
})();

/* área de escrita do hero */
const padCv=$('#padCv'),pc=padCv.getContext('2d'),tip=$('#padTip');
let strokes=[],cur=null,holdT=null,dpr=1;
function fitPad(){
  const r=padCv.getBoundingClientRect();if(!r.width)return;dpr=Math.min(devicePixelRatio||1,2);
  padCv.width=r.width*dpr;padCv.height=r.height*dpr;redrawPad();
}
function seg(ctx,a,b){ctx.beginPath();ctx.lineCap='round';ctx.lineWidth=(a.w+b.w)/2;ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()}
function redrawPad(){
  pc.setTransform(dpr,0,0,dpr,0,0);pc.clearRect(0,0,padCv.width,padCv.height);pc.strokeStyle=cssv('--ink');
  for(const s of strokes){if(s.shape)drawShape(s);else for(let i=1;i<s.p.length;i++)seg(pc,s.p[i-1],s.p[i])}
}
addEventListener('lb-theme',()=>redrawPad());
function drawShape(s){
  pc.lineCap='round';pc.lineWidth=s.lw;pc.beginPath();
  if(s.shape==='line'){pc.moveTo(s.a.x,s.a.y);pc.lineTo(s.b.x,s.b.y)}
  else pc.ellipse(s.cx,s.cy,s.rx,s.ry,0,0,Math.PI*2);
  pc.stroke();
}
function pos(e){const r=padCv.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top}}
function recognize(s){
  const p=s.p;if(p.length<8)return;
  const xs=p.map(q=>q.x),ys=p.map(q=>q.y),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
  let len=0;for(let i=1;i<p.length;i++)len+=Math.hypot(p[i].x-p[i-1].x,p[i].y-p[i-1].y);
  const a=p[0],b=p[p.length-1],d=Math.hypot(b.x-a.x,b.y-a.y),lw=p.reduce((t,q)=>t+q.w,0)/p.length;
  if(d/len>.92&&len>80){s.shape='line';s.a=a;s.b=b;s.lw=lw;return true}
  const w=x1-x0,h=y1-y0;
  if(d<Math.max(w,h)*.35&&w>40&&h>40){
    const cx=(x0+x1)/2,cy=(y0+y1)/2,rx=w/2,ry=h/2;let err=0;
    for(const q of p){const k=Math.hypot((q.x-cx)/rx,(q.y-cy)/ry);err+=Math.abs(k-1)}
    if(err/p.length<.2){s.shape='ellipse';Object.assign(s,{cx,cy,rx,ry,lw});return true}
  }
}
function flash(){padCv.animate([{opacity:.55},{opacity:1}],{duration:RM?1:420,easing:'ease-out'})}
padCv.addEventListener('pointerdown',e=>{
  padCv.setPointerCapture(e.pointerId);document.querySelector('#padHint').style.opacity=0;
  const q=pos(e);cur={p:[{...q,w:3,t:performance.now()}]};strokes.push(cur);restartHold();
});
padCv.addEventListener('pointermove',e=>{
  const q=pos(e);tip.style.left=q.x+'px';tip.style.top=(q.y+44)+'px';tip.style.opacity=1;
  if(!cur)return;
  const l=cur.p[cur.p.length-1],now=performance.now(),dist=Math.hypot(q.x-l.x,q.y-l.y);
  if(dist<1.2)return;
  const v=dist/Math.max(now-l.t,1);
  const pr=e.pointerType==='pen'&&e.pressure>0?e.pressure:Math.max(.25,1-Math.min(v/2.4,.8));
  const w=l.w+((1.6+pr*4.6)-l.w)*.35;
  const n={...q,w,t:now};cur.p.push(n);
  pc.setTransform(dpr,0,0,dpr,0,0);pc.strokeStyle=cssv('--ink');seg(pc,l,n);
  if(dist>3)restartHold();
});
function restartHold(){clearTimeout(holdT);holdT=setTimeout(()=>{if(cur&&recognize(cur)){redrawPad();flash()}},450)}
function endStroke(){clearTimeout(holdT);cur=null}
padCv.addEventListener('pointerup',endStroke);padCv.addEventListener('pointercancel',endStroke);
padCv.addEventListener('pointerleave',()=>{tip.style.opacity=0});
$('#padClear').onclick=()=>{strokes=[];redrawPad();document.querySelector('#padHint').style.opacity=1};
$('#padUndo').onclick=()=>{strokes.pop();redrawPad()};
/* traço de exemplo para a primeira dobra nunca ficar vazia */
(function(){
  const base=[];for(let i=0;i<=70;i++){const t=i/70;base.push({x:70+t*300,y:150+Math.sin(t*9)*34-t*20,w:1.8+Math.sin(t*Math.PI)*3.6,t:0})}
  strokes.push({p:base});
  const c=[];for(let i=0;i<=40;i++){const a=i/40*Math.PI*2-1.4;c.push({x:420+Math.cos(a)*54,y:260+Math.sin(a)*54,w:3.2,t:0})}
  strokes.push({shape:'ellipse',cx:420,cy:260,rx:54,ry:54,lw:3.2,p:c});
})();
new ResizeObserver(fitPad).observe(padCv);

/* tela infinita */
(function(){
  const cam=$('#cam'),w=$('#world'),zn=$('#zn'),mv=$('#miniV');
  let sc=.55,tx=20,ty=10,drag=null;const WW=1600,HH=1000;
  function fitAll(anim){const r=cam.getBoundingClientRect();sc=Math.min(r.width/WW,r.height/HH)*.96;tx=(r.width-WW*sc)/2;ty=(r.height-HH*sc)/2;apply(anim)}
  function apply(anim){
    w.style.transition=anim&&!RM?'transform .6s cubic-bezier(.2,.7,.2,1)':'none';
    w.style.transform=`translate(${tx}px,${ty}px) scale(${sc})`;
    zn.textContent=Math.round(sc*100/.55)+'%';
    const r=cam.getBoundingClientRect(),mw=150,mh=94,k=mw/WW;
    mv.style.left=Math.max(-tx/sc*k,0)+'px';mv.style.top=Math.max(-ty/sc*k,0)+'px';
    mv.style.width=Math.min(r.width/sc*k,mw)+'px';mv.style.height=Math.min(r.height/sc*(mh/HH),mh)+'px';
  }
  function zoom(f,cx,cy){const r=cam.getBoundingClientRect();cx=cx??r.width/2;cy=cy??r.height/2;const n=Math.min(Math.max(sc*f,.25),3);tx=cx-(cx-tx)*n/sc;ty=cy-(cy-ty)*n/sc;sc=n;apply(true)}
  cam.addEventListener('pointerdown',e=>{if(e.target.closest('button'))return;drag={x:e.clientX,y:e.clientY,tx,ty};cam.classList.add('drag');cam.setPointerCapture(e.pointerId)});
  cam.addEventListener('pointermove',e=>{if(!drag)return;tx=drag.tx+e.clientX-drag.x;ty=drag.ty+e.clientY-drag.y;apply(false)});
  const up=()=>{drag=null;cam.classList.remove('drag')};cam.addEventListener('pointerup',up);cam.addEventListener('pointercancel',up);
  $('#zIn').onclick=()=>zoom(1.4);$('#zOut').onclick=()=>zoom(1/1.4);$('#zFit').onclick=()=>fitAll(true);
  new ResizeObserver(()=>fitAll(false)).observe(cam);
})();

/* caneta */
const penCv=$('#penCv');
function drawPen(){
  const r=penCv.getBoundingClientRect();if(!r.width)return;const d=Math.min(devicePixelRatio||1,2);
  penCv.width=r.width*d;penCv.height=r.height*d;const c=penCv.getContext('2d');c.setTransform(d,0,0,d,0,0);
  const size=+$('#rSize').value,press=+$('#rPress').value/100;
  const base=1+Math.pow(size/100,1.25)*24,W=r.width,H=r.height;
  c.strokeStyle=cssv('--ink');c.lineCap='round';
  [[.28,0],[.62,1]].forEach(([yy,k])=>{
    let prev=null;
    for(let i=0;i<=160;i++){
      const t=i/160,p=.5-.5*Math.cos(t*Math.PI*(k?2:1))*(k?1:-1);
      const x=40+t*(W-80),y=H*yy+Math.sin(t*(k?10:6))*(k?20:30);
      const pr=k?(.2+.8*Math.abs(Math.sin(t*Math.PI*1.5))):Math.sin(t*Math.PI)*.9+.1;
      const w=Math.max(.6,base*(1-press*.85+press*pr*1.9));
      if(prev){c.lineWidth=(w+prev.w)/2;c.beginPath();c.moveTo(prev.x,prev.y);c.lineTo(x,y);c.stroke()}
      prev={x,y,w};
    }
  });
  const rr=Math.max(.6,base*(1-press+press*1.7*.9));
  c.fillStyle=cssv('--accent');c.beginPath();c.arc(W-40,H*.28+Math.sin(10*0)*0,4,0,7);c.fill();
}
['rSize','rPress'].forEach(id=>$('#'+id).addEventListener('input',()=>{$('#oSize').textContent=$('#rSize').value;$('#oPress').textContent=$('#rPress').value;drawPen()}));
new ResizeObserver(drawPen).observe(penCv);

/* cartões com luz */
$$('.glow').forEach(c=>c.addEventListener('pointermove',e=>{const r=c.getBoundingClientRect();c.style.setProperty('--mx',(e.clientX-r.left)+'px');c.style.setProperty('--my',(e.clientY-r.top)+'px')}));

/* reveal e laços */
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');if(e.target.closest('.trio'))e.target.closest('.trio').classList.add('run');}else if(e.target.closest('.trio')&&!e.target.closest('.trio').matches(':hover')){}}),{threshold:.2});
$$('.rv').forEach(e=>io.observe(e));
$$('#pdfbox').forEach(e=>io.observe(e));
const trio=document.querySelector('.trio');new IntersectionObserver(es=>es.forEach(e=>trio.classList.toggle('run',e.isIntersecting&&!RM)),{threshold:.3}).observe(trio);

/* converter escrita */
$('#conv').addEventListener('click',()=>{
  const b=$('#hbox'),btn=$('#conv');
  if(b.classList.contains('done')){b.classList.remove('done','sel');btn.textContent='Converter seleção em texto';return}
  b.classList.add('sel');setTimeout(()=>{b.classList.add('done');btn.textContent='Voltar à escrita'},RM?0:700);
});

/* cadernos */
(function(){
  const st=$('#nbStage'),desc={folhas:'Páginas em coluna, do tamanho de uma folha A4 ou da origem de um PDF ou nota importada. Puxe além do fim para criar a próxima.',rolagem:'Uma folha de largura fixa que continua para baixo. Boa para anotar uma aula inteira sem virar página.',infinita:'Espaço livre em todas as direções. Você escreve onde quiser e aproxima para o detalhe.'};
  const lay={folhas:[[.5,.04,.34,.86,0],[.5,.36,.34,.86,0]],rolagem:[[.5,.04,.34,1.6,0]],infinita:[]};
  function sheets(m){
    st.querySelectorAll('.sheet').forEach(x=>x.remove());
    const R=st.getBoundingClientRect();const defs=m==='folhas'?[[.12,.08,.3,.84],[.5,.08,.3,.84]]:m==='rolagem'?[[.3,.06,.4,1.3]]:[[.04,.1,.22,.5],[.34,.5,.2,.4],[.62,.12,.3,.55]];
    defs.forEach(([x,y,w,h])=>{const s=document.createElement('div');s.className='sheet';s.style.cssText=`left:${x*100}%;top:${y*100}%;width:${w*100}%;height:${h*100}%`;st.appendChild(s)});
  }
  function set(m){st.dataset.m=m;$('#nbDesc').textContent=desc[m];$$('#nbTabs button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.m===m));sheets(m)}
  $$('#nbTabs button').forEach(b=>b.addEventListener('click',()=>set(b.dataset.m)));set('folhas');
})();

/* diário */
(function(){
  const box=$('#log'),lines=[['0001','traço  41 pontos'],['0002','traço  67 pontos'],['0003','texto  "revisar"'],['0004','traço  23 pontos'],['0005','apagar  traço 0002'],['0006','traço  58 pontos']];
  function build(){
    box.innerHTML='';const els=lines.map(([n,t])=>{const d=document.createElement('div');d.className='l tab-nums';d.innerHTML=`<span>${n}</span><span>${t}</span><span class="ok">crc ok</span>`;box.appendChild(d);return d});
    const cut=document.createElement('div');cut.className='cut l';cut.textContent='queda de energia aqui: o registro 0007 estava incompleto e é descartado';box.appendChild(cut);els.push(cut);return els;
  }
  const els=build();let started=false;
  function run(){els.forEach((e,i)=>setTimeout(()=>e.classList.add('in'),RM?0:i*650))}
  new IntersectionObserver(es=>{if(es[0].isIntersecting&&!started){started=true;run()}},{threshold:.3}).observe(box);
})();

requestAnimationFrame(()=>{fitPad();drawPen()});

/* baixar: o instalador da última versão publicada; se a API falhar, o link segue para a página da versão */
(function(){
  const links=[...document.querySelectorAll('a.dl')];
  fetch('https://api.github.com/repos/Brennon-Oliveira/fullpen-releases/releases/latest').then(r=>r.ok?r.json():null).then(j=>{
    const a=j&&(j.assets||[]).find(x=>/_x64-setup\.exe$/.test(x.name)&&x.browser_download_url.startsWith('https://github.com/Brennon-Oliveira/fullpen-releases/releases/download/'));
    if(a)links.forEach(l=>{l.href=a.browser_download_url;const m=l.querySelector('small');if(m&&j.tag_name)m.textContent=j.tag_name});
  }).catch(()=>{});
})();

/* vídeos: tocam só quando aparecem; com "reduzir movimento" ficam parados no último quadro, com controles */
(function(){
  const vs=[...document.querySelectorAll('.vf video')];
  if(RM){vs.forEach(v=>v.setAttribute('controls',''));return}
  const o=new IntersectionObserver(es=>es.forEach(e=>{const v=e.target;if(e.isIntersecting)v.play().catch(()=>{});else v.pause()}),{threshold:.4});
  vs.forEach(v=>o.observe(v));
})();
