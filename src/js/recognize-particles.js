// Recognition nebula: one bounded Canvas 2D layer, 3D-projected points and no per-star DOM.
// It owns no microphone, audio context or network requests.
const TAU=Math.PI*2;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*t;
const PALETTE=['#b8a2fa','#e3bdf9','#b1d5ff','#fff3ff'];
const SETTINGS=[
  {count:180,fps:20,dpr:1},
  {count:340,fps:30,dpr:1},
  {count:580,fps:30,dpr:1.25},
  {count:780,fps:45,dpr:1.5}
];
export function particleBudget(level,reduced=false){
  return reduced?{count:160,fps:0,dpr:1}:SETTINGS[clamp(Number.isFinite(level)?Math.floor(level):2,0,3)];
}
function rng(seed){let n=seed>>>0;return()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}
export function makeParticles(count=780,seed=6297){
  const rand=rng(seed);
  return Array.from({length:count},(_,i)=>{
    const u=rand(),v=rand(),w=rand(),a=v*TAU,b=w*TAU;
    const r=Math.sqrt(u),s=2*u-1,p=Math.sqrt(1-s*s),arm=i%3,spiral=arm*TAU/3+4.8*r+(v-.5)*.8;
    const tor=.65+.23*Math.cos(b);
    return {i,u,v,w,a,b,ambient:i%5===0,phase:rand()*TAU,
      gx:r*Math.cos(spiral),gy:r*Math.sin(spiral)*.58,gz:(w-.5)*.3,
      sx:p*Math.cos(a)*.87,sy:s*.87,sz:p*Math.sin(a)*.87,
      tx:tor*Math.cos(a),ty:.23*Math.sin(b),tz:tor*Math.sin(a),
      starX:(rand()*2-1)*1.1,starY:(rand()*2-1)*.86,
      color:i%19===0?3:i%11===0?2:i%3===0?1:0,
      size:i%19===0?1.45:i%7===0?1.05:.65,x:0,y:0,z:0};
  });
}
function rotatePoint(x,y,z,t,out){
  // Y-axis turn plus a tilted view makes the point clouds read as spatial objects.
  const a=t*.22+.5,ca=Math.cos(a),sa=Math.sin(a),b=.29,cb=Math.cos(b),sb=Math.sin(b);
  const x1=x*ca+z*sa,z1=z*ca-x*sa;
  const y1=y*cb-z1*sb,z2=y*sb+z1*cb,scale=1/(1.18-z2*.26);
  out.x=x1*scale;out.y=y1*scale;out.z=z2;return out;
}
function idleTarget(p,t,out){
  if(p.ambient){
    out.x=p.starX+.025*Math.sin(t*.7+p.phase);
    out.y=p.starY+.022*Math.cos(t*.55+p.phase);
    out.z=-.42;return out;
  }
  const span=5.8,stage=Math.floor(t/span)%3,blend=smooth((t%span-(span-1.6))/1.6);
  let x,y,z,nx,ny,nz;
  if(stage===0){x=p.gx;y=p.gy;z=p.gz;nx=p.sx;ny=p.sy;nz=p.sz;}
  else if(stage===1){x=p.sx;y=p.sy;z=p.sz;nx=p.tx;ny=p.ty;nz=p.tz;}
  else{x=p.tx;y=p.ty;z=p.tz;nx=p.gx;ny=p.gy;nz=p.gz;}
  return rotatePoint(mix(x,nx,blend),mix(y,ny,blend),mix(z,nz,blend),t,out);
}
export function particleTarget(p,t,mode='idle',age=0,out={}){
  if(mode==='idle')return idleTarget(p,t,out);
  const shrink=1-smooth(age/.56);
  // First collect *all* points at the microphone, then let a compact halo breathe.
  const formed=smooth((age-.56)/.65);
  if(mode==='search'){
    const a=p.a+t*1.7+(p.u-.5)*1.4;
    const radius=(.29+.17*p.u)*formed+.055*(1-formed);
    out.x=Math.cos(a)*radius;out.y=Math.sin(a)*radius*.72;out.z=Math.sin(a)*.45;
  }else{
    const pulse=.025*Math.sin(t*4.3);
    const radius=(.28+p.u*.19+pulse)*formed+.045*(1-formed);
    const a=p.a+t*.64;
    out.x=Math.cos(a)*radius;out.y=Math.sin(a)*radius*.86;out.z=Math.sin(a)*.35;
  }
  if(shrink>0){
    // A curving inward path is handled by the velocity-free interpolator below.
    out.x*=1+shrink*.25;out.y*=1+shrink*.25;
  }
  return out;
}
function levelFromRoot(root){
  if(root.classList.contains('lowpower'))return 0;
  if(root.classList.contains('q1')||root.classList.contains('lite'))return 1;
  if(root.classList.contains('q2'))return 2;
  return 3;
}
export function createParticleField(canvas,host){
  const ctx=canvas.getContext('2d',{alpha:true});
  if(!ctx)return {start(){},setMode(){},destroy(){}};
  host.classList.add('particles-ready');
  const root=document.documentElement;
  const sheet=document.getElementById('sheet');
  const mq=window.matchMedia('(prefers-reduced-motion: reduce)');
  const particles=makeParticles(),target={};
  let mode='idle',time=0,modeAge=0,frame=0,last=0,started=false,disposed=false;
  let width=0,height=0,ratio=0,level=levelFromRoot(root),reduced=mq.matches;
  let budget=particleBudget(level,reduced),limit=budget.count,slow=0,elapsedCost=0;
  const visible=()=>started&&!disposed&&host.isConnected&&(!sheet||sheet.classList.contains('open'))&&!document.hidden&&!root.classList.contains('app-bg');
  function stopFrame(){if(frame)cancelAnimationFrame(frame);frame=0;last=0;}
  function resize(){
    const box=host.getBoundingClientRect();
    const w=Math.round(box.width),h=Math.round(box.height);
    if(w<1||h<1)return false;
    const dpr=Math.min(budget.dpr,Math.max(1,window.devicePixelRatio||1));
    if(w!==width||h!==height||dpr!==ratio){
      width=w;height=h;ratio=dpr;
      canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr));
      ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
      return true;
    }
    return false;
  }
  function draw(delta,snap=false){
    if(!width||!height)return;
    const startedAt=performance.now();
    const cx=width/2,cy=height/2,scale=Math.min(width*.47,height*.49);
    const lerp=snap?1:1-Math.exp(-delta*(mode==='idle'?5.2:modeAge<.8?8.7:5.8));
    ctx.clearRect(0,0,width,height);
    // A fixed number of color batches, rather than a gradient or shadow per star.
    for(let i=0;i<limit;i++){
      const p=particles[i];particleTarget(p,time,mode,modeAge,target);
      p.x=mix(p.x,target.x,lerp);p.y=mix(p.y,target.y,lerp);p.z=mix(p.z,target.z,lerp);
    }
    for(let c=0;c<4;c++){
      ctx.beginPath();ctx.fillStyle=PALETTE[c];
      for(let i=0;i<limit;i++){
        const p=particles[i];if(p.color!==c)continue;
        const x=cx+p.x*scale,y=cy+p.y*scale;
        const size=p.size*(.76+clamp((p.z+.87)*.31,0,.54));
        ctx.moveTo(x+size,y);ctx.arc(x,y,size,0,TAU);
      }
      ctx.fill();
    }
    elapsedCost=elapsedCost*.88+(performance.now()-startedAt)*.12;
    if(!reduced&&elapsedCost>8){if(++slow>=12){limit=Math.max(110,Math.floor(limit*.78));slow=0;}}
    else slow=Math.max(0,slow-1);
  }
  // Start at the idle positions so tapping immediately after opening still has a visible inward motion.
  for(const p of particles){idleTarget(p,time,target);p.x=target.x;p.y=target.y;p.z=target.z;}
  function tick(now){
    frame=0;if(!visible()||reduced){last=0;return;}
    const period=1000/budget.fps;
    if(!last||now-last>=period-1){
      const dt=last?Math.min(.075,(now-last)/1000):1/budget.fps;last=now;
      time+=dt;modeAge+=dt;draw(dt);
    }
    if(visible())frame=requestAnimationFrame(tick);
  }
  function sync(){
    if(!visible()){stopFrame();return;}
    resize();
    if(reduced){stopFrame();draw(0,true);return;}
    if(!frame)frame=requestAnimationFrame(tick);
  }
  const resizeObserver=typeof ResizeObserver==='function'?new ResizeObserver(()=>{if(visible()&&resize())draw(0,reduced);}):null;
  const monitor=new MutationObserver(()=>{
    if(started&&(!host.isConnected||(sheet&&!sheet.classList.contains('open')))){destroy();return;}
    const next=levelFromRoot(root);
    if(next!==level){level=next;budget=particleBudget(level,reduced);limit=budget.count;slow=0;elapsedCost=0;}
    sync();
  });
  const visibility=()=>sync();
  const motion=()=>{reduced=mq.matches;budget=particleBudget(level,reduced);limit=budget.count;slow=0;elapsedCost=0;sync();};
  function destroy(){
    if(disposed)return;disposed=true;stopFrame();monitor.disconnect();resizeObserver?.disconnect();
    document.removeEventListener('visibilitychange',visibility);
    window.removeEventListener('pagehide',destroy);window.removeEventListener('resize',visibility);
    mq.removeEventListener?.('change',motion);
  }
  function start(){
    if(disposed)return;
    if(!started){
      started=true;
      monitor.observe(root,{attributes:true,attributeFilter:['class']});
      if(sheet)monitor.observe(sheet,{attributes:true,attributeFilter:['class'],childList:true});
      resizeObserver?.observe(host);
      document.addEventListener('visibilitychange',visibility);
      window.addEventListener('pagehide',destroy,{once:true});window.addEventListener('resize',visibility,{passive:true});
      mq.addEventListener?.('change',motion);
    }
    sync();
  }
  return {start,destroy,setMode(next){
    if(disposed||next===mode)return;mode=next;modeAge=0;
    if(reduced)modeAge=1.3;
    sync();
  }};
}
