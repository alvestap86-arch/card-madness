'use strict';
/**
 * blackjack.js — Blackjack multijugador contra la banca.
 *
 * Reglas aplicadas (las mas habituales en casino):
 *   - Mazo de 52 cartas barajado al empezar cada ronda.
 *   - El crupier reparte 2 cartas a cada jugador y se queda una tapada.
 *   - El crupier pide hasta 17 y se planta en todo 17 (incluido el 17 blando).
 *   - Blackjack natural paga 3:2; ganar paga 1:1; empate devuelve la apuesta.
 *   - Doblar: solo con 2 cartas, duplica la apuesta y recibe una unica carta.
 *   - Separar: con dos cartas del mismo valor, una sola vez.
 *     Separando ases se recibe una sola carta por mano.
 *
 * Expone la misma superficie que PokerEngine para que rooms.js conduzca los dos.
 */

const { freshShuffledDeck, cardToStr, shuffle, buildDeck } = require('./cards');
const { START_CHIPS } = require('./engine');

const MIN_BET    = 10;
const MAX_PLAYERS = 5;
const BET_MS     = 20000;   // tiempo para apostar
const TURN_MS    = 30000;   // tiempo por decision

/** Valor de una mano contando los ases como 11 mientras no pase de 21. */
function handValue(cards) {
  let total = 0, aces = 0;
  for (const c of cards) {
    if (c.r >= 11 && c.r <= 13) total += 10;
    else if (c.r === 14) { total += 11; aces++; }
    else total += c.r;
  }
  let soft = aces > 0;
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  if (aces === 0) soft = false;
  return { total, soft };
}

/** Valor de una carta a efectos de separar (K, Q, J y 10 valen lo mismo). */
function splitValue(c) { return c.r >= 10 && c.r <= 13 ? 10 : c.r; }

function isBlackjack(hand) {
  return !hand.fromSplit && hand.cards.length === 2 && handValue(hand.cards).total === 21;
}

class BJHand {
  constructor(bet) {
    this.cards = [];
    this.bet = bet;
    this.done = false;
    this.busted = false;
    this.doubled = false;
    this.fromSplit = false;
    this.result = null;     // 'blackjack' | 'win' | 'push' | 'lose' | 'bust'
    this.payout = 0;
  }
}

class BJPlayer {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.chips = START_CHIPS;
    this.hands = [];
    this.pendingBet = 0;
    this.lastBet = 0;
    this.betPlaced = false;
    this.inRound = false;
    this.sittingOut = false;
    this.awaitingRebuy = false;
    this.connected = true;
    this.left = false;
    this.lastAction = null;
    this.wonLast = 0;
    this.netLast = 0;
  }
}

class BlackjackEngine {
  constructor(mode, emit) {
    this.mode = 'blackjack';
    this.emit = emit || (() => {});
    this.players = [];
    this.deck = [];
    this.dealer = { cards: [], done: false };
    this.stage = 'idle';        // idle | betting | player | dealer | payout
    this.turnIndex = -1;
    this.turnHand = 0;
    this.handNumber = 0;
    this.log = [];
    this.lastResults = null;
    this.actionDeadline = 0;
    this.handActive = false;
    this.emptyRounds = 0;
    this._turnMs = TURN_MS;
    this._betMs = BET_MS;
  }

  get minPlayers() { return 1; }

  get turnMs() { return this._turnMs; }
  set turnMs(v) { this._turnMs = v; }
  get drawMs() { return this._betMs; }
  set drawMs(v) { this._betMs = v; }

  // ------------------------------------------------------------- jugadores
  addPlayer(id, name) {
    if (this.livePlayers().length >= MAX_PLAYERS) return null;
    const p = new BJPlayer(id, name);
    this.players.push(p);
    return p;
  }

  getPlayer(id) { return this.players.find(p => p.id === id) || null; }
  livePlayers() { return this.players.filter(p => !p.left); }

  eligiblePlayers() {
    return this.players.filter(p => !p.left && !p.sittingOut && !p.awaitingRebuy && p.chips > 0 && p.connected);
  }

  canStartHand() { return this.eligiblePlayers().length >= 1 && !this.handActive; }

  removePlayer(id) {
    const i = this.players.findIndex(p => p.id === id);
    if (i === -1) return;
    const p = this.players[i];
    const wasTurn = this.turnIndex === i;

    // Si tiene dinero comprometido en la ronda, se queda hasta el pago
    const committed = p.hands.reduce((s, h) => s + h.bet, 0) + p.pendingBet;
    if (this.handActive && committed > 0) {
      p.left = true;
      p.connected = false;
      p.sittingOut = true;
      for (const h of p.hands) h.done = true;
      this.pushLog(`${p.name} abandono la mesa`);
      if (wasTurn) this.advanceTurn();
      else this.checkAllDone();
      return;
    }

    this.players.splice(i, 1);
    if (this.turnIndex > i) this.turnIndex--;
    else if (wasTurn) {
      this.turnIndex = i - 1;
      this.turnHand = 0;
      if (this.handActive) this.advanceTurn();
      else this.turnIndex = -1;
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
      // Rehace el mazo excluyendo lo que ya esta sobre la mesa
      const onTable = new Set();
      for (const p of this.players) for (const h of p.hands) for (const c of h.cards) onTable.add(cardToStr(c));
      for (const c of this.dealer.cards) onTable.add(cardToStr(c));
      this.deck = shuffle(buildDeck().filter(c => !onTable.has(cardToStr(c))));
      this.pushLog('(Se rebaraja el mazo)');
    }
    return this.deck.pop();
  }

  // ------------------------------------------------------------- ronda
  startHand() {
    if (this.eligiblePlayers().length < 1) return { ok: false, error: 'No hay jugadores con fichas' };
    this.handNumber++;
    this.handActive = true;
    this.deck = freshShuffledDeck();
    this.dealer = { cards: [], done: false };
    this.stage = 'betting';
    this.turnIndex = -1;
    this.turnHand = 0;
    this.lastResults = null;

    for (const p of this.players) {
      p.hands = [];
      p.pendingBet = 0;
      p.betPlaced = false;
      p.wonLast = 0;
      p.netLast = 0;
      p.lastAction = null;
      p.inRound = !p.left && !p.sittingOut && !p.awaitingRebuy && p.chips > 0 && p.connected;
      if (p.inRound) p.betPlaced = false; else p.betPlaced = true; // los que no juegan no bloquean
    }

    this.pushLog(`--- Ronda #${this.handNumber} (Blackjack) ---`);
    this.pushLog('Haz tu apuesta');
    this.actionDeadline = Date.now() + this._betMs;
    this.emit({ type: 'betPhase', deadline: this.actionDeadline });
    return { ok: true };
  }

  /** Apuesta de un jugador durante la fase de apuestas. */
  placeBet(playerId, amount) {
    if (this.stage !== 'betting') return { ok: false, error: 'No es la fase de apuestas' };
    const p = this.getPlayer(playerId);
    if (!p || !p.inRound) return { ok: false, error: 'No participas en esta ronda' };
    if (p.betPlaced) return { ok: false, error: 'Ya has apostado' };

    let bet = Math.floor(Number(amount));
    if (!Number.isFinite(bet)) return { ok: false, error: 'Cantidad invalida' };
    bet = Math.max(MIN_BET, Math.min(bet, p.chips));
    if (p.chips < MIN_BET) return { ok: false, error: 'No tienes fichas suficientes' };

    p.chips -= bet;
    p.pendingBet = bet;
    p.lastBet = bet;
    p.betPlaced = true;
    p.lastAction = `APUESTA ${bet}`;
    this.pushLog(`${p.name} apuesta ${bet}`);
    this.checkBetsComplete();
    return { ok: true };
  }

  /** El jugador decide no jugar esta ronda. */
  skipRound(playerId) {
    if (this.stage !== 'betting') return { ok: false, error: 'No es la fase de apuestas' };
    const p = this.getPlayer(playerId);
    if (!p || p.betPlaced) return { ok: false, error: 'Ya has decidido' };
    p.inRound = false;
    p.betPlaced = true;
    p.lastAction = 'NO JUEGA';
    this.pushLog(`${p.name} se salta la ronda`);
    this.checkBetsComplete();
    return { ok: true };
  }

  checkBetsComplete() {
    const pending = this.players.filter(p => p.inRound && !p.betPlaced && !p.left);
    if (pending.length > 0) return;
    this.dealRound();
  }

  dealRound() {
    const playing = this.players.filter(p => p.inRound && p.pendingBet > 0);
    if (playing.length === 0) {
      this.emptyRounds++;
      this.pushLog('Nadie ha apostado: ronda anulada');
      this.stage = 'payout';
      this.lastResults = { dealer: null, players: [], empty: true };
      this.closeRound();
      return;
    }
    this.emptyRounds = 0;

    for (const p of playing) {
      const h = new BJHand(p.pendingBet);
      p.pendingBet = 0;
      p.hands = [h];
      p.lastAction = null;
    }

    // Dos rondas de reparto: jugadores y luego el crupier
    for (let r = 0; r < 2; r++) {
      for (const p of playing) p.hands[0].cards.push(this.draw());
      this.dealer.cards.push(this.draw());
    }

    this.pushLog(`El crupier muestra ${cardToStr(this.dealer.cards[0])}`);
    this.stage = 'player';

    // Las manos con blackjack natural quedan resueltas de inmediato
    for (const p of playing) {
      if (isBlackjack(p.hands[0])) {
        p.hands[0].done = true;
        p.lastAction = 'BLACKJACK';
        this.pushLog(`${p.name} tiene BLACKJACK`);
      }
    }

    this.turnIndex = -1;
    this.turnHand = 0;
    this.advanceTurn();
  }

  // ------------------------------------------------------------- turnos
  /** Busca la siguiente mano pendiente y le da el turno. */
  advanceTurn() {
    let seat = this.turnIndex;
    let hand = this.turnHand;

    // Avanza dentro del jugador actual si le queda otra mano
    if (seat >= 0 && this.players[seat]) {
      const p = this.players[seat];
      for (let h = hand + 1; h < p.hands.length; h++) {
        if (!p.hands[h].done) { this.setTurn(seat, h); return; }
      }
    }

    for (let k = seat + 1; k < this.players.length; k++) {
      const p = this.players[k];
      if (!p.inRound || p.left) continue;
      for (let h = 0; h < p.hands.length; h++) {
        if (!p.hands[h].done) { this.setTurn(k, h); return; }
      }
    }
    this.playDealer();
  }

  setTurn(seat, hand) {
    this.turnIndex = seat;
    this.turnHand = hand;
    this.actionDeadline = Date.now() + this._turnMs;
    this.emit({ type: 'turn', playerId: this.players[seat].id, deadline: this.actionDeadline });
  }

  checkAllDone() {
    const pending = this.players.some(p => p.inRound && !p.left && p.hands.some(h => !h.done));
    if (!pending && this.stage === 'player') this.playDealer();
  }

  currentHand() {
    if (this.turnIndex < 0) return null;
    const p = this.players[this.turnIndex];
    if (!p) return null;
    return p.hands[this.turnHand] || null;
  }

  /**
   * @param {'hit'|'stand'|'double'|'split'|'bet'|'skip'} action
   */
  act(playerId, action, amount) {
    if (action === 'bet') return this.placeBet(playerId, amount);
    if (action === 'skip') return this.skipRound(playerId);

    if (this.stage !== 'player') return { ok: false, error: 'No es el momento de jugar' };
    if (this.turnIndex < 0) return { ok: false, error: 'No es turno de nadie' };
    const p = this.players[this.turnIndex];
    if (!p || p.id !== playerId) return { ok: false, error: 'No es tu turno' };
    const h = p.hands[this.turnHand];
    if (!h || h.done) return { ok: false, error: 'Esa mano ya esta cerrada' };

    switch (action) {
      case 'hit': {
        h.cards.push(this.draw());
        const v = handValue(h.cards);
        p.lastAction = 'PIDE';
        this.pushLog(`${p.name} pide y saca ${cardToStr(h.cards[h.cards.length - 1])} (${v.total})`);
        if (v.total > 21) {
          h.busted = true; h.done = true; h.result = 'bust';
          p.lastAction = 'SE PASA';
          this.pushLog(`${p.name} se pasa con ${v.total}`);
        } else if (v.total === 21) {
          h.done = true;
          this.pushLog(`${p.name} llega a 21`);
        }
        break;
      }
      case 'stand': {
        h.done = true;
        p.lastAction = 'SE PLANTA';
        this.pushLog(`${p.name} se planta con ${handValue(h.cards).total}`);
        break;
      }
      case 'double': {
        if (h.cards.length !== 2) return { ok: false, error: 'Solo puedes doblar con dos cartas' };
        if (p.chips < h.bet) return { ok: false, error: 'No tienes fichas para doblar' };
        p.chips -= h.bet;
        h.bet *= 2;
        h.doubled = true;
        h.cards.push(this.draw());
        h.done = true;
        const v = handValue(h.cards);
        p.lastAction = 'DOBLA';
        this.pushLog(`${p.name} dobla a ${h.bet} y saca ${cardToStr(h.cards[2])} (${v.total})`);
        if (v.total > 21) { h.busted = true; h.result = 'bust'; this.pushLog(`${p.name} se pasa con ${v.total}`); }
        break;
      }
      case 'split': {
        if (p.hands.length > 1) return { ok: false, error: 'Solo se puede separar una vez' };
        if (h.cards.length !== 2) return { ok: false, error: 'Solo puedes separar con dos cartas' };
        if (splitValue(h.cards[0]) !== splitValue(h.cards[1])) return { ok: false, error: 'Las dos cartas deben valer lo mismo' };
        if (p.chips < h.bet) return { ok: false, error: 'No tienes fichas para separar' };
        p.chips -= h.bet;
        const second = new BJHand(h.bet);
        second.fromSplit = true;
        h.fromSplit = true;
        second.cards.push(h.cards.pop());
        h.cards.push(this.draw());
        second.cards.push(this.draw());
        p.hands.push(second);
        p.lastAction = 'SEPARA';
        this.pushLog(`${p.name} separa la mano`);
        // Separando ases solo se recibe una carta por mano
        const wasAces = handValue([h.cards[0]]).total === 11 && h.cards[0].r === 14;
        if (wasAces) {
          h.done = true; second.done = true;
          this.pushLog('Ases separados: una sola carta por mano');
        } else {
          if (handValue(h.cards).total === 21) h.done = true;
          if (handValue(second.cards).total === 21) second.done = true;
        }
        break;
      }
      default:
        return { ok: false, error: 'Accion desconocida' };
    }

    if (h.done) this.advanceTurn();
    else this.setTurn(this.turnIndex, this.turnHand);
    return { ok: true };
  }

  handleTimeout() {
    if (!this.handActive) return;
    if (this.stage === 'betting') {
      for (const p of this.players) {
        if (p.inRound && !p.betPlaced) {
          p.inRound = false;
          p.betPlaced = true;
          p.lastAction = 'NO JUEGA';
          this.pushLog(`${p.name} no apuesta a tiempo y se salta la ronda`);
        }
      }
      this.checkBetsComplete();
      return;
    }
    if (this.stage === 'player' && this.turnIndex >= 0) {
      const p = this.players[this.turnIndex];
      this.pushLog(`${p.name} se planta (tiempo agotado)`);
      this.act(p.id, 'stand');
    }
  }

  // ------------------------------------------------------------- crupier
  playDealer() {
    this.stage = 'dealer';
    this.turnIndex = -1;
    this.actionDeadline = 0;

    const anyLive = this.players.some(p => p.inRound && p.hands.some(h => !h.busted));
    this.pushLog(`El crupier descubre ${cardToStr(this.dealer.cards[1])}`);

    if (anyLive) {
      while (true) {
        const v = handValue(this.dealer.cards);
        if (v.total >= 17) break;             // se planta en todo 17
        this.dealer.cards.push(this.draw());
        this.pushLog(`El crupier pide: ${cardToStr(this.dealer.cards[this.dealer.cards.length - 1])}`);
      }
    }
    this.dealer.done = true;
    const dv = handValue(this.dealer.cards);
    this.pushLog(dv.total > 21 ? `El crupier se pasa con ${dv.total}` : `El crupier se queda en ${dv.total}`);
    this.settle();
  }

  settle() {
    this.stage = 'payout';
    const dealerCards = this.dealer.cards;
    const dv = handValue(dealerCards).total;
    const dealerBJ = dealerCards.length === 2 && dv === 21;
    const dealerBust = dv > 21;

    const summary = [];
    for (const p of this.players) {
      if (!p.inRound || p.hands.length === 0) continue;
      let net = 0;
      const hands = [];
      for (const h of p.hands) {
        const hv = handValue(h.cards).total;
        let payout = 0;
        if (h.busted) { h.result = 'bust'; payout = 0; }
        else if (isBlackjack(h) && !dealerBJ) { h.result = 'blackjack'; payout = h.bet + Math.floor(h.bet * 1.5); }
        else if (isBlackjack(h) && dealerBJ) { h.result = 'push'; payout = h.bet; }
        else if (dealerBJ) { h.result = 'lose'; payout = 0; }
        else if (dealerBust) { h.result = 'win'; payout = h.bet * 2; }
        else if (hv > dv) { h.result = 'win'; payout = h.bet * 2; }
        else if (hv === dv) { h.result = 'push'; payout = h.bet; }
        else { h.result = 'lose'; payout = 0; }
        h.payout = payout;
        p.chips += payout;
        net += payout - h.bet;
        hands.push({
          cards: h.cards.map(cardToStr),
          value: hv,
          bet: h.bet,
          result: h.result,
          payout
        });
      }
      p.wonLast = Math.max(0, net);
      p.netLast = net;
      const txt = net > 0 ? `gana ${net}` : (net < 0 ? `pierde ${-net}` : 'empata');
      this.pushLog(`${p.name} ${txt}`);
      summary.push({ id: p.id, name: p.name, net, hands });
    }

    this.lastResults = {
      dealer: { cards: dealerCards.map(cardToStr), value: dv, blackjack: dealerBJ, busted: dealerBust },
      players: summary,
      empty: false
    };
    this.closeRound();
  }

  closeRound() {
    this.handActive = false;
    this.turnIndex = -1;
    this.actionDeadline = 0;
    for (const p of this.players) {
      if (p.chips <= 0 && p.inRound && !p.left) { p.awaitingRebuy = true; p.chips = 0; }
      p.inRound = false;
    }
    const leaving = this.players.filter(p => p.left);
    if (leaving.length) this.players = this.players.filter(p => !p.left);
    this.emit({ type: 'handEnd' });
  }

  // ------------------------------------------------------------- estado
  stageLabel() {
    const L = { idle: 'Esperando', betting: 'Apuestas', player: 'Jugando', dealer: 'Crupier', payout: 'Pagos' };
    return L[this.stage] || this.stage;
  }

  publicState() {
    const reveal = this.stage === 'dealer' || this.stage === 'payout';
    const dealerCards = this.dealer.cards.map((c, i) => (reveal || i === 0) ? cardToStr(c) : null);
    const dealerShown = reveal ? this.dealer.cards : this.dealer.cards.slice(0, 1);
    const turnPlayer = this.turnIndex >= 0 ? this.players[this.turnIndex] : null;

    return {
      mode: 'blackjack',
      stage: this.stage,
      stageLabel: this.stageLabel(),
      handNumber: this.handNumber,
      handActive: this.handActive,
      pot: this.players.reduce((s, p) => s + p.hands.reduce((a, h) => a + h.bet, 0) + p.pendingBet, 0),
      minBet: MIN_BET,
      currentBet: 0,
      bigBlind: MIN_BET,
      smallBlind: MIN_BET,
      community: [],
      deckLeft: this.deck.length,
      turnId: turnPlayer ? turnPlayer.id : null,
      turnHand: this.turnHand,
      deadline: this.actionDeadline,
      turnMs: this.stage === 'betting' ? this._betMs : this._turnMs,
      dealer: {
        cards: dealerCards,
        shownValue: dealerShown.length ? handValue(dealerShown).total : 0,
        revealed: reveal,
        busted: reveal && handValue(this.dealer.cards).total > 21,
        blackjack: reveal && this.dealer.cards.length === 2 && handValue(this.dealer.cards).total === 21
      },
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, seat: i,
        chips: p.chips,
        bet: p.hands.reduce((a, h) => a + h.bet, 0) + p.pendingBet,
        inHand: p.inRound,
        folded: false,
        allIn: false,
        betPlaced: p.betPlaced,
        sittingOut: p.sittingOut,
        awaitingRebuy: p.awaitingRebuy,
        connected: p.connected,
        lastAction: p.lastAction,
        wonLast: p.wonLast,
        netLast: p.netLast,
        isDealer: false,
        cardCount: p.hands.reduce((a, h) => a + h.cards.length, 0),
        cards: null,
        hands: p.hands.map((h, hi) => ({
          cards: h.cards.map(cardToStr),
          value: handValue(h.cards).total,
          soft: handValue(h.cards).soft,
          bet: h.bet,
          done: h.done,
          busted: h.busted,
          doubled: h.doubled,
          blackjack: isBlackjack(h),
          result: h.result,
          active: this.stage === 'player' && this.turnIndex === i && this.turnHand === hi
        }))
      })),
      results: this.lastResults,
      log: this.log.slice(-28).map(l => l.text)
    };
  }

  /** Datos privados y opciones disponibles del jugador que pregunta. */
  youState(playerId) {
    const p = this.getPlayer(playerId);
    if (!p) return null;
    const isTurn = this.turnIndex >= 0 && this.players[this.turnIndex] === p && this.stage === 'player';
    const h = isTurn ? p.hands[this.turnHand] : null;
    const v = h ? handValue(h.cards) : null;
    return {
      id: p.id,
      name: p.name,
      chips: p.chips,
      cards: p.hands.length ? p.hands[0].cards.map(cardToStr) : [],
      hands: p.hands.map((x, i) => ({
        cards: x.cards.map(cardToStr),
        value: handValue(x.cards).total,
        soft: handValue(x.cards).soft,
        bet: x.bet, done: x.done, busted: x.busted, doubled: x.doubled,
        blackjack: isBlackjack(x), result: x.result,
        active: isTurn && i === this.turnHand
      })),
      bet: p.hands.reduce((a, x) => a + x.bet, 0) + p.pendingBet,
      inHand: p.inRound,
      folded: false,
      allIn: false,
      awaitingRebuy: p.awaitingRebuy,
      isHost: false,
      canAct: isTurn,
      betPlaced: p.betPlaced,
      needsBet: this.stage === 'betting' && p.inRound && !p.betPlaced,
      minBet: MIN_BET,
      maxBet: p.chips,
      lastBet: p.lastBet,
      handValue: v ? v.total : 0,
      can: {
        hit: !!(isTurn && h && !h.done),
        stand: !!(isTurn && h && !h.done),
        double: !!(isTurn && h && !h.done && h.cards.length === 2 && p.chips >= h.bet),
        split: !!(isTurn && h && !h.done && p.hands.length === 1 && h.cards.length === 2 &&
                  splitValue(h.cards[0]) === splitValue(h.cards[1]) && p.chips >= h.bet)
      },
      toCall: 0,
      maxRaiseTo: p.chips
    };
  }

  privateCards(playerId) {
    const p = this.getPlayer(playerId);
    if (!p || !p.hands.length) return [];
    return p.hands[0].cards.map(cardToStr);
  }
}

module.exports = { BlackjackEngine, handValue, MIN_BET, MAX_PLAYERS };
