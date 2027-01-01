// Updates are presented non-modally and never forcibly restart during playback,
// keyboard entry, calls, or other interaction. Android loads the new web build
// when opened normally; the button is for those who want it now.
import { VERSION } from './changelog.js';
import { h, toast, isSheetOpen } from './ui.js';
import * as player from './player.js';
let banner=null,checking=false,reloading=false,dismissed='',lastPoll=0;
const busy=()=>document.documentElement.classList.contains('in-call')||isSheetOpen()||
  Boolean(document.activeElement?.closest?.('input,textarea,[contenteditable="true"]'));
export function newerVersion(next,current){
  if(!/^\d+(\.\d+){1,3}$/.test(next)||!/^\d+(\.\d+){1,3}$/.test(current))return false;
  const a=next.split('.').map(Number),b=current.split('.').map(Number);
  for(let i=0;i<Math.max(a.length,b.length);i++){if((a[i]||0)!==(b[i]||0))return (a[i]||0)>(b[i]||0);}
  return false;
}
async function latest(){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),4500);
  try{const r=await fetch('version.json?t='+Date.now(),{cache:'no-store',signal:ctl.signal});return r.ok?String((await r.json()).v||''):'';}catch{return '';}finally{clearTimeout(timer);}
}
async function reloadNow(v){
  if(reloading)return;
  if(busy()){toast('Закончите ввод или звонок, затем обновитесь.');return;}
  reloading=true;
  player.preserveForUpdate();
  try{window.dispatchEvent(new CustomEvent('mkw-before-update'));}catch{}
  try{sessionStorage.setItem('mkw_upd_tried',v);}catch{}
  // Waiting for an unavailable service worker must not hang the UI.
  try{await Promise.race([(async()=>{const reg=await navigator.serviceWorker?.getRegistration();await reg?.update();})(),new Promise(r=>setTimeout(r,1800))]);}catch{}
  location.reload();
}
function hide(){banner?.remove();banner=null;}
export function showUpdating(v,reason){
  if(!v||!newerVersion(v,VERSION)||dismissed===v||banner||busy()||player.st.loading)return;
  let tried='';try{tried=sessionStorage.getItem('mkw_upd_tried')||'';}catch{}
  if(tried===v)return;
  banner=h('aside',{class:'mkw-update-banner',role:'status'},
    h('div',{class:'mkw-update-copy'},h('b',{text:'Доступно обновление MKW'}),h('small',{text:'Музыка не прервётся без вашего выбора.'})),
    h('button',{class:'mkw-update-go',type:'button',text:'Обновить',onclick:()=>reloadNow(v)}),
    h('button',{class:'mkw-update-later',type:'button','aria-label':'Позже',text:'×',onclick:()=>{dismissed=v;hide();}}));
  document.body.appendChild(banner);
}
async function check(){
  if(checking||reloading||document.hidden||Date.now()-lastPoll<5000)return;
  checking=true;lastPoll=Date.now();
  try{const v=await latest();if(newerVersion(v,VERSION))showUpdating(v);else if(v===VERSION)hide();}finally{checking=false;}
}
export function startUpdateWatch(){
  setTimeout(check,15000);setInterval(check,60000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check();});
  window.addEventListener('online',check);
  const broken=msg=>/dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch dynamically/i.test(String(msg||''));
  window.addEventListener('error',e=>{if(broken(e.message))check();});
  window.addEventListener('unhandledrejection',e=>{if(broken(e.reason?.message||e.reason))check();});
}
