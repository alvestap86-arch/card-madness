'use strict';
/* Pruebas del motor de Flip 7. */
const { Flip7Engine, buildDeck } = require('../server/flip7');
let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };

/**
 * Motor con cartas preparadas. Se intercepta draw() en vez de tocar el mazo,
 * porque startHand() lo rebaraja y borraria lo que preparemos.
 */
function rigged(cards, names) {
  const eng = new Flip7Engine('flip7', () => {});
  eng.turnMs = 1e9;
  (names || ['Ana', 'Ben']).forEach((n, i) => eng.addPlayer('p' + i, n));
  const queue = cards.slice();
  const realDraw = eng.draw.bind(eng);
  eng.draw = () => (queue.length ? queue.shift() : realDraw());
  return eng;
}
/** Jugador al que le toca ahora (reparte y juega primero el de la izquierda
    del repartidor, asi que no se puede dar por hecho que sea el asiento 0). */
const cur = eng => (eng.turnIndex >= 0 ? eng.players[eng.turnIndex] : null);
const other = (eng, p) => eng.players.find(q => q !== p);

const N = v => ({ k: 'n', v });
const M = v => ({ k: 'm', v });
const X2 = { k: 'x2' };
const A = a => ({ k: 'a', a });

console.log('\n== Mazo oficial ==');
{
  const d = buildDeck();
  chk(d.length === 94, `El mazo tiene 94 cartas (${d.length})`);
  for (let v = 1; v <= 12; v++) {
    const n = d.filter(c => c.k === 'n' && c.v === v).length;
    if (n !== v) { chk(false, `Del ${v} debe haber ${v} copias (hay ${n})`); break; }
    if (v === 12) chk(true, 'De cada numero hay tantas copias como su valor');
  }
  chk(d.filter(c => c.k === 'n' && c.v === 0).length === 1, 'Solo hay un cero');
  chk(d.filter(c => c.k === 'a' && c.a === 'freeze').length === 3, 'Tres cartas de Congelar');
  chk(d.filter(c => c.k === 'a' && c.a === 'flip3').length === 3, 'Tres de Saca Tres');
  chk(d.filter(c => c.k === 'a' && c.a === 'second').length === 3, 'Tres de Vida Extra');
  chk(d.filter(c => c.k === 'x2').length === 1, 'Una carta x2');
}

console.log('\n== Puntuacion ==');
{
  const eng = new Flip7Engine('flip7', () => {});
  eng.addPlayer('a', 'Ana');
  const p = eng.getPlayer('a');
  p.status = 'active';
  p.numbers = [5, 7, 3];
  chk(eng.scoreOf(p) === 15, 'Suma simple de numeros (5+7+3=15)');
  p.mods = [4];
  chk(eng.scoreOf(p) === 19, 'Los modificadores se suman (15+4=19)');
  p.doubled = true;
  chk(eng.scoreOf(p) === 34, 'El x2 solo dobla los numeros: 15*2+4=34');
  p.flip7 = true;
  chk(eng.scoreOf(p) === 49, 'Flip 7 anade 15: 34+15=49');
  p.status = 'busted';
  chk(eng.scoreOf(p) === 0, 'Pasarse puntua cero');
}

console.log('\n== Pasarse por numero repetido ==');
{
  // La primera carta va a quien abre turno; la segunda al otro.
  const eng = rigged([N(5), N(9), N(5)]);
  eng.startHand();
  const a = cur(eng);
  chk(a.numbers.length === 1 && a.numbers[0] === 5, 'Reparto inicial de una carta a cada uno');
  chk(other(eng, a).numbers[0] === 9, 'El reparto va en orden');
  eng.act(a.id, 'hit');
  chk(a.status === 'busted', 'Repetir un numero elimina de la ronda');
  chk(eng.scoreOf(a) === 0, 'Quien se pasa no puntua');
}

console.log('\n== Vida Extra ==');
{
  // Ana recibe 5, Ben 9, Ana saca Vida Extra, luego otro 5
  const eng = rigged([N(5), N(9), A('second'), N(5)]);
  eng.startHand();
  const a = cur(eng), b = other(eng, a);
  eng.act(a.id, 'hit');
  chk(a.second === true, 'Guarda la Vida Extra');
  eng.act(b.id, 'stay');
  eng.act(a.id, 'hit');
  chk(a.status === 'active', 'La Vida Extra evita pasarse con un repetido');
  chk(a.second === false, 'La Vida Extra se gasta');
  chk(a.numbers.length === 1, 'La carta repetida no se queda en la mano');
}

console.log('\n== Flip 7 ==');
{
  // Ana saca 7 numeros distintos. Ben se planta cada vez.
  const eng = rigged([N(1), N(0), N(2), N(3), N(4), N(5), N(6), N(7)]);
  eng.startHand();
  const a = cur(eng);
  // Se conduce por turnos: el rival se planta en cuanto le toca
  let guard = 0;
  while (eng.handActive && a.numbers.length < 7 && guard++ < 40) {
    const t = cur(eng);
    if (!t) break;
    if (t.id === a.id) eng.act(a.id, 'hit'); else eng.act(t.id, 'stay');
  }
  chk(a.numbers.length === 7, `Reune 7 numeros distintos (${a.numbers.join(',')})`);
  chk(new Set(a.numbers).size === 7, 'Todos distintos');
  chk(a.flip7 === true, 'Se marca Flip 7');
  chk(!eng.handActive, 'La ronda termina al instante');
  const suma = a.numbers.reduce((s, v) => s + v, 0);
  chk(a.total === suma + 15, `Puntua la mano (${suma}) mas 15 = ${a.total}`);
}

console.log('\n== Congelar ==');
{
  // Ana 5, Ben 9; Ana saca Congelar y la usa sobre Ben
  const eng = rigged([N(5), N(9), A('freeze')]);
  eng.startHand();
  const a = cur(eng), b = other(eng, a);
  eng.act(a.id, 'hit');
  chk(eng.stage === 'target', 'Congelar pide objetivo');
  const you = eng.youState(a.id);
  chk(you.mustTarget === true && you.targets.length === 2, 'Se ofrecen los jugadores activos');
  eng.act(a.id, 'target', b.id);
  chk(b.status === 'frozen', 'El objetivo queda congelado');
  chk(eng.scoreOf(b) === 9, 'Congelado conserva sus puntos');
  chk(eng.stage === 'playing', 'La ronda continua');
}

console.log('\n== Saca Tres ==');
{
  // Ana 5, Ben 9; Ana saca "Saca Tres" y se la aplica a si misma: 1, 2, 3
  const eng = rigged([N(5), N(9), A('flip3'), N(1), N(2), N(3)]);
  eng.startHand();
  const a = cur(eng);
  eng.act(a.id, 'hit');
  eng.act(a.id, 'target', a.id);
  chk(a.numbers.length === 4, `Saca tres cartas seguidas (tiene ${a.numbers.join(',')})`);
  chk(eng.pending === null, 'No quedan cartas pendientes');
}
{
  // Saca Tres que termina en pasarse: se detiene
  const eng = rigged([N(5), N(9), A('flip3'), N(1), N(5), N(3)]);
  eng.startHand();
  const a = cur(eng);
  eng.act(a.id, 'hit');
  eng.act(a.id, 'target', a.id);
  chk(a.status === 'busted', 'Saca Tres se corta si el jugador se pasa');
  chk(eng.pending === null, 'Se limpian las cartas pendientes');
}

console.log('\n== Ceder una Vida Extra de mas ==');
{
  // Hacen falta otros jugadores activos para poder cederla, asi que van tres
  const eng = rigged([N(5), N(9), N(3), A('second'), N(1), N(2), A('second')],
                     ['Ana', 'Ben', 'Cid']);
  eng.startHand();
  const a = cur(eng);
  eng.act(a.id, 'hit');                       // guarda la primera
  chk(a.second === true, 'Guarda la primera Vida Extra');
  eng.act(cur(eng).id, 'hit');                // los otros dos siguen activos
  eng.act(cur(eng).id, 'hit');
  chk(cur(eng).id === a.id, 'Vuelve el turno al primero');
  eng.act(a.id, 'hit');                       // saca la segunda
  chk(eng.stage === 'target', 'La segunda Vida Extra pide a quien cederla');
  const you = eng.youState(a.id);
  chk(you.targets.every(t => !t.self), 'No puedes quedartela tu mismo');
  const r = eng.act(a.id, 'target', a.id);
  chk(!r.ok, 'Se rechaza cederla a uno mismo');
}

console.log('\n== Fin de partida a 200 puntos ==');
{
  const eng = new Flip7Engine('flip7', () => {});
  eng.turnMs = 1e9;
  eng.addPlayer('a', 'Ana'); eng.addPlayer('b', 'Ben');
  eng.getPlayer('a').total = 190;
  eng.startHand();
  const a = eng.getPlayer('a');
  a.numbers = [12, 11];           // 23 puntos
  const orden = eng.turnIndex === 0 ? ['a', 'b'] : ['b', 'a'];
  eng.act(orden[0], 'stay');
  eng.act(orden[1], 'stay');
  chk(a.total >= 200, `Supera los 200 (${a.total})`);
  chk(eng.winnerId === 'a', 'Se declara ganador');
  chk(eng.stage === 'gameOver', 'La partida termina');
}

console.log('\n== Partidas aleatorias ==');
{
  let bad = null;
  for (let it = 0; it < 500 && !bad; it++) {
    const n = 2 + (it % 4);
    const eng = new Flip7Engine('flip7', () => {});
    eng.turnMs = 1e9;
    for (let i = 0; i < n; i++) eng.addPlayer('p' + i, 'J' + i);
    let rounds = 0, guard = 0;
    while (!eng.winnerId && rounds < 40) {
      if (!eng.canStartHand()) { bad = 'no se puede empezar la ronda'; break; }
      eng.startHand(); rounds++;
      while (eng.handActive) {
        if (++guard > 5000) { bad = 'bucle infinito'; break; }
        if (eng.awaitTarget) {
          const by = eng.getPlayer(eng.awaitTarget.byId);
          const you = eng.youState(by.id);
          if (!you.targets.length) { bad = 'carta de accion sin objetivos posibles'; break; }
          const t = you.targets[Math.floor(Math.random() * you.targets.length)];
          const r = eng.act(by.id, 'target', t.id);
          if (!r.ok) { bad = 'objetivo rechazado: ' + r.error; break; }
          continue;
        }
        if (eng.turnIndex < 0) { bad = 'sin turno con ronda activa'; break; }
        const p = eng.players[eng.turnIndex];
        const r = eng.act(p.id, Math.random() < 0.72 ? 'hit' : 'stay');
        if (!r.ok) { bad = 'accion rechazada: ' + r.error; break; }
      }
      if (bad) break;
      for (const p of eng.players) {
        if (p.total < 0) bad = 'puntuacion negativa';
        if (p.numbers.length > 7) bad = 'mas de 7 numeros';
        if (new Set(p.numbers).size !== p.numbers.length) bad = 'numeros repetidos en la mano';
      }
    }
    if (!bad && !eng.winnerId && rounds >= 40) bad = 'no termina en 40 rondas';
  }
  chk(!bad, '500 partidas de 2 a 5 jugadores sin incidencias' + (bad ? ' -> ' + bad : ''));
}

console.log('\n' + '='.repeat(50));
console.log(`${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
