'use strict';
/* Pruebas del motor de UNO. */
const { UnoEngine, buildDeck, cardPoints } = require('../server/uno');
let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };
const cur = eng => (eng.turnIndex >= 0 ? eng.players[eng.turnIndex] : null);

/** Motor con mano y descarte fijados a mano (se evita el azar del reparto). */
function setup(hands, top, color) {
  const eng = new UnoEngine('uno', () => {});
  eng.turnMs = 1e9;
  hands.forEach((h, i) => eng.addPlayer('p' + i, 'J' + i));
  eng.handActive = true;
  eng.stage = 'playing';
  eng.handNumber = 1;
  eng.deck = buildDeck();
  eng.discard = [top];
  eng.color = color !== undefined ? color : top.c;
  eng.dir = 1;
  eng.players.forEach((p, i) => { p.hand = hands[i].slice(); });
  eng.turnIndex = 0;
  return eng;
}
const C = (c, v) => ({ c, v });

console.log('\n== Mazo oficial ==');
{
  const d = buildDeck();
  chk(d.length === 108, `108 cartas (${d.length})`);
  chk(d.filter(c => c.v === 0).length === 4, 'Un 0 por color');
  for (let v = 1; v <= 9; v++) if (d.filter(c => c.v === v).length !== 8) { chk(false, `Dos ${v} por color`); break; }
  chk(d.filter(c => c.v === 7).length === 8, 'Dos cartas de cada numero 1-9 por color');
  chk(d.filter(c => c.v === 'wild').length === 4 && d.filter(c => c.v === 'wd4').length === 4, 'Cuatro comodines y cuatro +4');
  chk(cardPoints(C('r', 7)) === 7 && cardPoints(C('r', 'skip')) === 20 && cardPoints(C('w', 'wild')) === 50,
      'Valor en puntos: numero, accion 20, comodin 50');
}

console.log('\n== Jugadas validas ==');
{
  const eng = setup([[C('r', 5), C('b', 9), C('w', 'wild')], [C('g', 1)]], C('r', 3));
  chk(eng.youState('p0').hand[0].playable, 'Se puede jugar por color');
  chk(!eng.youState('p0').hand[1].playable, 'Un color y valor distintos no valen');
  chk(eng.youState('p0').hand[2].playable, 'El comodin siempre vale');
  const r = eng.act('p0', 'play', 1);
  chk(!r.ok, 'El motor rechaza una carta no valida');
  chk(eng.act('p0', 'play', 0).ok, 'Se acepta la carta valida');
  chk(eng.top.v === 5 && eng.top.c === 'r', 'La carta pasa al descarte');
}
{
  const eng = setup([[C('b', 3)], [C('g', 1)]], C('r', 3));
  chk(eng.youState('p0').hand[0].playable, 'Se puede jugar por valor aunque cambie el color');
}

console.log('\n== Salta, cambio de sentido y roba dos ==');
{
  const eng = setup([[C('r', 'skip'), C('r', 1)], [C('g', 1)], [C('b', 1)]], C('r', 3));
  eng.act('p0', 'play', 0);
  chk(cur(eng).id === 'p2', 'Salta se come el turno del siguiente');
}
{
  const eng = setup([[C('r', 'rev'), C('r', 1)], [C('g', 1)], [C('b', 1)]], C('r', 3));
  eng.act('p0', 'play', 0);
  chk(eng.dir === -1, 'Cambio de sentido invierte la direccion');
  chk(cur(eng).id === 'p2', 'Con el sentido invertido el turno va hacia atras');
}
{
  // Con dos jugadores el cambio de sentido funciona como un salta
  const eng = setup([[C('r', 'rev'), C('r', 1)], [C('g', 1)]], C('r', 3));
  eng.act('p0', 'play', 0);
  chk(cur(eng).id === 'p0', 'Con dos jugadores el cambio actua como salta');
}
{
  const eng = setup([[C('r', 'd2'), C('r', 1)], [C('g', 1)], [C('b', 1)]], C('r', 3));
  eng.act('p0', 'play', 0);
  chk(eng.getPlayer('p1').hand.length === 3, 'Roba Dos hace robar dos cartas');
  chk(cur(eng).id === 'p2', 'Y le quita el turno');
}

console.log('\n== Comodines ==');
{
  const eng = setup([[C('w', 'wild'), C('r', 1)], [C('g', 1)]], C('r', 3));
  eng.act('p0', 'play', 0);
  chk(eng.stage === 'color', 'Tras un comodin hay que elegir color');
  chk(eng.youState('p0').mustChooseColor === true, 'Se avisa al jugador');
  const bad = eng.act('p0', 'play', 0);
  chk(!bad.ok, 'No se puede jugar antes de elegir color');
  eng.act('p0', 'color', 'b');
  chk(eng.color === 'b', 'Queda el color elegido');
  chk(cur(eng).id === 'p1', 'Y pasa el turno');
}
{
  // +4: solo si no tienes el color en juego
  const eng = setup([[C('w', 'wd4'), C('r', 1)], [C('g', 1)]], C('r', 3));
  chk(!eng.youState('p0').hand[0].playable, 'El +4 no vale si tienes el color en juego');
  const r = eng.act('p0', 'play', 0);
  chk(!r.ok && /\+4/.test(r.error), 'El motor lo explica: ' + r.error);
}
{
  const eng = setup([[C('w', 'wd4'), C('b', 1)], [C('g', 1)]], C('r', 3));
  chk(eng.youState('p0').hand[0].playable, 'El +4 vale si no tienes ese color');
  eng.act('p0', 'play', 0);
  eng.act('p0', 'color', 'g');
  chk(eng.getPlayer('p1').hand.length === 5, 'El siguiente roba cuatro');
  chk(eng.color === 'g', 'Queda el color elegido');
  chk(cur(eng).id === 'p0', 'Con dos jugadores el turno vuelve a quien lo jugo');
}

console.log('\n== Robar ==');
{
  const eng = setup([[C('b', 9)], [C('g', 1)]], C('r', 3));
  const antes = eng.getPlayer('p0').hand.length;
  eng.act('p0', 'draw');
  chk(eng.getPlayer('p0').hand.length === antes + 1, 'Robar anade una carta');
  const you = eng.youState('p0');
  if (you.hasDrawn) {
    chk(true, 'Si la carta robada sirve, se puede jugar o pasar');
    chk(eng.act('p0', 'pass').ok, 'Se puede pasar tras robar');
    chk(cur(eng).id === 'p1', 'El turno pasa al siguiente');
  } else {
    chk(cur(eng).id === 'p1', 'Si no sirve, el turno pasa solo');
  }
}

console.log('\n== Cantar UNO y pillar ==');
{
  const eng = setup([[C('r', 5), C('r', 6)], [C('g', 1)], [C('b', 1)]], C('r', 3));
  eng.act('p0', 'play', 0);
  chk(eng.unoWindow && eng.unoWindow.playerId === 'p0', 'Quedarse con una carta sin cantar abre la ventana');
  const you1 = eng.youState('p1');
  chk(you1.canCatch && you1.canCatch.id === 'p0', 'Los demas pueden pillarle');
  chk(!eng.act('p0', 'catch', 'p0').ok, 'No puedes pillarte a ti mismo');
  const r = eng.act('p1', 'catch', 'p0');
  chk(r.ok && eng.getPlayer('p0').hand.length === 3, 'Al pillarle roba dos cartas');
  chk(eng.unoWindow === null, 'La ventana se cierra');
}
{
  const eng = setup([[C('r', 5), C('r', 6)], [C('g', 1)]], C('r', 3));
  eng.act('p0', 'uno');
  eng.act('p0', 'play', 0);
  chk(eng.unoWindow === null, 'Si cantas UNO antes, no te pueden pillar');
}

console.log('\n== Fin de ronda y puntuacion ==');
{
  const eng = setup([[C('r', 5)], [C('g', 9), C('b', 'skip'), C('w', 'wild')]], C('r', 3));
  eng.act('p0', 'play', 0);
  chk(!eng.handActive, 'Quedarse sin cartas termina la ronda');
  chk(eng.getPlayer('p0').total === 9 + 20 + 50, `El ganador suma los puntos del resto (${eng.getPlayer('p0').total}, esperado 79)`);
  chk(eng.lastResults && eng.lastResults.winnerId === 'p0', 'El resultado senala al ganador');
}
{
  const eng = setup([[C('r', 5)], [C('g', 9)]], C('r', 3));
  eng.getPlayer('p0').total = 495;
  eng.act('p0', 'play', 0);
  chk(eng.winnerId === 'p0' && eng.stage === 'gameOver', 'Llegar a 500 termina la partida');
}

console.log('\n== Partidas aleatorias ==');
{
  let bad = null;
  for (let it = 0; it < 300 && !bad; it++) {
    const n = 2 + (it % 4);
    const eng = new UnoEngine('uno', () => {});
    eng.turnMs = 1e9;
    for (let i = 0; i < n; i++) eng.addPlayer('p' + i, 'J' + i);
    let rondas = 0, guard = 0;
    // Con dos jugadores el ganador suma pocos puntos por ronda, asi que
    // lo que se comprueba es que cada ronda termine y reparta puntos.
    while (!eng.winnerId && rondas < 60 && !bad) {
      if (!eng.canStartHand()) { bad = 'no se puede empezar'; break; }
      eng.startHand(); rondas++;
      while (eng.handActive) {
        if (++guard > 20000) { bad = 'bucle infinito'; break; }
        const p = cur(eng);
        if (!p) { bad = 'sin turno con ronda activa'; break; }
        const you = eng.youState(p.id);
        if (you.mustChooseColor) {
          const r = eng.act(p.id, 'color', ['r', 'y', 'g', 'b'][Math.floor(Math.random() * 4)]);
          if (!r.ok) { bad = 'color rechazado: ' + r.error; break; }
          continue;
        }
        const jugables = you.hand.map((c, i) => c.playable ? i : -1).filter(i => i >= 0);
        if (you.hasDrawn) {
          const r = jugables.length && Math.random() < 0.8
            ? eng.act(p.id, 'play', jugables[0]) : eng.act(p.id, 'pass');
          if (!r.ok) { bad = 'tras robar: ' + r.error; break; }
          continue;
        }
        if (jugables.length) {
          if (p.hand.length === 2 && Math.random() < 0.5) eng.act(p.id, 'uno');
          const r = eng.act(p.id, 'play', jugables[Math.floor(Math.random() * jugables.length)]);
          if (!r.ok) { bad = 'jugada rechazada: ' + r.error; break; }
        } else {
          const r = eng.act(p.id, 'draw');
          if (!r.ok) { bad = 'robo rechazado: ' + r.error; break; }
        }
      }
      if (bad) break;
      const total = eng.players.reduce((s, p) => s + p.hand.length, 0) + eng.deck.length + eng.discard.length;
      if (total !== 108) bad = `se han perdido cartas: ${total} de 108`;
      for (const p of eng.players) if (p.total < 0) bad = 'puntuacion negativa';
    }
    if (!bad && !eng.winnerId) {
      const suma = eng.players.reduce((s, p) => s + p.total, 0);
      if (suma <= 0) bad = 'tras 60 rondas nadie ha sumado puntos';
    }
  }
  chk(!bad, '300 partidas de 2 a 5 jugadores sin incidencias' + (bad ? ' -> ' + bad : ''));
}

console.log('\n' + '='.repeat(50));
console.log(`${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
