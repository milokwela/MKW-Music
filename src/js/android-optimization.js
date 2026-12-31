// Отдельная панель MKW Android: сеть, ресурсы, адаптивная графика и диагностика.
import { h, openSheet, closeSheet, toast } from './ui.js';
import { device, qualityInfo, qualityMode, setQualityMode } from './quality.js';
import { dataSaverOn, systemDataSaverOn, setDataSaver, networkInfo, isSlowNetwork, leanNetworkMode, networkLatencyMs } from './android-network.js';
import { openRate } from './feedback.js';
import { mi } from './icons2.js';

const gb = (mb) => mb > 0 ? (mb / 1024).toFixed(1) + ' ГБ' : '—';
const temp = (v) => v > 0 ? (v / 10).toFixed(1) + ' °C' : 'нет данных';

export function openAndroidOptimization() {
  const d = device() || {};
  const net = networkInfo();
  const q = qualityInfo();
  const mode = qualityMode();
  const vpn = net.vpn ? 'VPN подключён' : 'VPN не обнаружен';
  const slow = isSlowNetwork();
  const lean = leanNetworkMode();
  const latency = networkLatencyMs();
  const internet = net.validated ? 'Интернет подтверждён Android' : 'Доступ к интернету не подтверждён';
  const bandwidth = net.downKbps > 0 ? 'Оценка Android: ' + (net.downKbps / 1000).toFixed(1) + ' Мбит/с' : 'Скорость не измерялась';
  const heat = q.thermal >= 3 ? 'Высокий нагрев' : q.thermal >= 2 ? 'Телефон нагрет' : 'Критического нагрева нет';
  const status = h('div', { class: 'mao-hero' },
    h('span', { class: 'mao-kicker', text: 'MKW ANDROID · 2.3' }),
    h('b', { text: q.auto ? 'Умная оптимизация включена' : 'Ручной режим графики' }),
    h('p', { text: (slow ? 'Обнаружен медленный канал — MKW уменьшает параллельные запросы и предварительную загрузку. ' : lean ? 'Включён бережный сетевой режим. ' : 'Сетевой режим обычный. ') + 'Настройки не отключают VPN и не меняют системные ограничения Android.' }));
  const metric = (label, value, detail, wide) => h('div', { class: 'mao-metric' + (wide ? ' mao-wide' : '') },
    h('small', { text: label }), h('b', { text: value }), h('span', { text: detail }));
  const netCard = h('div', { class: 'mao-section' },
    h('div', { class: 'mao-title', text: 'Интернет и VPN' }),
    h('div', { class: 'mao-grid' },
      metric('Подключение', net.type || 'Не определено', vpn),
      metric('Состояние', slow ? 'Медленный канал' : net.validated ? 'Онлайн' : 'Не подтверждено', latency > 0 ? 'Ответ MKW: ' + (latency / 1000).toFixed(1) + ' с по последним запросам' : internet),
      metric('Трафик', net.metered ? 'Мобильный / лимитный' : 'Без лимита', systemDataSaverOn() ? 'Системная экономия Android включена' : dataSaverOn() ? 'Экономия трафика включена' : 'Авто без лишних ограничений'),
      metric('Канал', bandwidth, lean ? 'Ограничена параллельность и предзагрузка' : net.upKbps > 0 ? 'Отдача: ' + (net.upKbps / 1000).toFixed(1) + ' Мбит/с' : 'Оценка, не замер скорости')));
  const deviceCard = h('div', { class: 'mao-section' },
    h('div', { class: 'mao-title', text: 'Телефон и ресурсы' }),
    h('div', { class: 'mao-grid' },
      metric('Оперативная память', gb(d.ram), d.free > 0 ? 'Доступно сейчас: ' + gb(d.free) : 'Свободная память неизвестна'),
      metric('Процессор', (d.cores || '—') + ' ядер', 'Android ' + (d.sdk || '—')),
      metric('Экран', (d.hz || 60) + ' Гц', 'WebView ' + (d.wv || '—')),
      metric('Хранилище', gb(d.storageFreeMb), d.storageTotalMb > 0 ? 'Всего: ' + gb(d.storageTotalMb) : 'Свободное место устройства'),
      metric('Температура батареи', temp(d.batt), heat),
      metric('Энергосбережение', q.saver ? 'Включено' : 'Обычный режим', 'Состояние системного режима экономии'),
      metric('Графика', q.name, q.why || (q.auto ? 'Автоматический режим' : 'Выбрано вручную'))));
  const saver = h('button', { type: 'button', class: 'mao-toggle' + (dataSaverOn() ? ' on' : ''), 'aria-pressed': String(dataSaverOn()) },
    h('span', { class: 'mao-toggle-copy' },
      h('b', { text: 'Экономия мобильного интернета' }),
      h('small', { text: 'На мобильной сети готовить только ближайший трек и не искать запасные варианты заранее. Поиск и воспроизведение продолжают работать.' })),
    h('i', { class: 'mao-switch' }));
  saver.addEventListener('click', () => {
    setDataSaver(!dataSaverOn());
    saver.classList.toggle('on', dataSaverOn());
    saver.setAttribute('aria-pressed', String(dataSaverOn()));
    toast(dataSaverOn() ? 'Экономия мобильного интернета включена' : 'Предзагрузка работает активнее');
  });
  const modes = [
    ['auto', 'Умный', 'Авто по памяти, нагреву и кадрам'],
    ['3', 'Максимум', 'Все эффекты, если телефон справляется'],
    ['2', 'Баланс', 'Плавность без лишних украшений'],
    ['1', 'Лёгкий', 'Меньше слоёв и нагрузки на старых телефонах'],
    ['0', 'Экономия', 'Минимум анимаций и эффектов'],
  ];
  const modeGrid = h('div', { class: 'mao-modes' }, ...modes.map(([id, title, desc]) => h('button', {
    type: 'button', class: 'mao-mode' + (mode === id ? ' active' : ''),
    onclick: () => { setQualityMode(id); closeSheet(); openAndroidOptimization(); toast(id === 'auto' ? 'MKW Android сам подбирает графику' : 'Режим: ' + title); },
  }, h('b', { text: title }), h('small', { text: desc }))));
  const actions = h('div', { class: 'mao-actions' },
    h('button', { type: 'button', class: 'btn block', onclick: () => { closeSheet(); openRate(); } }, mi('star'), ' Оценить MKW Android 2.3'),
    h('button', { type: 'button', class: 'btn tonal block', onclick: () => { closeSheet(); import('./diag.js').then((m) => m.openDiag()); } }, mi('activity'), ' Запустить проверку устройства'));
  const box = h('div', { class: 'mao' }, status, netCard, saver, deviceCard,
    h('div', { class: 'mao-section' }, h('div', { class: 'mao-title', text: 'Плавность и переходы' }), modeGrid),
    h('p', { class: 'fb-note', text: 'Показатели сети — оценка Android, не реальный speedtest. Приложение не отправляет эти сведения автоматически и не обещает одинаковый прирост на всех моделях.' }),
    actions);
  openSheet('MKW Android', box);
}

