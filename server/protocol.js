'use strict';
/**
 * protocol.js — Protocolo de mensajes entre cliente y servidor.
 *
 * Es independiente del transporte: lo usan tanto el servidor Node (ws) como
 * el Durable Object de Cloudflare. Asi la logica del juego vive en un unico
 * sitio y no hay dos versiones que puedan desincronizarse.
 */

const { sanitizeName } = require('./rooms');

function sendTo(ws, msg) {
  if (!ws || ws.readyState !== 1) return;
  try { ws.send(JSON.stringify(msg)); } catch (_) {}
}

/** Datos que hay que recordar de cada socket (Cloudflare los guarda al hibernar). */
function attachmentOf(ws) {
  return { roomId: ws.roomId || null, playerId: ws.playerId || null, token: ws.token || null, name: ws.name || null };
}

function leaveCurrentRoom(manager, ws, silent) {
  if (!ws.roomId) return;
  const room = manager.rooms.get(ws.roomId);
  if (room && ws.playerId) room.removePlayer(ws.playerId, silent);
  ws.roomId = null;
  ws.playerId = null;
  manager.lobbySockets.add(ws);
}

/** Saluda a un socket recien conectado. */
function handleOpen(manager, ws) {
  ws.name = ws.name || 'Jugador';
  ws.msgTimes = [];
  manager.lobbySockets.add(ws);
  sendTo(ws, { t: 'welcome' });
  sendTo(ws, { t: 'rooms', list: manager.publicList() });
}

/** Procesa un mensaje entrante. `onAttach` avisa de que el socket cambio de sala. */
function handleMessage(manager, ws, raw, onAttach) {
  const now = Date.now();
  ws.msgTimes = (ws.msgTimes || []).filter(t => now - t < 1000);
  // Tope general, antes incluso de mirar el contenido
  if (ws.msgTimes.length > 140) return;
  ws.msgTimes.push(now);

  let m;
  try { m = JSON.parse(typeof raw === 'string' ? raw : raw.toString()); } catch (_) { return; }
  if (!m || typeof m.t !== 'string') return;

  // El air hockey manda posiciones muchas veces por segundo, asi que tiene su
  // propio cupo; el resto de mensajes sigue con el limite de siempre.
  if (m.t === 'rt') {
    ws.rtTimes = (ws.rtTimes || []).filter(t => now - t < 1000);
    if (ws.rtTimes.length > 60) return;
    ws.rtTimes.push(now);
  } else {
    ws.slowTimes = (ws.slowTimes || []).filter(t => now - t < 1000);
    if (ws.slowTimes.length > 40) return;
    ws.slowTimes.push(now);
  }

  const before = ws.roomId;
  try { dispatch(manager, ws, m); }
  catch (e) {
    console.error('[protocolo]', m.t, e);
    sendTo(ws, { t: 'error', msg: 'Error interno del servidor' });
  }
  if (onAttach && (ws.roomId !== before || m.t === 'hello')) onAttach(ws);
}

function dispatch(manager, ws, m) {
  const room = ws.roomId ? manager.rooms.get(ws.roomId) : null;

  switch (m.t) {
    case 'hello': {
      ws.name = sanitizeName(m.name);
      ws.token = typeof m.token === 'string' && m.token.length <= 64 ? m.token : null;
      // Si el jugador se cayo hace poco, vuelve a su asiento
      if (ws.token) {
        for (const r of manager.rooms.values()) {
          const pid = r.reconnect(ws, ws.token);
          if (pid) {
            manager.lobbySockets.delete(ws);
            sendTo(ws, { t: 'joined', roomId: r.id, playerId: pid, token: ws.token, code: r.code });
            sendTo(ws, { t: 'chatHistory', list: r.chat });
            sendTo(ws, { t: 'state', state: r.stateFor(pid) });
            return;
          }
        }
      }
      sendTo(ws, { t: 'rooms', list: manager.publicList() });
      break;
    }

    case 'listRooms':
      sendTo(ws, { t: 'rooms', list: manager.publicList() });
      break;

    case 'createRoom': {
      if (room) return sendTo(ws, { t: 'error', msg: 'Ya estas en una sala' });
      const r = manager.createRoom({ roomName: m.roomName, isPrivate: !!m.isPrivate, mode: m.mode });
      if (!r) return sendTo(ws, { t: 'error', msg: 'No se pueden crear mas salas ahora mismo' });
      const res = r.addPlayer(ws, m.name || ws.name, (typeof m.token === 'string' && m.token) || null);
      if (!res.ok) { manager.destroyRoom(r.id); return sendTo(ws, { t: 'error', msg: res.error }); }
      manager.lobbySockets.delete(ws);
      const c = r.clients.get(res.player.id);
      sendTo(ws, { t: 'joined', roomId: r.id, playerId: res.player.id, token: c.token, code: r.code });
      sendTo(ws, { t: 'chatHistory', list: r.chat });
      r.broadcastState();
      manager.broadcastRoomList();
      break;
    }

    case 'joinRoom': {
      if (room) return sendTo(ws, { t: 'error', msg: 'Ya estas en una sala' });
      let target = null;
      if (m.roomId) target = manager.rooms.get(m.roomId) || null;
      if (!target && m.code) target = manager.findByCode(m.code);
      if (!target) return sendTo(ws, { t: 'error', msg: 'No se encuentra la sala' });
      if (target.isPrivate && String(m.code || '').trim() !== target.code) {
        return sendTo(ws, { t: 'error', msg: 'Codigo de sala incorrecto' });
      }
      if (target.isFull()) return sendTo(ws, { t: 'error', msg: 'La sala esta llena (5/5)' });
      const res = target.addPlayer(ws, m.name || ws.name, (typeof m.token === 'string' && m.token) || null);
      if (!res.ok) return sendTo(ws, { t: 'error', msg: res.error });
      manager.lobbySockets.delete(ws);
      const c = target.clients.get(res.player.id);
      sendTo(ws, { t: 'joined', roomId: target.id, playerId: res.player.id, token: c.token, code: target.code });
      sendTo(ws, { t: 'chatHistory', list: target.chat });
      target.broadcastState();
      manager.broadcastRoomList();
      break;
    }

    case 'leaveRoom':
      leaveCurrentRoom(manager, ws);
      sendTo(ws, { t: 'left' });
      sendTo(ws, { t: 'rooms', list: manager.publicList() });
      break;

    case 'ready':      if (room) room.setReady(ws.playerId, m.value); break;
    case 'setMode':    if (room) room.setMode(ws.playerId, m.mode); break;
    case 'chat':       if (room) room.handleChat(ws.playerId, { text: m.text, image: m.image }); break;
    case 'action':     if (room) room.handleAction(ws.playerId, m.action, m.amount); break;
    case 'rt':         if (room) room.handleRealtime(ws.playerId, m); break;
    case 'discard':    if (room) room.handleDiscard(ws.playerId, m.indices); break;
    case 'rebuy':      if (room) room.handleRebuy(ws.playerId, !!m.accept); break;
    case 'ping':       sendTo(ws, { t: 'pong', now: Date.now() }); break;
    default: break;
  }
}

/** Un socket se ha cerrado. */
function handleClose(manager, ws) {
  manager.lobbySockets.delete(ws);
  if (!ws.roomId) return;
  const room = manager.rooms.get(ws.roomId);
  if (!room || !ws.playerId) return;
  if (room.phase === 'playing') room.markDisconnected(ws.playerId);
  else room.removePlayer(ws.playerId);
}

module.exports = { sendTo, handleOpen, handleMessage, handleClose, leaveCurrentRoom, attachmentOf };
