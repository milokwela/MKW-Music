// Layout-only: synthetic art and profile text, no account, music, or network requests.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const css=await readFile(new URL('../app.css', import.meta.url),'utf8')+'\n'+await readFile(new URL('../src/css/profile-modern.css',import.meta.url),'utf8')+'\n'+await readFile(new URL('../src/css/profile-atmosphere.css',import.meta.url),'utf8');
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
        frame:document.querySelector('.mkw-profile-modern').dataset.frame,radius:parseFloat(getComputedStyle(document.querySelector('.mkw-profile-modern')).borderTopLeftRadius)};
    });
    assert.ok(sizes.scroll<=width+1,JSON.stringify(sizes));
    assert.ok(sizes.buttons<=sizes.card+1,JSON.stringify(sizes));
    assert.equal(sizes.stats.split(' ').length,2,JSON.stringify(sizes));assert.equal(sizes.hidden,'none');assert.equal(sizes.frame,'glow');assert.ok(sizes.radius>=32,JSON.stringify(sizes));
    await p.locator('.fav-extra').evaluate(el=>el.dataset.collapsed='false');
    assert.notEqual(await p.locator('.fav-extra').evaluate(el=>getComputedStyle(el).display),'none');
    await p.locator('#sheet').evaluate(el=>{el.classList.add('open');el.scrollTop=el.scrollHeight;});
    await p.waitForTimeout(350);
    const save=await p.locator('.pe-save .btn').last().boundingBox();assert.ok(save&&save.x>=0&&save.x+save.width<=width+1&&save.y+save.height<=741,JSON.stringify(save));
    const row=(i)=>'<button class="lb-row '+(i<=3?'top'+i:'')+'"><span class="lb-rank">'+i+'</span><span class="lb-av"></span><div class="lb-body"><div class="lb-nick"><span>Listener '+i+'</span></div><div class="lb-status">Fixture</div></div><div class="lb-time"><b>18</b><small>часов 56 мин</small></div><span class="chev">›</span></button>';
    await p.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="view-profile"><div class="lb-list"><div class="lb-podium">'+row(1)+row(2)+row(3)+'</div><div class="lb-remaining">'+row(4)+row(5)+'</div></div><nav class="settings-jump">'+btn('settings-jump-chip','Внешний вид').repeat(8)+'</nav><section class="set-group"><h3 class="set-gt">Устройство</h3><div class="set-card"><div class="set-row"><span class="set-ic">♪</span><div><b>Настройка</b><small>Описание</small></div></div></div></section><div class="recognize-space"><button class="recognize-mic"><div class="recognize-orbit" data-mode="idle"><span class="recognize-planet">♪</span><i class="recognize-ring"></i></div><b>Послушать микрофоном</b></button><button class="recognize-upload">Выбрать файл</button></div><div class="drawer-lyrics-card"><div class="drawer-lyric-line">Синтетическая строка для проверки длинного текста</div></div></div>');
    await p.addStyleTag({content:css});
    const layout=await p.evaluate(()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return {w:document.documentElement.scrollWidth,top:r('.top1').width,second:r('.top2').width,space:r('.recognize-space').width,planet:r('.recognize-planet').width,drawer:r('.drawer-lyrics-card').width};});
    assert.ok(layout.w<=width+1&&layout.top>layout.second*1.7&&layout.planet>50&&layout.space<=width&&layout.drawer<=width,JSON.stringify(layout));
    // Narrow drawer, real card structure, long titles, both timed line types and the dismissible hint.
    const mini='<div class="drawer-lyrics-card" data-art="false"><div class="drawer-lyric-head"><i class="drawer-lyric-thumb drawer-lyric-fallback">♪</i><div class="drawer-lyric-info"><b>Очень длинное название синтетического трека</b><small>Исполнитель</small></div><span class="drawer-lyric-caption">По строкам</span></div><div class="drawer-lyric-stage"><div class="drawer-lyric-frame"><div class="drawer-lyric-prev">Предыдущая тестовая строка</div><div class="drawer-lyric-line"><span class="drawer-lyric-word" style="--mini-word:65%">Синтетическая</span> строка очень длинного тестового текста для маленького экрана</div><div class="drawer-lyric-next">Будущая тестовая строка</div></div></div><span class="drawer-lyric-rail" style="--line-progress:65%"><i></i></span></div>';
    const notice='<div id="region-vpn-hint" class="vpn-hint"><span class="vpn-hint-ico">◎</span><span class="vpn-hint-copy"><b>Подключение из России</b><small>Если треки не запускаются, включите VPN.</small></span><button class="vpn-hint-dismiss" type="button">×</button></div>';
    await p.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="view-search">'+notice+'</div><div class="pmd open"><aside class="pmd-panel"><div class="pm-menu">'+btn('pm-item','О MKW')+'</div>'+mini+'<small class="pmd-foot">MKW Music</small></aside></div>');
    await p.addStyleTag({content:css});
    const drawer=await p.evaluate(()=>{const r=s=>{const b=document.querySelector(s).getBoundingClientRect();return {left:b.left,right:b.right,width:b.width,top:b.top,bottom:b.bottom};};return {w:document.documentElement.scrollWidth,card:r('.drawer-lyrics-card'),line:r('.drawer-lyric-line'),rail:r('.drawer-lyric-rail i'),panel:r('.pmd-panel'),hint:r('.vpn-hint'),dismiss:r('.vpn-hint-dismiss')};});
    assert.ok(drawer.w<=width+1&&drawer.card.left>=0&&drawer.card.right<=width+1&&drawer.line.right<=drawer.card.right&&drawer.rail.width>0&&drawer.hint.width<=width&&drawer.dismiss.right<=drawer.hint.right,JSON.stringify(drawer));
    await p.locator('#region-vpn-hint').evaluate(el=>el.hidden=true);
    assert.equal(await p.locator('#region-vpn-hint').evaluate(el=>getComputedStyle(el).display),'none');
    console.log('Profile layout:',width,'px; compact stats, buttons, favorites, save ✓');
  }
  await c.close();
}finally{await browser.close();}
