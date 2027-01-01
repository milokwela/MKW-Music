// Checks stay on this device. Never include account IDs, audio links or a search key.
async function bounded(label, run, timeout) {
  const controller = new AbortController(), started = performance.now();
  let timer;
  try {
    const result = await Promise.race([
      run(controller.signal),
      new Promise((_,reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')); },timeout);
      })
    ]);
    return {label, ...result, ms:Math.round(performance.now()-started)};
  } catch {
    return {label, ok:false, ms:Math.round(performance.now()-started), status:null,
      message:controller.signal.aborted?'Время вышло':'Нет ответа'};
  } finally { clearTimeout(timer); controller.abort(); }
}
export function probeEndpoint(label,url,fetcher=fetch,timeout=4500,validate=null) {
  return bounded(label, async signal => {
    const res = await fetcher(url,{signal,cache:'no-store',credentials:'omit'});
    if (res.ok && validate) {
      const data = await res.json().catch(()=>null);
      if (!validate(data)) return {ok:false,status:res.status,message:'Неожиданный ответ'};
    }
    return {ok:res.ok, status:res.status};
  }, timeout);
}
export function checkConnectivity(worker,fetcher=fetch) {
  const base=String(worker||'').replace(/\/$/,'');
  return Promise.all([
    probeEndpoint('Сайт MKW','version.json?t='+Date.now(),fetcher,4500,d=>typeof d?.v==='string'&&d.v.length>0),
    probeEndpoint('Каталог iTunes','https://itunes.apple.com/lookup?id=0&country=RU',fetcher,4500,d=>Array.isArray(d?.results)),
    ...(base?[probeEndpoint('Сервер MKW',base+'/ping',fetcher,4500,d=>d?.ok===true)]:[])
  ]);
}
function verifyAudio(bytes, signal) {
  return new Promise(resolve => {
    const el = document.createElement('audio');
    const url = URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
    const done = ok => {
      el.onloadeddata = el.onerror = null;
      signal.removeEventListener('abort',failed);
      el.removeAttribute('src'); el.load();
      URL.revokeObjectURL(url);
      resolve(ok);
    };
    const failed = () => done(false);
    signal.addEventListener('abort',failed,{once:true});
    el.preload = 'auto';
    el.onloadeddata = () => done(el.readyState >= 2 && Math.abs(el.duration - 0.25) < .01);
    el.onerror = failed;
    el.src = url;
    el.load();
  });
}
// A quarter second of PCM silence. Test the host's media path without playing
// anything, interrupting the listener or touching a third-party music catalogue.
export function probeAudio(fetcher=fetch,decode=verifyAudio,timeout=5500) {
  return bounded('Тестовое аудио MKW', async signal => {
    const r = await fetcher('mkw-check.wav?t='+Date.now(),{
      cache:'no-store',credentials:'omit',signal,headers:{Range:'bytes=0-4043'}
    });
    if (!r.ok) return {ok:false,status:r.status};
    if (Number(r.headers?.get('content-length'))>4096) return {ok:false,message:'Неверный размер'};
    const data = new Uint8Array(await r.arrayBuffer());
    const signature = offset => String.fromCharCode(...data.slice(offset,offset+4));
    if (data.length!==4044 || signature(0)!=='RIFF' || signature(8)!=='WAVE' || signature(36)!=='data') {
      return {ok:false,message:'Вместо аудио пришли другие данные'};
    }
    if (signal.aborted || !await decode(data,signal)) return {ok:false,message:'Не удалось прочитать звук'};
    return {ok:true,status:r.status,range:r.status===206};
  },timeout);
}
