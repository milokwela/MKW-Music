'use strict';

const net = require('node:net');
const { randomUUID } = require('node:crypto');

const PIPE_PREFIX = '\\\\?\\pipe\\discord-ipc-';

function packet(opcode, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(JSON.stringify(payload), 'utf8');
  const frame = Buffer.allocUnsafe(8 + body.length);
  frame.writeUInt32LE(opcode, 0);
  frame.writeUInt32LE(body.length, 4);
  body.copy(frame, 8);
  return frame;
}

function createDiscordPresence({ clientId, pid, onStatus } = {}) {
  let enabled = false;
  let socket = null;
  let ready = false;
  let trying = false;
  let reconnectTimer = null;
  let inputBuffer = Buffer.alloc(0);
  let current = null;
  let trackKey = '';
  let anchorMs = 0;
  let lastTime = 0;
  let lastAt = 0;
  let lastPlaying = false;
  let lastSignature = '';

  const report = (connected, message) => {
    try { if (typeof onStatus === 'function') onStatus({ connected, message }); } catch { /* optional UI */ }
  };

  function sendFrame(opcode, payload) {
    if (!socket || socket.destroyed) return false;
    try { socket.write(packet(opcode, payload)); return true; }
    catch { return false; }
  }

  function sendActivity(activity) {
    if (!ready) return;
    sendFrame(1, {
      cmd: 'SET_ACTIVITY',
      args: { pid: Number(pid) || process.pid, activity },
      nonce: randomUUID()
    });
  }

  function publish(force = false) {
    if (!ready) return;
    if (!current || !current.hasTrack || !current.title) {
      if (force || lastSignature !== '__empty__') sendActivity(null);
      lastSignature = '__empty__';
      return;
    }

    const activity = {
      type: 2,
      details: current.title.slice(0, 128),
      state: (current.artist || 'MKW Music').slice(0, 128),
      instance: false
    };
    if (current.playing) {
      const start = Math.floor(anchorMs / 1000);
      if (current.duration > 0) {
        activity.timestamps = {
          start: start,
          end: Math.floor((anchorMs + current.duration * 1000) / 1000)
        };
      } else {
        activity.timestamps = { start: start };
      }
    }

    const signature = [
      trackKey,
      current.playing ? 'playing' : 'paused',
      Math.round(current.duration),
      Math.floor(anchorMs / 1000)
    ].join('|');
    if (!force && signature === lastSignature) return;
    sendActivity(activity);
    lastSignature = signature;
  }

  function scheduleReconnect(delay = 10000) {
    if (!enabled || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
    if (reconnectTimer.unref) reconnectTimer.unref();
  }

  function onSocketClosed(target) {
    if (socket !== target) return;
    socket = null;
    ready = false;
    inputBuffer = Buffer.alloc(0);
    lastSignature = '';
    report(false, 'Ожидание Discord');
    scheduleReconnect();
  }

  function handlePayload(opcode, body, target) {
    if (opcode === 3) {
      if (socket === target && !target.destroyed) {
        try { target.write(packet(4, body)); } catch { target.destroy(); }
      }
      return;
    }
    if (opcode === 2) {
      target.end();
      return;
    }
    if (opcode !== 1) return;

    let message;
    try { message = JSON.parse(body.toString('utf8')); }
    catch { return; }
    if (message && message.evt === 'READY') {
      ready = true;
      lastSignature = '';
      report(true, 'Discord подключён · Rich Presence активен');
      publish(true);
    } else if (message && message.cmd === 'ERROR') {
      report(false, (message.data && message.data.message) || 'Discord отклонил запрос Rich Presence');
    }
  }

  function handleData(chunk, target) {
    if (socket !== target) return;
    inputBuffer = Buffer.concat([inputBuffer, chunk]);
    while (inputBuffer.length >= 8) {
      const opcode = inputBuffer.readUInt32LE(0);
      const length = inputBuffer.readUInt32LE(4);
      if (length > 8 * 1024 * 1024) { target.destroy(); return; }
      if (inputBuffer.length < 8 + length) return;
      const body = inputBuffer.subarray(8, 8 + length);
      inputBuffer = inputBuffer.subarray(8 + length);
      handlePayload(opcode, body, target);
    }
  }

  function tryPipe(index) {
    if (!enabled) { trying = false; return; }
    if (index >= 10) {
      trying = false;
      report(false, 'Discord не запущен — подключение повторится автоматически');
      scheduleReconnect();
      return;
    }

    const target = net.createConnection(PIPE_PREFIX + index);
    let finished = false;
    let connectTimeout = null;
    const fail = () => {
      if (finished) return;
      finished = true;
      if (connectTimeout) clearTimeout(connectTimeout);
      target.removeListener('connect', connected);
      target.destroy();
      tryPipe(index + 1);
    };
    const connected = () => {
      if (finished) return;
      finished = true;
      if (connectTimeout) clearTimeout(connectTimeout);
      target.removeListener('error', fail);
      if (!enabled) { target.destroy(); trying = false; return; }
      socket = target;
      trying = false;
      target.setNoDelay(true);
      target.on('data', (data) => handleData(data, target));
      target.on('error', () => target.destroy());
      target.on('close', () => onSocketClosed(target));
      try {
        target.write(packet(0, { v: 1, client_id: String(clientId) }));
      } catch {
        target.destroy();
      }
    };
    target.once('connect', connected);
    target.once('error', fail);
    connectTimeout = setTimeout(fail, 900);
    if (connectTimeout.unref) connectTimeout.unref();
  }

  function connect() {
    if (!enabled || socket || trying) return;
    trying = true;
    report(false, 'Подключение к Discord…');
    tryPipe(0);
  }

  function update(next = {}) {
    const title = typeof next.title === 'string' ? next.title.trim() : '';
    const artist = typeof next.artist === 'string' ? next.artist.trim() : '';
    const hasTrack = next.hasTrack === true && Boolean(title);
    if (!hasTrack) {
      current = null;
      trackKey = '';
      anchorMs = 0;
      lastTime = 0;
      lastAt = 0;
      lastPlaying = false;
      if (ready && lastSignature !== '__empty__') publish(true);
      lastSignature = '__empty__';
      return;
    }

    const now = Date.now();
    const time = Math.max(0, Number.isFinite(Number(next.time)) ? Number(next.time) : 0);
    const duration = Math.max(0, Number.isFinite(Number(next.duration)) ? Number(next.duration) : 0);
    const playing = next.playing === true;
    const nextTrackKey = String(next.trackId || '') + '|' + title + '|' + artist;
    const newTrack = nextTrackKey !== trackKey;
    // In YouTube mode the duration often appears a little after the first playback event.
    // Publish again when it becomes known so Discord receives both start and end timestamps.
    const previousDuration = current ? Number(current.duration) || 0 : 0;
    const durationChanged = !newTrack && Math.abs(duration - previousDuration) >= 1;
    const expected = lastTime + (lastPlaying ? (now - lastAt) / 1000 : 0);
    const seeked = !newTrack && playing && lastPlaying && lastAt > 0 && Math.abs(time - expected) > 1.25;
    const resumed = !newTrack && playing && !lastPlaying;
    const playbackChanged = !newTrack && playing !== lastPlaying;

    if (newTrack || seeked || resumed) anchorMs = now - time * 1000;
    trackKey = nextTrackKey;
    current = { hasTrack: true, title, artist, playing, time, duration };
    lastTime = time;
    lastAt = now;
    lastPlaying = playing;

    if (newTrack || seeked || resumed || playbackChanged || durationChanged || lastSignature === '') publish();
    if (enabled && !ready) connect();
  }

  function setEnabled(value) {
    const next = value === true;
    if (enabled === next) return;
    enabled = next;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (!enabled) {
      if (ready) sendActivity(null);
      ready = false;
      trying = false;
      lastSignature = '';
      const old = socket;
      socket = null;
      if (old && !old.destroyed) old.end();
      report(false, 'Discord Rich Presence выключен');
      return;
    }
    report(false, 'Подключение к Discord…');
    connect();
  }

  function close() {
    enabled = false;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (ready) sendActivity(null);
    ready = false;
    const old = socket;
    socket = null;
    if (old && !old.destroyed) old.end();
  }

  return { update, setEnabled, close, connect };
}

module.exports = { createDiscordPresence };
