/* ===========================================================================
   evaluator.js — Evaluador de manos en el cliente.
   Solo informativo (la autoridad es siempre el servidor): sirve para mostrar
   al jugador que mano tiene ahora mismo.
   =========================================================================== */
(function (global) {
  'use strict';
  var CHAR_RANK = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };
  var NAMES = ['Carta alta','Pareja','Doble pareja','Trio','Escalera','Color','Full','Poker','Escalera de color','Escalera real'];

  function parse(code) { return { r: CHAR_RANK[code[0]], s: code[1] }; }

  function evaluate5(cards) {
    var ranks = cards.map(function (c) { return c.r; }).sort(function (a, b) { return b - a; });
    var suits = cards.map(function (c) { return c.s; });
    var isFlush = suits.every(function (s) { return s === suits[0]; });

    var counts = {};
    ranks.forEach(function (r) { counts[r] = (counts[r] || 0) + 1; });
    var groups = Object.keys(counts).map(Number).map(function (r) { return [r, counts[r]]; })
      .sort(function (a, b) { return (b[1] - a[1]) || (b[0] - a[0]); });
    var shape = groups.map(function (g) { return g[1]; }).join('');
    var byFreq = groups.map(function (g) { return g[0]; });

    var uniq = ranks.filter(function (v, i) { return ranks.indexOf(v) === i; });
    var straightHigh = 0;
    if (uniq.length === 5) {
      if (uniq[0] - uniq[4] === 4) straightHigh = uniq[0];
      else if (uniq[0] === 14 && uniq[1] === 5 && uniq[4] === 2) straightHigh = 5;
    }
    if (isFlush && straightHigh) return { cat: straightHigh === 14 ? 9 : 8, tie: [straightHigh], cards: cards };
    if (shape === '41') return { cat: 7, tie: [byFreq[0], byFreq[1]], cards: cards };
    if (shape === '32') return { cat: 6, tie: [byFreq[0], byFreq[1]], cards: cards };
    if (isFlush) return { cat: 5, tie: ranks, cards: cards };
    if (straightHigh) return { cat: 4, tie: [straightHigh], cards: cards };
    if (shape === '311') return { cat: 3, tie: [byFreq[0], byFreq[1], byFreq[2]], cards: cards };
    if (shape === '221') return { cat: 2, tie: [byFreq[0], byFreq[1], byFreq[2]], cards: cards };
    if (shape === '2111') return { cat: 1, tie: [byFreq[0], byFreq[1], byFreq[2], byFreq[3]], cards: cards };
    return { cat: 0, tie: ranks, cards: cards };
  }

  function cmp(a, b) {
    if (a.cat !== b.cat) return a.cat - b.cat;
    var n = Math.max(a.tie.length, b.tie.length);
    for (var i = 0; i < n; i++) {
      var x = a.tie[i] || 0, y = b.tie[i] || 0;
      if (x !== y) return x - y;
    }
    return 0;
  }

  function combos(n, k) {
    var out = [], idx = [];
    (function rec(start) {
      if (idx.length === k) { out.push(idx.slice()); return; }
      for (var i = start; i < n; i++) { idx.push(i); rec(i + 1); idx.pop(); }
    })(0);
    return out;
  }

  /** @param {string[]} codes  ej. ["As","Kd",...]  (minimo 5) */
  function best(codes) {
    if (!codes || codes.length < 5) return null;
    var cards = codes.map(parse);
    if (cards.length === 5) { var e = evaluate5(cards); e.codes = codes.slice(); return e; }
    var bst = null;
    combos(cards.length, 5).forEach(function (c) {
      var h = evaluate5(c.map(function (i) { return cards[i]; }));
      if (!bst || cmp(h, bst) > 0) { bst = h; bst.codes = c.map(function (i) { return codes[i]; }); }
    });
    return bst;
  }

  function describe(ev) {
    if (!ev) return '-';
    var N = {2:'doses',3:'treses',4:'cuatros',5:'cincos',6:'seises',7:'sietes',8:'ochos',9:'nueves',
             10:'dieces',11:'jotas',12:'reinas',13:'reyes',14:'ases'};
    var S = {2:'2',3:'3',4:'4',5:'5',6:'6',7:'7',8:'8',9:'9',10:'10',11:'J',12:'Q',13:'K',14:'A'};
    var t = ev.tie;
    switch (ev.cat) {
      case 9: return 'Escalera real';
      case 8: return 'Escalera de color al ' + S[t[0]];
      case 7: return 'Poker de ' + N[t[0]];
      case 6: return 'Full de ' + N[t[0]] + ' con ' + N[t[1]];
      case 5: return 'Color al ' + S[t[0]];
      case 4: return 'Escalera al ' + S[t[0]];
      case 3: return 'Trio de ' + N[t[0]];
      case 2: return 'Doble pareja ' + N[t[0]] + ' y ' + N[t[1]];
      case 1: return 'Pareja de ' + N[t[0]];
      default: return 'Carta alta ' + S[t[0]];
    }
  }

  global.Evaluator = { best: best, describe: describe, NAMES: NAMES };
})(window);
