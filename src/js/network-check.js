// Independent connectivity checks: no account ID, play history, or audio URL.
export async function probeEndpoint(label,url,fetcher=fetch,timeout=4500){
  const controller=new AbortController(),started=performance.now();
  let timer;
  try{
    const response=await Promise.race([
      fetcher(url,{signal:controller.signal,cache:'no-store',credentials:'omit'}),
      new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('timeout'));},timeout);})
    ]);
    const ms=Math.round(performance.now()-started);
    return {label,ok:response.ok,ms,status:response.status};
  }catch{return {label,ok:false,ms:Math.round(performance.now()-started),status:null};}
  finally{clearTimeout(timer);}
}
export function checkConnectivity(worker,fetcher=fetch){
  const base=String(worker||'').replace(/\/$/,'');
  return Promise.all([
    probeEndpoint('Сайт MKW','version.json?t='+Date.now(),fetcher),
    probeEndpoint('Каталог iTunes','https://itunes.apple.com/lookup?id=0&country=RU',fetcher),
    ...(base?[probeEndpoint('Сервер MKW',base+'/ping',fetcher)]:[])
  ]);
}
