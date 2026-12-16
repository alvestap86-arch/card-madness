/**
 * hub.js — Durable Object que aloja todas las salas.
 *
 * Por que un unico objeto y no uno por sala:
 *   el lobby tiene que listar las salas de todos, y repartirlas en objetos
 *   distintos obligaria a llamadas cruzadas constantes. Para una partida
 *   entre amigos, un solo objeto es mas simple y gasta mucha menos cuota.
 *
 * Hibernacion: se usa la API de hibernacion de WebSockets para que Cloudflare
 * pueda descargar el objeto de memoria mientras nadie juega. Por eso:
 *   - el estado se guarda en storage despues de cada cambio,
 *   - los temporizadores son alarmas del propio objeto (no setTimeout),
 *   - cada socket lleva pegados sus datos para reconstruir la sala al volver.
 */

import { DurableObject } from 'cloudflare:workers';
import { RoomManager } from '../server/rooms.js';
import { handleOpen, handleMessage, handleClose, attachmentOf } from '../server/protocol.js';

const SWEEP_MS = 20000;   // barrido periodico de salas vacias

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.dirty = false;

    this.manager = new RoomManager({
      schedule: () => this.syncAlarm(),
      unschedule: () => this.syncAlarm(),
      persist: () => { this.dirty = true; }
    });

    // Nada responde hasta que el estado este recuperado
    ctx.blockConcurrencyWhile(async () => { await this.load(); });
  }

  // ------------------------------------------------------------- estado
  async load() {
    const data = await this.ctx.storage.get('hub');
    if (data) {
      try { this.manager.restore(data); }
      catch (e) { console.error('[hub] no se pudo recuperar el estado', e); }
    }
    // Vuelve a enganchar los sockets que seguian abiertos
    for (const ws of this.ctx.getWebSockets()) {
      let att = null;
      try { att = ws.deserializeAttachment(); } catch (_) {}
      this.rewire(ws, att || {});
    }
  }

  /** Devuelve a un socket su identidad y su sitio en la sala. */
  rewire(ws, att) {
    ws.name = att.name || 'Jugador';
    ws.token = att.token || null;
    ws.msgTimes = [];
    const room = att.roomId ? this.manager.rooms.get(att.roomId) : null;
    const client = room && att.playerId ? room.clients.get(att.playerId) : null;
    if (room && client) {
      ws.roomId = att.roomId;
      ws.playerId = att.playerId;
      client.ws = ws;
      client.disconnectAt = 0;
      const p = room.engine.getPlayer(att.playerId);
      if (p) p.connected = true;
    } else {
      ws.roomId = null;
      ws.playerId = null;
      this.manager.lobbySockets.add(ws);
    }
  }

  attach(ws) {
    try { ws.serializeAttachment(attachmentOf(ws)); } catch (_) {}
  }

  async save() {
    if (!this.dirty) return;
    this.dirty = false;
    await this.ctx.storage.put('hub', this.manager.serialize());
  }

  // ------------------------------------------------------------- alarmas
  /** Deja programada la alarma en el plazo mas proximo que haya pendiente. */
  syncAlarm() {
    this.alarmPending = true;
  }

  async applyAlarm() {
    let next = 0;
    for (const room of this.manager.rooms.values()) {
      if (room.timerKind && room.timerAt) next = next ? Math.min(next, room.timerAt) : room.timerAt;
    }
    // Siempre hay una alarma de fondo mientras existan salas, para el barrido
    const sweepAt = this.manager.rooms.size ? Date.now() + SWEEP_MS : 0;
    const at = next && sweepAt ? Math.min(next, sweepAt) : (next || sweepAt);
    const current = await this.ctx.storage.getAlarm();
    if (!at) {
      if (current) await this.ctx.storage.deleteAlarm();
      return;
    }
    if (!current || Math.abs(current - at) > 250) await this.ctx.storage.setAlarm(at);
  }

  async alarm() {
    this.manager.runDueTimers(Date.now());
    this.manager.sweep();
    this.dirty = true;
    await this.save();
    await this.applyAlarm();
  }

  /** Tareas comunes al final de cada interaccion. */
  async settle() {
    await this.save();
    if (this.alarmPending) { this.alarmPending = false; }
    await this.applyAlarm();
  }

  // ------------------------------------------------------------- conexiones
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json({
        ok: true,
        rooms: this.manager.rooms.size,
        sockets: this.ctx.getWebSockets().length
      });
    }
    if (url.pathname === '/api/rooms') {
      return Response.json(this.manager.publicList());
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Se esperaba una conexion WebSocket', { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    // Hibernacion: Cloudflare puede descargar el objeto sin cerrar el socket
    this.ctx.acceptWebSocket(server);
    handleOpen(this.manager, server);
    this.attach(server);
    await this.settle();

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    handleMessage(this.manager, ws, message, w => this.attach(w));
    this.dirty = true;
    await this.settle();
  }

  async webSocketClose(ws) {
    handleClose(this.manager, ws);
    this.dirty = true;
    await this.settle();
  }

  async webSocketError(ws) {
    handleClose(this.manager, ws);
    this.dirty = true;
    await this.settle();
  }
}
