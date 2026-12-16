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

for (const mode of ['holdem', 'draw', 'blackjack']) {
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
  if (mode === 'blackjack') {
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
