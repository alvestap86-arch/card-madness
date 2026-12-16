'use strict';
/**
 * uno.js — UNO clasico, hasta 5 jugadores.
 *
 * Mazo de 108 cartas:
 *   - Por cada uno de los cuatro colores: un 0, dos de cada numero del 1 al 9
 *     y dos de cada carta de accion (Salta, Cambio de sentido, Roba Dos).
 *   - Cuatro comodines y cuatro comodines "Roba Cuatro".
 *
 * Se juega por rondas: quien se queda sin cartas suma los puntos que les
 * quedan a los demas. Gana el primero en llegar a 500.
 */

const { secureRandomInt } = require('./cards');
const { START_CHIPS } = require('./engine');

const COLORS = ['r', 'y', 'g', 'b'];
const COLOR_NAME = { r: 'rojo', y: 'amarillo', g: 'verde', b: 'azul' };
const TARGET = 500;
const HAND_SIZE = 7;
const MAX_PLAYERS = 5;
const TURN_MS = 30000;
const UNO_WINDOW_MS = 5000;   // margen para pillar a quien no canta UNO

function buildDeck() {
  const d = [];
  for (const c of COLORS) {
    d.push({ c, v: 0 });
    for (let v = 1; v <= 9; v++) { d.push({ c, v }); d.push({ c, v }); }
    for (const v of ['skip', 'rev', 'd2']) { d.push({ c, v }); d.push({ c, v }); }
  }
  for (let i = 0; i < 4; i++) { d.push({ c: 'w', v: 'wild' }); d.push({ c: 'w', v: 'wd4' }); }
  return d;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

/** Puntos que vale una carta al contar las manos del resto. */
function cardPoints(c) {
  if (c.v === 'wild' || c.v === 'wd4') return 50;
  if (c.v === 'skip' || c.v === 'rev' || c.v === 'd2') return 20;
  return c.v;
}

function cardLabel(c) {
  const V = { skip: 'Salta', rev: 'Cambio', d2: '+2', wild: 'Comodin', wd4: '+4' };
  const name = V[c.v] !== undefined ? V[c.v] : String(c.v);
  return c.c === 'w' ? name : name + ' ' + COLOR_NAME[c.c];
}

class UnoPlayer {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.hand = [];
    this.total = 0;
    this.saidUno = false;
    this.connected = true;
    this.sittingOut = false;
    this.awaitingRebuy = false;
    this.left = false;
    this.lastAction = null;
    this.chips = START_CHIPS;
  }
}

class UnoEngine {
  constructor(mode, emit) {
    this.mode = 'uno';
    this.emit = emit || (() => {});
    this.players = [];
    this.deck = [];
    this.discard = [];
    this.color = null;         // color en juego (importa tras un comodin)
    this.dir = 1;              // 1 horario, -1 antihorario
    this.turnIndex = -1;
    this.dealerIndex = -1;
    this.stage = 'idle';       // idle | playing | color | roundEnd | gameOver
    this.handNumber = 0;
    this.log = [];
    this.actionDeadline = 0;
    this.handActive = false;
    this.drawnCard = null;     // carta recien robada que se puede jugar
    this.pendingWD4 = false;
    this.pendingStart = false;
    this.unoWindow = null;     // { playerId, until }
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
    const p = new UnoPlayer(id, name);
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
      for (const c of p.hand) this.discard.unshift(c);
      this.pushLog(`${p.name} abandono la mesa`);
    }
    this.players.splice(i, 1);
    if (this.dealerIndex >= this.players.length) this.dealerIndex = this.players.length - 1;
    if (this.turnIndex > i) this.turnIndex--;
    if (this.turnIndex >= this.players.length) this.turnIndex = 0;
    if (this.unoWindow && this.unoWindow.playerId === id) this.unoWindow = null;
    if (this.handActive) {
      if (this.players.filter(q => !q.left).length < 2) { this.endRound(null); return; }
      if (wasTurn) { this.drawnCard = null; this.stage = 'playing'; this.setTurn(this.turnIndex % this.players.length); }
    }
  }

  pushLog(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 60) this.log.shift();
    this.emit({ type: 'log', text });
  }

  // ------------------------------------------------------------- mazo
  draw() {
    if (this.deck.length === 0) {
      // Se rebaraja todo el descarte menos la carta de encima
      const top = this.discard.shift();
      if (this.discard.length === 0) { this.deck = shuffle(buildDeck()); }
      else { this.deck = shuffle(this.discard.map(c => (c.c === 'w' ? { c: 'w', v: c.v } : c))); this.discard = []; }
      if (top) this.discard.unshift(top);
      this.pushLog('(Se rebaraja el mazo)');
    }
    return this.deck.pop();
  }

  get top() { return this.discard[0] || null; }

  // ------------------------------------------------------------- ronda
  startHand() {
    if (this.eligiblePlayers().length < 2) return { ok: false, error: 'Se necesitan al menos 2 jugadores' };
    if (this.winnerId) { for (const p of this.players) p.total = 0; this.winnerId = null; }

    this.handNumber++;
    this.handActive = true;
    this.stage = 'playing';
    this.dir = 1;
    this.drawnCard = null;
    this.unoWindow = null;
    this.lastResults = null;
    this.deck = shuffle(buildDeck());
    this.discard = [];

    for (const p of this.players) {
      p.hand = [];
      p.saidUno = false;
      p.lastAction = null;
    }
    const activos = this.players.filter(p => !p.left && !p.sittingOut && p.connected);
    for (let k = 0; k < HAND_SIZE; k++) for (const p of activos) p.hand.push(this.draw());

    this.dealerIndex = this.nextSeat(this.dealerIndex, () => true);
    this.pushLog(`--- Ronda #${this.handNumber} (UNO) ---`);

    // Carta inicial: si es un +4 se devuelve al mazo y se saca otra
    let first;
    do {
      first = this.draw();
      if (first.v === 'wd4') { this.deck.unshift(first); shuffle(this.deck); first = null; }
    } while (!first);
    this.discard.unshift(first);
    this.color = first.c === 'w' ? null : first.c;

    let start = this.nextSeat(this.dealerIndex, p => this.inRound(p));
    if (start === -1) { this.endRound(null); return { ok: true }; }

    // La carta inicial ya hace efecto
    if (first.v === 'skip') {
      this.pushLog(`Sale ${cardLabel(first)}: ${this.players[start].name} pierde el turno`);
      start = this.nextSeat(start, p => this.inRound(p));
    } else if (first.v === 'rev') {
      this.dir = -1;
      this.pushLog('Sale Cambio de sentido: se juega al reves');
      start = this.nextSeat(this.dealerIndex, p => this.inRound(p));
    } else if (first.v === 'd2') {
      const t = this.players[start];
      this.give(t, 2);
      this.pushLog(`Sale ${cardLabel(first)}: ${t.name} roba 2 y pierde el turno`);
      start = this.nextSeat(start, p => this.inRound(p));
    } else if (first.v === 'wild') {
      this.pushLog('Sale un comodin: el primero en jugar elige color');
      this.stage = 'color';
      this.pendingStart = true;    // elige color y juega el mismo
    }

    this.setTurn(start);
    return { ok: true };
  }

  inRound(p) { return !p.left && p.hand.length >= 0 && !p.sittingOut && p.connected; }

  nextSeat(from, pred) {
    const n = this.players.length;
    if (n === 0) return -1;
    const start = from < 0 ? (this.dir > 0 ? n - 1 : 0) : from;
    for (let k = 1; k <= n; k++) {
      const i = ((start + k * this.dir) % n + n) % n;
      if (pred(this.players[i])) return i;
    }
    return -1;
  }

  setTurn(i) {
    this.turnIndex = i;
    this.actionDeadline = Date.now() + this._turnMs;
    if (this.players[i]) this.emit({ type: 'turn', playerId: this.players[i].id, deadline: this.actionDeadline });
  }

  give(p, n) {
    for (let i = 0; i < n; i++) p.hand.push(this.draw());
    p.saidUno = false;
  }

  // ------------------------------------------------------------- jugadas
  /** Una carta es jugable si coincide en color, en valor, o es comodin. */
  canPlay(card) {
    const t = this.top;
    if (!t) return true;
    if (card.c === 'w') {
      if (card.v === 'wd4') return true;   // la restriccion se comprueba aparte
      return true;
    }
    if (this.color && card.c === this.color) return true;
    if (t.c !== 'w' && card.v === t.v) return true;
    if (t.c === 'w' && this.color === card.c) return true;
    return false;
  }

  /** El +4 solo vale si no tienes ninguna carta del color en juego. */
  canPlayWD4(p) {
    return !p.hand.some(c => c.c === this.color);
  }

  act(playerId, action, amount) {
    if (!this.handActive) return { ok: false, error: 'No hay ronda en curso' };

    if (action === 'catch') return this.catchUno(playerId, amount);
    if (action === 'uno') {
      const p = this.getPlayer(playerId);
      if (!p) return { ok: false, error: 'No estas en la mesa' };
      p.saidUno = true;
      if (this.unoWindow && this.unoWindow.playerId === playerId) this.unoWindow = null;
      this.pushLog(`${p.name} canta UNO`);
      return { ok: true };
    }

    if (this.turnIndex < 0) return { ok: false, error: 'No es turno de nadie' };
    const p = this.players[this.turnIndex];
    if (!p || p.id !== playerId) return { ok: false, error: 'No es tu turno' };

    if (this.stage === 'color') {
      if (action !== 'color') return { ok: false, error: 'Tienes que elegir un color' };
      if (!COLORS.includes(amount)) return { ok: false, error: 'Color no valido' };
      this.color = amount;
      this.pushLog(`${p.name} elige ${COLOR_NAME[amount]}`);
      this.stage = 'playing';
      // Si el color venia de un +4, el siguiente roba ahora
      if (this.pendingWD4) {
        this.pendingWD4 = false;
        const t = this.players[this.nextSeat(this.turnIndex, q => this.inRound(q))];
        if (t) { this.give(t, 4); this.pushLog(`${t.name} roba 4 y pierde el turno`); }
        this.advance(2);
      } else if (this.pendingStart) {
        this.pendingStart = false;      // comodin inicial: juega el mismo
      } else {
        this.advance(1);
      }
      this.checkRoundEnd();
      return { ok: true };
    }

    if (action === 'play') {
      const idx = Math.floor(Number(amount));
      if (!(idx >= 0 && idx < p.hand.length)) return { ok: false, error: 'Esa carta no existe' };
      const card = p.hand[idx];
      if (!this.canPlay(card)) return { ok: false, error: 'Esa carta no se puede jugar ahora' };
      if (card.v === 'wd4' && !this.canPlayWD4(p)) {
        return { ok: false, error: 'Solo puedes jugar el +4 si no tienes cartas del color en juego' };
      }
      p.hand.splice(idx, 1);
      this.discard.unshift(card);
      this.drawnCard = null;
      p.lastAction = cardLabel(card).toUpperCase();
      this.pushLog(`${p.name} juega ${cardLabel(card)}`);

      // Quien se queda con una carta y no canta UNO puede ser pillado
      if (p.hand.length === 1 && !p.saidUno) {
        this.unoWindow = { playerId: p.id, until: Date.now() + UNO_WINDOW_MS };
      }
      if (p.hand.length === 0) { this.endRound(p); return { ok: true }; }

      this.applyCard(card, p);
      this.checkRoundEnd();
      return { ok: true };
    }

    if (action === 'draw') {
      if (this.drawnCard) return { ok: false, error: 'Ya has robado: juega esa carta o pasa' };
      const c = this.draw();
      p.hand.push(c);
      p.saidUno = false;
      this.pushLog(`${p.name} roba una carta`);
      if (this.canPlay(c) && !(c.v === 'wd4' && !this.canPlayWD4(p))) {
        this.drawnCard = { index: p.hand.length - 1 };
        p.lastAction = 'ROBA';
        this.actionDeadline = Date.now() + this._turnMs;
        return { ok: true };            // puede jugarla o pasar
      }
      p.lastAction = 'ROBA';
      this.advance(1);
      return { ok: true };
    }

    if (action === 'pass') {
      if (!this.drawnCard) return { ok: false, error: 'Solo puedes pasar despues de robar' };
      this.drawnCard = null;
      p.lastAction = 'PASA';
      this.pushLog(`${p.name} pasa`);
      this.advance(1);
      return { ok: true };
    }

    return { ok: false, error: 'Accion desconocida' };
  }

  /** Efecto de la carta jugada y paso de turno. */
  applyCard(card, by) {
    if (card.c !== 'w') this.color = card.c;

    if (card.v === 'skip') {
      const t = this.players[this.nextSeat(this.turnIndex, q => this.inRound(q))];
      if (t) this.pushLog(`${t.name} pierde el turno`);
      this.advance(2);
      return;
    }
    if (card.v === 'rev') {
      this.dir *= -1;
      this.pushLog('Cambia el sentido de juego');
      // Con dos jugadores el cambio actua como un salta
      if (this.players.filter(p => this.inRound(p)).length === 2) this.advance(2);
      else this.advance(1);
      return;
    }
    if (card.v === 'd2') {
      const t = this.players[this.nextSeat(this.turnIndex, q => this.inRound(q))];
      if (t) { this.give(t, 2); this.pushLog(`${t.name} roba 2 y pierde el turno`); }
      this.advance(2);
      return;
    }
    if (card.v === 'wild') {
      this.color = null;
      this.stage = 'color';
      return;                          // espera a que elija color
    }
    if (card.v === 'wd4') {
      this.color = null;
      this.stage = 'color';
      this.pendingWD4 = true;
      return;
    }
    this.advance(1);
  }

  /** Pasa el turno saltando `steps` jugadores. */
  advance(steps) {
    let i = this.turnIndex;
    for (let k = 0; k < steps; k++) {
      const n = this.nextSeat(i, p => this.inRound(p));
      if (n === -1) return;
      i = n;
    }
    this.drawnCard = null;
    this.setTurn(i);
  }

  catchUno(byId, targetId) {
    const w = this.unoWindow;
    if (!w) return { ok: false, error: 'No hay a quien pillar' };
    if (w.playerId !== targetId) return { ok: false, error: 'Ese jugador no esta en falta' };
    if (byId === targetId) return { ok: false, error: 'No puedes pillarte a ti mismo' };
    if (Date.now() > w.until) { this.unoWindow = null; return { ok: false, error: 'Ya es tarde' }; }
    const t = this.getPlayer(targetId);
    const by = this.getPlayer(byId);
    if (!t || !by) return { ok: false, error: 'Jugador no encontrado' };
    this.give(t, 2);
    this.unoWindow = null;
    this.pushLog(`${by.name} pilla a ${t.name} sin cantar UNO: roba 2`);
    return { ok: true };
  }

  handleTimeout() {
    if (!this.handActive) return;
    if (this.stage === 'color') {
      const p = this.players[this.turnIndex];
      const elegido = COLORS[secureRandomInt(4)];
      this.pushLog(`${p ? p.name : 'El jugador'} tarda: color ${COLOR_NAME[elegido]} por sorteo`);
      this.act(p.id, 'color', elegido);
      return;
    }
    if (this.turnIndex < 0) return;
    const p = this.players[this.turnIndex];
    if (this.drawnCard) { this.act(p.id, 'pass'); return; }
    this.pushLog(`${p.name} roba por tiempo agotado`);
    this.act(p.id, 'draw');
    if (this.drawnCard) this.act(p.id, 'pass');
  }

  checkRoundEnd() {
    if (this.unoWindow && Date.now() > this.unoWindow.until) this.unoWindow = null;
  }

  // ------------------------------------------------------------- fin
  endRound(winner) {
    this.stage = 'roundEnd';
    this.turnIndex = -1;
    this.actionDeadline = 0;
    this.drawnCard = null;
    this.unoWindow = null;

    let ganados = 0;
    const detalle = [];
    for (const p of this.players) {
      const pts = p.hand.reduce((s, c) => s + cardPoints(c), 0);
      if (!winner || p.id !== winner.id) ganados += pts;
      detalle.push({ id: p.id, name: p.name, left: p.hand.length, points: pts, total: p.total, winner: !!(winner && p.id === winner.id) });
    }
    if (winner) {
      winner.total += ganados;
      this.pushLog(`${winner.name} se queda sin cartas y suma ${ganados} puntos`);
      for (const d of detalle) if (d.winner) { d.gained = ganados; d.total = winner.total; }
    } else {
      this.pushLog('Ronda cancelada');
    }

    const best = this.players.filter(p => p.total >= TARGET).sort((a, b) => b.total - a.total)[0];
    if (best) {
      this.winnerId = best.id;
      this.stage = 'gameOver';
      this.pushLog(`${best.name} gana la partida con ${best.total} puntos`);
    }

    this.lastResults = {
      players: detalle.sort((a, b) => b.total - a.total),
      winnerId: winner ? winner.id : null,
      gameWinnerId: this.winnerId,
      target: TARGET
    };
    this.handActive = false;
    this.emit({ type: 'handEnd' });
  }

  // ------------------------------------------------------------- estado
  stageLabel() {
    const L = { idle: 'Esperando', playing: 'En juego', color: 'Eligiendo color', roundEnd: 'Fin de ronda', gameOver: 'Partida terminada' };
    return L[this.stage] || this.stage;
  }

  publicState() {
    const turn = this.turnIndex >= 0 ? this.players[this.turnIndex] : null;
    if (this.unoWindow && Date.now() > this.unoWindow.until) this.unoWindow = null;
    return {
      mode: 'uno',
      stage: this.stage,
      stageLabel: this.stageLabel(),
      handNumber: this.handNumber,
      handActive: this.handActive,
      target: TARGET,
      pot: 0, currentBet: 0, bigBlind: 0, smallBlind: 0, community: [],
      deckLeft: this.deck.length,
      top: this.top,
      color: this.color,
      dir: this.dir,
      turnId: turn ? turn.id : null,
      deadline: this.actionDeadline,
      turnMs: this._turnMs,
      unoWindow: this.unoWindow ? { playerId: this.unoWindow.playerId, until: this.unoWindow.until } : null,
      winnerId: this.winnerId,
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, seat: i,
        cardCount: p.hand.length,
        total: p.total,
        saidUno: p.saidUno,
        lastAction: p.lastAction,
        connected: p.connected, awaitingRebuy: false,
        inHand: this.inRound(p), folded: false,
        chips: p.total, bet: 0, cards: null,
        isDealer: i === this.dealerIndex, wonLast: 0
      })),
      results: this.lastResults,
      log: this.log.slice(-28).map(l => l.text)
    };
  }

  youState(playerId) {
    const p = this.getPlayer(playerId);
    if (!p) return null;
    const isTurn = this.turnIndex >= 0 && this.players[this.turnIndex] === p;
    const choosing = isTurn && this.stage === 'color';
    return {
      id: p.id, name: p.name,
      total: p.total,
      hand: p.hand.map((c, i) => ({
        c: c.c, v: c.v, label: cardLabel(c),
        playable: isTurn && this.stage === 'playing' &&
          this.canPlay(c) && !(c.v === 'wd4' && !this.canPlayWD4(p))
      })),
      saidUno: p.saidUno,
      canAct: isTurn && this.stage === 'playing',
      mustChooseColor: choosing,
      hasDrawn: !!this.drawnCard,
      canCatch: this.unoWindow && this.unoWindow.playerId !== p.id
        ? { id: this.unoWindow.playerId, name: (this.getPlayer(this.unoWindow.playerId) || {}).name, until: this.unoWindow.until }
        : null,
      shouldSayUno: isTurn && p.hand.length === 2,
      chips: p.total, bet: 0, cards: [], folded: false, allIn: false,
      inHand: this.inRound(p), awaitingRebuy: false, toCall: 0, maxRaiseTo: 0, isHost: false
    };
  }

  privateCards() { return []; }
}

module.exports = { UnoEngine, buildDeck, cardPoints, cardLabel, COLORS, TARGET };
