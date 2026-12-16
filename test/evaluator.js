'use strict';
/* Pruebas del evaluador de manos y del mazo. */
const C = require('../server/cards');
const P = s => s.split(' ').map(C.strToCard);
let pass = 0, fail = 0;
function eq(actual, expected, msg) {
  if (actual === expected) { pass++; console.log('  ok: ' + msg); }
  else { fail++; console.log(`  FALLO: ${msg}  (esperado "${expected}", obtenido "${actual}")`); }
}
function cmpTest(a, b, expected, msg) {
  const r = C.compareHands(C.evaluateBest(P(a)), C.evaluateBest(P(b)));
  const got = r > 0 ? 'a' : (r < 0 ? 'b' : '=');
  eq(got, expected, msg);
}

console.log('\n== Categorias de mano ==');
const cases = [
  ['As Ks Qs Js Ts', 'Escalera real'],
  ['9h 8h 7h 6h 5h', 'Escalera de color al 9'],
  ['5s 4s 3s 2s As', 'Escalera de color al 5'],
  ['7c 7d 7h 7s 2c', 'Poker de sietes'],
  ['Kc Kd Kh 4s 4c', 'Full de reyes con cuatros'],
  ['Ac Jc 9c 6c 3c', 'Color al A'],
  ['Th 9c 8d 7s 6h', 'Escalera al 10'],
  ['Ah 2c 3d 4s 5h', 'Escalera al 5'],
  ['Qc Qd Qh 7s 2c', 'Trio de reinas'],
  ['Jc Jd 8h 8s 3c', 'Doble pareja de jotas y ochos'],
  ['5c 5d Kh 9s 2c', 'Pareja de cincos'],
  ['Ac Jd 9h 6s 3c', 'Carta alta A']
];
for (const [hand, name] of cases) eq(C.describeHand(C.evaluate5(P(hand))), name, hand + ' -> ' + name);

console.log('\n== Mejor mano entre 7 cartas (Hold\'em) ==');
eq(C.describeHand(C.evaluateBest(P('As Ks  2h 3h 4h 5h 9c'))), 'Escalera al 5', 'Rueda usando la mesa');
eq(C.describeHand(C.evaluateBest(P('Ah Kh  Qh Jh Th 2c 3d'))), 'Escalera real', 'Escalera real con 7 cartas');
eq(C.describeHand(C.evaluateBest(P('2c 7d  As Ks Qs Js Ts'))), 'Escalera real', 'La mesa es la mejor mano');
eq(C.describeHand(C.evaluateBest(P('6d 6s  6c Kh Kd 2c 3s'))), 'Full de seises con reyes', 'Full con trio propio');
eq(C.describeHand(C.evaluateBest(P('Ac 2d  3c 4c 5c 9c Kd'))), 'Color al A', 'Color gana a escalera');

console.log('\n== Comparaciones y desempates ==');
cmpTest('As Ac  Kd 7h 2s 9c 4d', 'Ks Kc  Kd 7h 2s 9c 4d', 'b', 'Trio de reyes gana a pareja de ases');
cmpTest('Ad Kd  Qd 2h 7s 9c 4d', 'Ah Kh  Qd 2h 7s 9c 4h', '=', 'Mismo color en la mesa: empate');
cmpTest('9s 7c  Jh Jd 9c 6h 6c', '9h 5d  Jh Jd 9c 6h 6c', 'a', 'Doble pareja: decide el kicker (7 > 5)');
cmpTest('Ac Kc  Ah Kh 2d 5s 9c', 'Ad Kd  Ah Kh 2d 5s 9c', '=', 'Manos equivalentes: empate exacto');
cmpTest('2c 2d  2h 9s 9c Kd 4s', 'Ah Ac  2h 9s 9c Kd 4s', 'a', 'Full gana a doble pareja de ases');
cmpTest('6c 5c  4c 3c 2c Ah Kd', 'Ac Ad  4c 3c 2c Ah Kd', 'a', 'Escalera de color gana a trio de ases');
cmpTest('Ts 9s  8s 7s 6s 2h 3d', 'Ah Ad  8s 7s 6s 2h 3d', 'a', 'Escalera de color gana a pareja');
cmpTest('Kh Qh  Jh Th 9h 2c 3d', 'As Ks  Jh Th 9h 2c 3d', 'a', 'Escalera de color al K gana a escalera al A');

console.log('\n== Mazo ==');
const deck = C.buildDeck();
eq(deck.length, 52, 'El mazo tiene 52 cartas');
eq(new Set(deck.map(C.cardToStr)).size, 52, 'Las 52 cartas son distintas');
eq(deck.filter(c => c.s === 's').length, 13, '13 picas');
eq(deck.filter(c => c.r === 14).length, 4, '4 ases');

let same = 0;
const ref = C.buildDeck().map(C.cardToStr).join('');
for (let i = 0; i < 200; i++) {
  const d = C.freshShuffledDeck();
  if (d.length !== 52 || new Set(d.map(C.cardToStr)).size !== 52) { fail++; console.log('  FALLO: barajado invalido'); break; }
  if (d.map(C.cardToStr).join('') === ref) same++;
}
eq(same, 0, '200 barajados: ninguno queda en el orden original');

// Distribucion: cada carta deberia aparecer en la primera posicion de forma repartida
const firstCount = new Map();
for (let i = 0; i < 20000; i++) {
  const c = C.cardToStr(C.freshShuffledDeck()[0]);
  firstCount.set(c, (firstCount.get(c) || 0) + 1);
}
const counts = [...firstCount.values()];
const expected = 20000 / 52;
const maxDev = Math.max(...counts.map(v => Math.abs(v - expected))) / expected;
eq(firstCount.size, 52, 'Las 52 cartas pueden salir en primera posicion');
eq(maxDev < 0.45, true, `Reparto uniforme del barajado (desviacion max ${(maxDev * 100).toFixed(1)}%)`);

console.log('\n' + '='.repeat(50));
console.log(`${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
