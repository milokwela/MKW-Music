// Новогоднее приветствие, опрос источника знакомства и закрытая панель посещений.
// Список посещений и ответы доступны только владельцу проекта.
import { activityDay as dayKey, periodKeys, periodTotals, mergeActivity, addInterval } from './activity-period.js';
import { seenOnline,realSeen } from './clock.js';
import { db, auth } from './firebase.js';
import {
  doc, getDoc, setDoc, runTransaction, collection, getDocs, query, where, orderBy, limit
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { h, openSheet, closeSheet, toast, isSheetOpen } from './ui.js';

const OWNER_UID = 'IqBq9kGF1oZG4Iz0m6LU1nSyx5H2';
const DAY = 86400000;
const running = new Set();
const LABELS = {
  tiktok: 'TikTok',
  friend: 'От друга',
  developer: 'От разработчика',
  other: 'Другое',
};

const currentUid = () => auth.currentUser && auth.currentUser.uid || '';
const dateKeyOffset = (offset) => dayKey(Date.now() - offset * DAY);
const dateLabel = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('ru-RU', {
  weekday: 'long', day: 'numeric', month: 'long',
});
const timeLabel = (time) => Number(time)
  ? new Date(Number(time)).toLocaleTimeString('ru-RU', { timeZone:'Asia/Krasnoyarsk', hour: '2-digit', minute: '2-digit' })
  : 'время неизвестно';

let session=null;
const visitAt=v=>Number(v?.at??v)||0;
function tickVisit(){
  const s=session;if(!s||s.uid!==currentUid())return;
  const now=Date.now(),delta=Math.min(30,Math.max(0,(now-s.last)/1000));
  if(s.visible){
    addInterval(s.pending,'active',delta,now);
    (s.pending[dayKey(now)] ||= {}).at=now;
    s.seen=now;
  }
  s.last=now;s.visible=!document.hidden&&window.__mkwFg!==false;
  if(Object.keys(s.pending).length&&now-(s.attempt||0)>180000)flushVisit(s);
}
export function recordActivityListening(uid,sec,at=Date.now()){
  if(session?.uid!==uid||uid!==currentUid())return;
  addInterval(session.pending,'listened',sec,at);
}
export function recordActivityPlay(uid,at=Date.now()){
  if(session?.uid!==uid||uid!==currentUid())return;
  const d=session.pending[dayKey(at)] ||= {};d.plays=(d.plays||0)+1;
}
async function flushVisit(s,force=false){
  if(!s||s.busy||s.uid!==currentUid()||!Object.keys(s.pending).length)return;
  if(!force&&Date.now()-(s.attempt||0)<180000)return;
  s.busy=true;s.attempt=Date.now();
  const now=Date.now(),snapshot=s.pending,seen=s.seen;
  s.pending={};
  try{
    await runTransaction(db,async tx=>{
      const ref=doc(db,'activity',s.uid),old=(await tx.get(ref)).data()||{};
      if(s.uid!==currentUid())throw new Error('account changed');
      const days=mergeActivity(old.days,snapshot,periodKeys(7,now));
      tx.set(ref,{uid:s.uid,nick:s.nick,lastSeen:Math.max(Number(old.lastSeen)||0,seen),days,updatedAt:now});
    });
  }catch(e){
    // Keep pending counters if the network is unavailable; never add another account's data.
    for(const [k,d] of Object.entries(snapshot)){
      const v=s.pending[k] ||= {};
      v.at=Math.max(v.at||0,d.at||0);
      for(const f of ['active','listened','plays'])v[f]=(v[f]||0)+(d[f]||0);
    }
    console.warn('visit',e);
  }finally{s.busy=false;}
}
export function stopVisit(){session=null;}
export async function recordVisit(user){
  if(!currentUid()||user?.uid!==currentUid()||session?.uid===user.uid)return;
  const now=Date.now();
  session={uid:user.uid,nick:String(user.nick||'слушатель').slice(0,32),pending:{[dayKey(now)]:{at:now}},seen:now,last:now,visible:!document.hidden&&window.__mkwFg!==false};
  return flushVisit(session,true);
}
setInterval(tickVisit,15000);
function onVisibility(){tickVisit();if(session&&!session.visible)flushVisit(session,true);}
document.addEventListener('visibilitychange',onVisibility);
window.addEventListener('mkw-fg',onVisibility);
window.addEventListener('pagehide',()=>{tickVisit();flushVisit(session,true);});
const durationLabel=n=>n>=3600?Math.floor(n/3600)+' ч '+Math.floor(n%3600/60)+' мин':n>=60?Math.floor(n/60)+' мин':Math.floor(n)+' с';
function surveySheet(user) {
  let selected = '';
  const detail = h('textarea', {
    class: 'mo-detail',
    rows: '3',
    maxlength: '180',
    placeholder: 'Напишите, где именно увидели MKW Music…',
    hidden: true,
  });
  const save = h('button', {
    class: 'btn',
    type: 'button',
    onclick: async () => {
      if (!selected) { toast('Сначала выберите вариант'); return; }
      const extra = detail.value.trim().slice(0, 180);
      if (selected === 'other' && !extra) { toast('Напишите свой вариант'); detail.focus(); return; }
      save.disabled = true;
      const at = Date.now();
      const answer = { choice: selected, detail: selected === 'other' ? extra : '', at };
      try {
        await setDoc(doc(db, 'onboarding', user.uid), {
          uid: user.uid,
          nick: String(user.nick || 'слушатель').slice(0, 32),
          survey: answer,
          updatedAt: at,
        }, { merge: true });
        closeSheet();
        toast('Спасибо! Ответ сохранён для разработчика');
      } catch (e) {
        console.warn('survey save', e);
        toast('Не удалось сохранить ответ. Проверьте подключение');
        save.disabled = false;
      }
    },
  }, 'Отправить ответ');
  const skip = h('button', {
    class: 'btn text',
    type: 'button',
    onclick: async () => {
      skip.disabled = true;
      const at = Date.now();
      try {
        await setDoc(doc(db, 'onboarding', user.uid), {
          uid: user.uid,
          nick: String(user.nick || 'слушатель').slice(0, 32),
          surveySkippedAt: at,
          updatedAt: at,
        }, { merge: true });
        closeSheet();
      } catch (e) {
        console.warn('survey skip', e);
        toast('Не получилось сохранить выбор');
        skip.disabled = false;
      }
    },
  }, 'Пропустить');
  const choices = Object.entries(LABELS).map(([id, label]) => {
    const button = h('button', {
      type: 'button',
      class: 'mo-choice',
      onclick: () => {
        selected = id;
        choices.forEach((b) => {
          const on = b.dataset.choice === selected;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', String(on));
        });
        detail.hidden = id !== 'other';
        if (id === 'other') detail.focus();
      },
    }, h('i'), h('span', { text: label }));
    button.dataset.choice = id;
    button.setAttribute('aria-pressed', 'false');
    return button;
  });
  openSheet('Небольшой вопрос', h('div', { class: 'mkw-onboard' },
    h('p', { class: 'mo-question', text: 'Откуда вы узнали о MKW Music?' }),
    h('p', { class: 'mo-sub', text: 'Ответ поможет понять, где люди находят приложение.' }),
    h('div', { class: 'mo-choices' }, ...choices),
    detail,
    h('div', { class: 'mo-actions' }, skip, save)));
}

async function completeWelcome(user) {
  const at = Date.now();
  try {
    await setDoc(doc(db, 'onboarding', user.uid), {
      uid: user.uid,
      nick: String(user.nick || 'слушатель').slice(0, 32),
      welcomeSeenAt: at,
      updatedAt: at,
    }, { merge: true });
    closeSheet();
    try { await recordVisit(user); } catch (e) { console.warn('visit record', e); }
    const snap = await getDoc(doc(db, 'onboarding', user.uid));
    const data = snap.exists() ? snap.data() : {};
    if (!data.survey && !data.surveySkippedAt) surveySheet(user);
  } catch (e) {
    console.warn('welcome save', e);
    toast('Не удалось сохранить приветствие. Попробуйте ещё раз');
  }
}

function welcomeSheet(user) {
  openSheet('MKW · С наступающим Новым годом!', h('div', { class: 'mkw-onboard' },
    h('div', { class: 'mo-hero' },
      h('div', { class: 'mo-kicker', text: 'MKW MUSIC · 2027' }),
      h('h3', { text: 'С наступающим Новым годом!' }),
      h('p', { text: 'MKW поздравляет вас с наступающим Новым годом! Спасибо каждому, кто заходит в наше приложение и поддерживает его. Мы будем продолжать развивать MKW Music, добавлять новые возможности и делать его ещё лучше. Спасибо, что вы с нами!' })),
    h('div', { class: 'mo-privacy', text: 'Для статистики MKW сохраняет дни входов, примерное время в приложении, длительность прослушивания и число запусков треков. Сводка по аккаунтам видна только разработчику MiloKwel.' }),
    h('div', { class: 'mo-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => completeWelcome(user) }, 'Продолжить'))));
}

// Сводка только владельцу, без создания личных диалогов; отметка хранится на этом устройстве.
let surveySummaryBusy = false;
export async function showSurveySummary(user) {
  if (user?.uid !== OWNER_UID || currentUid() !== OWNER_UID || surveySummaryBusy) return;
  surveySummaryBusy = true;
  try {
    const key = 'mkw.survey.seen.v1.' + OWNER_UID;
    let since = Date.now() - DAY;
    try { const saved = Number(localStorage.getItem(key)); if (saved > 0) since = saved; } catch {}
    const cutoff=Date.now();
    const snap = await getDocs(query(collection(db, 'onboarding'), where('survey.at','>',since), where('survey.at','<=',cutoff), orderBy('survey.at','desc'), limit(600)));
    if (currentUid() !== OWNER_UID || snap.metadata.fromCache) return;
    const now=Date.now();
    const fresh = snap.docs.map(d => Number(d.data().survey?.at) || 0).filter(at => at > since && at <= now);
    if (fresh.length) toast('+' + fresh.length + ' новых ответов на опросы · Центр разработчика');
    try { localStorage.setItem(key, String(Math.max(since, ...fresh))); } catch {}
  } catch (e) { console.warn('survey summary', e); }
  finally { surveySummaryBusy = false; }
}

export function maybeShowOnboarding(user) {
  const uid = currentUid();
  if (!uid || !user || user.uid !== uid || running.has(uid)) return;
  running.add(uid);
  const started = Date.now();
  const attempt = async () => {
    if (currentUid() !== uid) { running.delete(uid); return; }
    const busy = isSheetOpen() || document.querySelector('.nw:not(.out), .inc:not(.out), .rc:not(.out), .beta-pop, .call-in');
    if (busy && Date.now() - started < 45000) {
      setTimeout(attempt, 1800);
      return;
    }
    try {
      const snap = await getDoc(doc(db, 'onboarding', uid));
      const data = snap.exists() ? snap.data() : {};
      if (!data.welcomeSeenAt) {
        welcomeSheet(user);
        return;
      }
      recordVisit(user).catch((e) => console.warn('visit record', e));
      if (!data.survey && !data.surveySkippedAt) surveySheet(user);
    } catch (e) {
      running.delete(uid);
      console.warn('onboarding', e);
      toast('Не удалось загрузить новогоднее окно. Проверьте подключение');
    }
  };
  setTimeout(attempt, 500);
}

function profileButton(uid, nick, time, suffix = '') {
  return h('div', { class: 'od-entry' },
    h('button', {
      type: 'button',
      class: 'od-profile-btn',
      onclick: async () => {
        closeSheet();
        try {
          const page = await import('./userpage.js');
          await page.openUserPage(uid, { uid, nick });
        } catch (e) { console.warn('open visitor profile', e); toast('Не удалось открыть профиль'); }
      },
    },
      h('span', { class: 'od-avatar', text: String(nick || '?').slice(0, 1).toUpperCase() }),
      h('span', { class: 'od-user-meta' },
        h('b', { text: nick || 'слушатель' }),
        h('small', { text: suffix || 'Открыть профиль' }))),
    h('span', { class: 'od-time', text: timeLabel(time) }));
}

export async function openDevPanel() {
  if (currentUid() !== OWNER_UID) return;
  let tab = 'today', surveyFilter = 'all';
  let activities = [];let leaders=new Map();
  let surveys = [];
  const top = h('div', { class: 'od-topline' },
    h('small', { text: 'Дни по Красноярску · только данные за период' }),
    h('button', { class: 'od-reload', type: 'button', onclick: load }, '↻ Обновить'));
  const body = h('div');
  const tabs = h('div', { class: 'od-tabs' });
  const panel = h('div', { class: 'od-panel frost-admin' }, top, tabs, body);
  openSheet('Посещения и опросы', panel);

  function rowsFor(keys) {
    return activities.map(a=>({...a,...periodTotals(a.days,keys)}))
      .filter(a=>a.activeDays || a.measuredDays && (a.listened || a.plays))
      .sort((a,b)=>b.visitAt-a.visitAt || b.listened-a.listened);
  }
  const dayRows = key => rowsFor([key]);
  function visitor(r,period,expected){
    const l=leaders.get(r.uid);
    const stamp=Math.max(realSeen(l?.seen),r.lastSeen||0);
    const last=seenOnline(l?.seen)?'В сети':stamp?'Последний вход '+new Date(stamp).toLocaleString('ru-RU',{timeZone:'Asia/Krasnoyarsk',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'Последний вход неизвестен';
    const listening=r.measuredDays?durationLabel(r.listened)+' · '+r.plays+' запусков треков':'Нет замеров';
    const partial=r.measuredDays && r.measuredDays<r.activeDays?' · неполные данные':'';
    const el=profileButton(r.uid,r.nick,r.visitAt,last);
    if(r.visitAt&&expected>1)el.querySelector('.od-time').textContent=new Date(r.visitAt).toLocaleString('ru-RU',{timeZone:'Asia/Krasnoyarsk',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
    el.append(h('div',{class:'od-metrics'},
      h('div',{},h('small',{text:'Музыка '+period}),h('b',{text:listening+partial})),
      h('div',{},h('small',{text:'На экране '+period+' ≈'}),h('b',{text:durationLabel(r.active)})),
      expected>1?h('div',{},h('small',{text:'Дней с посещениями'}),h('b',{text:r.activeDays+' / '+expected})):null));
    return el;
  }
  function answerRows() {
    return surveys.filter((s) => s.survey && LABELS[s.survey.choice])
      .sort((a, b) => Number(b.survey.at) - Number(a.survey.at));
  }
  function paint() {
    const todayKey = dateKeyOffset(0), yesterdayKey = dateKeyOffset(1);
    const weekKeys = Array.from({ length: 7 }, (_, i) => dateKeyOffset(i));
    const weekRows = rowsFor(weekKeys);
    const totalWeek = weekRows.length;
    const answers = answerRows();
    const counts = Object.fromEntries(Object.keys(LABELS).map((k) => [k, answers.filter((a) => a.survey.choice === k).length]));
    tabs.replaceChildren(
      ...[
        ['today', `Сегодня · ${dayRows(todayKey).length}`],
        ['yesterday', `Вчера · ${dayRows(yesterdayKey).length}`],
        ['week', `7 дней · ${totalWeek}`],
        ['answers', `Опрос · ${answers.length}`],
      ].map(([id, label]) => h('button', {
        type: 'button',
        class: `od-tab${tab === id ? ' on' : ''}`,
        onclick: () => { tab = id; paint(); },
      }, label)));
    body.replaceChildren();
    if(tab!=='answers')body.append(h('p',{class:'profile-note',text:'Музыка учитывается с появления дневных замеров. Старые общие часы не распределяются по датам.'}));
    if (tab === 'today' || tab === 'yesterday') {
      const key = tab === 'today' ? todayKey : yesterdayKey;
      const rows = dayRows(key);
      body.appendChild(h('div', { class: 'od-day' },
        h('div', { class: 'od-day-head' }, h('span', { text: tab === 'today' ? 'Сегодня' : 'Вчера' }), h('small', { text: `${rows.length} слушателей` })),
        rows.length ? h('div', { class: 'od-list' }, ...rows.map((r) => visitor(r,tab==='today'?'сегодня':'вчера',1)))
          : h('div', { class: 'od-empty', text: 'За этот день посещений пока нет' })));
    } else if (tab === 'week') {
      body.append(h('div',{class:'od-day-head'},h('span',{text:'За последние 7 дней'}),h('small',{text:totalWeek+' слушателей'})),
        weekRows.length?h('div',{class:'od-list'},...weekRows.map(r=>visitor(r,'за 7 дней',7))):h('div',{class:'od-empty',text:'Посещений нет'}));
    } else {
      const answers = answerRows();
      const summary = h('div', { class: 'od-list' },
        ...Object.entries({all:'Все источники',...LABELS}).map(([k, label]) => h('button', { type:'button',class: 'od-entry od-source'+(surveyFilter===k?' on':''),'aria-pressed':String(surveyFilter===k),onclick:()=>{surveyFilter=k;paint();} },
          h('span', { class: 'od-answer' }, h('b', { text: label })),
          h('span', { class: 'od-time', text: (k==='all'?answers.length:counts[k])+' · '+Math.round((k==='all'?answers.length:counts[k])*100/Math.max(1,answers.length))+'%' }))));
      const rows = answers.filter(a=>surveyFilter==='all'||a.survey.choice===surveyFilter).map((a) => h('div', { class: 'od-entry' },
        h('button', {
          type: 'button',
          class: 'od-profile-btn',
          onclick: async () => {
            closeSheet();
            try {
              const page = await import('./userpage.js');
              await page.openUserPage(a.uid, { uid: a.uid, nick: a.nick });
            } catch (e) { console.warn('open survey profile', e); toast('Не удалось открыть профиль'); }
          },
        },
          h('span', { class: 'od-avatar', text: String(a.nick || '?').slice(0, 1).toUpperCase() }),
          h('span', { class: 'od-user-meta' },
            h('b', { text: a.nick || 'слушатель' }),
            h('small', { text: `${LABELS[a.survey.choice]} · ${timeLabel(a.survey.at)}` }))),
        a.survey.detail ? h('span', { class: 'od-answer' }, h('p', { text: a.survey.detail })) : null));
      body.replaceChildren(
        h('div', { class: 'od-day-head' }, h('span', { text: 'Ответы пользователей' }), h('small', { text: `${answers.length} всего` })),
        summary,
        h('div',{class:'od-day-head'},h('span',{text:surveyFilter==='all'?'Все ответы':LABELS[surveyFilter]}),h('small',{text:rows.length+' ответов'})),
        rows.length ? h('div', { class: 'od-list' }, ...rows) : h('div', { class: 'od-empty', text: 'По этому источнику ответов нет' }));
    }
  }

  async function load() {
    if (currentUid() !== OWNER_UID) { closeSheet(); return; }
    top.querySelector('button').disabled = true;
    body.replaceChildren(h('div', { class: 'od-empty', text: 'Обновляем данные…' }));
    try {
      tickVisit();await flushVisit(session,true);
      const [l, a, s] = await Promise.all([
        getDocs(query(collection(db,'leaders'),limit(600))).catch(()=>null),
        getDocs(query(collection(db, 'activity'), orderBy('lastSeen', 'desc'), limit(600))),
        getDocs(query(collection(db, 'onboarding'), orderBy('updatedAt', 'desc'), limit(600))),
      ]);
      leaders=new Map((l?.docs||[]).map(d=>[d.id,d.data()]));
      activities = a.docs.map((d) => ({ uid: d.id, ...d.data() }));
      surveys = s.docs.map((d) => ({ uid: d.id, ...d.data() }));
      paint();
    } catch (e) {
      console.warn('developer dashboard', e);
      body.replaceChildren(h('div', { class: 'od-empty', text: 'Не удалось загрузить данные. Проверьте, что новые правила Firestore опубликованы.' }));
    } finally {
      top.querySelector('button').disabled = false;
    }
  }
  await load();
}

