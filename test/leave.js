'use strict';
/* Abandono a mitad de mano: el bote debe repartirse integro, sin perder fichas. */
const { PokerEngine, START_CHIPS } = require('../server/engine');
let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };

function run(mode, nPlayers, iterations) {
  let worst = null;
  for (let it = 0; it < iterations; it++) {
    const eng = new PokerEngine(mode, () => {});
    eng.turnMs = 1e9; eng.drawMs = 1e9;
    for (let i = 0; i < nPlayers; i++) eng.addPlayer('p' + i, 'J' + i);
    const total = nPlayers * START_CHIPS;

    eng.startHand();
    let acted = 0, guard = 0, removed = false, leftWith = 0;
    while (eng.handActive && guard++ < 500) {
      if (eng.stage === 'draw') {
        const pend = eng.players.filter(p => p.inHand && !p.folded && !p.discardDone);
        if (!pend.length) { eng.checkDrawComplete(); continue; }
        eng.discard(pend[0].id, [0, 1]);
        continue;
      }
      if (eng.turnIndex < 0) break;
      const p = eng.players[eng.turnIndex];

      // Tras unas cuantas acciones, alguien que YA aposto abandona la mesa
      if (!removed && acted >= 2 + (it % 3)) {
        const victim = eng.players.find(q => q.committed > 0 && !q.folded && q.inHand);
        if (victim) {
          removed = true;
          leftWith = victim.chips;   // se lleva su pila; lo apostado se queda en el bote
          eng.removePlayer(victim.id);
          continue;
        }
      }
      const toCall = eng.currentBet - p.bet;
      const a = (acted % 4 === 1) ? 'raise' : (toCall > 0 ? 'call' : 'check');
      let amt;
      if (a === 'raise') amt = Math.min(eng.currentBet + eng.lastRaiseSize * 2, p.bet + p.chips);
      const r = eng.act(p.id, a, amt);
      if (!r.ok) eng.act(p.id, toCall > 0 ? 'call' : 'check');
      acted++;
    }

    // Lo que queda en la mesa + lo que se llevo el que se fue = total inicial.
    // Sus fichas ya apostadas siguen en el bote y se reparten entre los demas.
    const now = eng.players.reduce((s, p) => s + p.chips, 0) + leftWith;
    if (now !== total && !worst) {
      worst = `mode=${mode} n=${nPlayers} it=${it}: esperado ${total}, obtenido ${now}`;
    }
    if (eng.handActive && !worst) worst = `mode=${mode} n=${nPlayers} it=${it}: la mano no termino`;
    if (eng.players.some(p => p.left) && !worst) worst = 'queda un jugador marcado como retirado tras cerrar la mano';
  }
  return worst;
}

console.log('\n== Abandono a mitad de mano ==');
for (const mode of ['holdem', 'draw']) {
  for (const n of [2, 3, 4, 5]) {
    const bad = run(mode, n, 120);
    chk(!bad, `${mode} con ${n} jugadores: 120 manos sin perder fichas` + (bad ? ' -> ' + bad : ''));
  }
}

console.log('\n== Desconexion del jugador en turno ==');
{
  const eng = new PokerEngine('holdem', () => {});
  eng.turnMs = 1e9;
  for (let i = 0; i < 3; i++) eng.addPlayer('p' + i, 'J' + i);
  eng.startHand();
  // Jugador sin fichas comprometidas (UTG): se puede sacar de la mesa al instante
  const utg = eng.players[eng.turnIndex];
  chk(utg.committed === 0, 'El jugador en turno pre-flop aun no ha apostado');
  eng.removePlayer(utg.id);
  chk(eng.players.length === 2, 'Sale de la mesa de inmediato al no tener fichas en el bote');
  chk(eng.turnIndex < 0 || eng.players[eng.turnIndex].id !== utg.id, 'El turno pasa a otro jugador');

  // Ahora uno que SI ha puesto ciega
  const blind = eng.players.find(p => p.committed > 0 && !p.folded);
  const blindChips = blind.chips;
  eng.removePlayer(blind.id);
  // Solo quedaba un rival: la mano se cierra al momento y el bote se reparte,
  // asi que el retirado ya ha sido purgado de la mesa.
  chk(!eng.handActive, 'Al quedar un solo jugador la mano se cierra sola');
  chk(eng.players.length === 1, 'El retirado sale de la mesa una vez repartido el bote');
  let g = 0;
  while (eng.handActive && g++ < 300) {
    if (eng.turnIndex < 0) break;
    const p = eng.players[eng.turnIndex];
    eng.act(p.id, eng.currentBet - p.bet > 0 ? 'call' : 'check');
  }
  chk(!eng.handActive, 'La mano se completa');
  chk(eng.players.length === 1, 'Tras cerrar la mano ya no esta en la mesa');
  chk(!eng.players.some(p => p.left), 'No queda ningun retirado pendiente');
  const sum = eng.players.reduce((s, p) => s + p.chips, 0);
  chk(sum + blindChips + 1000 === 3000, `Fichas conservadas: ${sum} en mesa + ${blindChips} + 1000 retiradas = 3000`);
}

console.log('\n' + '='.repeat(50));
console.log(`${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
