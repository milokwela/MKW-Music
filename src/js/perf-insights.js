// Device-day measurements are anonymous; missing or sparse samples are clearly marked.
export function aggregatePerf(rows){
  const by=new Map();
  for(const r of rows){
    const d=r.dev||{},k=d.model||d.brand||'Неизвестное устройство';
    const m=by.get(k)||{k,ids:new Set(),pr:0,bad:0,med:0,medN:0,hot:0,n:0,boot:0,bootN:0,ram:d.ram,hz:d.hz,tier:d.tier,wv:d.wv,lt:0,ltms:0,err:0,fg:0};
    const pr=Math.max(0,Number(r.pr)||0);
    m.ids.add(String(r.id).split('_').slice(1).join('_'));m.n++;m.pr+=pr;m.bad+=Math.min(pr,Math.max(0,Number(r.bad)||0));m.fg+=Number(r.fg)||0;
    if(pr&&r.med>0){m.med+=r.med*pr;m.medN+=pr;}
    if(r.th>=2)m.hot++;
    if(r.boot>0){m.boot+=r.boot;m.bootN++;}
    m.lt+=Number(r.lt)||0;m.ltms+=Number(r.ltms)||0;m.err+=Number(r.err)||0;
    by.set(k,m);
  }
  return [...by.values()].sort((a,b)=>Number(b.pr>=5)-Number(a.pr>=5)||(b.pr?b.bad/b.pr:0)-(a.pr?a.bad/a.pr:0)||b.pr-a.pr);
}
export function deviceFindings(m){
  const list=[];
  if(m.pr<5)list.push('Мало замеров плавности. Нужен повторный тест прокрутки.');
  else if(m.bad/m.pr>.3)list.push('Высокая доля рывков. Проверить отрисовку списков и слои интерфейса.');
  if(m.medN&&m.med/m.medN>24)list.push('Кадры занимают более 24 мс. Проверить нагрузку WebView.');
  if(m.bootN&&m.boot/m.bootN>3000)list.push('Медленный запуск. Проверить загрузку оболочки и вход.');
  if(m.hot)list.push('Есть дни с нагревом. Сопоставить с тестом устройства и графикой.');
  if(m.lt)list.push('Длинные задачи главного потока: '+m.lt+' · '+Math.round(m.ltms/1000)+' с суммарно.');
  if(m.err)list.push('Ошибки JavaScript: '+m.err+' событий.');
  return list;
}
export function classifyError(message){
  const s=String(message);
  if(/FIRESTORE|INTERNAL ASSERTION/i.test(s))return 'Firebase · проверить SDK и кэш';
  if(/SyntaxError|unexpected token/i.test(s))return 'JavaScript · проверить сборку и кэш';
  if(/classList|Cannot read properties of null/i.test(s))return 'Интерфейс · отсутствующий элемент';
  return 'JavaScript · нужна диагностика';
}
