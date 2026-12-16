'use strict';
/**
 * flip7.js — Flip 7.
 *
 * Gana el primero en alcanzar 200 puntos. Cada ronda los jugadores piden
 * cartas numeradas intentando no repetir ninguna: si repites, te pasas y esa
 * ronda no puntua. Reunir 7 numeros distintos es "Flip 7": la ronda acaba de
 * inmediato y son 15 puntos extra.
 *
 * Mazo oficial (94 cartas):
 *   - Numeros 0 a 12: hay tantas copias como indica el valor (el 0 solo una).
 *   - Accion x3 de cada: Congelar, Saca Tres y Vida Extra.
 *   - Modificadores: +2, +4, +6, +8, +10 y x2 (uno de cada).
 */

const { secureRandomInt } = require('./cards');
const { START_CHIPS } = require('./engine');

const TARGET_SCORE = 200;
const MAX_PLAYERS  = 5;
const TURN_MS      = 30000;

/** Construye las 94 cartas del mazo. */
function buildDeck() {
  const d = [];
  d.push({ k: 'n', v: 0 });
  for (let v = 1; v <= 12; v++) for (let i = 0; i < v; i++) d.push({ k: 'n', v });
  for (const a of ['freeze', 'flip3', 'second']) for (let i = 0; i < 3; i++) d.push({ k: 'a', a });
  for (const v of [2, 4, 6, 8, 10]) d.push({ k: 'm', v });
  d.push({ k: 'x2' });
  return d;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

function cardLabel(c) {
  if (c.k === 'n') return String(c.v);
  if (c.k === 'm') return '+' + c.v;
  if (c.k === 'x2') return 'x2';
  return { freeze: 'Congelar', flip3: 'Saca Tres', second: 'Vida Extra' }[c.a];
}

class F7Player {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.total = 0;
    this.numbers = [];       // cartas de numero de esta ronda
    this.mods = [];          // +2..+10
    this.doubled = false;    // tiene la carta x2
    this.second = false;     // tiene Vida Extra guardada
    this.status = 'out';     // active | stayed | busted | frozen | out
    this.lastAction = null;
    this.roundScore = 0;
    this.flip7 = false;
    this.connected = true;
    this.sittingOut = false;
    this.awaitingRebuy = false;
    this.left = false;
    this.chips = START_CHIPS;   // no se usa, pero la sala lo consulta
  }
}

class Flip7Engine {
  constructor(mode, emit) {
    this.mode = 'flip7';
    this.emit = emit || (() => {});
    this.players = [];
    this.deck = [];
    this.discard = [];
    this.dealerIndex = -1;
    this.turnIndex = -1;
    this.stage = 'idle';      // idle | playing | target | roundEnd | gameOver
    this.handNumber = 0;
    this.log = [];
    this.actionDeadline = 0;
    this.handActive = false;
    this.pending = null;      // { playerId, remaining }  -> Saca Tres
    this.awaitTarget = null;  // { byId, card }
    this.lastResults = null;
    this.winnerId = null;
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
    const p = new F7Player(id, name);
    this.players.push(p);
    return p;
  }
  getPlayer(id) { return this.players.find(p => p.id === id) || null; }
  livePlayers() { return this.players.filter(p => !p.left); }
  eligiblePlayers() {
    return this.players.filter(p => !p.left && !p.sittingOut && p.connected);
  }
  canStartHand() { return this.eligiblePlayers().length >= 2 && !this.handActive; }

  removePlayer(id) {
    const i = this.players.findIndex(p => p.id === id);
    if (i === -1) return;
    const p = this.players[i];
    const wasTurn = this.turnIndex === i;
    if (this.handActive && p.status === 'active') {
      p.status = 'out';
      p.lastAction = 'ABANDONA';
      this.pushLog(`${p.name} abandono la mesa`);
    }
    this.players.splice(i, 1);
    if (this.dealerIndex >= this.players.length) this.dealerIndex = this.players.length - 1;
    if (this.turnIndex > i) this.turnIndex--;
    else if (wasTurn) { this.turnIndex = i - 1; if (this.handActive) this.nextTurn(); }
    if (this.awaitTarget && this.awaitTarget.byId === id) { this.awaitTarget = null; this.afterResolve(); }
    if (this.pending && this.pending.playerId === id) { this.pending = null; this.afterResolve(); }
    if (this.handActive && this.activePlayers().length === 0) this.endRound();
  }

  pushLog(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 60) this.log.shift();
    this.emit({ type: 'log', text });
  }

  activePlayers() { return this.players.filter(p => p.status === 'active'); }

  // ------------------------------------------------------------- mazo
  draw() {
    if (this.deck.length === 0) {
      if (this.discard.length === 0) this.deck = shuffle(buildDeck());
      else { this.deck = shuffle(this.discard); this.discard = []; this.pushLog('(Se rebaraja el mazo)'); }
    }
    return this.deck.pop();
  }

  // ------------------------------------------------------------- ronda
  startHand() {
    if (this.eligiblePlayers().length < 2) return { ok: false, error: 'Se necesitan al menos 2 jugadores' };
    if (this.winnerId) { for (const p of this.players) p.total = 0; this.winnerId = null; }

    this.handNumber++;
    this.handActive = true;
    this.stage = 'playing';
    this.pending = null;
    this.awaitTarget = null;
    this.lastResults = null;
    if (this.deck.length < 20) { this.deck = shuffle(buildDeck()); this.discard = []; }

    for (const p of this.players) {
      p.numbers = []; p.mods = []; p.doubled = false; p.second = false;
      p.roundScore = 0; p.flip7 = false; p.lastAction = null;
      p.status = (!p.left && !p.sittingOut && p.connected) ? 'active' : 'out';
    }

    this.dealerIndex = this.nextSeat(this.dealerIndex, () => true);
    this.pushLog(`--- Ronda #${this.handNumber} (Flip 7) ---`);

    // Una carta inicial a cada jugador
    let seat = this.dealerIndex;
    for (let k = 0; k < this.players.length; k++) {
      seat = this.nextSeat(seat, p => p.status === 'active');
      if (seat === -1) break;
      const p = this.players[seat];
      const r = this.giveCard(p, this.draw(), true);
      if (r === 'needs_target') { /* se resuelve al empezar su turno */ }
    }

    const first = this.nextSeat(this.dealerIndex, p => p.status === 'active');
    if (first === -1) { this.endRound(); return { ok: true }; }
    this.setTurn(first);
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
    this.emit({ type: 'turn', playerId: this.players[i].id, deadline: this.actionDeadline });
  }

  // ------------------------------------------------------------- cartas
  /**
   * Entrega una carta a un jugador y la resuelve.
   * @returns 'ok' | 'bust' | 'flip7' | 'needs_target'
   */
  giveCard(p, card, initial) {
    if (card.k === 'n') {
      if (p.numbers.includes(card.v)) {
        if (p.second) {
          p.second = false;
          this.discard.push(card, { k: 'a', a: 'second' });
          p.lastAction = 'VIDA EXTRA';
          this.pushLog(`${p.name} saca un ${card.v} repetido y gasta su Vida Extra`);
          return 'ok';
        }
        p.status = 'busted';
        p.lastAction = 'SE PASA';
        this.pushLog(`${p.name} saca un ${card.v} repetido y se pasa`);
        this.discard.push(card);
        return 'bust';
      }
      p.numbers.push(card.v);
      p.lastAction = 'SACA ' + card.v;
      if (!initial) this.pushLog(`${p.name} saca un ${card.v}`);
      if (p.numbers.length === 7) {
        p.flip7 = true;
        p.status = 'stayed';
        this.pushLog(`${p.name} consigue FLIP 7`);
        return 'flip7';
      }
      return 'ok';
    }

    if (card.k === 'm') {
      p.mods.push(card.v);
      p.lastAction = '+' + card.v;
      if (!initial) this.pushLog(`${p.name} saca +${card.v}`);
      return 'ok';
    }

    if (card.k === 'x2') {
      p.doubled = true;
      p.lastAction = 'x2';
      if (!initial) this.pushLog(`${p.name} saca el x2`);
      return 'ok';
    }

    // Cartas de accion
    if (card.a === 'second') {
      if (!p.second) {
        p.second = true;
        p.lastAction = 'VIDA EXTRA';
        if (!initial) this.pushLog(`${p.name} guarda una Vida Extra`);
        return 'ok';
      }
      // Ya tiene una: debe cederla a otro jugador activo
      const otros = this.activePlayers().filter(q => q !== p && !q.second);
      if (otros.length === 0) { this.discard.push(card); this.pushLog(`${p.name} descarta una Vida Extra de mas`); return 'ok'; }
      this.awaitTarget = { byId: p.id, card };
      this.pushLog(`${p.name} debe ceder una Vida Extra`);
      return 'needs_target';
    }

    // Congelar y Saca Tres necesitan objetivo
    this.awaitTarget = { byId: p.id, card };
    this.pushLog(`${p.name} saca ${cardLabel(card)} y elige objetivo`);
    return 'needs_target';
  }

  /** Aplica una carta de accion sobre el objetivo elegido. */
  applyTarget(byId, targetId) {
    const at = this.awaitTarget;
    if (!at || at.byId !== byId) return { ok: false, error: 'No tienes ninguna carta que asignar' };
    const target = this.getPlayer(targetId);
    if (!target || target.status !== 'active') return { ok: false, error: 'Ese jugador no esta en juego' };
    const card = at.card;

    if (card.a === 'second') {
      if (target.second) return { ok: false, error: 'Ese jugador ya tiene una Vida Extra' };
      if (target.id === byId) return { ok: false, error: 'Tienes que dársela a otro jugador' };
      target.second = true;
      this.pushLog(`${this.getPlayer(byId).name} cede su Vida Extra a ${target.name}`);
      this.awaitTarget = null;
      this.afterResolve();
      return { ok: true };
    }

    if (card.a === 'freeze') {
      target.status = 'frozen';
      target.lastAction = 'CONGELADO';
      this.discard.push(card);
      this.pushLog(`${target.name} queda congelado y se lleva sus puntos`);
      this.awaitTarget = null;
      this.afterResolve();
      return { ok: true };
    }

    // Saca Tres
    this.discard.push(card);
    this.pushLog(`${target.name} tiene que sacar tres cartas`);
    this.awaitTarget = null;
    this.pending = { playerId: target.id, remaining: 3 };
    this.resolvePending();
    return { ok: true };
  }

  /** Procesa las cartas pendientes de un Saca Tres. */
  resolvePending() {
    while (this.pending && this.pending.remaining > 0) {
      const p = this.getPlayer(this.pending.playerId);
      if (!p || p.status !== 'active') { this.pending = null; break; }
      this.pending.remaining--;
      const r = this.giveCard(p, this.draw());
      if (r === 'needs_target') return;              // espera eleccion
      if (r === 'bust' || r === 'flip7') { this.pending = null; break; }
    }
    if (this.pending && this.pending.remaining <= 0) this.pending = null;
    this.afterResolve();
  }

  /** Decide si la ronda sigue, y a quien le toca. */
  afterResolve() {
    if (!this.handActive) return;
    if (this.awaitTarget) { this.stage = 'target'; return; }
    if (this.pending) { this.resolvePending(); return; }
    this.stage = 'playing';

    if (this.players.some(p => p.flip7)) { this.endRound(); return; }
    if (this.activePlayers().length === 0) { this.endRound(); return; }
    this.nextTurn();
  }

  nextTurn() {
    if (!this.handActive) return;
    if (this.activePlayers().length === 0) { this.endRound(); return; }
    const from = this.turnIndex;
    const next = this.nextSeat(from, p => p.status === 'active');
    if (next === -1) { this.endRound(); return; }
    this.setTurn(next);
  }

  // ------------------------------------------------------------- acciones
  act(playerId, action, amount) {
    if (!this.handActive) return { ok: false, error: 'No hay ronda en curso' };

    if (action === 'target') return this.applyTarget(playerId, amount);

    if (this.awaitTarget) return { ok: false, error: 'Hay una carta de accion pendiente' };
    if (this.turnIndex < 0) return { ok: false, error: 'No es turno de nadie' };
    const p = this.players[this.turnIndex];
    if (!p || p.id !== playerId) return { ok: false, error: 'No es tu turno' };
    if (p.status !== 'active') return { ok: false, error: 'Ya no estas en la ronda' };

    if (action === 'stay') {
      p.status = 'stayed';
      p.lastAction = 'SE PLANTA';
      this.pushLog(`${p.name} se planta con ${this.scoreOf(p)} puntos`);
      this.afterResolve();
      return { ok: true };
    }

    if (action === 'hit') {
      const r = this.giveCard(p, this.draw());
      if (r === 'needs_target') { this.stage = 'target'; return { ok: true }; }
      this.afterResolve();
      return { ok: true };
    }

    return { ok: false, error: 'Accion desconocida' };
  }

  handleTimeout() {
    if (!this.handActive) return;
    if (this.awaitTarget) {
      // Se elige objetivo automaticamente: el propio jugador si puede
      const by = this.getPlayer(this.awaitTarget.byId);
      const card = this.awaitTarget.card;
      let target = null;
      if (card.a === 'second') target = this.activePlayers().find(q => q.id !== by.id && !q.second) || null;
      else target = by && by.status === 'active' ? by : this.activePlayers()[0] || null;
      if (!target) { this.awaitTarget = null; this.afterResolve(); return; }
      this.pushLog('(Objetivo elegido automaticamente por tiempo)');
      this.applyTarget(this.awaitTarget.byId, target.id);
      return;
    }
    if (this.turnIndex < 0) return;
    const p = this.players[this.turnIndex];
    this.pushLog(`${p.name} se planta (tiempo agotado)`);
    this.act(p.id, 'stay');
  }

  // ------------------------------------------------------------- puntuacion
  /** Puntos de la ronda: los numeros (x2 si procede) mas los modificadores. */
  scoreOf(p) {
    if (p.status === 'busted') return 0;
    let n = p.numbers.reduce((s, v) => s + v, 0);
    if (p.doubled) n *= 2;
    let total = n + p.mods.reduce((s, v) => s + v, 0);
    if (p.flip7) total += 15;
    return total;
  }

  endRound() {
    this.stage = 'roundEnd';
    this.turnIndex = -1;
    this.actionDeadline = 0;
    this.pending = null;
    this.awaitTarget = null;

    const results = [];
    for (const p of this.players) {
      if (p.status === 'out') { results.push({ id: p.id, name: p.name, round: 0, total: p.total, busted: false, flip7: false, skipped: true }); continue; }
      const pts = this.scoreOf(p);
      p.roundScore = pts;
      p.total += pts;
      results.push({
        id: p.id, name: p.name, round: pts, total: p.total,
        busted: p.status === 'busted', flip7: p.flip7, skipped: false,
        numbers: p.numbers.slice(), mods: p.mods.slice(), doubled: p.doubled
      });
      // Las cartas de la ronda van al descarte
      for (const v of p.numbers) this.discard.push({ k: 'n', v });
      for (const v of p.mods) this.discard.push({ k: 'm', v });
      if (p.doubled) this.discard.push({ k: 'x2' });
      this.pushLog(`${p.name}: ${pts} puntos (total ${p.total})`);
    }

    const best = this.players.filter(p => p.total >= TARGET_SCORE)
      .sort((a, b) => b.total - a.total)[0];
    if (best) {
      this.winnerId = best.id;
      this.stage = 'gameOver';
      this.pushLog(`${best.name} gana la partida con ${best.total} puntos`);
    }

    this.lastResults = {
      results: results.sort((a, b) => b.total - a.total),
      winnerId: this.winnerId,
      target: TARGET_SCORE
    };
    this.handActive = false;
    this.emit({ type: 'handEnd' });
  }

  // ------------------------------------------------------------- estado
  stageLabel() {
    const L = { idle: 'Esperando', playing: 'En juego', target: 'Elige objetivo', roundEnd: 'Fin de ronda', gameOver: 'Partida terminada' };
    return L[this.stage] || this.stage;
  }

  publicState() {
    const turn = this.turnIndex >= 0 ? this.players[this.turnIndex] : null;
    return {
      mode: 'flip7',
      stage: this.stage,
      stageLabel: this.stageLabel(),
      handNumber: this.handNumber,
      handActive: this.handActive,
      target: TARGET_SCORE,
      pot: 0, currentBet: 0, bigBlind: 0, smallBlind: 0, community: [],
      deckLeft: this.deck.length,
      turnId: turn ? turn.id : null,
      deadline: this.actionDeadline,
      turnMs: this._turnMs,
      awaitTarget: this.awaitTarget
        ? { byId: this.awaitTarget.byId, card: this.awaitTarget.card, label: cardLabel(this.awaitTarget.card) }
        : null,
      winnerId: this.winnerId,
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, seat: i,
        total: p.total, roundScore: this.scoreOf(p),
        numbers: p.numbers.slice(), mods: p.mods.slice(),
        doubled: p.doubled, second: p.second,
        status: p.status, flip7: p.flip7,
        lastAction: p.lastAction,
        connected: p.connected, awaitingRebuy: false,
        inHand: p.status === 'active',
        folded: p.status === 'busted',
        chips: p.total, bet: 0, cardCount: p.numbers.length + p.mods.length,
        cards: null, isDealer: i === this.dealerIndex, wonLast: 0
      })),
      results: this.lastResults,
      log: this.log.slice(-28).map(l => l.text)
    };
  }

  youState(playerId) {
    const p = this.getPlayer(playerId);
    if (!p) return null;
    const isTurn = this.turnIndex >= 0 && this.players[this.turnIndex] === p && this.stage === 'playing';
    const mustTarget = !!(this.awaitTarget && this.awaitTarget.byId === p.id);
    return {
      id: p.id, name: p.name,
      total: p.total, roundScore: this.scoreOf(p),
      numbers: p.numbers.slice(), mods: p.mods.slice(),
      doubled: p.doubled, second: p.second, status: p.status, flip7: p.flip7,
      canAct: isTurn,
      mustTarget: mustTarget,
      targetCard: mustTarget ? { card: this.awaitTarget.card, label: cardLabel(this.awaitTarget.card) } : null,
      targets: mustTarget
        ? this.activePlayers()
            .filter(q => this.awaitTarget.card.a === 'second' ? (q.id !== p.id && !q.second) : true)
            .map(q => ({ id: q.id, name: q.name, self: q.id === p.id }))
        : [],
      // campos que la sala espera
      chips: p.total, bet: 0, cards: [], folded: p.status === 'busted',
      allIn: false, inHand: p.status === 'active', awaitingRebuy: false,
      toCall: 0, maxRaiseTo: 0, isHost: false
    };
  }

  privateCards() { return []; }
}

module.exports = { Flip7Engine, buildDeck, cardLabel, TARGET_SCORE };
