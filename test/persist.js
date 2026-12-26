'use strict';
/* El estado de las salas debe sobrevivir a un guardado y recuperacion completos.
   Es lo que ocurre en Cloudflare cada vez que el Durable Object hiberna. */
const { RoomManager, Room } = require('../server/rooms');
let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };

/** Socket falso que solo recuerda lo ultimo que recibio. */
function fakeWs() {
  return { readyState: 1, sent: [], send(raw) { this.sent.push(JSON.parse(raw)); } };
}

function buildRoom(mode) {
  const mgr = new RoomManager({ schedule() {}, unschedule() {}, persist() {} });
  const room = mgr.createRoom({ roomName: 'Mesa', isPrivate: false, mode });
  const names = ['Ana', 'Ben', 'Cid'];
  const ids = [];
  for (const n of names) {
    const ws = fakeWs();
    const r = room.addPlayer(ws, n, null);
    ids.push(r.player.id);
  }
  for (const id of ids) room.setReady(id, true);
  room.beginGame();
  return { mgr, room, ids };
}

function playSome(room, ids, steps) {
  for (let i = 0; i < steps; i++) {
    const g = room.engine;
    if (!g.handActive) break;
    if (room.mode === 'hockey') {
      if (g.stage === 'countdown' || g.stage === 'goal') { g.handleTimeout(); continue; }
      if (g.stage === 'playing') {
        g.lastGoalAt = 0;
        g.act(g.hostId, 'goal', { team: i % 2, faceoff: g.faceoff });
      }
      continue;
    }
    if (room.mode === 'golf') {
      if (g.turnIndex < 0) break;
      const p = g.players[g.turnIndex];
      if (g.stage === 'shooting') { g.stepSim(); continue; }
      const h = g.hole;
      const ang = Math.atan2(h.cup.y - p.y, h.cup.x - p.x) * 180 / Math.PI;
      g.act(p.id, 'shoot', { angle: ang, power: 0.4 });
      g.stepSim();
      continue;
    }
    if (room.mode === 'pool') {
      if (g.turnIndex < 0) break;
      const p = g.players[g.turnIndex];
      if (g.stage === 'shooting') { g.stepSim(); continue; }
      if (g.ballInHand) g.act(p.id, 'place', { x: 500, y: 500 });
      const obj = g.nearestTarget(p);
      const cue = g.balls.find(b => b.id === 0);
      const ang = obj ? Math.atan2(obj.y - cue.y, obj.x - cue.x) * 180 / Math.PI : 0;
      g.act(p.id, 'shoot', { angle: ang, power: 0.6 });
      // Se deja a medias a proposito: asi el guardado pilla una tirada en curso
      g.stepSim();
      continue;
    }
    if (room.mode === 'domino') {
      if (g.turnIndex < 0) break;
      const p = g.players[g.turnIndex];
      const you = g.youState(p.id);
      const jug = you.hand.map((t, k) => t.sides.length ? k : -1).filter(k => k >= 0);
      if (jug.length) g.act(p.id, 'play', { index: jug[0], side: you.hand[jug[0]].sides[0] });
      else if (you.canDraw) g.act(p.id, 'draw');
      else g.act(p.id, 'pass');
      continue;
    }
    if (room.mode === 'liar') {
      if (g.stage === 'drink') {
        const p = g.getPlayer(g.drinker);
        const libres = p.glasses.map((v, k) => v ? k : -1).filter(k => k >= 0);
        g.act(p.id, 'drink', libres[0]);
        continue;
      }
      if (g.turnIndex < 0) break;
      const p = g.players[g.turnIndex];
      const you = g.youState(p.id);
      if (!p.hand.length && you.canAccuse) { g.act(p.id, 'liar'); continue; }
      if (i % 4 === 3 && you.canAccuse) { g.act(p.id, 'liar'); continue; }
      if (p.hand.length) g.act(p.id, 'play', [0]);
      continue;
    }
    if (room.mode === 'uno') {
      if (g.turnIndex < 0) break;
      const p = g.players[g.turnIndex];
      const you = g.youState(p.id);
      if (you.mustChooseColor) { g.act(p.id, 'color', 'r'); continue; }
      const jug = you.hand.map((c, k) => c.playable ? k : -1).filter(k => k >= 0);
      if (you.hasDrawn) { g.act(p.id, jug.length ? 'play' : 'pass', jug[0]); continue; }
      if (jug.length) g.act(p.id, 'play', jug[0]); else g.act(p.id, 'draw');
      continue;
    }
    if (room.mode === 'flip7') {
      if (g.awaitTarget) {
        const by = g.getPlayer(g.awaitTarget.byId);
        const you = g.youState(by.id);
        if (you.targets.length) g.act(by.id, 'target', you.targets[0].id);
        continue;
      }
      if (g.turnIndex < 0) break;
      g.act(g.players[g.turnIndex].id, i % 2 ? 'hit' : 'stay');
      continue;
    }
    if (room.mode === 'blackjack') {
      if (g.stage === 'betting') {
        for (const id of ids) { const p = g.getPlayer(id); if (p && p.inRound && !p.betPlaced) g.placeBet(id, 50); }
        continue;
      }
      if (g.turnIndex < 0) break;
      g.act(g.players[g.turnIndex].id, 'stand');
      continue;
    }
    if (g.stage === 'draw') {
      const pend = g.players.filter(p => p.inHand && !p.folded && !p.discardDone);
      if (!pend.length) { g.checkDrawComplete(); continue; }
      g.discard(pend[0].id, [0]);
      continue;
    }
    if (g.turnIndex < 0) break;
    const p = g.players[g.turnIndex];
    g.act(p.id, (g.currentBet - p.bet) > 0 ? 'call' : 'check');
  }
}

for (const mode of ['holdem', 'draw', 'blackjack', 'flip7', 'uno', 'liar', 'domino', 'pool', 'golf', 'hockey']) {
  console.log(`\n== Modo ${mode} ==`);
  const { mgr, room, ids } = buildRoom(mode);
  playSome(room, ids, 4);

  const before = JSON.stringify(room.stateFor(ids[0]));
  const dump = JSON.parse(JSON.stringify(mgr.serialize()));

  // Entorno nuevo, como si el proceso se hubiera reiniciado
  const mgr2 = new RoomManager({ schedule() {}, unschedule() {}, persist() {} });
  mgr2.restore(dump);
  const room2 = [...mgr2.rooms.values()][0];
  chk(!!room2, 'La sala se recupera');
  chk(room2.id === room.id && room2.code === room.code, 'Identificador y codigo intactos');
  chk(room2.phase === room.phase, `Fase conservada (${room2.phase})`);
  chk(room2.engine.handNumber === room.engine.handNumber, 'Numero de mano conservado');
  chk(room2.engine.handActive === room.engine.handActive, 'Estado de la mano conservado');
  chk(room2.clients.size === room.clients.size, 'Los jugadores siguen en la sala');

  // Los sockets se vuelven a enganchar como hace el Durable Object al despertar
  for (const [pid, c] of room2.clients) { c.ws = fakeWs(); c.disconnectAt = 0; }
  for (const p of room2.engine.players) p.connected = true;

  const after = JSON.stringify(room2.stateFor(ids[0]));
  chk(after === before, 'El estado que ve el jugador es identico');

  // Y la partida debe poder continuar
  const handBefore = room2.engine.handNumber;
  playSome(room2, ids, 40);
  chk(room2.engine.handNumber >= handBefore, 'La partida continua sin errores');

  // Mazo intacto: ni cartas repetidas ni perdidas
  const e = room2.engine;
  const seen = [];
  if (mode === 'hockey') {
    if (e.scores[0] < 0 || e.scores[1] < 0) seen.push('x', 'x');
    if (e.handActive && !e.hostId) seen.push('y', 'y');
  } else if (mode === 'golf') {
    const Golf = require('../public/js/golf-sim.js');
    for (const p of e.players) {
      if (p.strokes > Golf.MAX_STROKES + 1) seen.push('x', 'x');
      if (!(p.x >= 0 && p.x <= Golf.W && p.y >= 0 && p.y <= Golf.H)) seen.push('y', 'y');
    }
  } else if (mode === 'pool') {
    if (e.balls.length !== 16) seen.push('x', 'x');
    const ids2 = e.balls.map(b => b.id).sort((a, b) => a - b).join(',');
    if (ids2 !== '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15') seen.push('y', 'y');
    const fuera = e.balls.filter(b => !b.in).some(b => b.x < 20 || b.x > 1980 || b.y < 20 || b.y > 980);
    if (fuera) seen.push('z', 'z');
  } else if (mode === 'domino') {
    const total = e.players.reduce((s, p) => s + p.hand.length, 0) + e.board.length + e.boneyard.length;
    if (total !== 28) seen.push('x', 'x');
    for (let k = 1; k < e.board.length; k++) if (e.board[k - 1].b !== e.board[k].a) seen.push('y', 'y');
  } else if (mode === 'liar') {
    for (const p of e.players) if (p.alive && p.glasses.filter(Boolean).length === 0) seen.push('z', 'z');
  } else if (mode === 'uno') {
    const total = e.players.reduce((s, p) => s + p.hand.length, 0) + e.deck.length + e.discard.length;
    if (total !== 108) seen.push('x', 'x');
  } else if (mode === 'flip7') {
    // En Flip 7 lo que no puede repetirse son los numeros dentro de una misma mano
    for (const p of e.players) {
      if (new Set(p.numbers).size !== p.numbers.length) seen.push('dup', 'dup');
    }
  } else if (mode === 'blackjack') {
    for (const p of e.players) for (const h of (p.hands || [])) seen.push(...h.cards.map(c => c.r + c.s));
    seen.push(...(e.dealer.cards || []).map(c => c.r + c.s));
  } else {
    for (const p of e.players) seen.push(...(p.cards || []).map(c => c.r + c.s));
    seen.push(...(e.community || []).map(c => c.r + c.s));
  }
  chk(new Set(seen).size === seen.length, 'Ninguna carta repetida tras recuperar');

  // Un temporizador pendiente se conserva con su plazo
  room.setTimer('turn', 12345);
  const d2 = JSON.parse(JSON.stringify(mgr.serialize()));
  const mgr3 = new RoomManager({ schedule() {}, unschedule() {}, persist() {} });
  mgr3.restore(d2);
  const r3 = [...mgr3.rooms.values()][0];
  chk(r3.timerKind === 'turn' && Math.abs(r3.timerAt - room.timerAt) < 2, 'El temporizador pendiente se conserva');
}

console.log('\n== Temporizadores vencidos ==');
{
  const mgr = new RoomManager({ schedule() {}, unschedule() {}, persist() {} });
  const room = mgr.createRoom({ roomName: 'T', isPrivate: false, mode: 'holdem' });
  for (const n of ['Ana', 'Ben']) room.addPlayer(fakeWs(), n, null);
  for (const id of [...room.clients.keys()]) room.setReady(id, true);
  room.beginGame();
  const turnBefore = room.engine.turnIndex;
  room.setTimer('turn', -1);                 // ya vencido
  const next = mgr.runDueTimers(Date.now());
  chk(room.engine.turnIndex !== turnBefore || !room.engine.handActive, 'runDueTimers resuelve el turno vencido');
  chk(typeof next === 'number', `Devuelve el proximo plazo (${next})`);
}

console.log('\n' + '='.repeat(50));
console.log(`${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
