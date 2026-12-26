'use strict';
/**
 * hockey.js — Air hockey de 2 a 4 jugadores, en dos equipos.
 *
 * Reparto de papeles (ver la cabecera de public/js/hockey-sim.js para el
 * porque): el disco lo lleva el navegador del anfitrion y viaja por el canal
 * de tiempo real, pero el MARCADOR es del servidor. Aqui se validan los
 * goles, se llevan los saques, el reloj del partido y el final.
 *
 * Que el gol lo cante el anfitrion y lo valide el servidor evita lo peor de
 * las dos opciones: no hace falta simular fisica a 60 pasos por segundo
 * dentro del Durable Object (imposible en el plan gratuito), y a la vez
 * nadie puede inventarse un marcador desde su navegador, porque el servidor
 * solo acepta un gol por saque, del anfitrion y con el partido en juego.
 */

const Sim = require('../public/js/hockey-sim.js');

const MAX_PLAYERS = 4;
const TARGET_GOALS = 7;          // partido a siete
const MATCH_MS = 5 * 60 * 1000;  // o cinco minutos
const COUNTDOWN_MS = 3000;       // cuenta atras del saque inicial
const FACEOFF_MS = 2000;         // saque despues de un gol
const GOAL_PAUSE_MS = 1600;      // celebracion
const MIN_GOAL_GAP_MS = 500;     // dos goles seguidos mas rapidos: no cuentan

class HockeyPlayer {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.connected = true;
    this.left = false;
    this.sittingOut = false;
    this.team = 0;
    this.slot = 0;      // puesto dentro del equipo
    this.goals = 0;
    this.lastAction = '';
  }
}

class HockeyEngine {
  constructor(mode, emit) {
    this.mode = 'hockey';
    this.emit = emit || function () {};
    this.players = [];
    this.handActive = false;
    this.handNumber = 0;
    this.stage = 'idle';   // idle | countdown | playing | goal | gameOver
    this.actionDeadline = 0;
    this._turnMs = COUNTDOWN_MS;
    this.log = [];

    this.scores = [0, 0];
    this.hostId = null;
    this.faceoff = 0;          // numero de saque: el gol dice a cual pertenece
    this.puckTo = -1;          // hacia que lado sale el disco en el saque
    this.matchEnd = 0;
    this.suddenDeath = false;
    this.lastGoalAt = 0;
    this.lastGoalTeam = -1;
    this.lastResults = null;
    this.winnerId = null;
    this.winnerTeam = -1;
    this.starterIndex = 0;
  }

  get minPlayers() { return 2; }
  get turnMs() { return this._turnMs; }
  set turnMs(v) { this._turnMs = v; }
  get drawMs() { return this._turnMs; }
  set drawMs(v) { /* el hockey no tiene descarte */ }
  get simPending() { return false; }

  // ------------------------------------------------------------ jugadores
  addPlayer(id, name) {
    if (this.getPlayer(id)) return this.getPlayer(id);
    if (this.livePlayers().length >= MAX_PLAYERS) return null;
    const p = new HockeyPlayer(id, name);
    this.players.push(p);
    this.assignTeams();
    this.pickHost();
    return p;
  }

  getPlayer(id) { return this.players.find(p => p.id === id) || null; }
  livePlayers() { return this.players.filter(p => !p.left); }
  eligiblePlayers() { return this.players.filter(p => !p.left && !p.sittingOut && p.connected); }
  canStartHand() { return this.eligiblePlayers().length >= 2 && !this.handActive; }

  /** Asientos alternos: pares a la izquierda, impares a la derecha. */
  assignTeams() {
    const vivos = this.livePlayers();
    const cuenta = [0, 0];
    vivos.forEach((p, i) => {
      p.team = i % 2;
      p.slot = cuenta[p.team]++;
    });
  }

  teamMembers(t) { return this.livePlayers().filter(p => p.team === t); }

  /**
   * El anfitrion lleva el disco. Es el primer jugador conectado; si se cae,
   * le toca al siguiente y el saque se repite para que nadie salga perdiendo.
   */
  pickHost() {
    const antes = this.hostId;
    const cand = this.players.find(p => !p.left && p.connected);
    this.hostId = cand ? cand.id : null;
    if (antes && this.hostId && antes !== this.hostId && this.stage === 'playing') {
      this.pushLog('Cambio de anfitrion: se repite el saque');
      this.toFaceoff(-1, FACEOFF_MS);
    }
    return this.hostId;
  }

  removePlayer(id) {
    const i = this.players.findIndex(p => p.id === id);
    if (i < 0) return;
    const p = this.players[i];
    p.left = true;
    p.connected = false;
    this.players.splice(i, 1);
    this.assignTeams();
    if (!this.handActive) { this.pickHost(); return; }
    if (this.livePlayers().length < 2) {
      this.endMatch('Se ha quedado gente sin rival');
      return;
    }
    this.pickHost();
  }

  pushLog(text) {
    this.log.push({ text: text, at: Date.now() });
    if (this.log.length > 90) this.log.splice(0, this.log.length - 90);
  }

  // ------------------------------------------------------------- arranque
  startHand() {
    const activos = this.eligiblePlayers();
    if (activos.length < 2) return { ok: false, error: 'Hacen falta al menos dos jugadores' };
    this.handNumber++;
    this.handActive = true;
    this.scores = [0, 0];
    this.suddenDeath = false;
    this.lastResults = null;
    this.winnerId = null;
    this.winnerTeam = -1;
    this.faceoff = 0;
    this.lastGoalAt = 0;
    this.lastGoalTeam = -1;
    for (const p of this.players) { p.goals = 0; p.lastAction = ''; }
    this.assignTeams();
    this.pickHost();
    this.starterIndex = 0;
    this.matchEnd = Date.now() + MATCH_MS + COUNTDOWN_MS;
    this.toFaceoff(-1, COUNTDOWN_MS);
    this.pushLog(`--- Partido #${this.handNumber}: ${this.teamName(0)} contra ${this.teamName(1)} ---`);
    this.pushLog(`Primero a ${TARGET_GOALS} goles o cinco minutos`);
    this.emit({ type: 'turn' });
    return { ok: true };
  }

  /** Prepara un saque. `hacia` es el equipo al que se le va el disco. */
  toFaceoff(hacia, ms) {
    this.stage = 'countdown';
    this.puckTo = hacia;
    this.faceoff++;
    this.actionDeadline = Date.now() + ms;
  }

  // ------------------------------------------------------------- acciones
  act(playerId, action, amount) {
    if (!this.handActive) return { ok: false, error: 'No hay partido en curso' };
    const p = this.getPlayer(playerId);
    if (!p) return { ok: false, error: 'No estas en el partido' };

    if (action === 'goal') {
      if (playerId !== this.hostId) return { ok: false, error: 'Solo el anfitrion canta los goles' };
      if (this.stage !== 'playing') return { ok: false, error: 'El disco no esta en juego' };
      const team = Number(amount && amount.team);
      if (team !== 0 && team !== 1) return { ok: false, error: 'Equipo no valido' };
      const saque = Number(amount && amount.faceoff);
      if (saque !== this.faceoff) return { ok: false, error: 'Ese gol es de un saque anterior' };
      const now = Date.now();
      if (now - this.lastGoalAt < MIN_GOAL_GAP_MS) return { ok: false, error: 'Gol repetido' };
      return this.scoreGoal(team, now);
    }

    return { ok: false, error: 'Accion desconocida' };
  }

  scoreGoal(team, now) {
    this.scores[team]++;
    this.lastGoalAt = now;
    this.lastGoalTeam = team;
    this.stage = 'goal';
    this.actionDeadline = now + GOAL_PAUSE_MS;

    const marca = this.teamMembers(team);
    for (const p of marca) p.lastAction = 'GOL';
    this.pushLog(`¡Gol de ${this.teamName(team)}! ${this.scores[0]} - ${this.scores[1]}`);

    if (this.scores[team] >= TARGET_GOALS || this.suddenDeath) {
      this.endMatch(this.suddenDeath ? 'Gol de oro' : `Primero a ${TARGET_GOALS}`);
    }
    this.emit({ type: 'turn' });
    return { ok: true };
  }

  // ------------------------------------------------------------- el reloj
  handleTimeout() {
    if (!this.handActive) return;
    const now = Date.now();

    if (this.stage === 'countdown') {
      this.stage = 'playing';
      for (const p of this.players) p.lastAction = '';
      // El siguiente aviso es el final del partido
      this.actionDeadline = this.suddenDeath ? 0 : this.matchEnd;
      if (this.faceoff === 1) this.pushLog('¡En juego!');
      this.emit({ type: 'turn' });
      return;
    }

    if (this.stage === 'goal') {
      if (!this.handActive) return;
      // El saque va hacia quien ha encajado, no hacia quien marco: si no,
      // el que va ganando se queda ademas con el disco cada vez.
      this.toFaceoff(this.lastGoalTeam === 0 ? 1 : 0, FACEOFF_MS);
      this.emit({ type: 'turn' });
      return;
    }

    if (this.stage === 'playing') {
      if (now < this.matchEnd - 200) { this.actionDeadline = this.matchEnd; return; }
      if (this.scores[0] === this.scores[1]) {
        // Empate al final: gol de oro, sin reloj
        this.suddenDeath = true;
        this.actionDeadline = 0;
        this.pushLog('Se acaba el tiempo con empate: gana el siguiente gol');
        this.emit({ type: 'turn' });
        return;
      }
      this.endMatch('Se acaba el tiempo');
    }
  }

  endMatch(motivo) {
    const a = this.scores[0], b = this.scores[1];
    const team = a === b ? -1 : (a > b ? 0 : 1);
    this.stage = 'gameOver';
    this.actionDeadline = 0;
    this.winnerTeam = team;
    const ganadores = team >= 0 ? this.teamMembers(team) : [];
    this.winnerId = ganadores.length ? ganadores[0].id : null;

    this.lastResults = {
      empty: false,
      title: team >= 0 ? `Gana ${this.teamName(team)}` : 'Empate',
      note: `${motivo} · ${a} - ${b}`,
      rows: this.players.map(p => ({
        id: p.id, name: p.name, team: p.team,
        detail: `Equipo ${p.team === 0 ? 'izquierda' : 'derecha'}`,
        score: this.scores[p.team],
        won: team >= 0 && p.team === team
      })),
      scores: this.scores.slice()
    };
    this.pushLog(`Final: ${a} - ${b}. ${team >= 0 ? this.teamName(team) + ' gana' : 'Empate'}`);
    this.handActive = false;
    this.emit({ type: 'handEnd' });
  }

  teamName(t) {
    const m = this.teamMembers(t).map(p => p.name);
    if (m.length) return m.join(' y ');
    return t === 0 ? 'Equipo izquierda' : 'Equipo derecha';
  }

  // -------------------------------------------------------------- estado
  stageLabel() {
    const L = {
      idle: 'Esperando', countdown: 'Saque', playing: 'En juego',
      goal: 'Gol', gameOver: 'Final'
    };
    return L[this.stage] || this.stage;
  }

  publicState() {
    const now = Date.now();
    return {
      mode: 'hockey',
      stage: this.stage,
      stageLabel: this.stageLabel(),
      handNumber: this.handNumber,
      handActive: this.handActive,
      pot: 0, currentBet: 0, bigBlind: 0, smallBlind: 0, community: [],
      rink: {
        w: Sim.W, h: Sim.H, puckR: Sim.PUCK_R, malletR: Sim.MALLET_R,
        goalTop: Sim.GOAL_TOP, goalBot: Sim.GOAL_BOT, centerR: Sim.CENTER_R
      },
      scores: this.scores.slice(),
      target: TARGET_GOALS,
      teamNames: [this.teamName(0), this.teamName(1)],
      hostId: this.hostId,
      faceoff: this.faceoff,
      puckTo: this.puckTo,
      lastGoalTeam: this.lastGoalTeam,
      suddenDeath: this.suddenDeath,
      matchLeft: this.suddenDeath ? 0 : Math.max(0, this.matchEnd - now),
      deadline: this.actionDeadline,
      turnMs: this._turnMs,
      turnId: null,
      winnerId: this.winnerId,
      winnerTeam: this.winnerTeam,
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, seat: i,
        team: p.team, slot: p.slot,
        teamSize: this.teamMembers(p.team).length,
        isHost: p.id === this.hostId,
        goals: p.goals,
        cardCount: 0, total: this.scores[p.team] || 0,
        lastAction: p.lastAction,
        connected: p.connected, awaitingRebuy: false,
        inHand: true, folded: false,
        chips: this.scores[p.team] || 0, bet: 0, cards: null,
        isDealer: i === this.starterIndex, wonLast: 0
      })),
      results: this.lastResults,
      log: this.log.slice(-28).map(l => l.text)
    };
  }

  youState(playerId) {
    const p = this.getPlayer(playerId);
    if (!p) return null;
    const home = Sim.malletHome(p.team, p.slot, this.teamMembers(p.team).length);
    return {
      id: p.id, name: p.name,
      team: p.team, slot: p.slot,
      teamSize: this.teamMembers(p.team).length,
      home: home,
      isHost: p.id === this.hostId,
      canAct: this.stage === 'playing',
      canShoot: this.stage === 'playing',
      hand: [], cards: [], chips: this.scores[p.team] || 0, bet: 0,
      folded: false, allIn: false, inHand: true, awaitingRebuy: false,
      toCall: 0, maxRaiseTo: 0, total: this.scores[p.team] || 0
    };
  }

  privateCards() { return []; }
}

module.exports = { HockeyEngine, MAX_PLAYERS, TARGET_GOALS, MATCH_MS, COUNTDOWN_MS, FACEOFF_MS, GOAL_PAUSE_MS };
