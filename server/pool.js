'use strict';
/**
 * pool.js — Billar americano, bola 8. De 1 a 4 jugadores.
 *
 * Con dos o mas jugadores se forman dos equipos y el turno va alternando de
 * equipo. Con uno solo es practica: la mesa entera para ti.
 *
 * La fisica vive en public/js/pool-sim.js y la ejecutan igual el servidor y
 * el navegador. El servidor manda el golpe (un vector y el efecto) y el
 * cliente repite la misma simulacion, asi que todos ven la misma tirada sin
 * enviar cientos de posiciones por el cable. Al terminar, el cliente encaja
 * el estado que da el servidor, que es el que manda.
 *
 * El calculo se hace por tramos (stepSim) porque en el plan gratuito de
 * Cloudflare cada mensaje solo dispone de 10 ms de CPU.
 */

const Sim = require('../public/js/pool-sim.js');
const { secureRandomInt } = require('./cards');

/**
 * Coloca el triangulo al azar, como se hace en una mesa de verdad: el 8
 * siempre en el centro (quinta posicion) y en las dos esquinas de atras una
 * lisa y una rayada. Lo demas va barajado, para que no haya dos partidas
 * iguales ni se pueda memorizar el saque.
 */
function randomRack() {
  const otras = [];
  for (let v = 1; v <= 15; v++) if (v !== 8) otras.push(v);
  for (let i = otras.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const t = otras[i]; otras[i] = otras[j]; otras[j] = t;
  }
  const orden = [];
  let k = 0;
  for (let pos = 0; pos < 15; pos++) orden.push(pos === 4 ? 8 : otras[k++]);

  // Las esquinas de la ultima fila: una lisa y una rayada
  const esq = [10, 14];
  const aLisa = Sim.isSolid(orden[esq[0]]);
  if (aLisa === Sim.isSolid(orden[esq[1]])) {
    for (let pos = 0; pos < 15; pos++) {
      if (pos === 4 || pos === esq[0] || pos === esq[1]) continue;
      if (Sim.isSolid(orden[pos]) !== aLisa) {
        const t = orden[esq[1]]; orden[esq[1]] = orden[pos]; orden[pos] = t;
        break;
      }
    }
  }
  return orden;
}

const MAX_PLAYERS = 4;
const TURN_MS = 45000;
const SIM_STEPS_PER_TICK = 120;   // pasos por tramo: ~2 ms de CPU
const TARGET_RACKS = 3;           // partidas ganadas para llevarse el duelo

const GROUPS = { solids: 'lisas', stripes: 'rayadas' };
const SINGULAR = { solids: 'lisa', stripes: 'rayada' };

class PoolPlayer {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.team = 0;
    this.connected = true;
    this.left = false;
    this.sittingOut = false;
    this.shots = 0;
    this.fouls = 0;
    this.lastAction = '';
  }
}

class PoolEngine {
  constructor(mode, emit) {
    this.mode = 'pool';
    this.emit = emit || function () {};
    this.players = [];
    this.handActive = false;
    this.handNumber = 0;
    this.stage = 'idle';         // idle | aiming | shooting | roundEnd | gameOver
    this.actionDeadline = 0;
    this._turnMs = TURN_MS;
    this.log = [];

    this.balls = Sim.rackBalls();
    this.turnIndex = -1;
    this.breakDone = false;
    this.open = true;            // mesa abierta: aun no hay grupos repartidos
    this.groups = [null, null];  // grupo de cada equipo
    this.ballInHand = false;
    this.behindLine = false;     // la blanca solo se puede poner en la cabecera
    this.scores = [0, 0];
    this.lastShot = null;        // ultimo golpe, para que el cliente lo repita
    this.shotSeq = 0;
    this.lastResults = null;
    this.winnerId = null;
    this.winnerTeam = -1;
    this.starterIndex = 0;

    this._sim = null;            // simulacion en curso (no se guarda)
    this._pending = null;        // { balls0, shot, by } para rehacerla si hace falta
  }

  get minPlayers() { return 1; }
  get turnMs() { return this._turnMs; }
  set turnMs(v) { this._turnMs = v; }
  get drawMs() { return this._turnMs; }
  set drawMs(v) { /* el billar no tiene fase de descarte */ }
  get simPending() { return !!this._pending; }

  // ------------------------------------------------------------ jugadores
  addPlayer(id, name) {
    if (this.getPlayer(id)) return this.getPlayer(id);
    if (this.livePlayers().length >= MAX_PLAYERS) return null;
    const p = new PoolPlayer(id, name);
    this.players.push(p);
    this.assignTeams();
    return p;
  }

  getPlayer(id) { return this.players.find(p => p.id === id) || null; }
  livePlayers() { return this.players.filter(p => !p.left); }
  eligiblePlayers() { return this.players.filter(p => !p.left && !p.sittingOut && p.connected); }
  canStartHand() { return this.eligiblePlayers().length >= 1 && !this.handActive; }

  /** Asientos alternos: pares en un equipo, impares en el otro. */
  assignTeams() {
    const vivos = this.livePlayers();
    vivos.forEach((p, i) => { p.team = vivos.length <= 1 ? 0 : (i % 2); });
  }

  teamOf(p) { return p ? p.team : 0; }
  teamMembers(t) { return this.livePlayers().filter(p => p.team === t); }
  get teamCount() { return this.livePlayers().length <= 1 ? 1 : 2; }

  removePlayer(id) {
    const i = this.players.findIndex(p => p.id === id);
    if (i < 0) return;
    const p = this.players[i];
    p.left = true;
    p.connected = false;
    this.players.splice(i, 1);
    this.assignTeams();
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
    if (this.stage === 'gameOver') { this.scores = [0, 0]; }
    this.handNumber++;
    this.handActive = true;
    this.stage = 'aiming';
    this.balls = Sim.rackBalls(randomRack());
    this.open = true;
    this.groups = [null, null];
    this.breakDone = false;
    this.ballInHand = true;
    this.behindLine = true;
    this.lastShot = null;
    this.lastResults = null;
    this.winnerId = null;
    this.winnerTeam = -1;
    this._sim = null;
    this._pending = null;
    for (const p of this.players) { p.shots = 0; p.fouls = 0; p.lastAction = ''; }

    const vivos = this.livePlayers();
    this.starterIndex = vivos.length ? this.players.indexOf(vivos[this.handNumber % vivos.length]) : 0;
    this.setTurn(this.starterIndex);
    this.pushLog(`--- Partida #${this.handNumber} (Billar) ---`);
    this.pushLog(`${this.players[this.turnIndex].name} saca`);
    this.emit({ type: 'turn' });
    return { ok: true };
  }

  setTurn(i) {
    this.turnIndex = i;
    this.stage = 'aiming';
    this.actionDeadline = Date.now() + this._turnMs;
  }

  /**
   * Siguiente jugador. Con dos equipos se alterna de equipo y dentro del
   * equipo se va rotando, para que con tres jugadores (2 contra 1) a nadie
   * le toque dos veces seguidas por su cuenta.
   */
  nextTurn() {
    const vivos = this.livePlayers();
    if (!vivos.length) { this.turnIndex = -1; return; }
    if (this.teamCount === 1) { this.setTurn(this.players.indexOf(vivos[0])); return; }

    const actual = this.turnIndex >= 0 ? this.players[this.turnIndex] : null;
    const equipoActual = actual ? actual.team : 1;
    const otro = equipoActual === 0 ? 1 : 0;
    const miembros = this.teamMembers(otro);
    if (!miembros.length) { this.setTurn(this.players.indexOf(vivos[0])); return; }
    // Dentro del equipo rota: el que lleve menos tiradas
    let elegido = miembros[0];
    for (const m of miembros) if (m.shots < elegido.shots) elegido = m;
    this.setTurn(this.players.indexOf(elegido));
  }

  // ------------------------------------------------------------- acciones
  act(playerId, action, amount) {
    if (!this.handActive) return { ok: false, error: 'No hay partida en curso' };
    if (this.stage === 'shooting') return { ok: false, error: 'Espera a que acabe la tirada' };
    if (this.turnIndex < 0) return { ok: false, error: 'No es turno de nadie' };
    const p = this.players[this.turnIndex];
    if (!p || p.id !== playerId) return { ok: false, error: 'No es tu turno' };

    if (action === 'place') {
      if (!this.ballInHand) return { ok: false, error: 'No tienes bola en mano' };
      const x = Number(amount && amount.x), y = Number(amount && amount.y);
      if (!isFinite(x) || !isFinite(y)) return { ok: false, error: 'Posicion no valida' };
      if (this.behindLine && x > Sim.W * 0.25) return { ok: false, error: 'En el saque la blanca va en la cabecera' };
      const cue = this.balls.find(b => b.id === 0);
      if (!Sim.spotFree(this.balls, x, y, 0)) return { ok: false, error: 'Ahi no cabe la blanca' };
      cue.x = x; cue.y = y; cue.in = false;
      return { ok: true };
    }

    if (action === 'shoot') {
      const ang = Number(amount && amount.angle);
      let pow = Number(amount && amount.power);
      let spin = Number(amount && amount.spin) || 0;
      if (!isFinite(ang)) return { ok: false, error: 'Angulo no valido' };
      if (!isFinite(pow)) return { ok: false, error: 'Fuerza no valida' };
      if (pow < 0.05) pow = 0.05;
      if (pow > 1) pow = 1;
      if (spin < -1) spin = -1;
      if (spin > 1) spin = 1;
      const cue = this.balls.find(b => b.id === 0);
      if (!cue || cue.in) return { ok: false, error: 'La blanca no esta en la mesa' };
      return this.beginShot(p, ang, pow, spin);
    }

    return { ok: false, error: 'Accion desconocida' };
  }

  /** Prepara la tirada y deja la simulacion lista para avanzar por tramos. */
  beginShot(p, angle, power, spin) {
    const v = Sim.shotVector(angle, power);
    const shot = { vx: v.vx, vy: v.vy, spin: Math.round(spin * 1000) / 1000 };
    this.shotSeq++;
    this.lastShot = {
      seq: this.shotSeq, by: p.id, byName: p.name,
      vx: shot.vx, vy: shot.vy, spin: shot.spin,
      balls: this.balls.map(b => ({ id: b.id, x: b.x, y: b.y, in: b.in }))
    };
    this._pending = { balls0: Sim.cloneBalls(this.balls), shot: shot, by: p.id };
    this._sim = Sim.beginShot(this._pending.balls0, shot, false);
    this.stage = 'shooting';
    this.ballInHand = false;
    this.behindLine = false;
    this.actionDeadline = 0;
    p.shots++;
    this.emit({ type: 'shot' });
    return { ok: true };
  }

  /**
   * Avanza un tramo de la simulacion. Lo llama la sala cuando vence el
   * temporizador 'sim'. Devuelve true si la tirada ya ha terminado.
   */
  stepSim() {
    if (!this._pending) return true;
    if (!this._sim) this._sim = Sim.beginShot(this._pending.balls0, this._pending.shot, false);
    const fin = Sim.stepShot(this._sim, SIM_STEPS_PER_TICK);
    if (!fin) return false;
    const res = Sim.finishShot(this._sim);
    this._sim = null;
    this._pending = null;
    this.resolveShot(res);
    return true;
  }

  // -------------------------------------------------------- reglas bola 8
  /** Aplica las reglas al resultado de la tirada. */
  resolveShot(res) {
    const p = this.players[this.turnIndex] || this.livePlayers()[0];
    if (!p) { this.stage = 'aiming'; return; }
    const eq = p.team;
    this.balls = res.balls;

    const metidas = res.pocketed.slice();
    const blancaDentro = metidas.indexOf(0) >= 0;
    const ochoDentro = metidas.indexOf(8) >= 0;
    const numeradas = metidas.filter(id => id !== 0 && id !== 8);

    let falta = false;
    let motivo = '';

    // 1. La blanca en la tronera
    if (blancaDentro) { falta = true; motivo = 'la blanca entro en la tronera'; }

    // 2. Primer contacto
    const primera = res.firstHit;
    if (primera === null) {
      falta = true; motivo = motivo || 'no tocaste ninguna bola';
    } else if (!this.open && this.groups[eq]) {
      const g = Sim.groupOf(primera);
      const miGrupoHecho = this.groupCleared(eq);
      if (primera === 8 && !miGrupoHecho) {
        falta = true; motivo = motivo || 'tocaste la 8 antes de tiempo';
      } else if (primera !== 8 && g !== this.groups[eq]) {
        falta = true; motivo = motivo || `tocaste primero una ${SINGULAR[g] || 'bola del rival'}`;
      }
    } else if (this.open && primera === 8) {
      falta = true; motivo = motivo || 'tocaste la 8 con la mesa abierta';
    }

    // 3. Si no entra nada, alguna bola tiene que tocar banda despues del contacto
    if (!falta && metidas.length === 0 && !res.railAfterContact) {
      falta = true; motivo = 'ninguna bola llego a banda';
    }

    // --- la 8: gana o pierde la partida
    if (ochoDentro) {
      const listo = this.groupCleared(eq, metidas) && !this.open;
      if (listo && !blancaDentro && !falta) {
        this.pushLog(`${p.name} mete la 8: gana la partida`);
        return this.endRack(eq, `${p.name} cierra con la 8`);
      }
      const rival = this.teamCount === 1 ? eq : (eq === 0 ? 1 : 0);
      this.pushLog(`${p.name} mete la 8 cuando no debia`);
      return this.endRack(this.teamCount === 1 ? -1 : rival, `${p.name} metio la 8 antes de tiempo`);
    }

    // --- reparto de grupos en la primera entrada legal
    if (this.open && numeradas.length && !falta) {
      const lisas = numeradas.filter(Sim.isSolid).length;
      const rayadas = numeradas.filter(Sim.isStripe).length;
      if (lisas !== rayadas) {
        const mio = lisas > rayadas ? 'solids' : 'stripes';
        const suyo = mio === 'solids' ? 'stripes' : 'solids';
        this.groups[eq] = mio;
        if (this.teamCount > 1) this.groups[eq === 0 ? 1 : 0] = suyo;
        this.open = false;
        this.pushLog(`Grupos repartidos: ${p.name} juega las ${GROUPS[mio]}`);
      }
    }

    // --- texto del registro
    if (numeradas.length) {
      this.pushLog(`${p.name} mete ${numeradas.map(n => 'la ' + n).join(', ')}`);
    }
    if (falta) {
      p.fouls++;
      this.pushLog(`Falta de ${p.name}: ${motivo}`);
      p.lastAction = 'FALTA';
    } else if (!numeradas.length) {
      this.pushLog(`${p.name} no mete nada`);
      p.lastAction = '';
    } else {
      p.lastAction = 'METE';
    }

    // --- recolocar la blanca si entro
    if (blancaDentro) {
      const cue = this.balls.find(b => b.id === 0);
      const sitio = Sim.freeSpotNear(this.balls, Sim.W * 0.25, Sim.H / 2, 0);
      cue.in = false; cue.x = sitio.x; cue.y = sitio.y;
    }

    // --- ¿repite o pasa el turno?
    const propias = numeradas.filter(id => {
      if (this.open) return true;
      return Sim.groupOf(id) === this.groups[eq];
    });
    const repite = !falta && propias.length > 0;

    if (falta) {
      this.ballInHand = true;
      if (this.teamCount === 1) { this.setTurn(this.turnIndex); }
      else { this.nextTurn(); }
    } else if (repite) {
      this.setTurn(this.turnIndex);
    } else {
      if (this.teamCount === 1) this.setTurn(this.turnIndex);
      else this.nextTurn();
    }
    this.breakDone = true;
    this.emit({ type: 'turn' });
  }

  /** ¿Ha metido ya el equipo todas las bolas de su grupo? */
  groupCleared(team, tambien) {
    const g = this.groups[team];
    if (!g) return false;
    const extra = tambien || [];
    for (const b of this.balls) {
      if (b.id === 0 || b.id === 8) continue;
      if (Sim.groupOf(b.id) !== g) continue;
      if (!b.in && extra.indexOf(b.id) < 0) return false;
    }
    return true;
  }

  /** Cierra la partida actual. team = -1 cuando nadie gana (practica). */
  endRack(team, texto) {
    this.stage = 'roundEnd';
    this.turnIndex = -1;
    this.actionDeadline = 0;
    this.ballInHand = false;

    if (team >= 0) this.scores[team]++;
    this.winnerTeam = team;
    const ganadores = team >= 0 ? this.teamMembers(team) : [];
    this.winnerId = ganadores.length ? ganadores[0].id : null;

    this.lastResults = {
      empty: false,
      title: team >= 0 ? `Gana ${this.teamName(team)}` : 'Partida terminada',
      note: texto,
      rows: this.players.map(p => ({
        id: p.id, name: p.name,
        team: p.team,
        detail: `${p.shots} tiradas · ${p.fouls} faltas`,
        won: team >= 0 && p.team === team
      })),
      scores: this.scores.slice()
    };
    this.pushLog(texto);

    const fin = this.teamCount > 1 && this.scores[team >= 0 ? team : 0] >= TARGET_RACKS;
    if (fin) {
      this.stage = 'gameOver';
      this.pushLog(`${this.teamName(team)} gana el duelo ${this.scores[0]}-${this.scores[1]}`);
    }
    this.handActive = false;
    this.emit({ type: 'handEnd' });
  }

  teamName(t) {
    if (this.teamCount === 1) return this.livePlayers()[0] ? this.livePlayers()[0].name : 'Jugador';
    const m = this.teamMembers(t).map(p => p.name);
    return m.length ? m.join(' y ') : (t === 0 ? 'Equipo A' : 'Equipo B');
  }

  // ------------------------------------------------------------- tiempo
  handleTimeout() {
    if (!this.handActive || this.turnIndex < 0 || this.stage !== 'aiming') return;
    const p = this.players[this.turnIndex];
    if (!p) return;
    const cue = this.balls.find(b => b.id === 0);
    if (this.ballInHand && cue) {
      const sitio = Sim.freeSpotNear(this.balls, Sim.W * 0.25, Sim.H / 2, 0);
      cue.x = sitio.x; cue.y = sitio.y; cue.in = false;
      this.ballInHand = false;
      this.behindLine = false;
    }
    // Apunta a la bola legal mas cercana y golpea flojo
    const objetivo = this.nearestTarget(p);
    let ang = 0;
    if (objetivo && cue) {
      ang = Math.atan2(objetivo.y - cue.y, objetivo.x - cue.x) * (180 / Math.PI);
    }
    this.pushLog(`${p.name} tira por tiempo agotado`);
    this.beginShot(p, ang, 0.45, 0);
  }

  nearestTarget(p) {
    const cue = this.balls.find(b => b.id === 0);
    if (!cue) return null;
    const g = this.groups[p.team];
    let mejor = null, d2 = Infinity;
    for (const b of this.balls) {
      if (b.in || b.id === 0) continue;
      if (g && Sim.groupOf(b.id) !== g && !(b.id === 8 && this.groupCleared(p.team))) continue;
      if (!g && b.id === 8) continue;
      const dx = b.x - cue.x, dy = b.y - cue.y;
      const d = dx * dx + dy * dy;
      if (d < d2) { d2 = d; mejor = b; }
    }
    return mejor;
  }

  // -------------------------------------------------------------- estado
  stageLabel() {
    const L = {
      idle: 'Esperando', aiming: 'Apuntando', shooting: 'Tirada en curso',
      roundEnd: 'Fin de partida', gameOver: 'Duelo terminado'
    };
    return L[this.stage] || this.stage;
  }

  publicState() {
    const turn = this.turnIndex >= 0 ? this.players[this.turnIndex] : null;
    return {
      mode: 'pool',
      stage: this.stage,
      stageLabel: this.stageLabel(),
      handNumber: this.handNumber,
      handActive: this.handActive,
      pot: 0, currentBet: 0, bigBlind: 0, smallBlind: 0, community: [],
      table: { w: Sim.W, h: Sim.H, r: Sim.R, pocketR: Sim.POCKET_R, pockets: Sim.POCKETS },
      balls: this.balls.map(b => ({ id: b.id, x: Math.round(b.x * 100) / 100, y: Math.round(b.y * 100) / 100, in: b.in })),
      open: this.open,
      groups: this.groups.slice(),
      teams: this.teamCount,
      teamNames: this.teamCount > 1 ? [this.teamName(0), this.teamName(1)] : [this.teamName(0)],
      scores: this.scores.slice(),
      target: TARGET_RACKS,
      ballInHand: this.ballInHand,
      behindLine: this.behindLine,
      headString: Sim.W * 0.25,
      lastShot: this.lastShot,
      turnId: turn ? turn.id : null,
      turnTeam: turn ? turn.team : -1,
      deadline: this.actionDeadline,
      turnMs: this._turnMs,
      winnerId: this.winnerId,
      winnerTeam: this.winnerTeam,
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, seat: i,
        team: p.team,
        group: this.groups[p.team],
        remaining: this.remainingOf(p.team),
        shots: p.shots, fouls: p.fouls,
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

  /** Cuantas bolas le quedan al equipo (o -1 si aun no tiene grupo). */
  remainingOf(team) {
    const g = this.groups[team];
    if (!g) return -1;
    let n = 0;
    for (const b of this.balls) {
      if (b.in || b.id === 0 || b.id === 8) continue;
      if (Sim.groupOf(b.id) === g) n++;
    }
    return n;
  }

  youState(playerId) {
    const p = this.getPlayer(playerId);
    if (!p) return null;
    const isTurn = this.turnIndex >= 0 && this.players[this.turnIndex] === p && this.stage === 'aiming';
    return {
      id: p.id, name: p.name,
      team: p.team,
      group: this.groups[p.team],
      remaining: this.remainingOf(p.team),
      canAct: isTurn,
      canShoot: isTurn,
      canPlace: isTurn && this.ballInHand,
      behindLine: this.behindLine,
      shots: p.shots, fouls: p.fouls,
      hand: [], cards: [], chips: this.scores[p.team] || 0, bet: 0,
      folded: false, allIn: false, inHand: true, awaitingRebuy: false,
      toCall: 0, maxRaiseTo: 0, isHost: false, total: this.scores[p.team] || 0
    };
  }

  privateCards() { return []; }

  /**
   * Al guardar la sala no se escribe la simulacion a medias: ocupa mucho y
   * no hace falta. Se guarda el golpe pendiente y, al recuperar la sala, el
   * calculo se rehace desde el principio con los mismos numeros, que dan
   * exactamente el mismo resultado.
   */
  toJSON() {
    const out = {};
    for (const k of Object.keys(this)) {
      if (k === '_sim' || k === 'emit') continue;
      out[k] = this[k];
    }
    return out;
  }
}

module.exports = { PoolEngine, MAX_PLAYERS, TARGET_RACKS, SIM_STEPS_PER_TICK, randomRack };
