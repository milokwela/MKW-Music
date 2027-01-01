'use strict';

const { isIP } = require('node:net');
const { Buffer } = require('node:buffer');

const DEFAULT_ROUTE = Object.freeze({ mode: 'system' });
// Only official player origins. MKW itself, Firebase, account data and updates
// are not sent to the custom proxy. No download endpoints are added.
const PLAYER_DOMAINS = Object.freeze(['youtube.com', 'youtube-nocookie.com', 'googlevideo.com', 'ytimg.com']);
const PLAYER_TEST_URL = 'https://www.youtube.com/iframe_api';
const MKW_TEST_URL = 'https://mkwmusic.ru/';

function validateRoute(input) {
  if (!input || typeof input !== 'object') throw new Error('Выберите режим подключения.');
  if (input.mode === 'system' || input.mode === 'direct') return { mode: input.mode };
  if (input.mode !== 'proxy' || !['socks5', 'http', 'https'].includes(input.type)) {
    throw new Error('Неизвестный тип подключения.');
  }
  const host = typeof input.host === 'string' ? input.host.trim().toLowerCase() : '';
  const port = typeof input.port === 'string' && /^\d{1,5}$/.test(input.port) ? Number(input.port) : input.port;
  // No URLs, credentials, paths, PAC expressions, whitespace, or IPv6 ambiguity.
  const dns = host.length <= 253 && host.split('.').every(part =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
  const local = host === '127.0.0.1' || host === 'localhost';
  if (!(isIP(host) === 4 || (dns && (host.includes('.') || local) && !/^[\d.]+$/.test(host)))) {
    throw new Error('Укажите IPv4 или имя сервера без протокола и пути.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Порт должен быть от 1 до 65535.');
  if (input.type !== 'https' && !local) {
    throw new Error('HTTP и SOCKS5 доступны только на локальном компьютере. Для удалённого сервера используйте HTTPS.');
  }
  return { mode: 'proxy', type: input.type, host: host === 'localhost' ? '127.0.0.1' : host, port };
}

function proxyDirective(route) {
  const scheme = { socks5: 'SOCKS5', http: 'PROXY', https: 'HTTPS' }[route.type];
  return `${scheme} ${route.host}:${route.port}`;
}

function makePac(input) {
  const route = validateRoute(input);
  if (route.mode !== 'proxy') throw new Error('Для PAC нужен прокси.');
  // Avoid DNS lookups in PAC. Exact host/suffix checks prevent domain spoofing.
  // Never downgrade the selected player route to DIRECT on connection failure.
  return `function FindProxyForURL(url, host) {
  host = host.toLowerCase().replace(/\\.$/, "");
  var domains = ${JSON.stringify(PLAYER_DOMAINS)};
  for (var i = 0; i < domains.length; i++) {
    var suffix = "." + domains[i];
    if (host === domains[i] || host.slice(-suffix.length) === suffix) return ${JSON.stringify(proxyDirective(route))};
  }
  return "DIRECT";
}`;
}

function proxyConfig(input) {
  const route = validateRoute(input);
  if (route.mode !== 'proxy') return { mode: route.mode };
  return { mode: 'pac_script', pacScript: 'data:application/x-ns-proxy-autoconfig;base64,' + Buffer.from(makePac(route)).toString('base64') };
}

async function applyRoute(ses, input, { close = false } = {}) {
  const route = validateRoute(input);
  await ses.setProxy(proxyConfig(route));
  if (route.mode === 'proxy') {
    // setProxy success alone doesn't prove Chromium accepted the PAC.
    const [player, catalog] = await Promise.all([
      ses.resolveProxy(PLAYER_TEST_URL), ses.resolveProxy(MKW_TEST_URL)
    ]);
    if (player !== proxyDirective(route) || catalog !== 'DIRECT') {
      throw new Error('Chromium не подтвердил изолированный маршрут.');
    }
  }
  if (close) await ses.closeAllConnections();
  return route;
}

async function probe(ses, url, expectedType, timeout = 8000) {
  const controller = new AbortController();
  const start = Date.now();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await ses.fetch(url, {
      method: 'GET', cache: 'no-store', credentials: 'omit',
      redirect: 'error', signal: controller.signal
    });
    const type = response.headers.get('content-type') || '';
    // Only check headers of the catalog and official player script; never
    // request an audio/video record or follow redirects.
    if (response.body) void response.body.cancel().catch(() => {});
    return { ok: response.ok && expectedType.test(type), status: response.status, ms: Date.now() - start };
  } catch {
    return { ok: false, status: null, ms: Date.now() - start, timedOut: controller.signal.aborted };
  } finally { clearTimeout(timer); }
}

async function checkConnection(ses) {
  const [catalog, player] = await Promise.all([
    probe(ses, MKW_TEST_URL, /text\/html/i),
    probe(ses, PLAYER_TEST_URL, /(?:javascript|ecmascript)/i)
  ]);
  return { catalog, player };
}

module.exports = { DEFAULT_ROUTE, PLAYER_DOMAINS, PLAYER_TEST_URL, MKW_TEST_URL, validateRoute, makePac, proxyConfig, applyRoute, checkConnection };
