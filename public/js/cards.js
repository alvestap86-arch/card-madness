/* ===========================================================================
   cards.js — Dibujo de cartas en el cliente (sin imagenes externas).
   =========================================================================== */
(function (global) {
  'use strict';

  var SUIT_SYMBOL = { s: '♠', h: '♥', d: '♦', c: '♣' };
  var SUIT_RED = { h: 1, d: 1 };
  var RANK_LABEL = { T: '10' };

  // Posiciones de los indices en % del ancho/alto de la carta.
  // Columnas: izquierda 32, centro 50, derecha 68.
  // Filas: 18 / 31 / 50 / 69 / 82 (los de la mitad inferior se giran 180).
  var PIPS = {
    'A': [[50, 50, 'big']],
    '2': [[50, 18], [50, 82]],
    '3': [[50, 18], [50, 50], [50, 82]],
    '4': [[32, 18], [68, 18], [32, 82], [68, 82]],
    '5': [[32, 18], [68, 18], [50, 50], [32, 82], [68, 82]],
    '6': [[32, 18], [68, 18], [32, 50], [68, 50], [32, 82], [68, 82]],
    '7': [[32, 18], [68, 18], [50, 34], [32, 50], [68, 50], [32, 82], [68, 82]],
    '8': [[32, 18], [68, 18], [50, 34], [32, 50], [68, 50], [50, 66], [32, 82], [68, 82]],
    '9': [[32, 18], [68, 18], [32, 39], [68, 39], [50, 50], [32, 61], [68, 61], [32, 82], [68, 82]],
    'T': [[32, 18], [68, 18], [32, 39], [68, 39], [50, 28.5], [32, 61], [68, 61], [50, 71.5], [32, 82], [68, 82]]
  };

  /* --- Figuras (J/Q/K) dibujadas con rectangulos, estetica pixel -------- */
  function faceSVG(rank, isRed) {
    var ink   = '#15171d';
    var skin  = '#f7d9b4';
    var shade = '#dcb189';
    var main  = isRed ? '#cf2b31' : '#23489c';   // color del manto
    var alt   = isRed ? '#2f63b9' : '#cf2b31';   // color secundario
    var gold  = '#e8ab33';
    var paper = '#fdfaf0';
    var hair  = rank === 'K' ? '#8a8f99' : (rank === 'Q' ? '#a9631f' : '#6b4a2a');

    function r(x, y, w, h, f) {
      return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + f + '"/>';
    }

    var g = '';

    if (rank === 'K') {
      // Corona alta de tres puntas + barba
      g += r(11, 3, 3, 3, gold) + r(18, 2, 4, 4, gold) + r(26, 3, 3, 3, gold);
      g += r(11, 6, 18, 3, gold);
      g += r(12, 7, 2, 2, alt) + r(19, 7, 2, 2, alt) + r(26, 7, 2, 2, alt);
      g += r(10, 9, 20, 1, ink);
      g += r(10, 10, 2, 8, hair) + r(28, 10, 2, 8, hair);
      g += r(12, 10, 16, 8, skin);
      g += r(15, 13, 2, 2, ink) + r(23, 13, 2, 2, ink);
      g += r(19, 14, 2, 3, shade);
      g += r(12, 18, 16, 4, hair);
      g += r(17, 18, 6, 2, alt);
      g += r(15, 22, 10, 1, hair);
      g += r(7, 23, 26, 5, main) + r(7, 23, 26, 1, ink);
      g += r(18, 23, 4, 5, paper);
      g += r(13, 24, 2, 4, gold) + r(25, 24, 2, 4, gold);

    } else if (rank === 'Q') {
      // Diadema redondeada + melena larga
      g += r(14, 3, 2, 2, gold) + r(19, 2, 2, 2, gold) + r(24, 3, 2, 2, gold);
      g += r(12, 5, 16, 3, gold);
      g += r(15, 6, 2, 2, alt) + r(23, 6, 2, 2, alt);
      g += r(11, 8, 18, 1, ink);
      g += r(11, 9, 18, 1, hair);
      g += r(9, 9, 3, 12, hair) + r(28, 9, 3, 12, hair);
      g += r(12, 10, 16, 8, skin);
      g += r(15, 13, 2, 2, ink) + r(23, 13, 2, 2, ink);
      g += r(19, 14, 2, 3, shade);
      g += r(17, 17, 6, 1, alt);
      g += r(17, 18, 6, 3, skin);
      g += r(7, 21, 26, 7, main) + r(7, 21, 26, 1, ink);
      g += r(16, 21, 8, 3, paper);
      g += r(18, 24, 4, 4, gold);
      g += r(10, 23, 2, 5, alt) + r(28, 23, 2, 5, alt);

    } else {
      // Sota: gorro ladeado con pluma
      g += r(27, 1, 3, 6, alt) + r(29, 2, 2, 4, gold);
      g += r(10, 4, 19, 4, main) + r(10, 4, 19, 1, ink);
      g += r(12, 5, 3, 2, gold);
      g += r(10, 8, 20, 1, ink);
      g += r(10, 9, 2, 9, hair) + r(28, 9, 2, 9, hair);
      g += r(12, 10, 16, 8, skin);
      g += r(15, 13, 2, 2, ink) + r(23, 13, 2, 2, ink);
      g += r(19, 14, 2, 3, shade);
      g += r(17, 17, 6, 1, alt);
      g += r(17, 18, 6, 3, skin);
      g += r(8, 21, 24, 7, main) + r(8, 21, 24, 1, ink);
      g += r(19, 21, 2, 7, paper);
      g += r(14, 23, 2, 5, gold) + r(24, 23, 2, 5, gold);
      g += r(10, 24, 2, 2, alt) + r(29, 24, 2, 2, alt);
    }

    return '<svg viewBox="0 0 40 56" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">' +
      '<rect x="0" y="0" width="40" height="56" fill="' + paper + '"/>' +
      '<rect x=".6" y=".6" width="38.8" height="54.8" fill="none" stroke="' + ink + '" stroke-width="1.2" opacity=".8"/>' +
      '<rect x="0" y="27" width="40" height="2" fill="' + ink + '" opacity=".22"/>' +
      '<g>' + g + '</g>' +
      '<g transform="translate(40,56) rotate(180)">' + g + '</g>' +
      '</svg>';
  }

  /**
   * Crea el elemento DOM de una carta.
   * @param {string|null} code  "As", "Td"... o null/'back' para el reverso
   * @param {object} opts { size:'sm'|'md'|'lg'|'', cls:string, deal:boolean }
   */
  function makeCard(code, opts) {
    opts = opts || {};
    var el = document.createElement('div');
    el.className = 'card' + (opts.size ? ' ' + opts.size : '') + (opts.cls ? ' ' + opts.cls : '');
    if (opts.deal) el.classList.add('card-deal');

    if (!code || code === 'back') {
      el.classList.add('back');
      return el;
    }

    var rank = code[0];
    var suit = code[1];
    var red = !!SUIT_RED[suit];
    el.classList.add(red ? 'red' : 'black');
    el.dataset.code = code;

    var label = RANK_LABEL[rank] || rank;
    var sym = SUIT_SYMBOL[suit] || '?';

    var ten = (rank === 'T') ? ' ten' : '';
    var corner = '<span class="r">' + label + '</span><span class="s">' + sym + '</span>';
    var html = '';
    html += '<div class="corner tl' + ten + '">' + corner + '</div>';
    html += '<div class="corner br' + ten + '">' + corner + '</div>';

    if (rank === 'J' || rank === 'Q' || rank === 'K') {
      html += '<div class="face">' + faceSVG(rank, red) + '</div>';
    } else {
      var pips = PIPS[rank] || [];
      html += '<div class="pips">';
      for (var i = 0; i < pips.length; i++) {
        var p = pips[i];
        var cls = 'pip' + (p[2] === 'big' ? ' big' : '') + (p[1] > 55 ? ' flip' : '');
        html += '<span class="' + cls + '" style="left:' + p[0] + '%;top:' + p[1] + '%">' + sym + '</span>';
      }
      html += '</div>';
    }
    el.innerHTML = html;
    return el;
  }

  function cardName(code) {
    if (!code) return '';
    var R = { T: '10', J: 'J', Q: 'Q', K: 'K', A: 'A' };
    var S = { s: '♠', h: '♥', d: '♦', c: '♣' };
    return (R[code[0]] || code[0]) + S[code[1]];
  }

  /** Color estable derivado del nombre, para los avatares. */
  function avatarColor(name) {
    var h = 0;
    for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
    return 'hsl(' + h + ',62%,62%)';
  }

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  global.Cards = { makeCard: makeCard, cardName: cardName, avatarColor: avatarColor, initials: initials };
})(window);
