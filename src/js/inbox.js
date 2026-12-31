// «Сообщения» — только для создателя MKW (Настройки → внизу). Три вкладки:
//   Ошибки — что прислали слушатели (текст, скриншоты, видео, телефон и версия);
//   Оценки — оценки оптимизации 0–10, среднее и разброс;
//   Статистика — анонимные данные о работе MKW на разных телефонах за 7 дней (telemetry.js).
import { aggregatePerf, deviceFindings, classifyError } from './perf-insights.js';
import { activityDay } from './activity-period.js';
import { parseTicket } from './lyrics-match.js';
import { editCorrection,saveDraft,readDraft,correction } from './lyrics-review.js';
import { db, auth } from './firebase.js';
import { doc, getDoc, getDocs, collection, query, where, orderBy, limit, getCountFromServer, writeBatch } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { h, toast, openSheet, closeSheet } from './ui.js';
import { mi } from './icons2.js';
import { openImage } from './viewer.js';
import { OWNER_UID } from './auth.js';
import { RATE_TEXT, RATE_VER } from './feedback.js';

export const isOwnerMe = () => Boolean(auth.currentUser && auth.currentUser.uid === OWNER_UID);
const modernSample=version=>{
 const [a,b,c]=String(version||'').split('.').map(Number);
 return a>0||a===0&&(b>57||b===57&&c>=4);
};
const Q_NAMES = ['Экономия', 'Лёгкий', 'Сбаланс.', 'Максимум'];
const TIERS = ['слабый', 'средний', 'мощный'];

export async function unreadCount() {
  if (!isOwnerMe()) return 0;
  try { return (await getCountFromServer(query(collection(db, 'reports'), where('read', '==', false)))).data().count; } catch { return 0; }
}

const when = (t) => {
  const d = new Date(t || 0), now = new Date();
  const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `сегодня ${hm}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `вчера ${hm}`;
  return `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} ${hm}`;
};
const envLine = (e = {}) => [
  e.model || e.brand || '', e.os ? `Android ${e.os}` : '', e.app ? `приложение ${e.app}` : `сайт ${e.site || ''}`,
  e.ram ? `${Math.round(e.ram / 102.4) / 10} ГБ` : '', e.hz ? `${e.hz} Гц` : '', e.wv ? `WebView ${e.wv}` : '',
  e.q >= 0 ? `графика: ${Q_NAMES[e.q] || e.q}${e.qm === 'auto' ? ' (авто)' : ''}` : '',
].filter(Boolean).join(' · ');

async function loadAtt(rid, a) {
  const ids = Array.from({ length: a.parts }, (_, j) => `${a.i}-${String(j).padStart(3, '0')}`);
  const snaps = await Promise.all(ids.map((id) => getDoc(doc(db, 'reports', rid, 'parts', id))));
  if (snaps.some((s) => !s.exists())) throw new Error('missing');
  return snaps.map((s) => s.data().d).join('');
}

function playVideo(dataUrl) {
  let blobUrl = dataUrl;
  try {
    const [head, b64] = dataUrl.split(',');
    const bin = atob(b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    blobUrl = URL.createObjectURL(new Blob([u8], { type: (/data:([^;]+)/.exec(head) || [])[1] || 'video/mp4' }));
  } catch { /* играем как есть */ }
  const v = h('video', { src: blobUrl, controls: '', playsinline: '', autoplay: '' });
  const step = window.__mkwStep;
  const close = (fromBack) => { box.remove(); if (blobUrl.startsWith('blob:')) URL.revokeObjectURL(blobUrl); if (step && fromBack !== true) step.close('report-video'); };
  const box = h('div', { class: 'rv-video', role: 'dialog' }, v,
    h('button', { type: 'button', class: 'iv2-btn rv-x', 'aria-label': 'Закрыть', onclick: () => close() }, mi('close')));
  if (step) step.open('report-video', () => close(true));
  document.body.appendChild(box);
}

function attTile(rid, a) {
  const tile = h('button', { type: 'button', class: `rp-att ${a.type}` },
    a.thumb ? h('img', { src: a.thumb, alt: '' }) : h('span', { class: 'fb-ph' }, mi(a.type === 'video' ? 'play' : 'image')),
    a.type === 'video' ? h('span', { class: 'fb-dur' }, mi('play'), a.dur ? ` ${Math.floor(a.dur / 60)}:${String(a.dur % 60).padStart(2, '0')}` : '') : null,
    h('small', { class: 'rp-size', text: a.size < 1048576 ? `${Math.max(1, Math.round(a.size / 1024))} КБ` : `${(a.size / 1048576).toFixed(1)} МБ` }));
  let cache = null;
  tile.addEventListener('click', async () => {
    if (tile.classList.contains('busy')) return;
    tile.classList.add('busy');
    try {
      cache = cache || await loadAtt(rid, a);
      if (a.type === 'video') playVideo(cache); else openImage(cache, 'Вложение');
    } catch { toast('Вложение не загрузилось (возможно, отправка прервалась)'); }
    tile.classList.remove('busy');
  });
  return tile;
}

async function removeReport(r) {
  const b = writeBatch(db);
  for (const a of r.att || []) for (let j = 0; j < a.parts; j++) b.delete(doc(db, 'reports', r.id, 'parts', `${a.i}-${String(j).padStart(3, '0')}`));
  b.delete(doc(db, 'reports', r.id));
  await b.commit();
}

// итог «Проверки устройства»: этапы с нагревом, температурой процессора, частотами, кадрами и фризами
function diagTable(d) {
  const st = (d && d.stat) || [], dv = (d && d.device) || {};
  const c = (v, suf = '') => (v === null || v === undefined ? '—' : `${v}${suf}`);
  return h('div', { class: 'dg-box' },
    h('div', { class: 'dg-table wide' },
      h('div', { class: 'dg-tr head' }, ...['Этап', 'Бат. °C', '°/мин', 'Проц. °C', 'Частота', 'Сила', 'Кадр/с', 'Фризы'].map((t) => h('span', { text: t }))),
      ...st.map((x) => h('div', { class: 'dg-tr' },
        h('span', { text: x.name }), h('span', { text: x.batt0 ? `${x.batt0}→${x.batt1}` : '—' }), h('span', { class: x.battRise >= 1 ? 'bad' : '', text: c(x.battRise) }),
        h('span', { text: x.cpuMax ? `${x.cpuT}/${x.cpuMax}` : '—' }), h('span', { text: x.freq >= 0 ? `${x.freq}%${x.cap > 0 && x.cap < 100 ? ` (≤${x.cap}%)` : ''}` : '—' }),
        h('span', { class: x.power && x.power < 70 ? 'bad' : '', text: c(x.power, '%') }), h('span', { class: x.fps && x.fps < 40 ? 'bad' : '', text: c(x.fps) }),
        h('span', { class: x.freezes ? 'bad' : '', text: x.freezes ? `${x.freezes} (${x.maxGap} мс)` : '0' })))),
    h('div', { class: 'rp-env', text: [dv.maker, dv.model, dv.emui, dv.harmony ? `HarmonyOS ${dv.harmony}` : '', dv.sdk ? `SDK ${dv.sdk}` : '', dv.gms === false ? 'без сервисов Google' : '', dv.wv, dv.charging ? 'ЗАРЯЖАЛСЯ' : '', dv.full === false ? 'остановлена раньше' : ''].filter(Boolean).join(' · ') }));
}

function reportCard(r, onGone, onStatus) {
  const card = h('div', { class: `rp-card${r.read ? '' : ' new'}` },
    h('div', { class: 'rp-head' },
      h('button', { type: 'button', class: 'rp-nick', text: r.nick || 'слушатель', onclick: async () => { try { const m = await import('./userpage.js'); closeSheet(); m.openUserPage(r.uid); } catch { /* ignore */ } } }),
      r.kind === 'rate' ? h('span', { class: 'rp-score', style: `--k:${(r.score || 0) / 10}`, text: `${r.score}/10` }) : null,
      h('span', { class: 'rp-time', text: when(r.at) })),
    r.kind === 'rate' ? h('div', { class: 'rp-rate-t', text: RATE_TEXT[r.score] || '' }) : null,
    r.text ? h('p', { class: 'rp-text', text: r.text }) : null,
    r.env && r.env.diag ? h('details',{class:'st-device'},h('summary',{text:'Подробные замеры устройства'}),diagTable(r.env.diag)) : null,
    r.up ? h('p', { class: 'rp-warn', text: 'Вложения не догрузились — человек мог закрыть приложение во время отправки' }) : null,
    (r.att || []).length ? h('div', { class: 'rp-atts' }, ...(r.att || []).map((a) => attTile(r.id, a))) : null,
    h('div', { class: 'rp-env', text: envLine(r.env) }),
    r.kind==='bug'?h('div',{class:'rp-workflow'},
      h('b',{class:'review-state',text:r.decision||'Новая'}),
      ...['В работе','Исправлено','Повторить проверку'].map(label=>h('button',{type:'button',class:'btn tonal small',text:label,disabled:r.decision===label,onclick:async e=>{e.currentTarget.disabled=true;try{await onStatus(r,label);}catch{toast('Не удалось сохранить статус');e.currentTarget.disabled=false;}}})),
      r.decision&&r.decision!=='Новая'?h('button',{type:'button',class:'btn text small',text:'Открыть снова',onclick:()=>onStatus(r,'Новая').catch(()=>toast('Не удалось сохранить статус'))}):null):null,
    h('div', { class: 'rp-acts' },
      h('button', { type: 'button', class: 'btn tonal small', onclick: async (e) => {
        const btn = e.currentTarget;
        if (btn.dataset.sure !== '1') { btn.dataset.sure = '1'; btn.textContent = 'Точно удалить?'; setTimeout(() => { btn.dataset.sure = ''; btn.textContent = 'Удалить'; }, 3000); return; }
        btn.disabled = true;
        try { await removeReport(r); card.remove(); onGone(r); } catch { toast('Не получилось удалить'); btn.disabled = false; }
      } }, 'Удалить')));
  return card;
}

// ---------- статистика ----------

function statsView(rows) {
  if (!rows.length) return h('p', { class: 'profile-note', text: 'Пока нет данных. Статистика приходит раз в день с каждого телефона, где включена «Анонимная статистика».' });
  const ids = new Set(rows.map((r) => r.id.split('_')[1]));
  const sum = (f) => rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);
  const pr = sum((r) => r.pr), bad = sum((r) => r.bad);
  const hot = rows.filter((r) => r.th >= 2).length;
  const err = sum((r) => r.err);
  const bootRows = rows.filter((r) => r.boot > 0);
  const kpi = (v, t) => h('div', { class: 'st-kpi' }, h('b', { text: v }), h('small', { text: t }));
  const models = aggregatePerf(rows);
  const qAll = [0, 0, 0, 0]; for (const r of rows) if (r.q >= 0 && r.q <= 3) qAll[r.q] += 1;
  const errs = new Map(); for (const r of rows) for (const m of r.errs || []) errs.set(m, (errs.get(m) || 0) + 1);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  return h('div', { class: 'st-box' },
    h('div', { class: 'st-kpis' },
      kpi(String(ids.size), 'устройств за выбранный период'),
      kpi(pct(bad, pr), 'замеров с рывками'),
      kpi(pct(hot, rows.length), 'устройство-дней с нагревом'),
      kpi(bootRows.length ? `${(bootRows.reduce((s, r) => s + r.boot, 0) / bootRows.length / 1000).toFixed(1)} с` : '—', 'запуск в среднем')),
    h('div', { class: 'st-h', text: 'Уровень графики · устройство-дни' }),
    h('div', { class: 'st-bars' }, ...qAll.map((n, i) => h('div', { class: 'st-bar' }, h('span', { text: Q_NAMES[i] }), h('i', { style: `--w:${rows.length ? n / rows.length : 0}` }), h('b', { text: String(n) })))),
    h('div',{class:'st-h',text:'Что требует внимания'}),
    h('div',{class:'st-kpis'},
      kpi(String(models.filter(m=>m.pr>=5&&m.bad/m.pr>.3).length),'моделей с частыми рывками'),
      kpi(String(sum(r=>r.lt)),'длинных задач > 200 мс'),
      kpi(String(sum(r=>r.st)),'снижений графики'),
      kpi(pct(rows.filter(r=>r.pr>0).length,rows.length),'дней с замерами кадров')),
    h('div',{class:'st-h',text:'Устройства · нажмите для диагностики'}),
    ...models.map(m=>h('details',{class:'st-device'},
      h('summary',{},
        h('div',{class:'st-device-title'},h('b',{text:m.k}),h('small',{text:`${m.ids.size} устр. · ${m.n} дней с данными · ${m.pr} замеров` })),
        h('span',{class:m.pr>=5&&m.bad/m.pr>.3?'bad':'',text:pct(m.bad,m.pr)})),
      h('div',{class:'st-kpis'},
        kpi(m.medN?(m.med/m.medN).toFixed(1)+' мс':'—','шаг кадра'),
        kpi(m.bootN?(m.boot/m.bootN/1000).toFixed(1)+' с':'—','запуск'),
        kpi(m.hot+' / '+m.n,'дней с нагревом'),
        kpi(m.ram?(m.ram/1024).toFixed(1)+' ГБ':'—',m.hz?m.hz+' Гц · WV '+(m.wv||'—'):'Оперативная память')),
      ...deviceFindings(m).map(t=>h('p',{class:'profile-note',text:t})),
      !deviceFindings(m).length?h('p',{class:'profile-note',text:'По имеющимся замерам серьёзных признаков нет.'}):null)),
    h('div', { class: 'st-h', text: `Ошибки JavaScript · ${err} событий` }),
    errs.size ? h('div',{class:'st-errors'},...[...errs.entries()].sort((a,b)=>b[1]-a[1]).map(([m,n])=>h('div',{class:'st-device'},h('b',{text:classifyError(m)}),h('small',{text:n+' устройство-дней с этой ошибкой'}),h('p',{class:'rp-text',text:m})))) : h('p',{class:'profile-note',text:'Нет зарегистрированных сообщений'}),
    h('p',{class:'profile-note',text:'Рывки — доля проблемных окон прокрутки. Шаг кадра измеряется по requestAnimationFrame; это оценка отзывчивости WebView. Нагрев — состояние Android, причина может быть вне MKW. Старые и новые замеры могут отличаться методикой. Данные анонимные.'}));

}

function rateSummary(list) {
  const rated = list.filter((r) => r.kind === 'rate' && Number.isInteger(r.score)&&r.score>=0&&r.score<=10);
  if (!rated.length) return h('p', { class: 'profile-note', text: `Оценок оптимизации ${RATE_VER} пока нет.` });
  const avg = rated.reduce((s, r) => s + r.score, 0) / rated.length;
  const dist = Array(11).fill(0); rated.forEach((r) => { dist[r.score] += 1; });
  const max = Math.max(...dist);
  return h('div', { class: 'rt-sum' },
    h('small',{text:'Все версии · оценок 8–10: '+Math.round(rated.filter(r=>r.score>=8).length*100/rated.length)+'%'}),h('div', { class: 'rt-avg' }, h('b', { text: avg.toFixed(1) }), h('span', { text: `из 10 · ${rated.length} ${rated.length % 10 === 1 && rated.length % 100 !== 11 ? 'оценка' : rated.length % 10 >= 2 && rated.length % 10 <= 4 && (rated.length % 100 < 12 || rated.length % 100 > 14) ? 'оценки' : 'оценок'}` })),
    h('div', { class: 'rt-dist' }, ...dist.map((n, i) => h('div', { class: 'rt-col', title: RATE_TEXT[i] }, h('i', { style: `--h:${max ? n / max : 0};--k:${i / 10}` }), h('small', { text: i+' ('+n+')' })))));
}

// ---------- окно ----------

function reviewCard(r, refresh){
  const t=r.ticket;
  const card=h('section',{class:'rp-card lyric-review'});
  const status=h('b',{class:'review-state',text:r.decision||'Новая'});
  const controls=h('div',{class:'review-actions'});
  const action=(label,fn)=>h('button',{type:'button',class:'btn tonal small',text:label,onclick:async e=>{
    const b=e.currentTarget;b.disabled=true;
    try{await fn();}catch(err){toast('Не удалось сохранить. Проверьте подключение и права.');}finally{b.disabled=false;}
  }});
  async function mark(decision){
    const b=writeBatch(db);
    b.set(doc(db,'users',OWNER_UID,'lyricReviews',r.id),{decision,at:Date.now()});
    b.update(doc(db,'reports',r.id),{read:decision!=='Новая'});
    await b.commit();r.decision=decision;r.read=decision!=='Новая';refresh();window.dispatchEvent(new Event('mkw-inbox'));
  }
  const editor=h('div',{class:'review-form',hidden:true});
  async function edit(){
    if(!editor.hidden){editor.hidden=true;return;}
    const f=await readDraft(t.id)||await correction(t.id)||t;
    const field=(label,v,type='text')=>h('label',{},label,h('input',{type,class:'sheet-input',value:String(v),maxlength:'200',step:'any'}));
    const title=field('Название оригинала',f.title),artist=field('Исполнитель',f.artist),
      base=field('Длина оригинала в секундах · 0 без пересчёта',f.base??0,'number'),
      shift=field('Сдвиг в секундах · плюс означает позже',f.shift??0,'number');
    const note=h('small',{'aria-live':'polite'});
    const value=el=>el.querySelector('input').value.trim();
    const fields=()=>({title:value(title),artist:value(artist),base:Number(value(base)),shift:Number(value(shift))});
    const save=async publish=>{
      const v=fields();
      if(!v.title||!v.artist||!Number.isFinite(v.base)||!Number.isFinite(v.shift)||v.base<0||v.base>7200||Math.abs(v.shift)>60){note.textContent='Проверьте поля. Допустимый сдвиг до 60 с.';return;}
      await saveDraft(t.id,v);
      window.dispatchEvent(new Event('mkw-lyric-fix'));
      if(!publish){note.textContent='Черновик сохранён. Откройте трек под аккаунтом разработчика для проверки.';return;}
      try{await editCorrection(t.id,v);}catch{note.textContent='Черновик сохранён. Публикация недоступна. Проверьте правила lyricFixes и подключение.';return;}
      await mark('Исправлено');
    };
    editor.hidden=false;
    editor.replaceChildren(title,artist,base,shift,note,action('Проверить у себя',()=>save(false)),action('Опубликовать для всех',()=>save(true)),action('Сбросить черновик',async()=>{await saveDraft(t.id,null);window.dispatchEvent(new Event('mkw-lyric-fix'));editor.hidden=true;}),action('Отменить публикацию',async()=>{await editCorrection(t.id,null);await saveDraft(t.id,null);window.dispatchEvent(new Event('mkw-lyric-fix'));await mark('Новая');}));
  }
  controls.append(action('Исправить',edit),action('Текст верный',()=>mark('Текст верный')),action('В работу',()=>mark('В работе')),action('Отменить заявку',()=>mark('Отменена')));
  if(r.decision&&r.decision!=='Новая')controls.append(action('Открыть заново',()=>mark('Новая')));
  card.append(h('div',{class:'rp-head'},status,h('small',{text:when(r.at)})),h('strong',{text:t.title}),h('small',{text:t.artist+' · '+(r.nick||'слушатель')}),h('details',{},h('summary',{text:'Данные заявки'}),h('p',{class:'rp-text',text:r.text})),controls,editor);
  return card;
}
export async function openInbox(initial='bug') {

  if (!isOwnerMe()) return;
  let tab = typeof initial==='string'?initial:'bug';let archive=false, bugFilter='open', statPeriod=7, statPlatform='android', freshOnly=false;
  let list = [];
  let stats = null,statsJob=null;
  const body = h('div', { class: 'ib-body' }, h('p', { class: 'profile-note', text: 'Загрузка…' }));
  const tabs = h('div', { class: 'ib-tabs' });
  const paintTabs = () => {
    const nb = list.filter((r) => r.kind === 'bug' && !r.read).length, nr = list.filter((r) => r.kind === 'rate' && !r.read).length;
    const t = (id, name, n) => h('button', { type: 'button', class: `chip${tab === id ? ' active' : ''}`, onclick: () => { tab = id; paint(); } }, name, n ? h('span', { class: 'ib-n', text: String(n) }) : null);
    tabs.replaceChildren(t('lyrics','Тексты',list.filter(r=>r.ticket&&!r.read).length),t('bug', 'Ошибки', nb), t('rate', 'Оценки', nr), t('stats', 'Статистика', 0));
  };
  const gone = (r) => { list = list.filter((x) => x.id !== r.id); paintTabs(); window.dispatchEvent(new Event('mkw-inbox')); };
  const paint = async () => {
    paintTabs();
    if(tab==='lyrics'){
      const done=r=>['Текст верный','Отменена','Исправлено'].includes(r.decision);
      const rows=list.filter(r=>r.ticket&&done(r)===archive);
      body.replaceChildren(h('button',{class:'chip',text:archive?'← К открытым заявкам':'Архив · '+list.filter(r=>r.ticket&&done(r)).length,onclick:()=>{archive=!archive;paint();}}),
        ...(rows.length?rows.map(r=>reviewCard(r,paint)):[h('p',{class:'profile-note',text:archive?'Архив пуст':'Нет открытых заявок'})]));
      return;
    }
    if (tab === 'stats') {
      if(!stats){
        body.replaceChildren(h('p',{class:'profile-note',text:'Считаю…'}));
        try{
          statsJob ||= getDocs(query(collection(db,'perf'),where('day','>=',activityDay(Date.now()-6*86400000)),limit(2000)));
          stats=(await statsJob).docs.map(s=>({id:s.id,...s.data()}));
        }catch(e){statsJob=null;if(tab==='stats')body.replaceChildren(h('p',{class:'profile-note',text:'Не удалось загрузить замеры: '+(e.code||'ошибка') }),h('button',{class:'btn tonal',text:'Повторить',onclick:paint}));return;}
      }
      if(tab==='stats'){
        const chip=(text,on,fn)=>h('button',{class:'chip'+(on?' active':''),text,onclick:fn});
        const rows=stats.filter(r=>r.day>=activityDay(Date.now()-(statPeriod-1)*86400000)&&(statPlatform==='all'||(statPlatform==='android'?Boolean(r.v):!r.v))&&(!freshOnly||modernSample(r.s)));
        body.replaceChildren(h('div',{class:'st-filter'},
          chip('Сегодня',statPeriod===1,()=>{statPeriod=1;paint();}),chip('7 дней',statPeriod===7,()=>{statPeriod=7;paint();}),
          chip('Android',statPlatform==='android',()=>{statPlatform='android', freshOnly=false;paint();}),chip('Сайт',statPlatform==='site',()=>{statPlatform='site';paint();}),chip('Все',statPlatform==='all',()=>{statPlatform='all';paint();}),
          chip('Новые замеры',freshOnly,()=>{freshOnly=!freshOnly;paint();}),chip('↻',false,()=>{stats=statsJob=null;paint();})),statsView(rows));
      }
      return;
    }
    const all=list.filter(r=>r.kind===tab);
    const items=tab==='bug'?all.filter(r=>bugFilter==='all'||(bugFilter==='diag'?!!r.env?.diag:bugFilter==='archive'?r.decision==='Исправлено':r.decision!=='Исправлено'&&!r.env?.diag)):all;
    async function onStatus(r,label){
      const b=writeBatch(db);
      b.set(doc(db,'users',OWNER_UID,'bugReviews',r.id),{decision:label,at:Date.now()});
      b.update(doc(db,'reports',r.id),{read:label!=='Новая'});
      await b.commit();r.decision=label;r.read=label!=='Новая';paint();window.dispatchEvent(new Event('mkw-inbox'));
    }
    body.replaceChildren(...[
      tab === 'rate' ? rateSummary(list) : h('div',{class:'st-filter'},...([['open','Ошибки'],['diag','Проверки устройств'],['archive','Исправлено'],['all','Все']].map(([id,t])=>h('button',{class:'chip'+(bugFilter===id?' active':''),text:t,onclick:()=>{bugFilter=id;paint();}})))),
      ...(items.length ? items.map((r) => reportCard(r, gone,onStatus)) : [h('p', { class: 'profile-note', text: tab === 'bug' ? 'Сообщений об ошибках пока нет.' : 'Оценок пока нет.' })])].filter(Boolean));
    // открыли вкладку — всё в ней прочитано
    const unread = items.filter((r) => !r.read);
    if (unread.length) {
      const b = writeBatch(db); unread.forEach((r) => b.update(doc(db, 'reports', r.id), { read: true }));
      b.commit().then(() => { unread.forEach((r) => { r.read = true; }); paintTabs(); window.dispatchEvent(new Event('mkw-inbox')); }).catch(() => {});
    }
  };
  openSheet('Центр разработчика', h('div', { class: 'ib-box frost-admin' }, tabs, body));
  try {
    list = (await getDocs(query(collection(db, 'reports'), orderBy('at', 'desc'), limit(400)))).docs.map((s) => ({ id: s.id, ...s.data() }));
  } catch (e) {
    body.replaceChildren(h('p', { class: 'profile-note', text: `Не загрузилось: ${(e && e.code) || 'ошибка'}. Опубликуйте новые правила Firestore (я присылал текстом).` }));
    return;
  }
  const decisions=new Map();
  try{const d=await getDocs(collection(db,'users',OWNER_UID,'lyricReviews'));d.forEach(x=>decisions.set(x.id,x.data().decision));}catch{toast('Статусы заявок недоступны');}
  for(const r of list){if(r.kind==='bug'&&(r.ticket=parseTicket(r.text||''))){r.kind='lyrics';r.decision=decisions.get(r.id)||'Новая';}}
  try{const d=await getDocs(collection(db,'users',OWNER_UID,'bugReviews'));const m=new Map(d.docs.map(x=>[x.id,x.data().decision]));for(const r of list)if(r.kind==='bug')r.decision=m.get(r.id)||'Новая';}catch{toast('Статусы ошибок недоступны');}
  paint();
}

/** Пришли по уведомлению «новое сообщение» (#reports) — открыть «Сообщения». */
export function initInbox() {
  const go = () => {
    if (location.hash !== '#reports') return;
    const t = setInterval(() => {
      if (!auth.currentUser) return;
      clearInterval(t);
      try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ }
      if (isOwnerMe()) openInbox();
    }, 500);
    setTimeout(() => clearInterval(t), 20000);
  };
  window.addEventListener('hashchange', go);
  go();
}


