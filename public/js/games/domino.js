/* ===========================================================================
   domino.js (cliente) — Interfaz de Domino.
   =========================================================================== */
(function (global) {
  'use strict';

  var sel = -1;   // indice de la ficha elegida

  // Posiciones de los puntos dentro de media ficha, en porcentaje
  var PIPS = {
    0: [],
    1: [[50, 50]],
    2: [[28, 28], [72, 72]],
    3: [[28, 28], [50, 50], [72, 72]],
    4: [[28, 28], [72, 28], [28, 72], [72, 72]],
    5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
    6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]]
  };

  function half(n, H) {
    var d = H.el('div', 'half');
    (PIPS[n] || []).forEach(function (p) {
      var s = H.el('span', 'pip');
      s.style.left = p[0] + '%';
      s.style.top = p[1] + '%';
      d.appendChild(s);
    });
    return d;
  }

  /** Dibuja una ficha. Los dobles se ponen de pie, como en la mesa real. */
  function tile(a, b, H, vertical) {
    var v = vertical !== undefined ? vertical : (a === b);
    var d = H.el('div', 'dom-tile' + (v ? ' v' : ''));
    d.appendChild(half(a, H));
    d.appendChild(half(b, H));
    return d;
  }

  var UI = {
    area: 'area-domino',
    label: 'DOMINO',
    name: 'Domino',
    desc: 'El domino de siempre con las 28 fichas del doble seis. Encadena por los extremos, ' +
          'roba del pozo si no puedes y quedate sin fichas antes que nadie. Gana quien llegue a 100 puntos.',

    sidebar: function (g, you, H) {
      var $ = H.$;
      $('sb-mode').textContent = 'DOMINO';
      $('pot-label').textContent = 'EXTREMOS';
      $('pot-value').textContent = g.board.length ? (g.leftEnd + ' / ' + g.rightEnd) : '-';
      H.setNum('sb-pot', g.target);
      $('sb-pot').previousElementSibling.textContent = 'OBJETIVO';
      H.setNum('sb-chips', you.total);
      $('sb-chips').parentElement.querySelector('.cap').textContent = 'TUS PUNTOS';
      $('sb-bet').textContent = you.hand.length;
      $('sb-bet').parentElement.querySelector('.cap').textContent = 'TUS FICHAS';
      $('sb-tocall').textContent = g.boneyard;
      $('sb-tocall').parentElement.querySelector('.cap').textContent = 'POZO';
      $('sb-alive').textContent = g.players.length;
      $('sb-hand-n').textContent = g.handNumber;
      $('sb-hand-n').parentElement.querySelector('.cap').textContent = 'RONDA';
      $('sb-stage').textContent = g.stageLabel.toUpperCase();
      $('sb-blinds').textContent = g.board.length ? g.leftEnd + ' y ' + g.rightEnd : '-';
      $('sb-blinds').previousElementSibling.textContent = 'EXTREMOS';
      $('sb-hand').textContent = you.hand.length + ' fichas';
      $('sb-hand-sub').textContent = you.hand.reduce(function (s, t) { return s + t.a + t.b; }, 0) + ' puntos en mano';
    },

    render: function (g, you, prev, H) {
      var $ = H.$, el = H.el, esc = H.esc;
      if (!prev || !prev.game || prev.game.handNumber !== g.handNumber) sel = -1;
      if (sel >= you.hand.length) sel = -1;

      // --- Rivales ---
      var box = $('dom-players');
      box.innerHTML = '';
      g.players.forEach(function (p) {
        if (p.id === you.id) return;
        var d = el('div', 'dom-p' + (g.turnId === p.id ? ' turn' : ''));
        var top = el('div', 'f7-top');
        var av = el('div', 'f7-av', Cards.initials(p.name));
        av.style.background = Cards.avatarColor(p.name);
        top.appendChild(av);
        top.appendChild(el('div', 'f7-name', esc(p.name)));
        top.appendChild(el('div', 'uno-count', String(p.cardCount)));
        d.appendChild(top);
        var mini = el('div', 'dom-mini');
        for (var i = 0; i < p.cardCount; i++) mini.appendChild(el('i'));
        if (!p.cardCount) mini.appendChild(el('span', 't-dim', 'sin fichas'));
        d.appendChild(mini);
        d.appendChild(el('div', 'f7-sum',
          '<span>' + esc(p.lastAction || 'puntos') + '</span><b>' + p.total + '</b>'));
        box.appendChild(d);
      });

      // --- Tablero ---
      var bd = $('dom-board');
      bd.innerHTML = '';
      if (!g.board.length) bd.appendChild(el('div', 'dom-empty', 'LA MESA ESTA VACIA'));
      else g.board.forEach(function (t) { bd.appendChild(tile(t.a, t.b, H)); });

      // --- Mensaje ---
      var msg = '';
      if (!g.handActive) {
        msg = g.winnerId
          ? ((g.players.filter(function (p) { return p.id === g.winnerId; })[0] || {}).name || '') + ' gana la partida'
          : 'Fin de la ronda';
      } else if (g.turnId === you.id) {
        msg = you.hasMove ? 'Elige una ficha y el extremo'
            : (you.canDraw ? 'No puedes jugar: roba del pozo' : 'No puedes jugar: pasa');
      } else {
        var tp = g.players.filter(function (p) { return p.id === g.turnId; })[0];
        msg = tp ? 'Turno de ' + tp.name : '';
      }
      if (g.board.length) msg += '   [ extremos ' + g.leftEnd + ' y ' + g.rightEnd + ' ]';
      $('dom-msg').textContent = msg;

      // --- Mi mano ---
      var hand = $('dom-hand');
      hand.innerHTML = '';
      you.hand.forEach(function (t, i) {
        var d = tile(t.a, t.b, H, false);
        var jugable = t.sides && t.sides.length > 0;
        if (you.canAct && !jugable) d.classList.add('no');
        if (i === sel) d.classList.add('sel');
        d.onclick = function () {
          if (you.canAct && !jugable) return;
          sel = (sel === i) ? -1 : i;
          UI.render(g, you, prev, H);
        };
        hand.appendChild(d);
      });
      if (!you.hand.length) hand.appendChild(el('div', 't-dim', 'Sin fichas'));

      // --- Botones ---
      var t = sel >= 0 ? you.hand[sel] : null;
      var sides = t ? (t.sides || []) : [];
      $('btn-dom-left').disabled = !(you.canAct && sides.indexOf('L') !== -1);
      $('btn-dom-right').disabled = !(you.canAct && sides.indexOf('R') !== -1);
      $('btn-dom-draw').disabled = !you.canDraw;
      $('btn-dom-pass').disabled = !you.canPass;
      if (!g.board.length && you.canAct) {
        $('btn-dom-left').disabled = sel < 0;
        $('btn-dom-left').textContent = 'COLOCAR FICHA';
        $('btn-dom-right').disabled = true;
      } else {
        $('btn-dom-left').textContent = '\u25C0 IZQUIERDA';
      }
    },

    bind: function (H) {
      function place(side) {
        if (sel < 0) return;
        H.send({ t: 'action', action: 'play', amount: { index: sel, side: side } });
        sel = -1;
      }
      H.$('btn-dom-left').onclick = function () { place('L'); };
      H.$('btn-dom-right').onclick = function () { place('R'); };
      H.$('btn-dom-draw').onclick = function () { H.send({ t: 'action', action: 'draw' }); };
      H.$('btn-dom-pass').onclick = function () { H.send({ t: 'action', action: 'pass' }); };
    },

    results: function (g, H) {
      if (!g.results) return null;
      var el = H.el, esc = H.esc;
      var frag = document.createDocumentFragment();
      g.results.players.forEach(function (r) {
        var row = el('div', 'sd-row' + (r.winner ? ' win' : ''));
        row.appendChild(el('div', 'sd-name', esc(r.name)));
        row.appendChild(el('div', 'sd-cards',
          r.winner ? '<span class="t-green">' + (g.results.blocked ? 'menos puntos' : 'se queda sin fichas') + '</span>'
                   : '<span class="t-dim">' + r.left + ' fichas (' + r.points + ' pts)</span>'));
        row.appendChild(el('div', 'sd-hand', r.winner ? '+' + (r.gained || 0) : ''));
        row.appendChild(el('div', 'sd-amt', String(r.total)));
        frag.appendChild(row);
      });
      return {
        title: g.results.gameWinnerId ? 'FIN DE LA PARTIDA'
             : (g.results.blocked ? 'PARTIDA CERRADA' : 'FIN DE LA RONDA'),
        body: frag,
        ms: g.results.gameWinnerId ? 9000 : 5600
      };
    },

    rules: function () {
      return '<p><b class="t-gold">Domino</b><br>Juego de doble seis: 28 fichas, siete para cada uno. ' +
        'Gana la partida el primero en llegar a <b>100 puntos</b>.</p>' +
        '<p><b class="t-gold">Quien abre</b><br>El que tenga el doble mas alto. Si nadie tiene dobles, ' +
        'la ficha de mas puntos.</p>' +
        '<p><b class="t-gold">Tu turno</b><br>Elige una ficha y colocala en uno de los dos extremos: ' +
        'tiene que coincidir con el numero de ese extremo. La ficha gira sola si hace falta.</p>' +
        '<p><b class="t-gold">Si no puedes jugar</b><br>Robas del pozo hasta encontrar una ficha que valga. ' +
        'Si el pozo esta vacio, pasas.</p>' +
        '<p><b class="t-gold">Fin de la ronda</b><br>Quien se queda sin fichas suma los puntos que les quedan ' +
        'a los demas. Si nadie puede jugar, la partida se cierra y gana quien menos puntos tenga en la mano.</p>';
    }
  };

  global.GameUI = global.GameUI || {};
  global.GameUI.domino = UI;
})(window);
