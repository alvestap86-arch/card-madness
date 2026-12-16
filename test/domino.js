'use strict';
/* Pruebas del motor de Domino. */
const { DominoEngine, buildSet, pips } = require('../server/domino');
let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };
const cur = eng => (eng.turnIndex >= 0 ? eng.players[eng.turnIndex] : null);

function setup(hands, board, bone) {
  const eng = new DominoEngine('domino', () => {});
  eng.turnMs = 1e9;
  hands.forEach((h, i) => eng.addPlayer('p' + i, 'J' + i));
  eng.handActive = true;
  eng.stage = 'playing';
  eng.handNumber = 1;
  eng.players.forEach((p, i) => { p.hand = hands[i].map(t => t.slice()); p.inRound = true; });
  eng.board = (board || []).map(t => ({ a: t[0], b: t[1] }));
  eng.boneyard = (bone || []).map(t => t.slice());
  eng.turnIndex = 0;
  return eng;
}

console.log('\n== El juego de fichas ==');
{
  const s = buildSet();
  chk(s.length === 28, `28 fichas (${s.length})`);
  chk(s.filter(t => t[0] === t[1]).length === 7, 'Siete dobles');
  chk(s.reduce((a, t) => a + pips(t), 0) === 168, 'Suman 168 puntos');
  const claves = new Set(s.map(t => t[0] + '-' + t[1]));
  chk(claves.size === 28, 'No hay fichas repetidas');
}

console.log('\n== Encaje de fichas ==');
{
  const eng = setup([[[3, 5], [1, 2], [6, 6]], [[0, 0]]], [[2, 3], [3, 4]]);
  chk(eng.leftEnd === 2 && eng.rightEnd === 4, `Extremos 2 y 4 (${eng.leftEnd}, ${eng.rightEnd})`);
  const you = eng.youState('p0');
  chk(you.hand[0].sides.length === 0, 'El 3-5 no encaja en 2 ni en 4');
  chk(you.hand[1].sides.includes('L'), 'El 1-2 encaja por la izquierda');
  chk(you.hand[2].sides.length === 0, 'El 6-6 no encaja');
  const r = eng.act('p0', 'play', { index: 0, side: 'L' });
  chk(!r.ok, 'Se rechaza una ficha que no encaja');
}
{
  const eng = setup([[[4, 6]], [[0, 0]]], [[2, 3], [3, 4]]);
  eng.act('p0', 'play', { index: 0, side: 'R' });
  chk(eng.rightEnd === 6, `Se coloca girada si hace falta (extremo ${eng.rightEnd})`);
  chk(eng.board[eng.board.length - 1].a === 4, 'La ficha queda orientada para encadenar');
}
{
  const eng = setup([[[0, 2]], [[0, 0]]], [[2, 3], [3, 4]]);
  eng.act('p0', 'play', { index: 0, side: 'L' });
  chk(eng.leftEnd === 0, `Por la izquierda tambien gira (extremo ${eng.leftEnd})`);
  chk(eng.board[0].b === 2, 'Encadena con el extremo anterior');
}

console.log('\n== Robar y pasar ==');
{
  const eng = setup([[[6, 6]], [[0, 0]]], [[2, 3]], [[1, 1]]);
  chk(!eng.act('p0', 'pass').ok, 'No se puede pasar si queda pozo');
  const r = eng.act('p0', 'draw');
  chk(r.ok && eng.getPlayer('p0').hand.length === 2, 'Robar coge una ficha del pozo');
  chk(eng.boneyard.length === 0, 'El pozo se vacia');
  chk(!eng.act('p0', 'draw').ok, 'No se puede robar de un pozo vacio');
  chk(eng.act('p0', 'pass').ok, 'Sin pozo y sin jugada, se pasa');
}
{
  const eng = setup([[[2, 3]], [[0, 0]]], [[2, 3]]);
  chk(!eng.act('p0', 'pass').ok, 'No se puede pasar teniendo jugada');
}

console.log('\n== Fin de ronda ==');
{
  const eng = setup([[[3, 4]], [[0, 0], [1, 1]]], [[2, 3]]);
  eng.act('p0', 'play', { index: 0, side: 'R' });
  chk(!eng.handActive, 'Quedarse sin fichas cierra la ronda');
  chk(eng.getPlayer('p0').total === 2, `El ganador suma los puntos del rival (${eng.getPlayer('p0').total}, esperado 2)`);
  chk(eng.lastResults.blocked === false, 'No fue cierre');
}
{
  // Partida cerrada: nadie puede jugar y no hay pozo
  const eng = setup([[[6, 6]], [[5, 5]]], [[2, 3]]);
  eng.act('p0', 'pass');
  eng.act('p1', 'pass');
  chk(!eng.handActive, 'Si todos pasan, la ronda se cierra');
  chk(eng.lastResults.blocked === true, 'Se marca como cerrada');
  chk(eng.getPlayer('p1').total === 12 && eng.getPlayer('p0').total === 0,
      `Gana quien menos puntos tiene (p1: ${eng.getPlayer('p1').total})`);
}
{
  // El rival debe tener puntos en la mano para que el ganador sume
  const eng = setup([[[3, 4]], [[6, 6]]], [[2, 3]]);
  eng.getPlayer('p0').total = 99;
  eng.act('p0', 'play', { index: 0, side: 'R' });
  chk(eng.winnerId === 'p0' && eng.stage === 'gameOver', 'Llegar a 100 termina la partida');
}

console.log('\n== Apertura ==');
{
  const eng = new DominoEngine('domino', () => {});
  eng.turnMs = 1e9;
  for (let i = 0; i < 3; i++) eng.addPlayer('p' + i, 'J' + i);
  for (let it = 0; it < 60; it++) {
    eng.startHand();
    const abre = cur(eng);
    const dobles = abre.hand.filter(t => t[0] === t[1]);
    const maxDobleMesa = Math.max(-1, ...eng.players.flatMap(p => p.hand.filter(t => t[0] === t[1]).map(t => t[0])));
    if (maxDobleMesa >= 0) {
      if (!dobles.some(t => t[0] === maxDobleMesa)) { chk(false, 'Debe abrir quien tiene el doble mas alto'); break; }
    }
    if (it === 59) chk(true, 'Abre siempre quien tiene el doble mas alto (60 repartos)');
    eng.handActive = false;
  }
}

console.log('\n== Partidas aleatorias ==');
{
  let bad = null;
  for (let it = 0; it < 400 && !bad; it++) {
    const n = 2 + (it % 3);
    const eng = new DominoEngine('domino', () => {});
    eng.turnMs = 1e9;
    for (let i = 0; i < n; i++) eng.addPlayer('p' + i, 'J' + i);
    let rondas = 0, guard = 0;
    while (!eng.winnerId && rondas < 80 && !bad) {
      if (!eng.canStartHand()) { bad = 'no se puede empezar'; break; }
      eng.startHand(); rondas++;
      while (eng.handActive) {
        if (++guard > 20000) { bad = 'bucle infinito'; break; }
        const p = cur(eng);
        if (!p) { bad = 'sin turno con ronda activa'; break; }
        const you = eng.youState(p.id);
        const jug = you.hand.map((t, i) => t.sides.length ? i : -1).filter(i => i >= 0);
        let r;
        if (jug.length) {
          const i = jug[Math.floor(Math.random() * jug.length)];
          const lados = you.hand[i].sides;
          r = eng.act(p.id, 'play', { index: i, side: lados[Math.floor(Math.random() * lados.length)] });
        } else if (you.canDraw) r = eng.act(p.id, 'draw');
        else r = eng.act(p.id, 'pass');
        if (!r.ok) { bad = 'accion rechazada: ' + r.error; break; }
      }
      if (bad) break;
      // Integridad: siempre 28 fichas en juego
      const total = eng.players.reduce((s, p) => s + p.hand.length, 0) + eng.board.length + eng.boneyard.length;
      if (total !== 28) bad = `fichas descuadradas: ${total} de 28`;
      // La cadena tiene que estar bien encadenada
      for (let i = 1; i < eng.board.length; i++) {
        if (eng.board[i - 1].b !== eng.board[i].a) { bad = 'la cadena no encadena'; break; }
      }
    }
    if (!bad && !eng.winnerId) {
      const suma = eng.players.reduce((s, p) => s + p.total, 0);
      if (suma <= 0) bad = 'tras 80 rondas nadie suma puntos';
    }
  }
  chk(!bad, '400 partidas de 2 a 4 jugadores sin incidencias' + (bad ? ' -> ' + bad : ''));
}

console.log('\n' + '='.repeat(50));
console.log(`${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
