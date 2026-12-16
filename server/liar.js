'use strict';
/**
 * liar.js — El Mentiroso (estilo "Liar's Bar").
 *
 * Mazo de 20 cartas: seis reyes, seis reinas, seis ases y dos comodines.
 * Cada ronda se anuncia una carta (rey, reina o as) y los jugadores van
 * dejando de una a tres cartas boca abajo diciendo que son esa.
 * El siguiente puede creerle y jugar lo suyo, o acusarle de mentir.
 *
 * Quien pierde el envite bebe de uno de sus tres vasos. Uno de los tres esta
 * envenenado: si lo bebe, queda eliminado. Gana el ultimo en pie.
 */

const { secureRandomInt } = require('./cards');
const { START_CHIPS } = require('./engine');

const KINDS = ['K', 'Q', 'A'];
const KIND_NAME = { K: 'reyes', Q: 'reinas', A: 'ases' };
const HAND_SIZE = 5;
const GLASSES = 3;
const MAX_PLAYERS = 5;
const TURN_MS = 30000;

function buildDeck() {
  const d = [];
  for (const k of KINDS) for (let i = 0; i < 6; i++) d.push(k);
  d.push('J', 'J');
  return d;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

class LiarPlayer {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.hand = [];
    this.glasses = [];     // true = queda por beber
    this.poison = 0;       // indice del vaso envenenado
    this.alive = true;
    this.inRound = false;
    this.lastAction = null;
    this.connected = true;
    this.sittingOut = false;
    this.awaitingRebuy = false;
    this.left = false;
    this.chips = START_CHIPS;
    this.drinks = 0;
  }
  resetGlasses() {
    this.glasses = [true, true, true];
    this.poison = secureRandomInt(GLASSES);
    this.drinks = 0;
  }
}

class LiarEngine {
  constructor(mode, emit) {
    this.mode = 'liar';
    this.emit = emit || (() => {});
    this.players = [];
    this.deck = [];
    this.kind = 'K';
    this.turnIndex = -1;
    this.dealerIndex = -1;
    this.stage = 'idle';      // idle | playing | reveal | drink | roundEnd | gameOver
    this.handNumber = 0;
    this.log = [];
    this.actionDeadline = 0;
    this.handActive = false;
    this.lastPlay = null;     // { playerId, cards:[], count }
    this.reveal = null;       // resultado de una acusacion
    this.drinker = null;      // id de quien tiene que beber
    this.lastResults = null;
    this.winnerId = null;
    this.pileCount = 0;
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
    const p = new LiarPlayer(id, name);
    p.resetGlasses();
    this.players.push(p);
    return p;
  }
  getPlayer(id) { return this.players.find(p => p.id === id) || null; }
  livePlayers() { return this.players.filter(p => !p.left); }
  eligiblePlayers() {
    return this.players.filter(p => !p.left && !p.sittingOut && p.connected && p.alive);
  }
  canStartHand() { return this.eligiblePlayers().length >= 2 && !this.handActive; }
  alivePlayers() { return this.players.filter(p => p.alive && !p.left); }
  /** Jugadores que siguen con cartas en esta ronda. */
  withCards() { return this.players.filter(p => p.inRound && p.alive && p.hand.length > 0); }

  removePlayer(id) {
    const i = this.players.findIndex(p => p.id === id);
    if (i === -1) return;
    const p = this.players[i];
    const wasTurn = this.turnIndex === i;
    if (this.handActive) this.pushLog(`${p.name} abandono la mesa`);
    this.players.splice(i, 1);
    if (this.dealerIndex >= this.players.length) this.dealerIndex = this.players.length - 1;
    if (this.turnIndex > i) this.turnIndex--;
    if (this.lastPlay && this.lastPlay.playerId === id) this.lastPlay = null;
    if (this.drinker === id) { this.drinker = null; this.endRound(); return; }
    if (this.handActive) {
      if (this.alivePlayers().length < 2) { this.endRound(); return; }
      if (wasTurn) this.nextTurn();
    }
  }

  pushLog(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 60) this.log.shift();
    this.emit({ type: 'log', text });
  }

  // ------------------------------------------------------------- ronda
  startHand() {
    const vivos = this.eligiblePlayers();
    if (vivos.length < 2) return { ok: false, error: 'Se necesitan al menos 2 jugadores vivos' };

    this.handNumber++;
    this.handActive = true;
    this.stage = 'playing';
    this.lastPlay = null;
    this.reveal = null;
    this.drinker = null;
    this.lastResults = null;
    this.pileCount = 0;
    this.deck = shuffle(buildDeck());
    this.kind = KINDS[secureRandomInt(KINDS.length)];

    for (const p of this.players) {
      p.hand = [];
      p.lastAction = null;
      p.inRound = p.alive && !p.left && !p.sittingOut && p.connected;
    }
    for (const p of this.players) if (p.inRound) p.hand = this.deck.splice(0, HAND_SIZE);

    this.dealerIndex = this.nextSeat(this.dealerIndex, p => p.alive && !p.left);
    this.pushLog(`--- Ronda #${this.handNumber}: se juegan ${KIND_NAME[this.kind].toUpperCase()} ---`);

    const first = this.nextSeat(this.dealerIndex, p => p.inRound && p.hand.length > 0);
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
    if (this.players[i]) this.emit({ type: 'turn', playerId: this.players[i].id, deadline: this.actionDeadline });
  }

  nextTurn() {
    if (!this.handActive) return;
    const conCartas = this.withCards();
    // Si solo queda uno con cartas y ya jugo, no hay a quien acusar: ronda limpia
    if (conCartas.length === 0) { this.endRound(); return; }
    const next = this.nextSeat(this.turnIndex, p => p.inRound && p.alive && (p.hand.length > 0));
    if (next === -1) { this.endRound(); return; }
    this.setTurn(next);
  }

  // ------------------------------------------------------------- acciones
  act(playerId, action, amount) {
    if (!this.handActive) return { ok: false, error: 'No hay ronda en curso' };

    if (action === 'drink') return this.drink(playerId, amount);

    if (this.stage !== 'playing') return { ok: false, error: 'Espera a que se resuelva la jugada' };
    if (this.turnIndex < 0) return { ok: false, error: 'No es turno de nadie' };
    const p = this.players[this.turnIndex];
    if (!p || p.id !== playerId) return { ok: false, error: 'No es tu turno' };

    if (action === 'liar') {
      if (!this.lastPlay) return { ok: false, error: 'Todavia no hay nada que acusar' };
      if (this.lastPlay.playerId === playerId) return { ok: false, error: 'No puedes acusarte a ti mismo' };
      return this.callLiar(p);
    }

    if (action === 'play') {
      let idx = Array.isArray(amount) ? amount : [];
      idx = [...new Set(idx.map(n => Math.floor(Number(n))))]
        .filter(n => Number.isInteger(n) && n >= 0 && n < p.hand.length);
      if (idx.length < 1 || idx.length > 3) return { ok: false, error: 'Tienes que jugar entre 1 y 3 cartas' };
      idx.sort((a, b) => b - a);
      const cards = [];
      for (const i of idx) cards.push(p.hand.splice(i, 1)[0]);
      this.lastPlay = { playerId: p.id, cards, count: cards.length };
      this.pileCount += cards.length;
      p.lastAction = 'JUEGA ' + cards.length;
      this.pushLog(`${p.name} deja ${cards.length} carta${cards.length > 1 ? 's' : ''} diciendo que son ${KIND_NAME[this.kind]}`);
      this.nextTurn();
      return { ok: true };
    }

    return { ok: false, error: 'Accion desconocida' };
  }

  /** Comprueba la ultima jugada y decide quien bebe. */
  callLiar(accuser) {
    const lp = this.lastPlay;
    const acusado = this.getPlayer(lp.playerId);
    // Los comodines valen como la carta en juego
    const mintio = lp.cards.some(c => c !== this.kind && c !== 'J');

    this.stage = 'reveal';
    this.reveal = {
      accuserId: accuser.id, accuserName: accuser.name,
      accusedId: acusado.id, accusedName: acusado.name,
      cards: lp.cards.slice(),
      kind: this.kind,
      lying: mintio,
      loserId: mintio ? acusado.id : accuser.id
    };
    accuser.lastAction = 'ACUSA';
    this.pushLog(`${accuser.name} acusa a ${acusado.name} de mentir`);
    this.pushLog(`Las cartas eran: ${lp.cards.join(' ')} -> ${mintio ? 'MENTIA' : 'decia la verdad'}`);

    this.drinker = this.reveal.loserId;
    const perdedor = this.getPlayer(this.drinker);
    this.pushLog(`${perdedor.name} tiene que beber`);
    this.stage = 'drink';
    this.actionDeadline = Date.now() + this._turnMs;
    this.emit({ type: 'turn', playerId: this.drinker, deadline: this.actionDeadline });
    return { ok: true };
  }

  /** El perdedor elige vaso. Uno de los tres esta envenenado. */
  drink(playerId, glass) {
    if (this.stage !== 'drink') return { ok: false, error: 'No toca beber' };
    if (this.drinker !== playerId) return { ok: false, error: 'No te toca a ti' };
    const p = this.getPlayer(playerId);
    const g = Math.floor(Number(glass));
    if (!(g >= 0 && g < GLASSES)) return { ok: false, error: 'Ese vaso no existe' };
    if (!p.glasses[g]) return { ok: false, error: 'Ese vaso ya esta vacio' };

    p.glasses[g] = false;
    p.drinks++;
    const envenenado = g === p.poison;
    if (envenenado) {
      p.alive = false;
      p.inRound = false;
      p.lastAction = 'ELIMINADO';
      this.pushLog(`${p.name} bebe del vaso ${g + 1}... estaba envenenado. Queda eliminado`);
    } else {
      p.lastAction = 'SE SALVA';
      this.pushLog(`${p.name} bebe del vaso ${g + 1} y se salva`);
    }
    this.reveal = Object.assign({}, this.reveal, { glass: g, poisoned: envenenado });
    this.drinker = null;
    this.endRound();
    return { ok: true };
  }

  handleTimeout() {
    if (!this.handActive) return;
    if (this.stage === 'drink' && this.drinker) {
      const p = this.getPlayer(this.drinker);
      const libres = p.glasses.map((v, i) => v ? i : -1).filter(i => i >= 0);
      const g = libres[secureRandomInt(libres.length)];
      this.pushLog(`${p.name} tarda demasiado: bebe del vaso ${g + 1}`);
      this.drink(p.id, g);
      return;
    }
    if (this.stage !== 'playing' || this.turnIndex < 0) return;
    const p = this.players[this.turnIndex];
    // Por tiempo: juega una carta al azar, o acusa si no le quedan
    if (p.hand.length > 0) {
      this.pushLog(`${p.name} juega una carta por tiempo agotado`);
      this.act(p.id, 'play', [secureRandomInt(p.hand.length)]);
    } else if (this.lastPlay && this.lastPlay.playerId !== p.id) {
      this.pushLog(`${p.name} acusa por tiempo agotado`);
      this.act(p.id, 'liar');
    } else {
      this.nextTurn();
    }
  }

  endRound() {
    this.stage = 'roundEnd';
    this.turnIndex = -1;
    this.actionDeadline = 0;
    this.drinker = null;

    const vivos = this.alivePlayers();
    if (vivos.length <= 1) {
      this.winnerId = vivos.length ? vivos[0].id : null;
      this.stage = 'gameOver';
      if (this.winnerId) this.pushLog(`${this.getPlayer(this.winnerId).name} es el ultimo en pie y gana`);
    }

    this.lastResults = {
      reveal: this.reveal,
      winnerId: this.winnerId,
      players: this.players.map(p => ({
        id: p.id, name: p.name, alive: p.alive,
        glasses: p.glasses.slice(), drinks: p.drinks
      }))
    };
    this.handActive = false;
    this.emit({ type: 'handEnd' });
  }

  // ------------------------------------------------------------- estado
  stageLabel() {
    const L = { idle: 'Esperando', playing: 'En juego', reveal: 'Al descubierto', drink: 'A beber', roundEnd: 'Fin de ronda', gameOver: 'Partida terminada' };
    return L[this.stage] || this.stage;
  }

  publicState() {
    const turn = this.turnIndex >= 0 ? this.players[this.turnIndex] : null;
    return {
      mode: 'liar',
      stage: this.stage,
      stageLabel: this.stageLabel(),
      handNumber: this.handNumber,
      handActive: this.handActive,
      kind: this.kind,
      kindName: KIND_NAME[this.kind],
      pot: 0, currentBet: 0, bigBlind: 0, smallBlind: 0, community: [],
      deckLeft: this.deck.length,
      pileCount: this.pileCount,
      lastPlay: this.lastPlay ? { playerId: this.lastPlay.playerId, count: this.lastPlay.count } : null,
      reveal: this.reveal,
      drinker: this.drinker,
      turnId: turn ? turn.id : (this.drinker || null),
      deadline: this.actionDeadline,
      turnMs: this._turnMs,
      winnerId: this.winnerId,
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, seat: i,
        cardCount: p.hand.length,
        glasses: p.glasses.slice(),
        alive: p.alive, inRound: p.inRound,
        lastAction: p.lastAction,
        connected: p.connected, awaitingRebuy: false,
        inHand: p.inRound && p.alive, folded: !p.alive,
        chips: p.glasses.filter(Boolean).length, bet: 0, cards: null,
        isDealer: i === this.dealerIndex, wonLast: 0
      })),
      results: this.lastResults,
      log: this.log.slice(-28).map(l => l.text)
    };
  }

  youState(playerId) {
    const p = this.getPlayer(playerId);
    if (!p) return null;
    const isTurn = this.turnIndex >= 0 && this.players[this.turnIndex] === p && this.stage === 'playing';
    return {
      id: p.id, name: p.name,
      hand: p.hand.slice(),
      glasses: p.glasses.slice(),
      alive: p.alive,
      canAct: isTurn,
      canAccuse: !!(isTurn && this.lastPlay && this.lastPlay.playerId !== p.id),
      mustDrink: this.stage === 'drink' && this.drinker === p.id,
      kind: this.kind,
      chips: p.glasses.filter(Boolean).length, bet: 0, cards: [],
      folded: !p.alive, allIn: false, inHand: p.inRound && p.alive,
      awaitingRebuy: false, toCall: 0, maxRaiseTo: 0, isHost: false
    };
  }

  privateCards() { return []; }
}

module.exports = { LiarEngine, buildDeck, KINDS, KIND_NAME, GLASSES };
