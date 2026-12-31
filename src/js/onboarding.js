// Новогоднее приветствие, опрос источника знакомства и закрытая панель посещений.
// Список посещений и ответы доступны только владельцу проекта.
import { seenOnline,realSeen } from './clock.js';
import { db, auth } from './firebase.js';
import {
  doc, getDoc, setDoc, runTransaction, addDoc, collection, getDocs, query, orderBy, limit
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
const dayKey = (time = Date.now()) => new Date(time+7*3600000).toISOString().slice(0, 10);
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
  if(s.visible)s.seconds+=delta;
  s.last=now;s.visible=!document.hidden&&window.__mkwFg!==false;
  if(!s.visible&&s.seconds===0)return;
  if((s.seconds>=180||(!s.visible&&s.seconds>=10))&&now-(s.attempt||0)>30000)flushVisit(s);
}
async function flushVisit(s,force=false){
  if(s.busy||s.uid!==currentUid()||(!force&&s.seconds<1))return;
  s.busy=true;s.attempt=Date.now();
  const now=Date.now(),today=dayKey(now),elapsed=Math.floor(s.seconds);
  const ref=doc(db,'activity',s.uid);
  try{
    await runTransaction(db,async tx=>{
      const old=(await tx.get(ref)).data()?.days||{};
      const days=Object.fromEntries(Object.entries(old).filter(([k])=>k>=dateKeyOffset(6)&&k<=today));
      days[today]={at:now,active:Math.min(86400,(Number(old[today]?.active)||0)+elapsed)};
      tx.set(ref,{uid:s.uid,nick:s.nick,lastSeen:now,days,updatedAt:now});
    });
    s.seconds-=elapsed;
  }catch(e){console.warn('visit',e);}finally{s.busy=false;}
}
async function recordVisit(user){
  if(!currentUid()||user?.uid!==currentUid())return;
  session={uid:user.uid,nick:String(user.nick||'слушатель').slice(0,32),seconds:0,last:Date.now(),visible:!document.hidden&&window.__mkwFg!==false};
  await flushVisit(session,true);
}
setInterval(tickVisit,15000);
document.addEventListener('visibilitychange',tickVisit);
window.addEventListener('mkw-fg',tickVisit);
const durationLabel=n=>n>=3600?Math.floor(n/3600)+' ч '+Math.floor(n%3600/60)+' мин':n>=60?Math.floor(n/60)+' мин':Math.floor(n)+' с';
async function sendSurveyToDeveloper(user, answer) {
  const uid = currentUid();
  if (!uid || uid !== user.uid) throw new Error('Сессия пользователя изменилась');
  const members = [uid, OWNER_UID].sort();
  const cid = members.join('_');
  const at = Date.now();
  const detail = answer.choice === 'other' ? `\nДополнение: ${answer.detail}` : '';
  const message = `Опрос MKW Music\nОткуда пользователь узнал о приложении: ${LABELS[answer.choice]}.${detail}`;
  await setDoc(doc(db, 'chats', cid), {
    members,
    last: { from: uid, text: message, at, nick: String(user.nick || '').slice(0, 32) },
    at,
    read: { [uid]: at },
  }, { merge: true });
  await addDoc(collection(db, 'chats', cid, 'msgs'), { from: uid, text: message, at });
}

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
        try {
          await sendSurveyToDeveloper(user, answer);
          toast('Спасибо! Ответ отправлен разработчику');
        } catch (e) {
          console.warn('survey DM', e);
          toast('Ответ сохранён. Разработчик увидит его в панели статистики');
        }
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
    h('div', { class: 'mo-privacy', text: 'Для статистики приложения MKW сохраняет дату ваших входов в аккаунт. Список посещений виден только разработчику MiloKwel и используется для понимания активности приложения.' }),
    h('div', { class: 'mo-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => completeWelcome(user) }, 'Продолжить'))));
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
  let tab = 'today';
  let activities = [];let leaders=new Map();
  let surveys = [];
  const top = h('div', { class: 'od-topline' },
    h('small', { text: 'Дни по Красноярску · время на экране ≈' }),
    h('button', { class: 'od-reload', type: 'button', onclick: load }, '↻ Обновить'));
  const body = h('div');
  const tabs = h('div', { class: 'od-tabs' });
  const panel = h('div', { class: 'od-panel frost-admin' }, top, tabs, body);
  openSheet('Посещения и опросы', panel);

  function dayRows(key) {
    return activities.map((a) => ({ ...a, visitAt: visitAt(a.days?.[key]),active:a.days?.[key]?.active }))
      .filter((a) => a.visitAt > 0)
      .sort((a, b) => b.visitAt - a.visitAt);
  }
  function visitor(r){
    const l=leaders.get(r.uid);
    const stamp=Math.max(realSeen(l?.seen),r.lastSeen||0);
    const last=seenOnline(l?.seen)?'В сети':'Был(а) '+new Date(stamp).toLocaleString('ru-RU',{timeZone:'Asia/Krasnoyarsk',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
    const active=r.active!=null?'На экране за день ≈ '+durationLabel(r.active):'Время за день не записано';
    const totals=l?'Всего слушал(а) '+durationLabel(l.sec||0)+' · запусков '+(l.plays||0):'';
    return profileButton(r.uid,r.nick,r.visitAt,[last,active,totals].filter(Boolean).join('\n'));
  }
  function answerRows() {
    return surveys.filter((s) => s.survey && LABELS[s.survey.choice])
      .sort((a, b) => Number(b.survey.at) - Number(a.survey.at));
  }
  function paint() {
    const todayKey = dateKeyOffset(0), yesterdayKey = dateKeyOffset(1);
    const weekKeys = Array.from({ length: 7 }, (_, i) => dateKeyOffset(i));
    const totalWeek = weekKeys.reduce((n, key) => n + dayRows(key).length, 0);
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
    if (tab === 'today' || tab === 'yesterday') {
      const key = tab === 'today' ? todayKey : yesterdayKey;
      const rows = dayRows(key);
      body.appendChild(h('div', { class: 'od-day' },
        h('div', { class: 'od-day-head' }, h('span', { text: tab === 'today' ? 'Сегодня' : 'Вчера' }), h('small', { text: `${rows.length} посещений` })),
        rows.length ? h('div', { class: 'od-list' }, ...rows.map((r) => visitor(r)))
          : h('div', { class: 'od-empty', text: 'За этот день посещений пока нет' })));
    } else if (tab === 'week') {
      const sections = weekKeys.map((key, index) => {
        const rows = dayRows(key);
        return h('div', { class: 'od-day' },
          h('div', { class: 'od-day-head' },
            h('span', { text: index === 0 ? 'Сегодня' : index === 1 ? 'Вчера' : dateLabel(key) }),
            h('small', { text: String(rows.length) })),
          rows.length ? h('div', { class: 'od-list' }, ...rows.map((r) => visitor(r)))
            : h('div', { class: 'od-empty', text: 'Посещений нет' }));
      });
      body.replaceChildren(...sections);
    } else {
      const answers = answerRows();
      const summary = h('div', { class: 'od-list' },
        ...Object.entries(LABELS).map(([k, label]) => h('div', { class: 'od-entry' },
          h('span', { class: 'od-answer' }, h('b', { text: label })),
          h('span', { class: 'od-time', text: counts[k]+' · '+Math.round(counts[k]*100/Math.max(1,answers.length))+'%' }))));
      const rows = answers.map((a) => h('div', { class: 'od-entry' },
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
        rows.length ? h('div', { class: 'od-list' }, ...rows) : h('div', { class: 'od-empty', text: 'Ответов пока нет' }));
    }
  }

  async function load() {
    if (currentUid() !== OWNER_UID) { closeSheet(); return; }
    top.querySelector('button').disabled = true;
    body.replaceChildren(h('div', { class: 'od-empty', text: 'Обновляем данные…' }));
    try {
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

