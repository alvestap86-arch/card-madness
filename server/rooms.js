'use strict';
/**
 * rooms.js — Gestion de salas, lobby, chat y conduccion del motor de poker.
 */

const crypto = require('crypto');
const { PokerEngine, MAX_PLAYERS, START_CHIPS } = require('./engine');
const { BlackjackEngine } = require('./blackjack');
const { Flip7Engine } = require('./flip7');
const { UnoEngine } = require('./uno');
const { LiarEngine } = require('./liar');
const { DominoEngine } = require('./domino');
const { PoolEngine } = require('./pool');
const { GolfEngine } = require('./golf');
const { HockeyEngine } = require('./hockey');

const MODES = ['holdem', 'draw', 'blackjack', 'flip7', 'uno', 'liar', 'domino', 'pool', 'golf', 'hockey'];
const MODE_LABEL = {
  holdem: "Texas Hold'em (2 cartas + mesa)",
  draw: 'Cinco cartas con descarte',
  blackjack: 'Blackjack contra la banca',
  flip7: 'Flip 7',
  uno: 'UNO',
  liar: 'El Mentiroso',
  domino: 'Domino'
};

/** Crea el motor que corresponde al juego elegido. */
const ENGINES = {
  blackjack: BlackjackEngine,
  flip7: Flip7Engine,
  uno: UnoEngine,
  liar: LiarEngine,
  domino: DominoEngine,
  pool: PoolEngine,
  golf: GolfEngine,
  hockey: HockeyEngine
};
function makeEngine(mode, emit) {
  const Cls = ENGINES[mode];
  return Cls ? new Cls(mode, emit) : new PokerEngine(mode, emit);
}

const num = (v, d) => (Number.isFinite(+v) && +v > 0 ? +v : d);
const TURN_MS        = num(process.env.TURN_MS, 30000);        // tiempo por turno
const DRAW_MS        = num(process.env.DRAW_MS, 35000);        // tiempo de la fase de descarte
const BET_MS         = num(process.env.BET_MS, 20000);         // tiempo para apostar en blackjack
const SHOWDOWN_MS    = num(process.env.SHOWDOWN_MS, 7000);     // pausa tras showdown
const QUICK_END_MS   = num(process.env.QUICK_END_MS, 3500);    // pausa sin showdown
const START_DELAY_MS = num(process.env.START_DELAY_MS, 3000);  // cuenta atras
const GRACE_MS       = 60000;  // margen de reconexion
const MAX_ROOMS      = 200;
const MAX_CHAT       = 60;
const MAX_IMG_BYTES  = 400 * 1024;

const uid = () => crypto.randomBytes(9).toString('base64url');

function sanitizeName(raw, fallback = 'Jugador', maxLen = 16) {
  let s = String(raw == null ? '' : raw)
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  if (!s) s = fallback;
  return s;
}

/** Los nombres de sala admiten mas caracteres que los de jugador. */
function sanitizeRoomName(raw) { return sanitizeName(raw, 'Sala de poker', 24); }

function sanitizeText(raw, max = 300) {
  return String(raw == null ? '' : raw)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .slice(0, max);
}

class Room {
  constructor(manager, opts) {
    this.manager = manager;
    this.id = uid();
    this.code = manager.freshCode();
    this.name = sanitizeRoomName(opts.roomName);
    this.isPrivate = !!opts.isPrivate;
    this.mode = MODES.includes(opts.mode) ? opts.mode : 'holdem';
    this.hostId = null;
    this.createdAt = Date.now();
    this.chat = [];
    this.phase = 'lobby';          // lobby | countdown | playing
    this.clients = new Map();      // playerId -> { ws, token, ready, disconnectAt }
    this.engine = makeEngine(this.mode, evt => this.onEngineEvent(evt));
    this.engine.turnMs = TURN_MS;
    this.engine.drawMs = this.mode === 'blackjack' ? BET_MS : DRAW_MS;
    this.timerKind = null;
    this.timerAt = 0;
    this.countdownEnd = 0;
    this.closed = false;
  }

  // -------------------------------------------------------------- jugadores
  get playerCount() { return this.engine.livePlayers().length; }

  isFull() { return this.playerCount >= MAX_PLAYERS; }

  addPlayer(ws, name, token) {
    if (this.isFull()) return { ok: false, error: 'La sala esta llena' };
    const player = this.engine.addPlayer(uid(), sanitizeName(name));
    if (!player) return { ok: false, error: 'La sala esta llena' };
    // Quien entra con la partida en marcha espera a la siguiente mano
    if (this.phase === 'playing') player.sittingOut = false;
    this.clients.set(player.id, { ws, token: token || uid(), ready: false, disconnectAt: 0 });
    if (!this.hostId) this.hostId = player.id;
    ws.playerId = player.id;
    ws.roomId = this.id;
    this.sysChat(`${player.name} ha entrado en la sala`);
    return { ok: true, player };
  }

  reconnect(ws, token) {
    for (const [pid, c] of this.clients) {
      if (c.token === token && c.disconnectAt) {
        c.ws = ws; c.disconnectAt = 0;
        const p = this.engine.getPlayer(pid);
        if (p) p.connected = true;
        ws.playerId = pid; ws.roomId = this.id;
        this.sysChat(`${p ? p.name : 'Un jugador'} se ha reconectado`);
        this.broadcastState();
        return pid;
      }
    }
    return null;
  }

  markDisconnected(playerId) {
    const c = this.clients.get(playerId);
    if (!c) return;
    c.ws = null;
    c.disconnectAt = Date.now();
    c.ready = false;
    const p = this.engine.getPlayer(playerId);
    if (p) {
      p.connected = false;
      this.sysChat(`${p.name} ha perdido la conexion`);
    }
    // Si era su turno, resuelve de inmediato
    if (this.engine.handActive && this.engine.turnIndex >= 0 &&
        this.engine.players[this.engine.turnIndex] &&
        this.engine.players[this.engine.turnIndex].id === playerId) {
      this.engine.handleTimeout();
      this.syncTimers();
    }
    this.broadcastState();
  }

  removePlayer(playerId, silent) {
    const p = this.engine.getPlayer(playerId);
    if (!p) return;
    const name = p.name;
    this.engine.removePlayer(playerId);
    this.clients.delete(playerId);
    if (!silent) this.sysChat(`${name} ha salido de la sala`);
    if (this.hostId === playerId) {
      const next = this.engine.livePlayers().filter(p => this.clients.has(p.id))[0];
      this.hostId = next ? next.id : null;
    }
    if (this.playerCount === 0) { this.manager.destroyRoom(this.id); return; }
    if (this.phase === 'playing' && this.engine.eligiblePlayers().length < this.minPlayers && !this.engine.handActive) {
      this.stopGame('No quedan suficientes jugadores');
    }
    this.syncTimers();
    this.broadcastState();
  }

  // -------------------------------------------------------------- chat
  sysChat(text) {
    this.pushChat({ id: uid(), kind: 'system', text, t: Date.now() });
  }

  pushChat(msg) {
    this.chat.push(msg);
    if (this.chat.length > MAX_CHAT) this.chat.shift();
    this.broadcast({ t: 'chat', msg });
  }

  handleChat(playerId, payload) {
    const p = this.engine.getPlayer(playerId);
    const c = this.clients.get(playerId);
    if (!p || !c) return;
    const now = Date.now();
    c.chatTimes = (c.chatTimes || []).filter(x => now - x < 5000);
    if (c.chatTimes.length >= 6) return this.send(playerId, { t: 'error', msg: 'Vas demasiado rapido en el chat' });
    c.chatTimes.push(now);

    if (payload.image) {
      const data = String(payload.image);
      const m = /^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);
      if (!m) return this.send(playerId, { t: 'error', msg: 'Formato de imagen no valido' });
      if (data.length > MAX_IMG_BYTES) return this.send(playerId, { t: 'error', msg: 'Imagen demasiado grande (max 300 KB)' });
      if (now - (c.lastImage || 0) < 3000) return this.send(playerId, { t: 'error', msg: 'Espera unos segundos entre imagenes' });
      c.lastImage = now;
      this.pushChat({ id: uid(), kind: 'image', from: p.name, fromId: p.id, image: data, t: now });
      return;
    }
    const text = sanitizeText(payload.text).trim();
    if (!text) return;
    this.pushChat({ id: uid(), kind: 'text', from: p.name, fromId: p.id, text, t: now });
  }

  // -------------------------------------------------------------- partida
  setReady(playerId, value) {
    const c = this.clients.get(playerId);
    if (!c) return;
    if (this.phase === 'playing') return;
    c.ready = !!value;
    this.checkStart();
    this.broadcastState();
  }

  setMode(playerId, mode) {
    if (playerId !== this.hostId) return this.send(playerId, { t: 'error', msg: 'Solo el anfitrion puede cambiar el modo' });
    if (this.phase !== 'lobby') return this.send(playerId, { t: 'error', msg: 'La partida ya esta en marcha' });
    if (!MODES.includes(mode) || mode === this.mode) return;

    const prev = this.engine;
    this.mode = mode;
    // Cambiar de juego implica cambiar de motor: se conservan jugadores y fichas
    this.engine = makeEngine(this.mode, evt => this.onEngineEvent(evt));
    this.engine.turnMs = TURN_MS;
    this.engine.drawMs = this.mode === 'blackjack' ? BET_MS : DRAW_MS;
    for (const old of prev.players) {
      const np = this.engine.addPlayer(old.id, old.name);
      if (np) { np.chips = old.chips; np.connected = old.connected; np.awaitingRebuy = old.awaitingRebuy; }
    }
    for (const c of this.clients.values()) c.ready = false;
    this.clearTimer();
    this.phase = 'lobby';
    this.sysChat(`Modo de juego: ${MODE_LABEL[this.mode]}`);
    this.broadcastState();
  }

  readyCount() {
    let n = 0;
    for (const [pid, c] of this.clients) if (c.ready && !c.disconnectAt) n++;
    return n;
  }

  get minPlayers() { return this.engine.minPlayers || 2; }

  allReady() {
    const active = [...this.clients.entries()].filter(([, c]) => !c.disconnectAt);
    return active.length >= this.minPlayers && active.every(([, c]) => c.ready);
  }

  checkStart() {
    if (this.phase === 'playing') return;
    if (this.allReady()) {
      if (this.phase !== 'countdown') {
        this.phase = 'countdown';
        this.countdownEnd = Date.now() + START_DELAY_MS;
        this.setTimer('countdown', START_DELAY_MS);
      }
    } else if (this.phase === 'countdown') {
      this.phase = 'lobby';
      this.countdownEnd = 0;
      this.clearTimer();
    }
  }

  beginGame() {
    this.phase = 'playing';
    this.countdownEnd = 0;
    for (const p of this.engine.players) { p.chips = p.chips > 0 ? p.chips : START_CHIPS; p.awaitingRebuy = false; }
    this.sysChat('La partida comienza. Buena suerte.');
    this.nextHand();
  }

  stopGame(reason) {
    this.phase = 'lobby';
    this.clearTimer();
    this.engine.handActive = false;
    this.engine.stage = 'idle';
    this.engine.turnIndex = -1;
    for (const c of this.clients.values()) c.ready = false;
    if (reason) this.sysChat(reason);
    this.broadcastState();
  }

  nextHand() {
    if (this.closed) return;
    if (this.phase !== 'playing') return;
    // Expulsa a los desconectados que agotaron el margen
    for (const [pid, c] of [...this.clients]) {
      if (c.disconnectAt && Date.now() - c.disconnectAt > GRACE_MS) this.removePlayer(pid, true);
    }
    if (this.closed || this.phase !== 'playing') return;
    if (this.engine.eligiblePlayers().length < this.minPlayers) {
      const waiting = this.engine.players.filter(p => p.awaitingRebuy).length;
      this.stopGame(waiting ? 'Partida en pausa: faltan jugadores con fichas' : 'Partida terminada: no hay suficientes jugadores');
      return;
    }
    const r = this.engine.startHand();
    if (!r.ok) { this.stopGame(r.error); return; }
    this.syncTimers();
    this.broadcastState();
  }

  onEngineEvent(evt) {
    if (evt.type === 'betPhase' || evt.type === 'drawPhase' || evt.type === 'turn') {
      // el temporizador se ajusta desde syncTimers tras la accion
    }
    if (evt.type === 'handEnd') {
      const hadShowdown = (this.engine.lastShowdown && this.engine.lastShowdown.reveal) ||
        (this.engine.lastResults && !this.engine.lastResults.empty);
      const wait = hadShowdown ? SHOWDOWN_MS : QUICK_END_MS;
      this.clearTimer();
      this.setTimer('interhand', wait);
      // Avisa a quien se quedo sin fichas
      for (const p of this.engine.players) {
        if (p.awaitingRebuy) this.send(p.id, { t: 'rebuyOffer', chips: START_CHIPS });
      }
      setTimeout(() => this.broadcastState(), 20);
    }
  }

  /** Ajusta el temporizador segun el estado del motor. */
  syncTimers() {
    // Una tirada de billar en curso manda sobre cualquier otro plazo
    if (this.engine.simPending) { this.setTimer('sim', 0); return; }
    if (!this.engine.handActive) return;
    const dl = this.engine.actionDeadline;
    if (!dl) { this.clearTimer(); return; }
    const ms = Math.max(500, dl - Date.now());
    this.setTimer('turn', ms);
  }

  /**
   * Programa el unico temporizador de la sala. No recibe una funcion porque
   * el tipo basta para saber que hacer: asi el estado se puede guardar y
   * recuperar, que es lo que necesita el despliegue en Cloudflare.
   */
  setTimer(kind, ms) {
    this.clearTimer();
    this.timerKind = kind;
    this.timerAt = Date.now() + ms;
    this.manager.schedule(this, ms);
  }

  clearTimer() {
    this.timerKind = null;
    this.timerAt = 0;
    this.manager.unschedule(this);
  }

  /** Lo llama el anfitrion (Node o Durable Object) cuando vence el plazo. */
  fireTimer() {
    const kind = this.timerKind;
    this.timerKind = null;
    this.timerAt = 0;
    try {
      if (kind === 'countdown') this.beginGame();
      else if (kind === 'interhand') this.nextHand();
      else if (kind === 'turn') {
        this.engine.handleTimeout();
        this.syncTimers();
        this.broadcastState();
      } else if (kind === 'sim') {
        // Billar: la tirada se calcula por tramos para no pasarse del
        // tiempo de CPU que da Cloudflare en cada mensaje.
        const fin = this.engine.stepSim ? this.engine.stepSim() : true;
        if (!fin) { this.setTimer('sim', 0); return; }
        this.syncTimers();
        this.broadcastState();
      }
    } catch (e) { console.error('[timer]', kind, e); }
  }

  /**
   * Canal de tiempo real del air hockey. No guarda nada ni toca el estado de
   * la sala: solo reparte a los demas la posicion del mazo de quien escribe,
   * o la del disco si es el anfitrion. Va aparte de 'action' justamente para
   * que estos mensajes, que son muchos y efimeros, no provoquen un reenvio
   * del estado completo ni queden en el registro.
   */
  handleRealtime(playerId, m) {
    if (this.phase !== 'playing') return;
    if (this.mode !== 'hockey') return;
    const p = this.engine.getPlayer(playerId);
    if (!p) return;

    const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
    const k = m.k;

    if (k === 'm') {
      const x = num(m.x), y = num(m.y);
      if (x === null || y === null) return;
      this.broadcastExcept(playerId, { t: 'rt', k: 'm', id: playerId, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
      return;
    }

    if (k === 'p') {
      // Solo el anfitrion lleva el disco
      if (playerId !== this.engine.hostId) return;
      const x = num(m.x), y = num(m.y), vx = num(m.vx), vy = num(m.vy);
      if (x === null || y === null || vx === null || vy === null) return;
      this.broadcastExcept(playerId, {
        t: 'rt', k: 'p', id: playerId,
        x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10,
        vx: Math.round(vx), vy: Math.round(vy),
        f: Number(m.f) || 0
      });
    }
  }

  /** Manda un mensaje a todos menos a uno. */
  broadcastExcept(playerId, msg) {
    const raw = JSON.stringify(msg);
    for (const [pid, c] of this.clients) {
      if (pid === playerId) continue;
      if (c && c.ws && c.ws.readyState === 1) {
        try { c.ws.send(raw); } catch (_) {}
      }
    }
  }

  handleAction(playerId, action, amount) {
    if (this.phase !== 'playing') return this.send(playerId, { t: 'error', msg: 'La partida no esta en curso' });
    const res = this.engine.act(playerId, action, amount);
    if (!res.ok) return this.send(playerId, { t: 'error', msg: res.error });
    this.syncTimers();
    this.broadcastState();
  }

  handleDiscard(playerId, indices) {
    if (this.phase !== 'playing') return;
    const res = this.engine.discard(playerId, indices);
    if (!res.ok) return this.send(playerId, { t: 'error', msg: res.error });
    if (this.engine.stage === 'draw') {
      // sigue esperando a otros: mantiene el temporizador de descarte
      this.broadcastState();
    } else {
      this.syncTimers();
      this.broadcastState();
    }
  }

  handleRebuy(playerId, accept) {
    const p = this.engine.getPlayer(playerId);
    if (!p || !p.awaitingRebuy) return;
    if (accept) {
      p.chips = START_CHIPS;
      p.awaitingRebuy = false;
      p.sittingOut = false;
      this.sysChat(`${p.name} vuelve a entrar con ${START_CHIPS} fichas`);
      if (this.phase === 'lobby' && this.engine.eligiblePlayers().length >= 2) {
        // deja que vuelvan a marcar listo
      }
      this.broadcastState();
    } else {
      this.sysChat(`${p.name} se retira de la mesa`);
      this.send(playerId, { t: 'leftTable' });
      this.removePlayer(playerId);
    }
  }

  // -------------------------------------------------------------- envio
  send(playerId, msg) {
    const c = this.clients.get(playerId);
    if (c && c.ws && c.ws.readyState === 1) {
      try { c.ws.send(JSON.stringify(msg)); } catch (_) {}
    }
  }

  broadcast(msg) {
    const raw = JSON.stringify(msg);
    for (const c of this.clients.values()) {
      if (c.ws && c.ws.readyState === 1) { try { c.ws.send(raw); } catch (_) {} }
    }
  }

  broadcastState() {
    for (const pid of this.clients.keys()) this.send(pid, { t: 'state', state: this.stateFor(pid) });
    this.manager.broadcastRoomList();
    this.manager.touch();
  }

  summary() {
    return {
      id: this.id,
      name: this.name,
      isPrivate: this.isPrivate,
      mode: this.mode,
      players: this.playerCount,
      max: MAX_PLAYERS,
      phase: this.phase,
      host: (this.engine.getPlayer(this.hostId) || {}).name || '-'
    };
  }

  /** Vuelca la sala a datos planos (para hibernar en Cloudflare). */
  serialize() {
    const clients = {};
    for (const [pid, c] of this.clients) {
      clients[pid] = { token: c.token, ready: !!c.ready, disconnectAt: c.disconnectAt || 0 };
    }
    return {
      id: this.id, code: this.code, name: this.name,
      isPrivate: this.isPrivate, mode: this.mode, hostId: this.hostId,
      createdAt: this.createdAt, chat: this.chat, phase: this.phase,
      countdownEnd: this.countdownEnd,
      timerKind: this.timerKind, timerAt: this.timerAt,
      clients,
      engineKind: this.mode === 'blackjack' ? 'blackjack' : 'poker',
      engine: JSON.parse(JSON.stringify(this.engine))
    };
  }

  /** Reconstruye una sala a partir de los datos de serialize(). */
  static deserialize(manager, d) {
    const room = new Room(manager, { roomName: d.name, isPrivate: d.isPrivate, mode: d.mode });
    room.id = d.id; room.code = d.code; room.name = d.name;
    room.isPrivate = d.isPrivate; room.mode = d.mode; room.hostId = d.hostId;
    room.createdAt = d.createdAt; room.chat = d.chat || []; room.phase = d.phase;
    room.countdownEnd = d.countdownEnd || 0;
    room.timerKind = d.timerKind || null;
    room.timerAt = d.timerAt || 0;
    // Los jugadores no tienen metodos propios: basta con copiar los datos
    Object.assign(room.engine, d.engine);
    room.engine.emit = evt => room.onEngineEvent(evt);
    room.clients = new Map();
    for (const pid of Object.keys(d.clients || {})) {
      const c = d.clients[pid];
      room.clients.set(pid, { ws: null, token: c.token, ready: c.ready, disconnectAt: c.disconnectAt || Date.now() });
    }
    return room;
  }

  stateFor(playerId) {
    const game = this.engine.publicState();
    const you = this.engine.youState(playerId);
    if (you) you.isHost = you.id === this.hostId;
    return {
      room: {
        id: this.id,
        name: this.name,
        code: this.code,
        isPrivate: this.isPrivate,
        mode: this.mode,
        phase: this.phase,
        hostId: this.hostId,
        countdownEnd: this.countdownEnd,
        max: MAX_PLAYERS,
        min: this.minPlayers
      },
      lobby: this.engine.livePlayers().map(p => ({
        id: p.id, name: p.name,
        ready: !!(this.clients.get(p.id) || {}).ready,
        connected: p.connected,
        chips: p.chips,
        awaitingRebuy: p.awaitingRebuy
      })),
      game,
      you: you
    };
  }
}

class RoomManager {
  /**
   * @param {{schedule?:Function, unschedule?:Function, persist?:Function}} host
   *   Enganches del entorno. En Node se usan setTimeout; en Cloudflare,
   *   las alarmas del Durable Object.
   */
  constructor(host) {
    this.rooms = new Map();
    this.lobbySockets = new Set();
    this.host = host || null;
    this.timers = new Map();   // solo se usa en Node
  }

  schedule(room, ms) {
    if (this.host && this.host.schedule) return this.host.schedule(room, ms);
    this.unschedule(room);
    const t = setTimeout(() => { this.timers.delete(room.id); room.fireTimer(); }, ms);
    this.timers.set(room.id, t);
  }

  unschedule(room) {
    if (this.host && this.host.unschedule) return this.host.unschedule(room);
    const t = this.timers.get(room.id);
    if (t) { clearTimeout(t); this.timers.delete(room.id); }
  }

  /** Avisa al entorno de que el estado ha cambiado y conviene guardarlo. */
  touch() { if (this.host && this.host.persist) this.host.persist(); }

  /** Dispara los temporizadores vencidos. Devuelve el proximo plazo o 0. */
  runDueTimers(now) {
    now = now || Date.now();
    let next = 0;
    for (const room of [...this.rooms.values()]) {
      if (room.timerKind && room.timerAt && room.timerAt <= now) room.fireTimer();
    }
    for (const room of this.rooms.values()) {
      if (room.timerKind && room.timerAt) next = next ? Math.min(next, room.timerAt) : room.timerAt;
    }
    return next;
  }

  freshCode() {
    let code;
    let guard = 0;
    do {
      code = String(Math.floor(10000 + Math.random() * 90000));
      if (++guard > 500) break;
    } while ([...this.rooms.values()].some(r => r.code === code));
    return code;
  }

  createRoom(opts) {
    if (this.rooms.size >= MAX_ROOMS) return null;
    const room = new Room(this, opts);
    this.rooms.set(room.id, room);
    return room;
  }

  destroyRoom(id) {
    const r = this.rooms.get(id);
    if (!r) return;
    r.closed = true;
    r.clearTimer();
    this.rooms.delete(id);
    this.broadcastRoomList();
  }

  /** Vuelca todas las salas. */
  serialize() {
    return { rooms: [...this.rooms.values()].map(r => r.serialize()) };
  }

  /** Recupera las salas guardadas. */
  restore(data) {
    if (!data || !Array.isArray(data.rooms)) return;
    for (const rd of data.rooms) {
      try {
        const room = Room.deserialize(this, rd);
        this.rooms.set(room.id, room);
      } catch (e) { console.error('[restore]', e); }
    }
  }

  publicList() {
    return [...this.rooms.values()]
      .filter(r => r.playerCount > 0)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(r => r.summary());
  }

  findByCode(code) {
    const c = String(code || '').trim();
    return [...this.rooms.values()].find(r => r.code === c) || null;
  }

  broadcastRoomList() {
    const list = this.publicList();
    const raw = JSON.stringify({ t: 'rooms', list });
    for (const ws of this.lobbySockets) {
      if (ws.readyState === 1) { try { ws.send(raw); } catch (_) {} }
    }
  }

  /** Limpieza periodica de salas vacias o abandonadas. */
  sweep() {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      for (const [pid, c] of [...room.clients]) {
        if (c.disconnectAt && now - c.disconnectAt > GRACE_MS) room.removePlayer(pid, true);
      }
      if (room.playerCount === 0 && now - room.createdAt > 15000) this.destroyRoom(room.id);
    }
  }
}

module.exports = { RoomManager, Room, sanitizeName, sanitizeRoomName, sanitizeText, MAX_PLAYERS, TURN_MS, DRAW_MS, BET_MS, MODES };
