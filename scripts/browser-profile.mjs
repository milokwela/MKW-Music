// Layout-only: synthetic art and profile text, no account, music, or network requests.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const css=await readFile(new URL('../app.css', import.meta.url),'utf8')+'\n'+await readFile(new URL('../src/css/profile-modern.css',import.meta.url),'utf8');
const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN,args:['--no-sandbox']}:{channel:'chrome'});
const btn=(cls,label)=>'<button class="'+cls+'">'+label+'</button>';
const hero='<div class="phero mkw-profile-modern" data-frame="glow" data-shape="circle" data-effect="crosses" style="--banner:linear-gradient(130deg,#654d63,#17171a)"><div class="phero-banner"></div><div class="phero-row"><div class="av-wrap"><button class="hero-avatar" style="background:#a97291"></button><button class="av-pen">✎</button></div><div class="phero-btns">'+btn('btn tonal phero-edit','◎')+btn('btn tonal phero-edit phero-edit-main','Изменить')+btn('btn tonal phero-edit phero-more','⋮')+'</div></div><div class="phero-info"><div class="hero-nick">milokwel</div><div class="nick-marks"><span>Разработчик MKW</span><span>MKW #1</span></div><p class="hero-bio">Музыкальная витрина</p><p class="hero-since">С нами 66 дней</p></div></div>';
const stat='<div class="stat-card"><span class="stat-ico">♪</span><div class="stat-val"><b class="stat-num">1381</b></div><div class="stat-label">Треков сыграно</div></div>';
const favorite='<div class="list fav-tracks"><button class="fav-top"><img alt="" style="background:#965a7f"><span class="fav-top-txt"><small>Самый любимый</small><b>Очень длинное название любимой песни для проверки</b><i>Исполнитель</i></span><span class="fav-top-play">▶</span></button><div class="fav-extra" data-collapsed="true"><div class="track">Другой трек</div></div><button class="fav-expand" aria-expanded="false">Показать ещё 1</button></div>';
const fixture='<div id="app"><div id="view-profile">'+hero+'<div class="ppane" data-pane="main"><div class="stats-grid">'+stat.repeat(4)+'</div>'+favorite+'</div></div></div><div id="sheet-overlay"></div><div id="sheet" class="profile-editor"><h2 class="sheet-title">Оформление профиля</h2><div class="pw-form pe pe2 pe-modern"><div class="pe-side"><div class="pe-live"><div class="phero-banner" style="background:#765b71"></div><div class="pe-live-row"><div class="hero-avatar" style="background:#936484"></div><div class="pe-live-txt"><b class="hero-nick">milokwel</b></div></div></div></div><div class="pe-main"><div class="pe-tabs">'+btn('active','Карточка')+btn('','Ник')+btn('','Витрина')+'</div>'+('<div class="pe-sec"><div class="pe-h">Оформление</div><div class="pe-frames">'+btn('pe-opt active','Выбрано')+btn('pe-opt','Длинная настройка')+'</div></div>').repeat(12)+'</div><div class="pe-save">'+btn('btn tonal','Отмена')+btn('btn','Сохранить')+'</div></div></div>';
try{
  const c=await browser.newContext({serviceWorkers:'block'});await c.route('**/*',r=>r.abort());
  const p=await c.newPage();
  for(const width of [320,360,412]){
    await p.setViewportSize({width,height:740});
    await p.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">'+fixture);
    await p.addStyleTag({content:css});
    await p.waitForTimeout(600);
    const sizes=await p.evaluate(()=>{
      const r=s=>document.querySelector(s).getBoundingClientRect();
      return {viewport:innerWidth,scroll:document.documentElement.scrollWidth,hero:r('.mkw-profile-modern').width,buttons:r('.phero-btns').right,
        card:r('.mkw-profile-modern').right,stats:getComputedStyle(document.querySelector('.stats-grid')).gridTemplateColumns,hidden:getComputedStyle(document.querySelector('.fav-extra')).display,
        frame:document.querySelector('.mkw-profile-modern').dataset.frame};
    });
    assert.ok(sizes.scroll<=width+1,JSON.stringify(sizes));
    assert.ok(sizes.buttons<=sizes.card+1,JSON.stringify(sizes));
    assert.equal(sizes.stats.split(' ').length,2,JSON.stringify(sizes));assert.equal(sizes.hidden,'none');assert.equal(sizes.frame,'glow');
    await p.locator('.fav-extra').evaluate(el=>el.dataset.collapsed='false');
    assert.notEqual(await p.locator('.fav-extra').evaluate(el=>getComputedStyle(el).display),'none');
    await p.locator('#sheet').evaluate(el=>{el.classList.add('open');el.scrollTop=el.scrollHeight;});
    await p.waitForTimeout(350);
    const save=await p.locator('.pe-save .btn').last().boundingBox();assert.ok(save&&save.x>=0&&save.x+save.width<=width+1&&save.y+save.height<=741,JSON.stringify(save));
    console.log('Profile layout:',width,'px; compact stats, buttons, favorites, save ✓');
  }
  await c.close();
}finally{await browser.close();}
