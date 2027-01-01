'use strict';

const { app, session } = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const { applyRoute } = require('../connection.cjs');

const timer = setTimeout(() => { console.error('Electron route test timed out'); app.exit(1); }, 20000);
app.whenReady().then(async () => {
  const ses = session.fromPartition('mkw-route-test');
  for (const [type, host, port, directive] of [
    ['socks5','127.0.0.1',1080,'SOCKS5 127.0.0.1:1080'],
    ['http','127.0.0.1',8080,'PROXY 127.0.0.1:8080'],
    ['https','proxy.example.com',443,'HTTPS proxy.example.com:443']
  ]) {
    await applyRoute(ses,{mode:'proxy',type,host,port});
    assert.equal(await ses.resolveProxy('https://rr1.googlevideo.com/'),directive);
    assert.equal(await ses.resolveProxy('https://i.ytimg.com/'),directive);
    assert.equal(await ses.resolveProxy('https://mkwmusic.ru/'),'DIRECT');
    assert.equal(await ses.resolveProxy('https://accounts.google.com/'),'DIRECT');
    assert.equal(await ses.resolveProxy('https://github.com/'),'DIRECT');
    assert.equal(await ses.resolveProxy('https://youtube.com.example/'),'DIRECT');
  }
  // A local HTTP proxy fixture refuses CONNECT, proving the request reaches
  // the specified route and is not retried directly against the real service.
  let target = '';
  const fixture = http.createServer();
  fixture.on('connect', (req,socket) => {
    target = req.url;
    socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
  });
  await new Promise((resolve,reject) => fixture.listen(0,'127.0.0.1',resolve).once('error',reject));
  try {
    await applyRoute(ses,{mode:'proxy',type:'http',host:'127.0.0.1',port:fixture.address().port});
    await assert.rejects(ses.fetch('https://www.youtube.com/iframe_api',{
      signal:AbortSignal.timeout(6000), credentials:'omit', cache:'no-store'
    }));
    assert.equal(target,'www.youtube.com:443');
  } finally { fixture.close(); }
  await applyRoute(ses,{mode:'direct'});
  assert.equal(await ses.resolveProxy('https://www.youtube.com/iframe_api'),'DIRECT');
  await applyRoute(ses,{mode:'system'});
  console.log('Electron route isolation passed (no audio or video fetched)');
  clearTimeout(timer);
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timer); app.exit(1); });
