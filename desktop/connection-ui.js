'use strict';
const byId = id => document.getElementById(id);
const modes = [...document.querySelectorAll('input[name="mode"]')];
const selected = () => modes.find(x => x.checked)?.value || 'system';
const readRoute = () => selected() === 'proxy'
  ? { mode: 'proxy', type: byId('type').value, host: byId('host').value, port: byId('port').value }
  : { mode: selected() };
function render(route) {
  for (const item of modes) item.checked = item.value === route.mode;
  byId('proxy').hidden = route.mode !== 'proxy';
  if (route.mode === 'proxy') {
    byId('type').value = route.type;
    byId('host').value = route.host;
    byId('port').value = route.port;
  }
}
function busy(value) {
  for (const id of ['apply', 'check', 'route']) byId(id).disabled = value;
}
function status(text) { byId('status').textContent = text; }
function row(name, result) {
  const li = document.createElement('li');
  li.classList.toggle('ok', result.ok);
  li.textContent = name + ': ' + (result.ok ? 'доступен' : result.timedOut ? 'тайм-аут' : 'недоступен')
    + (result.status ? ' · HTTP ' + result.status : '') + ' · ' + result.ms + ' мс';
  byId('results').appendChild(li);
}
for (const item of modes) item.addEventListener('change', () => { byId('proxy').hidden = selected() !== 'proxy'; });
byId('apply').addEventListener('click', async () => {
  busy(true); status('Применяем маршрут…'); byId('results').replaceChildren();
  try {
    const result = await window.mkwConnection.apply(readRoute());
    if (!result.ok) { status(result.message || 'Не удалось сохранить маршрут.'); render(result.route); }
    else { render(result.route); status('Маршрут сохранён. Активные соединения обновлены; при необходимости запусти трек заново.'); }
  } catch { status('Ошибка применения маршрута.'); }
  finally { busy(false); }
});
byId('check').addEventListener('click', async () => {
  busy(true); status('Проверяем сохранённый маршрут…'); byId('results').replaceChildren();
  try {
    const result = await window.mkwConnection.check();
    row('Сайт MKW', result.catalog); row('YouTube IFrame API', result.player);
    status(result.catalog.ok && result.player.ok ? 'Обе точки подключения доступны.' : 'Обнаружена проблема с подключением.');
  } catch { status('Не удалось выполнить проверку.'); }
  finally { busy(false); }
});
(async () => {
  try {
    const data = await window.mkwConnection.get();
    render(data.route); status(data.warning || 'Выбери маршрут или проверь текущее подключение.'); busy(false);
  } catch { status('Не удалось загрузить параметры.'); }
})();
