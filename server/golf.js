'use strict';
/**
 * golf.js — Minigolf 2D, hasta 5 jugadores.
 *
 * Recorrido de nueve hoyos. En cada hoyo todos juegan por turnos, un golpe
 * cada uno, hasta que la bola entra o se agota el limite de golpes. Gana
 * quien menos golpes sume al final del recorrido.
 *
 * Como en el billar, la fisica vive en un archivo compartido
 * (public/js/golf-sim.js) y el servidor solo manda el golpe: el navegador
 * repite la misma simulacion y ve el mismo recorrido de la bola.
 */

const Sim = require('../public/js/golf-sim.js');

const MAX_PLAYERS = 5;
const TURN_MS = 40000;
const HOLES = Sim.HOLE_COUNT;

class GolfPlayer {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.connected = true;
    this.left = false;
    this.sittingOut = false;
    this.x = 0;
    this.y = 0;
    this.strokes = 0;        // golpes en el hoyo actual
    this.holed = false;
    this.done = false;       // termino el hoyo (entro o llego al limite)
    this.scores = [];        // golpes por hoyo
    this.total = 0;
    this.lastAction = '';
  }
}

class GolfEngine {
  constructor(mode, emit) {
    this.mode = 'golf';
    this.emit = emit || function () {};
    this.players = [];
    this.handActive = false;
    this.handNumber = 0;
    this.stage = 'idle';      // idle | aiming | shooting | holeEnd | gameOver
    this.actionDeadline = 0;
    this._turnMs = TURN_MS;
    this.log = [];

    this.holeIndex = 0;
    this.turnIndex = -1;
    this.lastShot = null;
    this.shotSeq = 0;
    this.lastResults = null;
    this.winnerId = null;
    this.starterIndex = 0;
    this._pending = null;     // golpe por resolver
  }

  get minPlayers() { return 1; }
  get turnMs() { return this._turnMs; }
  set turnMs(v) { this._turnMs = v; }
  get drawMs() { return this._turnMs; }
  set drawMs(v) { /* el minigolf no tiene descarte */ }
  get simPending() { return !!this._pending; }
  get hole() { return Sim.hole(this.holeIndex); }

  // ------------------------------------------------------------ jugadores
  addPlayer(id, name) {
    if (this.getPlayer(id)) return this.getPlayer(id);
    if (this.livePlayers().length >= MAX_PLAYERS) return null;
    const p = new GolfPlayer(id, name);
    const h = this.hole;
    p.x = h.start.x; p.y = h.start.y;
    this.players.push(p);
    return p;
  }

  getPlayer(id) { return this.players.find(p => p.id === id) || null; }
  livePlayers() { return this.players.filter(p => !p.left); }
  eligiblePlayers() { return this.players.filter(p => !p.left && !p.sittingOut && p.connected); }
  canStartHand() { return this.eligiblePlayers().length >= 1 && !this.handActive; }

  removePlayer(id) {
    const i = this.players.findIndex(p => p.id === id);
    if (i < 0) return;
    const p = this.players[i];
    p.left = true;
    p.connected = false;
    this.players.splice(i, 1);
    if (!this.handActive) return;
    if (this.livePlayers().length === 0) { this.stage = 'idle'; this.handActive = false; return; }
    if (this.turnIndex >= this.players.length) this.turnIndex = 0;
    if (this.turnIndex >= 0 && this.players[this.turnIndex] === p) this.nextTurn();
  }

  pushLog(text) {
    this.log.push({ text: text, at: Date.now() });
    if (this.log.length > 90) this.log.splice(0, this.log.length - 90);
  }

  // ------------------------------------------------------------- arranque
  startHand() {
    const activos = this.eligiblePlayers();
    if (activos.length < 1) return { ok: false, error: 'Hace falta al menos un jugador' };
    if (this.stage === 'gameOver') {
      // Recorrido nuevo: tarjeta a cero
      for (const p of this.players) { p.scores = []; p.total = 0; }
      this.holeIndex = 0;
    } else if (this.stage === 'holeEnd') {
      this.nextHole();
    }
    this.handNumber++;
    this.handActive = true;
    this.lastResults = null;
    this.winnerId = null;
    this._pending = null;
    this.lastShot = null;
    this.setupHole();
    this.pushLog(`--- Hoyo ${this.holeIndex + 1}: ${this.hole.name} (par ${this.hole.par}) ---`);
    this.emit({ type: 'turn' });
    return { ok: true };
  }

  /** Coloca a todos en la salida del hoyo actual. */
  setupHole() {
    const h = this.hole;
    for (const p of this.players) {
      p.x = h.start.x; p.y = h.start.y;
      p.strokes = 0; p.holed = false; p.done = false; p.lastAction = '';
    }
    this.starterIndex = this.players.length ? (this.holeIndex % this.players.length) : 0;
    this.setTurn(this.starterIndex);
  }

  setTurn(i) {
    this.turnIndex = i;
    this.stage = 'aiming';
    this.actionDeadline = Date.now() + this._turnMs;
  }

  /** Pasa al siguiente que aun no haya terminado el hoyo. */
  nextTurn() {
    const n = this.players.length;
    if (!n) { this.turnIndex = -1; return; }
    for (let k = 1; k <= n; k++) {
      const i = (this.turnIndex + k) % n;
      const p = this.players[i];
      if (p && !p.done && !p.left) { this.setTurn(i); return; }
    }
    this.endHole();
  }

  // ------------------------------------------------------------- acciones
  act(playerId, action, amount) {
    if (!this.handActive) return { ok: false, error: 'No hay partida en curso' };
    if (this.stage === 'shooting') return { ok: false, error: 'Espera a que pare la bola' };
    if (this.turnIndex < 0) return { ok: false, error: 'No es turno de nadie' };
    const p = this.players[this.turnIndex];
    if (!p || p.id !== playerId) return { ok: false, error: 'No es tu turno' };

    if (action === 'shoot') {
      const ang = Number(amount && amount.angle);
      let pow = Number(amount && amount.power);
      if (!isFinite(ang)) return { ok: false, error: 'Angulo no valido' };
      if (!isFinite(pow)) return { ok: false, error: 'Fuerza no valida' };
      if (pow < 0.05) pow = 0.05;
      if (pow > 1) pow = 1;
      return this.beginShot(p, ang, pow);
    }
    return { ok: false, error: 'Accion desconocida' };
  }

  beginShot(p, angle, power) {
    const v = Sim.shotVector(angle, power);
    this.shotSeq++;
    this.lastShot = {
      seq: this.shotSeq, by: p.id, byName: p.name,
      hole: this.holeIndex,
      from: { x: p.x, y: p.y },
      vx: v.vx, vy: v.vy
    };
    this._pending = { by: p.id, from: { x: p.x, y: p.y }, shot: v };
    this.stage = 'shooting';
    this.actionDeadline = 0;
    this.emit({ type: 'shot' });
    return { ok: true };
  }

  /**
   * Resuelve el golpe pendiente. La sala la llama igual que en el billar;
   * aqui la tirada es una sola bola y cabe de sobra en un tramo.
   */
  stepSim() {
    if (!this._pending) return true;
    const pend = this._pending;
    this._pending = null;
    const p = this.getPlayer(pend.by);
    if (!p) { this.stage = 'aiming'; return true; }

    const res = Sim.simulate(this.hole, pend.from, pend.shot);
    p.strokes++;

    if (res.water) {
      p.strokes++;   // golpe de castigo
      p.x = pend.from.x; p.y = pend.from.y;
      p.lastAction = 'AGUA';
      this.pushLog(`${p.name} manda la bola al agua (+1 de castigo)`);
    } else {
      p.x = res.x; p.y = res.y;
      if (res.holed) {
        p.holed = true;
        p.done = true;
        p.lastAction = 'DENTRO';
        this.pushLog(`${p.name} emboca en ${p.strokes} ${p.strokes === 1 ? 'golpe' : 'golpes'}${this.scoreName(p.strokes, this.hole.par)}`);
      } else {
        p.lastAction = '';
        const h = this.hole;
        const d = Math.round(Math.sqrt((h.cup.x - p.x) * (h.cup.x - p.x) + (h.cup.y - p.y) * (h.cup.y - p.y)) / 10);
        this.pushLog(`${p.name} golpea (${p.strokes}) y se queda a ${d} pasos del hoyo`);
      }
    }

    if (!p.holed && p.strokes >= Sim.MAX_STROKES) {
      p.done = true;
      p.lastAction = 'LIMITE';
      this.pushLog(`${p.name} agota los ${Sim.MAX_STROKES} golpes del hoyo`);
    }

    if (this.players.every(x => x.done || x.left)) { this.endHole(); return true; }
    this.nextTurn();
    this.emit({ type: 'turn' });
    return true;
  }

  /** "birdie", "par"... en cristiano. */
  scoreName(golpes, par) {
    const d = golpes - par;
    if (golpes === 1) return ' ¡hoyo en uno!';
    if (d <= -2) return ' (dos bajo par)';
    if (d === -1) return ' (uno bajo par)';
    if (d === 0) return ' (par)';
    if (d === 1) return ' (uno sobre par)';
    return ` (${d} sobre par)`;
  }

  // ---------------------------------------------------------- fin de hoyo
  endHole() {
    this.stage = 'holeEnd';
    this.turnIndex = -1;
    this.actionDeadline = 0;
    const par = this.hole.par;

    for (const p of this.players) {
      const golpes = p.holed ? p.strokes : Sim.MAX_STROKES + 1;
      p.scores[this.holeIndex] = golpes;
      p.total += golpes;
    }

    const orden = this.players.slice().sort((a, b) => a.total - b.total);
    this.lastResults = {
      empty: false,
      hole: this.holeIndex + 1,
      holeName: this.hole.name,
      par: par,
      rows: orden.map(p => ({
        id: p.id, name: p.name,
        hole: p.scores[this.holeIndex],
        holed: p.holed,
        total: p.total,
        diff: p.total - this.parThrough(this.holeIndex + 1)
      })),
      last: this.holeIndex + 1 >= HOLES
    };

    if (this.holeIndex + 1 >= HOLES) {
      this.stage = 'gameOver';
      const mejor = orden[0];
      this.winnerId = mejor ? mejor.id : null;
      if (mejor) this.pushLog(`Fin del recorrido: gana ${mejor.name} con ${mejor.total} golpes`);
    } else {
      this.pushLog(`Fin del hoyo ${this.holeIndex + 1}`);
    }
    this.handActive = false;
    this.emit({ type: 'handEnd' });
  }

  /** Par de los n primeros hoyos. */
  parThrough(n) {
    let s = 0;
    for (let i = 0; i < n && i < HOLES; i++) s += Sim.hole(i).par;
    return s;
  }

  /** Par de los hoyos ya terminados (sin contar el que se esta jugando). */
  parSoFar() {
    return this.parThrough(this.stage === 'holeEnd' || this.stage === 'gameOver'
      ? this.holeIndex + 1 : this.holeIndex);
  }

  /** La sala llama a startHand otra vez: toca el hoyo siguiente. */
  nextHole() {
    if (this.holeIndex + 1 < HOLES) this.holeIndex++;
  }

  // -------------------------------------------------------------- tiempo
  handleTimeout() {
    if (!this.handActive || this.turnIndex < 0 || this.stage !== 'aiming') return;
    const p = this.players[this.turnIndex];
    if (!p) return;
    const h = this.hole;
    const ang = Math.atan2(h.cup.y - p.y, h.cup.x - p.x) * (180 / Math.PI);
    const d = Math.sqrt((h.cup.x - p.x) * (h.cup.x - p.x) + (h.cup.y - p.y) * (h.cup.y - p.y));
    const pow = Math.max(0.15, Math.min(0.8, d / 1400));
    this.pushLog(`${p.name} golpea por tiempo agotado`);
    this.beginShot(p, ang, pow);
  }

  // -------------------------------------------------------------- estado
  stageLabel() {
    const L = {
      idle: 'Esperando', aiming: 'Apuntando', shooting: 'La bola rueda',
      holeEnd: 'Fin del hoyo', gameOver: 'Recorrido terminado'
    };
    return L[this.stage] || this.stage;
  }

  publicState() {
    const turn = this.turnIndex >= 0 ? this.players[this.turnIndex] : null;
    const h = this.hole;
    return {
      mode: 'golf',
      stage: this.stage,
      stageLabel: this.stageLabel(),
      handNumber: this.handNumber,
      handActive: this.handActive,
      pot: 0, currentBet: 0, bigBlind: 0, smallBlind: 0, community: [],
      holeIndex: this.holeIndex,
      holeCount: HOLES,
      holeName: h.name,
      par: h.par,
      parSoFar: this.parSoFar(),
      maxStrokes: Sim.MAX_STROKES,
      field: { w: Sim.W, h: Sim.H, r: Sim.R, cupR: Sim.CUP_R },
      lastShot: this.lastShot,
      turnId: turn ? turn.id : null,
      deadline: this.actionDeadline,
      turnMs: this._turnMs,
      winnerId: this.winnerId,
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, seat: i,
        x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100,
        strokes: p.strokes, holed: p.holed, done: p.done,
        scores: p.scores.slice(), total: p.total,
        cardCount: 0, lastAction: p.lastAction,
        connected: p.connected, awaitingRebuy: false,
        inHand: !p.done, folded: false, chips: p.total, bet: 0, cards: null,
        isDealer: i === this.starterIndex, wonLast: 0
      })),
      results: this.lastResults,
      log: this.log.slice(-28).map(l => l.text)
    };
  }

  youState(playerId) {
    const p = this.getPlayer(playerId);
    if (!p) return null;
    const isTurn = this.turnIndex >= 0 && this.players[this.turnIndex] === p && this.stage === 'aiming';
    return {
      id: p.id, name: p.name,
      x: p.x, y: p.y,
      strokes: p.strokes, holed: p.holed, done: p.done,
      total: p.total, scores: p.scores.slice(),
      canAct: isTurn, canShoot: isTurn,
      hand: [], cards: [], chips: p.total, bet: 0,
      folded: false, allIn: false, inHand: !p.done, awaitingRebuy: false,
      toCall: 0, maxRaiseTo: 0, isHost: false
    };
  }

  privateCards() { return []; }
}

module.exports = { GolfEngine, MAX_PLAYERS, HOLES };
