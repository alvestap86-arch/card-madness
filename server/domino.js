'use strict';
/**
 * domino.js — Domino clasico (doble seis), hasta 4 jugadores.
 *
 * 28 fichas, siete para cada jugador. Con dos o tres jugadores el resto
 * queda en el pozo; con cuatro se reparten todas y no hay pozo.
 * Abre quien tenga el doble mas alto. Gana la ronda quien se queda sin
 * fichas, o el que menos puntos tenga si la partida se cierra.
 * La partida la gana el primero en llegar a 100 puntos.
 */

const { secureRandomInt } = require('./cards');
const { START_CHIPS } = require('./engine');

const TARGET = 100;
const HAND_SIZE = 7;
const MAX_PLAYERS = 4;
const TURN_MS = 30000;

function buildSet() {
  const t = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) t.push([a, b]);
  return t;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

const pips = t => t[0] + t[1];
const isDouble = t => t[0] === t[1];

class DomPlayer {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.hand = [];
    this.total = 0;
    this.lastAction = null;
    this.connected = true;
    this.sittingOut = false;
    this.awaitingRebuy = false;
    this.left = false;
    this.inRound = false;
    this.chips = START_CHIPS;
  }
}

class DominoEngine {
  constructor(mode, emit) {
    this.mode = 'domino';
    this.emit = emit || (() => {});
    this.players = [];
    this.board = [];          // [{a,b}] encadenadas: board[i].b === board[i+1].a
    this.boneyard = [];
    this.turnIndex = -1;
    this.starterIndex = -1;
    this.stage = 'idle';      // idle | playing | roundEnd | gameOver
    this.handNumber = 0;
    this.log = [];
    this.actionDeadline = 0;
    this.handActive = false;
    this.lastResults = null;
    this.winnerId = null;
    this.passes = 0;
    this._turnMs = TURN_MS;
  }

  get minPlayers() { return 2; }
  get turnMs() { return this._turnMs; }
  set turnMs(v) { this._turnMs = v; }
  get drawMs() { return this._turnMs; }
  set drawMs(v) {}

  // ------------------------------------------------------------- jugadores
  addPlayer(id, name) {
    if (this.livePlayers().length >= MAX_PLAYERS) return null;
    const p = new DomPlayer(id, name);
    this.players.push(p);
    return p;
  }
  getPlayer(id) { return this.players.find(p => p.id === id) || null; }
  livePlayers() { return this.players.filter(p => !p.left); }
  eligiblePlayers() { return this.players.filter(p => !p.left && !p.sittingOut && p.connected); }
  canStartHand() { return this.eligiblePlayers().length >= 2 && !this.handActive; }

  removePlayer(id) {
    const i = this.players.findIndex(p => p.id === id);
    if (i === -1) return;
    const p = this.players[i];
    const wasTurn = this.turnIndex === i;
    if (this.handActive) {
      for (const t of p.hand) this.boneyard.push(t);
      this.pushLog(`${p.name} abandono la mesa`);
    }
    this.players.splice(i, 1);
    if (this.turnIndex > i) this.turnIndex--;
    if (this.turnIndex >= this.players.length) this.turnIndex = 0;
    if (this.handActive) {
      if (this.players.filter(q => q.inRound && !q.left).length < 2) { this.endRound(null, false); return; }
      if (wasTurn) this.nextTurn();
    }
  }

  pushLog(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 60) this.log.shift();
    this.emit({ type: 'log', text });
  }

  // ------------------------------------------------------------- extremos
  get leftEnd() { return this.board.length ? this.board[0].a : null; }
  get rightEnd() { return this.board.length ? this.board[this.board.length - 1].b : null; }

  /** Lados en los que encaja una ficha. */
  fitsOn(tile) {
    if (!this.board.length) return ['L'];
    const out = [];
    if (tile[0] === this.leftEnd || tile[1] === this.leftEnd) out.push('L');
    if (tile[0] === this.rightEnd || tile[1] === this.rightEnd) out.push('R');
    return out;
  }

  canPlayAny(p) { return p.hand.some(t => this.fitsOn(t).length > 0); }

  // ------------------------------------------------------------- ronda
  startHand() {
    const activos = this.eligiblePlayers();
    if (activos.length < 2) return { ok: false, error: 'Se necesitan al menos 2 jugadores' };
    if (this.winnerId) { for (const p of this.players) p.total = 0; this.winnerId = null; }

    this.handNumber++;
    this.handActive = true;
    this.stage = 'playing';
    this.board = [];
    this.lastResults = null;
    this.passes = 0;
    const fichas = shuffle(buildSet());

    for (const p of this.players) {
      p.hand = [];
      p.lastAction = null;
      p.inRound = !p.left && !p.sittingOut && p.connected;
    }
    const enJuego = this.players.filter(p => p.inRound);
    for (const p of enJuego) p.hand = fichas.splice(0, HAND_SIZE);
    this.boneyard = fichas;

    this.pushLog(`--- Ronda #${this.handNumber} (Domino) ---`);

    // Abre quien tenga el doble mas alto; si no hay dobles, la ficha mas alta
    let mejor = null, quien = -1;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      if (!p.inRound) continue;
      for (const t of p.hand) {
        const mejorQue = !mejor ||
          (isDouble(t) && !isDouble(mejor)) ||
          (isDouble(t) === isDouble(mejor) && pips(t) > pips(mejor));
        if (mejorQue) { mejor = t; quien = i; }
      }
    }
    if (quien === -1) { this.endRound(null, false); return { ok: true }; }
    this.starterIndex = quien;
    this.setTurn(quien);
    this.pushLog(`${this.players[quien].name} abre con el ${mejor[0]}-${mejor[1]}`);
    return { ok: true };
  }

  nextSeat(from, pred) {
    const n = this.players.length;
    if (n === 0) return -1;
    const start = from < 0 ? n - 1 : from;
    for (let k = 1; k <= n; k++) {
      const i = (start + k) % n;
      if (pred(this.players[i])) return i;
    }
    return -1;
  }

  setTurn(i) {
    this.turnIndex = i;
    this.actionDeadline = Date.now() + this._turnMs;
    if (this.players[i]) this.emit({ type: 'turn', playerId: this.players[i].id, deadline: this.actionDeadline });
  }

  nextTurn() {
    if (!this.handActive) return;
    const next = this.nextSeat(this.turnIndex, p => p.inRound && !p.left);
    if (next === -1) { this.endRound(null, false); return; }
    this.setTurn(next);
  }

  // ------------------------------------------------------------- acciones
  act(playerId, action, amount) {
    if (!this.handActive) return { ok: false, error: 'No hay ronda en curso' };
    if (this.turnIndex < 0) return { ok: false, error: 'No es turno de nadie' };
    const p = this.players[this.turnIndex];
    if (!p || p.id !== playerId) return { ok: false, error: 'No es tu turno' };

    if (action === 'play') {
      const idx = Math.floor(Number(amount && amount.index));
      const side = (amount && amount.side) === 'R' ? 'R' : 'L';
      if (!(idx >= 0 && idx < p.hand.length)) return { ok: false, error: 'Esa ficha no existe' };
      const tile = p.hand[idx];
      const lados = this.fitsOn(tile);
      if (!lados.length) return { ok: false, error: 'Esa ficha no encaja' };
      const usar = lados.includes(side) ? side : lados[0];

      p.hand.splice(idx, 1);
      if (!this.board.length) {
        this.board.push({ a: tile[0], b: tile[1] });
      } else if (usar === 'L') {
        // La ficha se orienta para que su lado derecho case con el extremo
        const e = this.leftEnd;
        this.board.unshift(tile[1] === e ? { a: tile[0], b: tile[1] } : { a: tile[1], b: tile[0] });
      } else {
        const e = this.rightEnd;
        this.board.push(tile[0] === e ? { a: tile[0], b: tile[1] } : { a: tile[1], b: tile[0] });
      }
      this.passes = 0;
      p.lastAction = `${tile[0]}-${tile[1]}`;
      this.pushLog(`${p.name} juega el ${tile[0]}-${tile[1]} (extremos ${this.leftEnd} y ${this.rightEnd})`);

      if (p.hand.length === 0) { this.endRound(p, true); return { ok: true }; }
      this.nextTurn();
      return { ok: true };
    }

    if (action === 'draw') {
      if (!this.boneyard.length) return { ok: false, error: 'El pozo esta vacio' };
      if (this.canPlayAny(p)) return { ok: false, error: 'Tienes una ficha jugable' };
      const t = this.boneyard.pop();
      p.hand.push(t);
      p.lastAction = 'ROBA';
      this.pushLog(`${p.name} roba del pozo`);
      this.actionDeadline = Date.now() + this._turnMs;
      return { ok: true };
    }

    if (action === 'pass') {
      if (this.canPlayAny(p)) return { ok: false, error: 'Puedes jugar: no puedes pasar' };
      if (this.boneyard.length) return { ok: false, error: 'Todavia queda pozo: tienes que robar' };
      p.lastAction = 'PASA';
      this.pushLog(`${p.name} pasa`);
      this.passes++;
      const enJuego = this.players.filter(q => q.inRound && !q.left).length;
      if (this.passes >= enJuego) { this.endRound(null, false); return { ok: true }; }
      this.nextTurn();
      return { ok: true };
    }

    return { ok: false, error: 'Accion desconocida' };
  }

  handleTimeout() {
    if (!this.handActive || this.turnIndex < 0) return;
    const p = this.players[this.turnIndex];
    // Por tiempo: juega la primera ficha que encaje, o roba/pasa
    for (let i = 0; i < p.hand.length; i++) {
      const lados = this.fitsOn(p.hand[i]);
      if (lados.length) {
        this.pushLog(`${p.name} juega por tiempo agotado`);
        this.act(p.id, 'play', { index: i, side: lados[0] });
        return;
      }
    }
    if (this.boneyard.length) { this.act(p.id, 'draw'); return; }
    this.act(p.id, 'pass');
  }

  // ------------------------------------------------------------- fin
  endRound(winner, domino) {
    this.stage = 'roundEnd';
    this.turnIndex = -1;
    this.actionDeadline = 0;

    let ganador = winner;
    let cerrado = false;
    if (!ganador) {
      // Partida cerrada: gana quien menos puntos tenga en la mano
      cerrado = true;
      const enJuego = this.players.filter(p => p.inRound && !p.left);
      if (enJuego.length) {
        ganador = enJuego.reduce((best, p) => {
          const s = p.hand.reduce((x, t) => x + pips(t), 0);
          const bs = best ? best.hand.reduce((x, t) => x + pips(t), 0) : Infinity;
          return s < bs ? p : best;
        }, null);
      }
    }

    let suma = 0;
    const detalle = this.players.map(p => {
      const puntos = p.hand.reduce((s, t) => s + pips(t), 0);
      if (!ganador || p.id !== ganador.id) suma += puntos;
      return { id: p.id, name: p.name, left: p.hand.length, points: puntos, total: p.total, winner: !!(ganador && p.id === ganador.id) };
    });

    if (ganador) {
      ganador.total += suma;
      for (const d of detalle) if (d.winner) { d.gained = suma; d.total = ganador.total; }
      if (domino) this.pushLog(`${ganador.name} se queda sin fichas y suma ${suma} puntos`);
      else this.pushLog(`Partida cerrada: gana ${ganador.name} con menos puntos y suma ${suma}`);
    }

    const best = this.players.filter(p => p.total >= TARGET).sort((a, b) => b.total - a.total)[0];
    if (best) {
      this.winnerId = best.id;
      this.stage = 'gameOver';
      this.pushLog(`${best.name} gana la partida con ${best.total} puntos`);
    }

    this.lastResults = {
      players: detalle.sort((a, b) => b.total - a.total),
      winnerId: ganador ? ganador.id : null,
      blocked: cerrado,
      gameWinnerId: this.winnerId,
      target: TARGET
    };
    this.handActive = false;
    this.emit({ type: 'handEnd' });
  }

  // ------------------------------------------------------------- estado
  stageLabel() {
    const L = { idle: 'Esperando', playing: 'En juego', roundEnd: 'Fin de ronda', gameOver: 'Partida terminada' };
    return L[this.stage] || this.stage;
  }

  publicState() {
    const turn = this.turnIndex >= 0 ? this.players[this.turnIndex] : null;
    return {
      mode: 'domino',
      stage: this.stage,
      stageLabel: this.stageLabel(),
      handNumber: this.handNumber,
      handActive: this.handActive,
      target: TARGET,
      pot: 0, currentBet: 0, bigBlind: 0, smallBlind: 0, community: [],
      board: this.board.map(t => ({ a: t.a, b: t.b })),
      leftEnd: this.leftEnd,
      rightEnd: this.rightEnd,
      boneyard: this.boneyard.length,
      deckLeft: this.boneyard.length,
      turnId: turn ? turn.id : null,
      deadline: this.actionDeadline,
      turnMs: this._turnMs,
      winnerId: this.winnerId,
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, seat: i,
        cardCount: p.hand.length,
        total: p.total,
        lastAction: p.lastAction,
        connected: p.connected, awaitingRebuy: false,
        inHand: p.inRound, folded: false,
        chips: p.total, bet: 0, cards: null,
        isDealer: i === this.starterIndex, wonLast: 0
      })),
      results: this.lastResults,
      log: this.log.slice(-28).map(l => l.text)
    };
  }

  youState(playerId) {
    const p = this.getPlayer(playerId);
    if (!p) return null;
    const isTurn = this.turnIndex >= 0 && this.players[this.turnIndex] === p && this.stage === 'playing';
    const puedeJugar = this.canPlayAny(p);
    return {
      id: p.id, name: p.name,
      total: p.total,
      hand: p.hand.map(t => ({ a: t[0], b: t[1], sides: isTurn ? this.fitsOn(t) : [] })),
      canAct: isTurn,
      canDraw: isTurn && !puedeJugar && this.boneyard.length > 0,
      canPass: isTurn && !puedeJugar && this.boneyard.length === 0,
      hasMove: puedeJugar,
      chips: p.total, bet: 0, cards: [], folded: false, allIn: false,
      inHand: p.inRound, awaitingRebuy: false, toCall: 0, maxRaiseTo: 0, isHost: false
    };
  }

  privateCards() { return []; }
}

module.exports = { DominoEngine, buildSet, pips, TARGET };
