'use strict';
/**
 * cards.js — Mazo realista de 52 cartas y evaluador de manos de poker.
 *
 * Representacion de carta: { r: 2..14, s: 's'|'h'|'d'|'c' }
 *   r: 2..10 numericas, 11=J, 12=Q, 13=K, 14=A
 *   s: s=picas, h=corazones, d=diamantes, c=treboles
 * Formato corto para red: "As", "Td", "2c"  (rank + suit)
 */

const crypto = require('crypto');

const SUITS = ['s', 'h', 'd', 'c'];
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const RANK_CHAR = { 2:'2',3:'3',4:'4',5:'5',6:'6',7:'7',8:'8',9:'9',10:'T',11:'J',12:'Q',13:'K',14:'A' };
const CHAR_RANK = Object.fromEntries(Object.entries(RANK_CHAR).map(([k, v]) => [v, Number(k)]));

const HAND_NAMES = [
  'Carta alta',        // 0
  'Pareja',            // 1
  'Doble pareja',      // 2
  'Trio',              // 3
  'Escalera',          // 4
  'Color',             // 5
  'Full',              // 6
  'Poker',             // 7
  'Escalera de color', // 8
  'Escalera real'      // 9 (caso especial de 8 con As alto)
];

function cardToStr(c) { return RANK_CHAR[c.r] + c.s; }
function strToCard(s) { return { r: CHAR_RANK[s[0]], s: s[1] }; }

/** Baraja completa y ordenada de 52 cartas unicas. */
function buildDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push({ r, s });
  return deck;
}

/** Entero aleatorio criptograficamente seguro en [0, max). */
function secureRandomInt(max) {
  if (max <= 0) throw new Error('max debe ser > 0');
  if (max === 1) return 0;
  // Rechazo de modulo para evitar sesgo
  const range = 0x100000000; // 2^32
  const limit = range - (range % max);
  let x;
  do {
    x = crypto.randomBytes(4).readUInt32BE(0);
  } while (x >= limit);
  return x % max;
}

/** Fisher-Yates in-place con aleatoriedad criptografica. */
function shuffle(deck) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const t = deck[i]; deck[i] = deck[j]; deck[j] = t;
  }
  return deck;
}

/** Crea un mazo nuevo ya barajado (52 cartas, sin repetidos). */
function freshShuffledDeck() { return shuffle(buildDeck()); }

// ---------------------------------------------------------------------------
// Evaluador
// ---------------------------------------------------------------------------

/**
 * Evalua exactamente 5 cartas.
 * Devuelve { cat, tie, name, cards } donde:
 *   cat: 0..9 (categoria, mayor es mejor)
 *   tie: array de desempate ordenado de mas a menos significativo
 */
function evaluate5(cards) {
  if (cards.length !== 5) throw new Error('evaluate5 requiere exactamente 5 cartas');

  const ranks = cards.map(c => c.r).sort((a, b) => b - a);
  const suits = cards.map(c => c.s);

  const isFlush = suits.every(s => s === suits[0]);

  // Cuenta de repeticiones por valor
  const counts = new Map();
  for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
  // Orden: primero por frecuencia desc, luego por valor desc
  const groups = [...counts.entries()].sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));
  const shape = groups.map(g => g[1]).join('');     // "41", "32", "311", "221", "2111", "11111"
  const byFreq = groups.map(g => g[0]);

  // Escalera (incluye la rueda A-2-3-4-5 donde el As vale 1)
  const uniq = [...new Set(ranks)];
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (uniq[0] - uniq[4] === 4) straightHigh = uniq[0];
    else if (uniq[0] === 14 && uniq[1] === 5 && uniq[4] === 2) straightHigh = 5; // rueda
  }

  if (isFlush && straightHigh) {
    const cat = straightHigh === 14 ? 9 : 8;
    return mk(cat, [straightHigh], cards);
  }
  if (shape === '41') return mk(7, [byFreq[0], byFreq[1]], cards);
  if (shape === '32') return mk(6, [byFreq[0], byFreq[1]], cards);
  if (isFlush) return mk(5, ranks, cards);
  if (straightHigh) return mk(4, [straightHigh], cards);
  if (shape === '311') return mk(3, [byFreq[0], byFreq[1], byFreq[2]], cards);
  if (shape === '221') return mk(2, [byFreq[0], byFreq[1], byFreq[2]], cards);
  if (shape === '2111') return mk(1, [byFreq[0], byFreq[1], byFreq[2], byFreq[3]], cards);
  return mk(0, ranks, cards);
}

function mk(cat, tie, cards) {
  return { cat, tie, name: HAND_NAMES[cat], cards: cards.slice() };
}

/** Compara dos resultados de evaluate. >0 si a gana, <0 si b gana, 0 empate. */
function compareHands(a, b) {
  if (a.cat !== b.cat) return a.cat - b.cat;
  const n = Math.max(a.tie.length, b.tie.length);
  for (let i = 0; i < n; i++) {
    const x = a.tie[i] || 0, y = b.tie[i] || 0;
    if (x !== y) return x - y;
  }
  return 0;
}

const COMBO_CACHE = new Map();
/** Indices de todas las combinaciones de k elementos entre n. */
function combinations(n, k) {
  const key = n + ':' + k;
  if (COMBO_CACHE.has(key)) return COMBO_CACHE.get(key);
  const out = [];
  const idx = [];
  (function rec(start) {
    if (idx.length === k) { out.push(idx.slice()); return; }
    for (let i = start; i < n; i++) { idx.push(i); rec(i + 1); idx.pop(); }
  })(0);
  COMBO_CACHE.set(key, out);
  return out;
}

/**
 * Mejor mano de 5 cartas a partir de 5, 6 o 7 cartas.
 * Devuelve { cat, tie, name, cards } con las 5 cartas elegidas.
 */
function evaluateBest(cards) {
  if (cards.length < 5) throw new Error('Se necesitan al menos 5 cartas');
  if (cards.length === 5) return evaluate5(cards);
  let best = null;
  for (const combo of combinations(cards.length, 5)) {
    const hand = evaluate5(combo.map(i => cards[i]));
    if (!best || compareHands(hand, best) > 0) best = hand;
  }
  return best;
}

/** Descripcion humana detallada de una mano evaluada (en espanol). */
function describeHand(ev) {
  const N = { 2:'doses',3:'treses',4:'cuatros',5:'cincos',6:'seises',7:'sietes',8:'ochos',9:'nueves',
              10:'dieces',11:'jotas',12:'reinas',13:'reyes',14:'ases' };
  const S = { 2:'2',3:'3',4:'4',5:'5',6:'6',7:'7',8:'8',9:'9',10:'10',11:'J',12:'Q',13:'K',14:'A' };
  const t = ev.tie;
  switch (ev.cat) {
    case 9: return 'Escalera real';
    case 8: return `Escalera de color al ${S[t[0]]}`;
    case 7: return `Poker de ${N[t[0]]}`;
    case 6: return `Full de ${N[t[0]]} con ${N[t[1]]}`;
    case 5: return `Color al ${S[t[0]]}`;
    case 4: return `Escalera al ${S[t[0]]}`;
    case 3: return `Trio de ${N[t[0]]}`;
    case 2: return `Doble pareja de ${N[t[0]]} y ${N[t[1]]}`;
    case 1: return `Pareja de ${N[t[0]]}`;
    default: return `Carta alta ${S[t[0]]}`;
  }
}

module.exports = {
  SUITS, RANKS, HAND_NAMES,
  buildDeck, shuffle, freshShuffledDeck, secureRandomInt,
  cardToStr, strToCard,
  evaluate5, evaluateBest, compareHands, describeHand
};
