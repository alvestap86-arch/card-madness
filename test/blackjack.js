'use strict';
/* Pruebas del motor de blackjack. */
const { BlackjackEngine, handValue } = require('../server/blackjack');
const { strToCard, cardToStr } = require('../server/cards');
const P = s => s.split(' ').map(strToCard);
let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };

console.log('\n== Valor de las manos ==');
const vals = [
  ['As Kd', 21, true, 'As + K = 21 blando'],
  ['As 6d', 17, true, 'As + 6 = 17 blando'],
  ['As 6d Tc', 17, false, 'As + 6 + 10 = 17 duro'],
  ['As Ad', 12, true, 'As + As = 12'],
  ['As Ad 9c', 21, true, 'As + As + 9 = 21'],
  ['Ks Qd Jc', 30, false, 'K + Q + J = 30 (se pasa)'],
  ['2c 3d 4h 5s', 14, false, 'Suma simple'],
  ['As 2d 3c 4h 5s', 15, false, 'Cinco cartas con as reducido']
];
for (const [h, t, soft, msg] of vals) {
  const v = handValue(P(h));
  chk(v.total === t && v.soft === soft, `${msg} -> ${v.total}${v.soft ? ' blando' : ''}`);
}

/* Las cartas se reparten alternando: jugador, crupier, jugador, crupier.
   Los mazos de abajo estan escritos en ese orden de salida. */

/** Motor con mazo preparado para forzar escenarios. */
function rigged(cards) {
  const eng = new BlackjackEngine('blackjack', () => {});
  eng.turnMs = 1e9; eng.drawMs = 1e9;
  const real = eng.startHand.bind(eng);
  eng.startHand = function () {
    const r = real();
    // El mazo se consume con pop(): se invierte para repartir en orden
    eng.deck = P(cards).reverse();
    return r;
  };
  return eng;
}

console.log('\n== Pagos ==');
{
  // Jugador A+K (blackjack). Crupier 9+7 = 16, pide y saca 5 -> 21
  const eng = rigged('As 9h Ks 7d 5c');
  eng.addPlayer('a', 'Ana');
  eng.startHand();
  eng.placeBet('a', 100);
  const p = eng.getPlayer('a');
  chk(p.hands[0].result === 'blackjack', 'Blackjack natural reconocido');
  chk(p.chips === 1000 - 100 + 250, `Blackjack paga 3:2 (fichas ${p.chips}, esperado 1150)`);
}
{
  // Jugador 20, crupier 20 -> empate
  const eng = rigged('Ks Kh Qs Qd');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 100);
  eng.act('a', 'stand');
  const p = eng.getPlayer('a');
  chk(p.hands[0].result === 'push', 'Empate detectado');
  chk(p.chips === 1000, `El empate devuelve la apuesta (${p.chips})`);
}
{
  // Jugador 20, crupier 19 -> gana 1:1
  const eng = rigged('Ks Kh Qs 9d');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 100);
  eng.act('a', 'stand');
  const p = eng.getPlayer('a');
  chk(p.hands[0].result === 'win' && p.chips === 1100, `Ganar paga 1:1 (${p.chips})`);
}
{
  // Jugador se pasa
  const eng = rigged('Ks Kh Qs 9d 5s');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 100);
  eng.act('a', 'hit');
  const p = eng.getPlayer('a');
  chk(p.hands[0].busted && p.chips === 900, `Pasarse pierde la apuesta (${p.chips})`);
}

console.log('\n== El crupier pide hasta 17 ==');
{
  const eng = rigged('Ks 2h Qs 3d 4c 5s 6h');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 10);
  eng.act('a', 'stand');
  const dv = handValue(eng.dealer.cards).total;
  chk(dv >= 17, `El crupier llega al menos a 17 (${dv})`);
  chk(eng.dealer.cards.length > 2, 'El crupier ha pedido cartas');
}
{
  // 17 blando: A 6 -> el crupier se planta
  const eng = rigged('Ks Ah Qs 6d 9c');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 10);
  eng.act('a', 'stand');
  chk(eng.dealer.cards.length === 2, 'El crupier se planta en 17 blando');
}

console.log('\n== Doblar ==');
{
  const eng = rigged('6s Kh 5s 8d Tc');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 100);
  const r = eng.act('a', 'double');
  const p = eng.getPlayer('a');
  chk(r.ok, 'Se permite doblar con dos cartas');
  chk(p.hands[0].bet === 200, 'La apuesta se duplica');
  chk(p.hands[0].cards.length === 3 && p.hands[0].done, 'Recibe una sola carta y cierra la mano');
  chk(p.chips === 1000 - 200 + 400, `21 contra 18: cobra 400 (${p.chips})`);
}
{
  const eng = rigged('6s Kh 5s 8d 2c Tc');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 100);
  eng.act('a', 'hit');
  const r = eng.act('a', 'double');
  chk(!r.ok, 'No se puede doblar con tres cartas');
}

console.log('\n== Separar ==');
{
  // 8 8 contra 9. Reparto: a=8s, dealer=9h, a=8d, dealer=5c, luego split -> 2c, 3d
  const eng = rigged('8s 9h 8d 5c 2c 3d Ks Qs');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 100);
  const p = eng.getPlayer('a');
  chk(p.hands[0].cards.map(cardToStr).join(' ') === '8s 8d', 'Pareja de ochos repartida');
  const r = eng.act('a', 'split');
  chk(r.ok, 'Se permite separar una pareja');
  chk(p.hands.length === 2, 'Pasa a tener dos manos');
  chk(p.hands[0].cards.length === 2 && p.hands[1].cards.length === 2, 'Cada mano recibe una carta nueva');
  chk(p.chips === 800, `Se retira una segunda apuesta (${p.chips})`);
  const r2 = eng.act('a', 'split');
  chk(!r2.ok, 'No se puede separar dos veces');
}
{
  // Ases separados: una sola carta por mano
  const eng = rigged('As 9h Ad 5c 2c 3d Ks');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 100);
  eng.act('a', 'split');
  const p = eng.getPlayer('a');
  chk(p.hands[0].done && p.hands[1].done, 'Ases separados: ambas manos se cierran solas');
}
{
  // No se puede separar cartas distintas
  const eng = rigged('8s 9h 5d 5c');
  eng.addPlayer('a', 'Ana'); eng.startHand(); eng.placeBet('a', 100);
  const r = eng.act('a', 'split');
  chk(!r.ok, 'No se puede separar con cartas de distinto valor');
}

console.log('\n== Rondas aleatorias con varios jugadores ==');
{
  let bad = null;
  for (let it = 0; it < 400 && !bad; it++) {
    const n = 1 + (it % 5);
    const eng = new BlackjackEngine('blackjack', () => {});
    eng.turnMs = 1e9; eng.drawMs = 1e9;
    for (let i = 0; i < n; i++) eng.addPlayer('p' + i, 'J' + i);
    for (let round = 0; round < 6 && !bad; round++) {
      for (const p of eng.players) if (p.awaitingRebuy) { p.chips = 1000; p.awaitingRebuy = false; }
      if (!eng.canStartHand()) break;
      eng.startHand();
      for (const p of eng.players) {
        if (!p.inRound) continue;
        if (Math.random() < 0.15) eng.skipRound(p.id);
        else eng.placeBet(p.id, 10 + Math.floor(Math.random() * 100));
      }
      let guard = 0;
      while (eng.handActive && guard++ < 400) {
        if (eng.turnIndex < 0) break;
        const p = eng.players[eng.turnIndex];
        const you = eng.youState(p.id);
        const opts = [];
        if (you.can.hit) opts.push('hit');
        if (you.can.stand) opts.push('stand', 'stand');
        if (you.can.double) opts.push('double');
        if (you.can.split) opts.push('split');
        if (!opts.length) { bad = 'sin acciones disponibles'; break; }
        const r = eng.act(p.id, opts[Math.floor(Math.random() * opts.length)]);
        if (!r.ok) { const r2 = eng.act(p.id, 'stand'); if (!r2.ok) { bad = 'accion bloqueada: ' + r.error; break; } }
      }
      if (guard >= 400) { bad = 'bucle infinito'; break; }
      if (eng.handActive) { bad = 'la ronda no termina'; break; }
      // Ninguna ficha negativa y los pagos cuadran con el resultado
      for (const p of eng.players) {
        if (p.chips < 0) { bad = 'fichas negativas'; break; }
        for (const h of p.hands) {
          if (h.result === 'bust' && h.payout !== 0) bad = 'una mano pasada ha cobrado';
          if (h.result === 'push' && h.payout !== h.bet) bad = 'empate mal pagado';
          if (h.result === 'win' && h.payout !== h.bet * 2) bad = 'victoria mal pagada';
          if (h.result === 'blackjack' && h.payout !== h.bet + Math.floor(h.bet * 1.5)) bad = 'blackjack mal pagado';
        }
      }
      // Sin cartas repetidas sobre la mesa
      const onTable = [];
      for (const p of eng.players) for (const h of p.hands) onTable.push(...h.cards.map(cardToStr));
      onTable.push(...eng.dealer.cards.map(cardToStr));
      if (new Set(onTable).size !== onTable.length) bad = 'cartas repetidas en la mesa';
    }
  }
  chk(!bad, '400 partidas de 1 a 5 jugadores sin incidencias' + (bad ? ' -> ' + bad : ''));
}

console.log('\n== Abandono y tiempo agotado ==');
{
  const eng = new BlackjackEngine('blackjack', () => {});
  eng.turnMs = 1e9; eng.drawMs = 1e9;
  eng.addPlayer('a', 'Ana'); eng.addPlayer('b', 'Ben');
  eng.startHand();
  eng.placeBet('a', 50);
  eng.handleTimeout();
  chk(eng.stage !== 'betting', 'El tiempo de apuestas cierra la fase');
  chk(eng.getPlayer('b').inRound === false, 'Quien no apuesta a tiempo se salta la ronda');
  let g = 0;
  while (eng.handActive && g++ < 200) {
    if (eng.turnIndex < 0) break;
    eng.act(eng.players[eng.turnIndex].id, 'stand');
  }
  chk(!eng.handActive, 'La ronda se completa');
}

console.log('\n' + '='.repeat(50));
console.log(`${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
