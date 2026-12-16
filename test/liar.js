'use strict';
/* Pruebas del motor de El Mentiroso. */
const { LiarEngine, buildDeck } = require('../server/liar');
let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };
const cur = eng => (eng.turnIndex >= 0 ? eng.players[eng.turnIndex] : null);

/** Motor con manos y carta en juego fijadas. */
function setup(hands, kind) {
  const eng = new LiarEngine('liar', () => {});
  eng.turnMs = 1e9;
  hands.forEach((h, i) => eng.addPlayer('p' + i, 'J' + i));
  eng.handActive = true;
  eng.stage = 'playing';
  eng.handNumber = 1;
  eng.kind = kind || 'K';
  eng.players.forEach((p, i) => { p.hand = hands[i].slice(); p.inRound = true; p.alive = true; });
  eng.turnIndex = 0;
  eng.lastPlay = null;
  return eng;
}

console.log('\n== Mazo ==');
{
  const d = buildDeck();
  chk(d.length === 20, `20 cartas (${d.length})`);
  chk(d.filter(c => c === 'K').length === 6, 'Seis reyes');
  chk(d.filter(c => c === 'Q').length === 6, 'Seis reinas');
  chk(d.filter(c => c === 'A').length === 6, 'Seis ases');
  chk(d.filter(c => c === 'J').length === 2, 'Dos comodines');
}

console.log('\n== Jugar cartas ==');
{
  const eng = setup([['K', 'K', 'Q', 'A', 'J'], ['K', 'Q', 'Q', 'A', 'J']], 'K');
  chk(!eng.act('p0', 'play', []).ok, 'Hay que jugar al menos una carta');
  chk(!eng.act('p0', 'play', [0, 1, 2, 3]).ok, 'No se pueden jugar mas de tres');
  const r = eng.act('p0', 'play', [0, 1]);
  chk(r.ok, 'Se aceptan dos cartas');
  chk(eng.getPlayer('p0').hand.length === 3, 'Salen de la mano');
  chk(eng.lastPlay.count === 2, 'Queda registrada la jugada');
  chk(cur(eng).id === 'p1', 'Pasa el turno');
}

console.log('\n== Acusar ==');
{
  // p0 juega una reina diciendo que es rey -> miente
  const eng = setup([['Q', 'K', 'K'], ['K', 'K', 'K']], 'K');
  eng.act('p0', 'play', [0]);
  chk(eng.youState('p1').canAccuse === true, 'El siguiente puede acusar');
  eng.act('p1', 'liar');
  chk(eng.reveal.lying === true, 'Se detecta la mentira');
  chk(eng.reveal.loserId === 'p0', 'Pierde quien mintio');
  chk(eng.stage === 'drink', 'Toca beber');
  chk(eng.drinker === 'p0', 'Bebe el mentiroso');
}
{
  // p0 juega un rey de verdad -> el acusador pierde
  const eng = setup([['K', 'Q'], ['K', 'K']], 'K');
  eng.act('p0', 'play', [0]);
  eng.act('p1', 'liar');
  chk(eng.reveal.lying === false, 'No habia mentira');
  chk(eng.reveal.loserId === 'p1', 'Pierde quien acuso en falso');
}
{
  // Los comodines valen como la carta en juego
  const eng = setup([['J', 'Q'], ['K', 'K']], 'K');
  eng.act('p0', 'play', [0]);
  eng.act('p1', 'liar');
  chk(eng.reveal.lying === false, 'El comodin cuenta como la carta en juego');
}
{
  const eng = setup([['K', 'Q'], ['K', 'K']], 'K');
  chk(!eng.act('p0', 'liar').ok, 'No se puede acusar sin jugada previa');
  eng.act('p0', 'play', [0]);
  chk(!eng.act('p1', 'play', [0]).ok === false, 'Tambien se puede seguir jugando en vez de acusar');
}

console.log('\n== Los tres vasos ==');
{
  const eng = setup([['Q'], ['K']], 'K');
  const p = eng.getPlayer('p0');
  p.poison = 1;                       // el vaso del medio
  eng.act('p0', 'play', [0]);
  eng.act('p1', 'liar');
  chk(eng.stage === 'drink' && eng.drinker === 'p0', 'El mentiroso debe beber');
  chk(!eng.act('p0', 'drink', 5).ok, 'Ese vaso no existe');
  const r = eng.act('p0', 'drink', 0);
  chk(r.ok, 'Bebe del primer vaso');
  chk(p.alive === true, 'Se salva si no es el envenenado');
  chk(p.glasses[0] === false, 'El vaso queda vacio');
  chk(p.glasses.filter(Boolean).length === 2, 'Le quedan dos vasos');
}
{
  const eng = setup([['Q'], ['K']], 'K');
  const p = eng.getPlayer('p0');
  p.poison = 2;
  eng.act('p0', 'play', [0]);
  eng.act('p1', 'liar');
  eng.act('p0', 'drink', 2);
  chk(p.alive === false, 'El vaso envenenado elimina');
  chk(eng.winnerId === 'p1', 'Queda un solo jugador: gana');
  chk(eng.stage === 'gameOver', 'La partida termina');
}
{
  // Tras dos vasos a salvo, el tercero es seguro veneno
  const eng = setup([['Q'], ['K']], 'K');
  const p = eng.getPlayer('p0');
  p.poison = 2;
  p.glasses = [false, false, true];
  eng.act('p0', 'play', [0]);
  eng.act('p1', 'liar');
  chk(!eng.act('p0', 'drink', 0).ok, 'No se puede beber de un vaso vacio');
  eng.act('p0', 'drink', 2);
  chk(p.alive === false, 'El ultimo vaso que queda es el envenenado');
}

console.log('\n== Partidas aleatorias ==');
{
  let bad = null;
  for (let it = 0; it < 400 && !bad; it++) {
    const n = 2 + (it % 4);
    const eng = new LiarEngine('liar', () => {});
    eng.turnMs = 1e9;
    for (let i = 0; i < n; i++) eng.addPlayer('p' + i, 'J' + i);
    let guard = 0, rondas = 0;
    while (!eng.winnerId && rondas < 200 && !bad) {
      if (!eng.canStartHand()) { bad = 'no se puede empezar con ' + eng.alivePlayers().length + ' vivos'; break; }
      eng.startHand(); rondas++;
      while (eng.handActive) {
        if (++guard > 20000) { bad = 'bucle infinito'; break; }
        if (eng.stage === 'drink') {
          const p = eng.getPlayer(eng.drinker);
          const libres = p.glasses.map((v, i) => v ? i : -1).filter(i => i >= 0);
          if (!libres.length) { bad = 'sin vasos disponibles'; break; }
          const r = eng.act(p.id, 'drink', libres[Math.floor(Math.random() * libres.length)]);
          if (!r.ok) { bad = 'beber rechazado: ' + r.error; break; }
          continue;
        }
        const p = cur(eng);
        if (!p) { bad = 'sin turno con ronda activa'; break; }
        const you = eng.youState(p.id);
        if (you.canAccuse && (Math.random() < 0.3 || !p.hand.length)) {
          const r = eng.act(p.id, 'liar');
          if (!r.ok) { bad = 'acusacion rechazada: ' + r.error; break; }
          continue;
        }
        if (!p.hand.length) { bad = 'sin cartas y sin poder acusar'; break; }
        const nn = 1 + Math.floor(Math.random() * Math.min(3, p.hand.length));
        const idx = [];
        while (idx.length < nn) { const k = Math.floor(Math.random() * p.hand.length); if (!idx.includes(k)) idx.push(k); }
        const r = eng.act(p.id, 'play', idx);
        if (!r.ok) { bad = 'jugada rechazada: ' + r.error; break; }
      }
      if (bad) break;
      for (const p of eng.players) {
        if (p.glasses.filter(Boolean).length < 0) bad = 'vasos negativos';
        if (p.alive && p.glasses.filter(Boolean).length === 0) bad = 'vivo sin vasos';
      }
    }
    if (!bad && !eng.winnerId) bad = 'la partida no termina en 200 rondas';
  }
  chk(!bad, '400 partidas de 2 a 5 jugadores sin incidencias' + (bad ? ' -> ' + bad : ''));
}

console.log('\n' + '='.repeat(50));
console.log(`${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
