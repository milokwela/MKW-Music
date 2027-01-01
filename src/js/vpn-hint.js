// A small, local UI hint. No push notification, user list or stored location.
import {countryCode,invalidateCountryCode} from './geo.js';
import {networkInfo} from './android-network.js';
import {networkSignature,showVpnHint,vpnIsActive} from './region-hint-core.js';
import {$,h} from './ui.js';
import {mi} from './icons2.js';

let initialized=false,timer=0,serial=0,signature='',nativeNet=null,hiddenByUser=false;
const connection=()=>navigator.connection||navigator.mozConnection||navigator.webkitConnection||{};
const net=()=>nativeNet||networkInfo();
const visible=()=>!document.hidden&&!$('#app')?.hidden;
function hide(){const box=$('#region-vpn-hint');if(box)box.hidden=true;}
function update(force=false,delay=1500){
  const n=net(),sig=networkSignature(n,connection()),changed=signature!==''&&sig!==signature;
  if(signature!==sig){signature=sig;hiddenByUser=false;hide();}
  clearTimeout(timer);
  if(force||changed)invalidateCountryCode();
  const token=++serial;
  if(!visible()||navigator.onLine===false||vpnIsActive(n)||hiddenByUser){hide();return;}
  timer=setTimeout(async()=>{
    // Profile and this hint share the same short-lived lookup via geo.js.
    const code=await countryCode();
    if(token!==serial||!visible()||networkSignature(net(),connection())!==sig||hiddenByUser)return;
    const box=$('#region-vpn-hint');
    if(box)box.hidden=!showVpnHint(code,net());
  },delay);
}
export function initVpnHint(){
  const box=$('#region-vpn-hint');if(!box)return;
  if(!initialized){
    initialized=true;
    const text=h('span',{class:'vpn-hint-copy'},h('b',{text:'Подключение из России'}),h('small',{text:'Если треки не запускаются, включите VPN.'}));
    box.replaceChildren(h('span',{class:'vpn-hint-ico','aria-hidden':'true'},mi('globe')),text,
      h('button',{class:'vpn-hint-dismiss',type:'button','aria-label':'Скрыть подсказку',onclick:()=>{hiddenByUser=true;++serial;clearTimeout(timer);hide();}},mi('close')));
    window.addEventListener('mkw-network',e=>{nativeNet=e.detail||networkInfo();const sig=networkSignature(net(),connection());if(sig!==signature)update(true,700);});
    connection().addEventListener?.('change',()=>{if(networkSignature(net(),connection())!==signature)update(true,900);});
    window.addEventListener('online',()=>update(true,1000));
    window.addEventListener('offline',()=>{++serial;clearTimeout(timer);hide();});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)update(false,900);});
    // A VPN can change the route without an observable browser network event.
    // Reuse cached country (5 minutes) and only refresh while the home screen is open.
    setInterval(()=>{if(visible()&&!$('#view-search')?.hidden&&!hiddenByUser)update(false,0);},120000);
  }
  update(false,2500);
}
