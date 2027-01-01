'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { validateRoute, makePac, proxyConfig, applyRoute, checkConnection, PLAYER_TEST_URL, MKW_TEST_URL } = require('../connection.cjs');

const route = { mode: 'proxy', type: 'socks5', host: '127.0.0.1', port: 1080 };

test('default and direct routes do not need an endpoint', () => {
  assert.deepEqual(proxyConfig({ mode: 'system', host: 'ignored' }), { mode: 'system' });
  assert.deepEqual(proxyConfig({ mode: 'direct' }), { mode: 'direct' });
  assert.deepEqual(validateRoute({ ...route, host: 'LOCALHOST', port: '1080' }), route);
});

test('rejects invalid endpoints and remote unencrypted proxies', () => {
  for (const host of ['https://localhost','127.0.0.1:8080','localhost;DIRECT','a@b.com','evil.com','127.0.0.1/','127.0.0.1\nfoo','127.0.0.2','[::1]']) {
    assert.throws(() => validateRoute({ ...route, host }), host);
  }
  for (const port of [0, -1, 65536, 1.1, '1;DIRECT', ' ', null, undefined]) {
    assert.throws(() => validateRoute({ ...route, port }));
  }
  assert.throws(() => validateRoute({ ...route, type: 'ftp' }));
  assert.throws(() => validateRoute({ ...route, type: 'https', host: '999.999.999.999' }));
  assert.deepEqual(validateRoute({ mode:'proxy',type:'https',host:'proxy.example.com',port:443 }), { mode:'proxy',type:'https',host:'proxy.example.com',port:443 });
});

test('PAC proxies only official player hosts and never falls back to DIRECT for those hosts', () => {
  const script = makePac(route);
  const scope = vm.createContext({});
  vm.runInContext(script, scope);
  for (const host of ['youtube.com','www.youtube.com','www.youtube-nocookie.com','rr1.googlevideo.com','i.ytimg.com','WWW.YouTube.COM.']) {
    assert.equal(scope.FindProxyForURL('https://' + host + '/', host),'SOCKS5 127.0.0.1:1080',host);
  }
  for (const host of ['mkwmusic.ru','firebase.googleapis.com','accounts.google.com','github.com','i.ytimg.com.evil.example','fake-youtube.com','youtube.com.example','127.0.0.1']) {
    assert.equal(scope.FindProxyForURL('https://' + host + '/',host),'DIRECT',host);
  }
  assert.equal(Buffer.from(proxyConfig(route).pacScript.split(',')[1],'base64').toString(),script);
});

test('route is verified before sockets are reset', async () => {
  const events=[];
  const ses = {
    async setProxy(config) { events.push(config.mode); },
    async resolveProxy(url) { events.push(url); return url === PLAYER_TEST_URL ? 'SOCKS5 127.0.0.1:1080' : 'DIRECT'; },
    async closeAllConnections() { events.push('close'); }
  };
  assert.deepEqual(await applyRoute(ses,route,{close:true}),route);
  assert.deepEqual(events,['pac_script',PLAYER_TEST_URL,MKW_TEST_URL,'close']);
  ses.resolveProxy = async () => 'DIRECT';
  await assert.rejects(applyRoute(ses,route,{close:true}),/Chromium/);
  assert.equal(events.at(-1),'pac_script');
});

test('diagnostic only uses fixed URLs without cookies or redirects and rejects HTML masquerading as script', async () => {
  const urls = [];
  const ses = { async fetch(url, options) {
    urls.push(url);
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    return new Response('fixture', {status:200,headers:{'content-type':'text/html'}});
  }};
  const result = await checkConnection(ses);
  assert.deepEqual(urls,[MKW_TEST_URL,PLAYER_TEST_URL]);
  assert.equal(result.catalog.ok,true);
  assert.equal(result.player.ok,false);
});

test('diagnostic handles transport failures without treating them as successful', async () => {
  const ses = { async fetch(url) {
    if(url === PLAYER_TEST_URL) throw new Error('test network error');
    return new Response('fixture',{status:503,headers:{'content-type':'text/html'}});
  }};
  const result = await checkConnection(ses);
  assert.equal(result.catalog.ok,false);
  assert.equal(result.catalog.status,503);
  assert.equal(result.player.ok,false);
  assert.equal(result.player.status,null);
});

test('connection settings bridge is confined to local sandboxed window', () => {
  const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  assert.match(read('main.cjs'), /event\.senderFrame\.url === CONNECTION_PAGE/);
  assert.match(read('main.cjs'), /partition: 'mkw-connection-ui', contextIsolation: true, nodeIntegration: false/);
  assert.doesNotMatch(read('preload.cjs'), /mkw:connection:(?:apply|check|get)/);
  assert.match(read('connection.html'), /default-src 'none'/);
  const bindings = {};
  vm.runInNewContext(read('connection-preload.cjs'),{
    require(name) {
      assert.equal(name,'electron');
      return { contextBridge:{ exposeInMainWorld(name,value){bindings[name]=value;} }, ipcRenderer:{ invoke() {} } };
    }
  });
  assert.deepEqual(Object.keys(bindings.mkwConnection).sort(),['apply','check','get']);
});
