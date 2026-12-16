'use strict';
/**
 * engine.js — Motor de poker con dos modalidades:
 *   - 'holdem' : Texas Hold'em (2 cartas propias + 5 comunitarias)
 *   - 'draw'   : Cinco cartas con descarte (5 cartas en mano, una ronda de descarte)
 *
 * El motor es puro: no conoce sockets. La sala (rooms.js) lo conduce y difunde estado.
 */

const {
  freshShuffledDeck, cardToStr, evaluateBest, compareHands, describeHand
} = require('./cards');

const START_CHIPS   = 1000;
const SMALL_BLIND   = 10;
const BIG_BLIND     = 20;
const MAX_DISCARD   = 5;   // en modo 'draw'
const MAX_PLAYERS   = 5;

/** Fases por modalidad */
const STREETS = {
  holdem: ['preflop', 'flop', 'turn', 'river'],
  draw:   ['bet1', 'draw', 'bet2']
};

class Player {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.chips = START_CHIPS;
    this.cards = [];
    this.bet = 0;          // apostado en la ronda de apuestas actual
    this.committed = 0;    // apostado en toda la mano (para side pots)
    this.folded = false;
    this.allIn = false;
    this.hasActed = false;
    this.inHand = false;   // reparte cartas esta mano
    this.sittingOut = false;
    this.awaitingRebuy = false;
    this.connected = true;
    this.lastAction = null;   // texto corto para la UI
    this.discardDone = false; // modo draw
    this.discardCount = 0;
    this.wonLast = 0;
    this.revealed = false;
    this.left = false;   // abandono la mesa a mitad de mano
  }
}

class PokerEngine {
  /**
   * @param {'holdem'|'draw'} mode
   * @param {(evt:object)=>void} emit  callback para eventos (log, animaciones)
   */
  constructor(mode, emit) {
    this.mode = (mode === 'draw') ? 'draw' : 'holdem';
    this.emit = emit || (() => {});
    this.players = [];           // orden de asientos
    this.dealerIndex = -1;
    this.deck = [];
    this.discardPile = [];
    this.community = [];
    this.stage = 'idle';         // idle | preflop/flop/turn/river | bet1/draw/bet2 | showdown
    this.pot = 0;
    this.currentBet = 0;
    this.lastRaiseSize = BIG_BLIND;
    this.turnIndex = -1;
    this.handNumber = 0;
    this.log = [];
    this.lastShowdown = null;    // resultado de la ultima mano para la UI
    this.actionDeadline = 0;
    this.handActive = false;
  }

  // ---------------------------------------------------------------- jugadores
  addPlayer(id, name) {
    if (this.players.length >= MAX_PLAYERS) return null;
    const p = new Player(id, name);
    this.players.push(p);
    return p;
  }

  removePlayer(id) {
    const i = this.players.findIndex(p => p.id === id);
    if (i === -1) return;
    const p = this.players[i];
    const wasTurn = this.turnIndex === i;

    // Si ya puso fichas en esta mano NO se puede sacar del array todavia:
    // sus aportaciones forman parte del bote y deben repartirse al final.
    // Se marca como retirado y se purga en closeHand().
    if (this.handActive && p.committed > 0) {
      p.left = true;
      p.folded = true;
      p.connected = false;
      p.sittingOut = true;
      p.lastAction = 'ABANDONA';
      this.pushLog(`${p.name} abandono la mesa`);
      if (wasTurn) {
        this.turnIndex = i - 1;          // el turno pasa al siguiente asiento
        this.afterAction();
      } else if (this.countInHand() <= 1) {
        this.finishHandEarly();
      }
      return;
    }

    if (this.handActive && p.inHand) {
      p.folded = true;
      p.inHand = false;
      this.pushLog(`${p.name} abandono la mesa`);
    }
    this.players.splice(i, 1);
    if (this.dealerIndex >= this.players.length) this.dealerIndex = this.players.length - 1;
    if (this.turnIndex > i) this.turnIndex--;
    else if (wasTurn) {
      this.turnIndex = i - 1;
      if (this.handActive) this.afterAction();
      else this.turnIndex = -1;
    }
    if (this.handActive && this.countInHand() <= 1) this.finishHandEarly();
  }

  /** Jugadores realmente sentados (excluye a quien abandono durante la mano). */
  livePlayers() { return this.players.filter(p => !p.left); }

  getPlayer(id) { return this.players.find(p => p.id === id) || null; }

  // ---------------------------------------------------------------- utilidades
  pushLog(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 60) this.log.shift();
    this.emit({ type: 'log', text });
  }

  countInHand() { return this.players.filter(p => p.inHand && !p.folded).length; }
  /** Jugadores que todavia pueden tomar decisiones (no all-in, no retirados). */
  countActors() { return this.players.filter(p => p.inHand && !p.folded && !p.allIn).length; }

  eligiblePlayers() {
    return this.players.filter(p => !p.left && !p.sittingOut && !p.awaitingRebuy && p.chips > 0 && p.connected);
  }

  canStartHand() { return this.eligiblePlayers().length >= 2 && !this.handActive; }

  nextOccupiedSeat(from) {
    const n = this.players.length;
    for (let k = 1; k <= n; k++) {
      const i = (from + k) % n;
      if (this.players[i].inHand && !this.players[i].folded && !this.players[i].allIn) return i;
    }
    return -1;
  }

  nextInHandSeat(from) {
    const n = this.players.length;
    for (let k = 1; k <= n; k++) {
      const i = (from + k) % n;
      if (this.players[i].inHand) return i;
    }
    return -1;
  }

  // ---------------------------------------------------------------- mano
  startHand() {
    const eligible = this.eligiblePlayers();
    if (eligible.length < 2) return { ok: false, error: 'Se necesitan al menos 2 jugadores con fichas' };

    this.handNumber++;
    this.handActive = true;
    this.deck = freshShuffledDeck();
    this.discardPile = [];
    this.community = [];
    this.pot = 0;
    this.currentBet = 0;
    this.lastRaiseSize = BIG_BLIND;
    this.lastShowdown = null;

    for (const p of this.players) {
      p.cards = [];
      p.bet = 0;
      p.committed = 0;
      p.folded = false;
      p.allIn = false;
      p.hasActed = false;
      p.lastAction = null;
      p.discardDone = false;
      p.discardCount = 0;
      p.wonLast = 0;
      p.refunded = 0;
      p.revealed = false;
      p.inHand = !p.sittingOut && !p.awaitingRebuy && p.chips > 0 && p.connected;
    }

    // Boton: siguiente asiento ocupado por alguien que juega esta mano
    this.dealerIndex = this.nextInHandSeat(this.dealerIndex === -1 ? this.players.length - 1 : this.dealerIndex);
    if (this.dealerIndex === -1) { this.handActive = false; return { ok: false, error: 'Sin jugadores' }; }

    this.pushLog(`--- Mano #${this.handNumber} (${this.mode === 'holdem' ? "Texas Hold'em" : 'Cinco cartas'}) ---`);

    // Ciegas
    const inHandSeats = this.players.map((p, i) => p.inHand ? i : -1).filter(i => i !== -1);
    let sbIdx, bbIdx;
    if (inHandSeats.length === 2) {
      sbIdx = this.dealerIndex;                      // heads-up: el boton es ciega pequena
      bbIdx = this.nextInHandSeat(this.dealerIndex);
    } else {
      sbIdx = this.nextInHandSeat(this.dealerIndex);
      bbIdx = this.nextInHandSeat(sbIdx);
    }
    this.postBlind(this.players[sbIdx], SMALL_BLIND, 'Ciega pequena');
    this.postBlind(this.players[bbIdx], BIG_BLIND, 'Ciega grande');
    this.currentBet = Math.max(...this.players.filter(p => p.inHand).map(p => p.bet));
    this.lastRaiseSize = BIG_BLIND;

    // Reparto
    const cardsEach = this.mode === 'holdem' ? 2 : 5;
    for (let round = 0; round < cardsEach; round++) {
      let seat = this.dealerIndex;
      for (let k = 0; k < this.players.length; k++) {
        seat = this.nextInHandSeat(seat);
        if (seat === -1) break;
        this.players[seat].cards.push(this.draw());
      }
    }

    this.stage = this.mode === 'holdem' ? 'preflop' : 'bet1';

    // Primer turno
    let first;
    if (inHandSeats.length === 2) {
      first = sbIdx;                       // heads-up preflop: actua el boton/SB
    } else {
      first = this.nextInHandSeat(bbIdx);  // UTG
    }
    this.setTurn(this.firstActorFrom(first));
    return { ok: true };
  }

  /** Desde un asiento dado, encuentra el primero que pueda actuar (no all-in/folded). */
  firstActorFrom(seat) {
    if (seat === -1) return -1;
    const p = this.players[seat];
    if (p && p.inHand && !p.folded && !p.allIn) return seat;
    return this.nextOccupiedSeat(seat);
  }

  postBlind(p, amount, label) {
    const pay = Math.min(amount, p.chips);
    p.chips -= pay;
    p.bet += pay;
    p.committed += pay;
    this.pot += pay;
    if (p.chips === 0) { p.allIn = true; p.lastAction = 'ALL-IN'; }
    else p.lastAction = label;
    this.pushLog(`${p.name} pone ${label.toLowerCase()} (${pay})`);
  }

  draw() {
    if (this.deck.length === 0) {
      // Seguridad: rebarajar descartes (no deberia ocurrir con <=5 jugadores)
      if (this.discardPile.length === 0) throw new Error('Mazo agotado');
      this.deck = this.discardPile;
      this.discardPile = [];
      const { shuffle } = require('./cards');
      shuffle(this.deck);
      this.pushLog('(Se rebarajan los descartes)');
    }
    return this.deck.pop();
  }

  setTurn(index) {
    this.turnIndex = index;
    if (index >= 0) {
      this.actionDeadline = Date.now() + this.turnMs;
      this.emit({ type: 'turn', playerId: this.players[index].id, deadline: this.actionDeadline });
    } else {
      this.actionDeadline = 0;
    }
  }

  get turnMs() { return this._turnMs || 30000; }
  set turnMs(v) { this._turnMs = v; }

  // ---------------------------------------------------------------- acciones
  /**
   * @param {string} playerId
   * @param {'fold'|'check'|'call'|'raise'|'allin'} action
   * @param {number} amount  para 'raise': total al que se sube
   */
  act(playerId, action, amount) {
    if (!this.handActive) return { ok: false, error: 'No hay mano en curso' };
    if (this.stage === 'draw') return { ok: false, error: 'Fase de descarte' };
    if (this.turnIndex < 0) return { ok: false, error: 'No es turno de nadie' };
    const p = this.players[this.turnIndex];
    if (!p || p.id !== playerId) return { ok: false, error: 'No es tu turno' };

    const toCall = this.currentBet - p.bet;

    switch (action) {
      case 'fold': {
        p.folded = true;
        p.hasActed = true;
        p.lastAction = 'SE PLANTA';
        this.pushLog(`${p.name} se planta`);
        break;
      }
      case 'check': {
        if (toCall > 0) return { ok: false, error: 'No puedes pasar, hay una apuesta' };
        p.hasActed = true;
        p.lastAction = 'PASA';
        this.pushLog(`${p.name} pasa`);
        break;
      }
      case 'call': {
        if (toCall <= 0) {
          // Tratar como check
          p.hasActed = true;
          p.lastAction = 'PASA';
          this.pushLog(`${p.name} pasa`);
          break;
        }
        const pay = Math.min(toCall, p.chips);
        p.chips -= pay; p.bet += pay; p.committed += pay; this.pot += pay;
        p.hasActed = true;
        if (p.chips === 0) { p.allIn = true; p.lastAction = 'ALL-IN'; this.pushLog(`${p.name} iguala ${pay} y queda ALL-IN`); }
        else { p.lastAction = `SIGUE ${pay}`; this.pushLog(`${p.name} iguala ${pay}`); }
        break;
      }
      case 'allin':
      case 'raise': {
        let target;
        if (action === 'allin') target = p.bet + p.chips;
        else {
          target = Math.floor(Number(amount));
          if (!Number.isFinite(target)) return { ok: false, error: 'Cantidad invalida' };
        }
        const maxTarget = p.bet + p.chips;
        if (target > maxTarget) target = maxTarget;
        if (target <= this.currentBet && target < maxTarget) {
          return { ok: false, error: 'La subida debe superar la apuesta actual' };
        }
        const minTarget = Math.min(this.currentBet + this.lastRaiseSize, maxTarget);
        if (target < minTarget) {
          return { ok: false, error: `Subida minima: ${minTarget}` };
        }
        const pay = target - p.bet;
        if (pay > p.chips) return { ok: false, error: 'Fichas insuficientes' };
        const raiseSize = target - this.currentBet;
        p.chips -= pay; p.bet += pay; p.committed += pay; this.pot += pay;
        const fullRaise = raiseSize >= this.lastRaiseSize;
        if (raiseSize > 0) {
          this.currentBet = target;
          if (fullRaise) {
            this.lastRaiseSize = raiseSize;
            // Reabre la ronda: los demas vuelven a tener que actuar
            for (const q of this.players) if (q !== p && q.inHand && !q.folded && !q.allIn) q.hasActed = false;
          }
        }
        p.hasActed = true;
        if (p.chips === 0) { p.allIn = true; p.lastAction = 'ALL-IN'; this.pushLog(`${p.name} va ALL-IN (${target})`); }
        else { p.lastAction = `SUBE A ${target}`; this.pushLog(`${p.name} sube a ${target}`); }
        break;
      }
      default:
        return { ok: false, error: 'Accion desconocida' };
    }

    this.afterAction();
    return { ok: true };
  }

  /** Avanza el turno o cierra la ronda. */
  afterAction(skipCurrent) {
    if (!this.handActive) return;

    if (this.countInHand() <= 1) { this.finishHandEarly(); return; }

    if (this.isBettingRoundComplete()) { this.endBettingRound(); return; }

    const from = skipCurrent ? (this.turnIndex - 1 + this.players.length) % this.players.length : this.turnIndex;
    const next = this.nextOccupiedSeat(from);
    if (next === -1) { this.endBettingRound(); return; }
    this.setTurn(next);
  }

  isBettingRoundComplete() {
    const live = this.players.filter(p => p.inHand && !p.folded && !p.allIn);
    if (live.length === 0) return true;
    if (live.length === 1) {
      // Solo queda uno con fichas: debe haber igualado y actuado
      const p = live[0];
      return p.hasActed && p.bet >= this.currentBet;
    }
    return live.every(p => p.hasActed && p.bet === this.currentBet);
  }

  endBettingRound() {
    for (const p of this.players) { p.bet = 0; p.hasActed = false; }
    this.currentBet = 0;
    this.lastRaiseSize = BIG_BLIND;
    this.turnIndex = -1;
    this.actionDeadline = 0;

    const order = STREETS[this.mode];
    const idx = order.indexOf(this.stage);

    if (idx === -1 || idx === order.length - 1) { this.showdown(); return; }

    // Si ya nadie puede actuar (todos all-in) -> repartir lo que falte y showdown
    const actorsLeft = this.countActors();

    let nextStage = order[idx + 1];

    if (this.mode === 'holdem') {
      while (true) {
        this.dealStreet(nextStage);
        const i = order.indexOf(nextStage);
        if (actorsLeft <= 1) {
          if (i === order.length - 1) { this.stage = nextStage; this.showdown(); return; }
          nextStage = order[i + 1];
          continue;
        }
        break;
      }
      this.stage = nextStage;
      const first = this.firstActorFrom(this.nextInHandSeat(this.dealerIndex));
      if (first === -1) { this.showdown(); return; }
      this.setTurn(first);
    } else {
      // modo draw
      if (nextStage === 'draw') {
        this.stage = 'draw';
        for (const p of this.players) { p.discardDone = !(p.inHand && !p.folded); p.discardCount = 0; }
        if (actorsLeft <= 1) {
          // Todos all-in: nadie descarta
          for (const p of this.players) p.discardDone = true;
          this.stage = 'bet2';
          this.showdown();
          return;
        }
        this.actionDeadline = Date.now() + this.drawMs;
        this.pushLog('Fase de descarte: elige las cartas a cambiar');
        this.emit({ type: 'drawPhase', deadline: this.actionDeadline });
      } else {
        this.stage = nextStage;
        if (actorsLeft <= 1) { this.showdown(); return; }
        const first = this.firstActorFrom(this.nextInHandSeat(this.dealerIndex));
        if (first === -1) { this.showdown(); return; }
        this.setTurn(first);
      }
    }
  }

  get drawMs() { return this._drawMs || 35000; }
  set drawMs(v) { this._drawMs = v; }

  dealStreet(stage) {
    if (stage === 'flop') {
      this.draw(); // quema
      this.community.push(this.draw(), this.draw(), this.draw());
      this.pushLog(`Flop: ${this.community.map(cardToStr).join(' ')}`);
    } else if (stage === 'turn') {
      this.draw();
      this.community.push(this.draw());
      this.pushLog(`Turn: ${cardToStr(this.community[3])}`);
    } else if (stage === 'river') {
      this.draw();
      this.community.push(this.draw());
      this.pushLog(`River: ${cardToStr(this.community[4])}`);
    }
  }

  // ---------------------------------------------------------------- descarte
  /** @param {number[]} indices indices de cartas a descartar (0..4) */
  discard(playerId, indices) {
    if (this.mode !== 'draw') return { ok: false, error: 'Solo en modo cinco cartas' };
    if (this.stage !== 'draw') return { ok: false, error: 'No es la fase de descarte' };
    const p = this.getPlayer(playerId);
    if (!p || !p.inHand || p.folded) return { ok: false, error: 'No estas en la mano' };
    if (p.discardDone) return { ok: false, error: 'Ya has descartado' };

    let list = Array.isArray(indices) ? indices : [];
    list = [...new Set(list.map(n => Math.floor(Number(n))))]
      .filter(n => Number.isInteger(n) && n >= 0 && n < p.cards.length);
    if (list.length > MAX_DISCARD) return { ok: false, error: `Maximo ${MAX_DISCARD} descartes` };

    list.sort((a, b) => b - a);
    for (const i of list) { this.discardPile.push(p.cards[i]); p.cards.splice(i, 1); }
    for (let i = 0; i < list.length; i++) p.cards.push(this.draw());

    p.discardDone = true;
    p.discardCount = list.length;
    p.lastAction = list.length === 0 ? 'SERVIDO' : `CAMBIA ${list.length}`;
    this.pushLog(`${p.name} cambia ${list.length} carta${list.length === 1 ? '' : 's'}`);

    this.checkDrawComplete();
    return { ok: true };
  }

  checkDrawComplete() {
    const pending = this.players.filter(p => p.inHand && !p.folded && !p.discardDone);
    if (pending.length > 0) return;
    this.stage = 'bet2';
    this.currentBet = 0;
    this.lastRaiseSize = BIG_BLIND;
    for (const p of this.players) { p.bet = 0; p.hasActed = false; }
    if (this.countActors() <= 1) { this.showdown(); return; }
    const first = this.firstActorFrom(this.nextInHandSeat(this.dealerIndex));
    if (first === -1) { this.showdown(); return; }
    this.pushLog('Segunda ronda de apuestas');
    this.setTurn(first);
  }

  /** Llamado por la sala cuando expira el temporizador. */
  handleTimeout() {
    if (!this.handActive) return;
    if (this.stage === 'draw') {
      for (const p of this.players) {
        if (p.inHand && !p.folded && !p.discardDone) {
          p.discardDone = true;
          p.discardCount = 0;
          p.lastAction = 'SERVIDO';
          this.pushLog(`${p.name} se queda servido (tiempo agotado)`);
        }
      }
      this.checkDrawComplete();
      return;
    }
    if (this.turnIndex < 0) return;
    const p = this.players[this.turnIndex];
    const toCall = this.currentBet - p.bet;
    if (toCall <= 0) {
      this.pushLog(`${p.name} pasa (tiempo agotado)`);
      this.act(p.id, 'check');
    } else {
      this.pushLog(`${p.name} se planta (tiempo agotado)`);
      this.act(p.id, 'fold');
    }
  }

  // ---------------------------------------------------------------- reparto del bote
  /**
   * Construye los botes (principal + laterales) a partir de lo aportado.
   * Cada bote guarda tambien quien aporto cuanto, para poder devolverlo
   * si ningun jugador con derecho a ese bote llega al final.
   */
  buildPots() {
    const contributors = this.players.filter(p => p.committed > 0);
    if (contributors.length === 0) return [];
    const levels = [...new Set(contributors.map(p => p.committed))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const lvl of levels) {
      let amount = 0;
      const parts = [];
      for (const p of contributors) {
        const c = Math.max(0, Math.min(p.committed, lvl) - Math.min(p.committed, prev));
        if (c > 0) { parts.push({ id: p.id, amount: c }); amount += c; }
      }
      const eligible = this.players
        .filter(p => p.inHand && !p.folded && p.committed >= lvl)
        .map(p => p.id);
      if (amount > 0) pots.push({ amount, eligible, parts });
      prev = lvl;
    }
    // Fusiona botes consecutivos con el mismo conjunto de elegibles
    const merged = [];
    for (const pot of pots) {
      const last = merged[merged.length - 1];
      if (last && last.eligible.length === pot.eligible.length &&
          last.eligible.every(id => pot.eligible.includes(id))) {
        last.amount += pot.amount;
        for (const part of pot.parts) {
          const ex = last.parts.find(x => x.id === part.id);
          if (ex) ex.amount += part.amount; else last.parts.push({ ...part });
        }
      } else merged.push({ amount: pot.amount, eligible: pot.eligible.slice(), parts: pot.parts.map(x => ({ ...x })) });
    }
    return merged;
  }

  /**
   * Reparte todos los botes. `pick(eligiblePlayers)` devuelve el array de ganadores
   * de ese bote. Un bote sin elegibles se devuelve integro a sus aportantes.
   * Garantiza que no se pierde ni se crea ninguna ficha.
   */
  distributePots(pick) {
    const pots = this.buildPots();
    let distributed = 0;
    for (const pot of pots) {
      const elig = this.players.filter(p => pot.eligible.includes(p.id));
      if (elig.length === 0) {
        // Nadie con derecho: se devuelve a quien lo puso (reparto proporcional exacto)
        const totalParts = pot.parts.reduce((s, x) => s + x.amount, 0);
        let given = 0;
        pot.parts.forEach((part, i) => {
          const isLast = i === pot.parts.length - 1;
          const amt = isLast ? (pot.amount - given)
                             : Math.floor(pot.amount * part.amount / totalParts);
          given += amt;
          const pl = this.getPlayer(part.id);
          if (pl) { pl.chips += amt; pl.wonLast += amt; pl.refunded = (pl.refunded || 0) + amt; }
        });
        distributed += pot.amount;
        if (pot.amount > 0) this.pushLog(`Bote lateral de ${pot.amount} devuelto a sus aportantes`);
        continue;
      }
      const winners = pick(elig);
      const list = (winners && winners.length) ? winners : elig;
      const share = Math.floor(pot.amount / list.length);
      let rem = pot.amount - share * list.length;
      for (const w of this.orderFromButton(list)) {
        let amt = share;
        if (rem > 0) { amt++; rem--; }
        w.chips += amt; w.wonLast += amt;
      }
      distributed += pot.amount;
    }
    return distributed;
  }

  /** Gana el ultimo en pie sin showdown. */
  finishHandEarly() {
    const winners = this.players.filter(p => p.inHand && !p.folded);
    this.distributePots(() => winners);
    for (const w of this.players) if (w.wonLast > 0) this.pushLog(`${w.name} recibe ${w.wonLast} fichas`);
    this.lastShowdown = {
      reveal: false,
      winners: winners.map(w => ({ id: w.id, name: w.name, amount: w.wonLast, hand: null, cards: null }))
    };
    this.closeHand();
  }

  showdown() {
    this.stage = 'showdown';
    this.turnIndex = -1;
    this.actionDeadline = 0;

    const contenders = this.players.filter(p => p.inHand && !p.folded);
    if (contenders.length <= 1) { this.finishHandEarly(); return; }

    const evals = new Map();
    for (const p of contenders) {
      const all = this.mode === 'holdem' ? p.cards.concat(this.community) : p.cards.slice();
      const ev = evaluateBest(all);
      evals.set(p.id, ev);
      p.revealed = true;
    }

    this.distributePots(elig => {
      let best = null, winners = [];
      for (const p of elig) {
        const ev = evals.get(p.id);
        if (!ev) continue;
        if (!best) { best = ev; winners = [p]; continue; }
        const cmp = compareHands(ev, best);
        if (cmp > 0) { best = ev; winners = [p]; }
        else if (cmp === 0) winners.push(p);
      }
      return winners;
    });

    const summary = contenders.map(p => ({
      id: p.id, name: p.name,
      cards: p.cards.map(cardToStr),
      best: evals.get(p.id).cards.map(cardToStr),
      hand: describeHand(evals.get(p.id)),
      amount: p.wonLast
    })).sort((a, b) => b.amount - a.amount);

    for (const s of summary) {
      if (s.amount > 0) this.pushLog(`${s.name} gana ${s.amount} con ${s.hand}`);
    }

    this.lastShowdown = {
      reveal: true,
      community: this.community.map(cardToStr),
      players: summary,
      winners: summary.filter(s => s.amount > 0).map(s => ({ id: s.id, name: s.name, amount: s.amount, hand: s.hand }))
    };
    this.closeHand();
  }

  orderFromButton(list) {
    const n = this.players.length;
    const idxOf = p => this.players.indexOf(p);
    return list.slice().sort((a, b) => {
      const da = (idxOf(a) - this.dealerIndex - 1 + n * 2) % n;
      const db = (idxOf(b) - this.dealerIndex - 1 + n * 2) % n;
      return da - db;
    });
  }

  closeHand() {
    this.handActive = false;
    this.turnIndex = -1;
    this.actionDeadline = 0;
    for (const p of this.players) {
      if (p.chips <= 0 && p.inHand && !p.left) { p.awaitingRebuy = true; p.chips = 0; }
      p.inHand = false;
      p.bet = 0;
    }
    // Ahora que el bote ya esta repartido, se retiran de la mesa los que abandonaron
    const leaving = this.players.filter(p => p.left);
    if (leaving.length) {
      const dealer = this.players[this.dealerIndex];
      this.players = this.players.filter(p => !p.left);
      this.dealerIndex = dealer && !dealer.left
        ? this.players.indexOf(dealer)
        : Math.min(this.dealerIndex, this.players.length - 1);
      if (this.dealerIndex < 0) this.dealerIndex = this.players.length - 1;
    }
    this.emit({ type: 'handEnd' });
  }

  // ---------------------------------------------------------------- estado
  publicState() {
    const order = STREETS[this.mode];
    return {
      mode: this.mode,
      stage: this.stage,
      stageLabel: this.stageLabel(),
      handNumber: this.handNumber,
      handActive: this.handActive,
      pot: this.pot,
      currentBet: this.currentBet,
      minRaiseTo: this.currentBet + this.lastRaiseSize,
      bigBlind: BIG_BLIND,
      smallBlind: SMALL_BLIND,
      community: this.community.map(cardToStr),
      dealerIndex: this.dealerIndex,
      turnId: this.turnIndex >= 0 && this.players[this.turnIndex] ? this.players[this.turnIndex].id : null,
      deadline: this.actionDeadline,
      turnMs: this.stage === 'draw' ? this.drawMs : this.turnMs,
      deckLeft: this.deck.length,
      streets: order,
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, seat: i,
        chips: p.chips, bet: p.bet, committed: p.committed,
        folded: p.folded, allIn: p.allIn, inHand: p.inHand,
        sittingOut: p.sittingOut, awaitingRebuy: p.awaitingRebuy,
        connected: p.connected, lastAction: p.lastAction,
        cardCount: p.cards.length,
        discardDone: p.discardDone, discardCount: p.discardCount,
        wonLast: p.wonLast,
        isDealer: i === this.dealerIndex,
        cards: (p.revealed && this.stage === 'showdown') ? p.cards.map(cardToStr) : null
      })),
      showdown: this.lastShowdown,
      log: this.log.slice(-28).map(l => l.text)
    };
  }

  stageLabel() {
    const L = {
      idle: 'Esperando', preflop: 'Pre-flop', flop: 'Flop', turn: 'Turn', river: 'River',
      bet1: 'Apuesta 1', draw: 'Descarte', bet2: 'Apuesta 2', showdown: 'Showdown'
    };
    return L[this.stage] || this.stage;
  }

  get minPlayers() { return 2; }

  /** Estado privado y opciones del jugador que pregunta. */
  youState(playerId) {
    const you = this.getPlayer(playerId);
    if (!you) return null;
    const g = this.publicState();
    return {
      id: you.id,
      name: you.name,
      cards: you.cards.map(cardToStr),
      chips: you.chips,
      bet: you.bet,
      folded: you.folded,
      allIn: you.allIn,
      inHand: you.inHand,
      awaitingRebuy: you.awaitingRebuy,
      discardDone: you.discardDone,
      toCall: Math.max(0, g.currentBet - you.bet),
      canAct: g.turnId === you.id,
      maxRaiseTo: you.bet + you.chips
    };
  }

  /** Cartas privadas de un jugador. */
  privateCards(playerId) {
    const p = this.getPlayer(playerId);
    if (!p) return null;
    return p.cards.map(cardToStr);
  }
}

module.exports = { PokerEngine, Player, START_CHIPS, SMALL_BLIND, BIG_BLIND, MAX_PLAYERS, MAX_DISCARD };
