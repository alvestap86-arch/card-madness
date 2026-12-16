/* ===========================================================================
   uno.js (cliente) — Interfaz de UNO.
   =========================================================================== */
(function (global) {
  'use strict';

  var SYM = { skip: 'Ø', rev: '⇄', d2: '+2', wild: 'W', wd4: '+4' };
  var COLOR_NAME = { r: 'ROJO', y: 'AMARILLO', g: 'VERDE', b: 'AZUL' };

  /** Crea el elemento de una carta de UNO. */
  function unoCard(c, size, H) {
    var d = H.el('div', 'uno-card ' + c.c + (size ? ' ' + size : ''));
    var txt = SYM[c.v] !== undefined ? SYM[c.v] : String(c.v);
    d.appendChild(H.el('span', 'uc-v', txt));
    return d;
  }

  var UI = {
    area: 'area-uno',
    label: 'UNO',
    name: 'UNO',
    desc: 'Deshazte de todas tus cartas. Juega una que coincida en color o en numero con la de la mesa, ' +
          'o un comodin. No olvides cantar UNO cuando te quede una sola: si te pillan, robas dos.',

    sidebar: function (g, you, H) {
      var $ = H.$;
      $('sb-mode').textContent = 'UNO';
      $('pot-label').textContent = 'OBJETIVO';
      H.setNum('pot-value', g.target);
      H.setNum('sb-pot', g.target);
      $('sb-pot').previousElementSibling.textContent = 'OBJETIVO';
      H.setNum('sb-chips', you.total);
      $('sb-chips').parentElement.querySelector('.cap').textContent = 'TUS PUNTOS';
      $('sb-bet').textContent = you.hand.length;
      $('sb-bet').parentElement.querySelector('.cap').textContent = 'TUS CARTAS';
      $('sb-tocall').textContent = g.color ? COLOR_NAME[g.color].slice(0, 4) : '-';
      $('sb-tocall').parentElement.querySelector('.cap').textContent = 'COLOR';
      $('sb-alive').textContent = g.players.length;
      $('sb-hand-n').textContent = g.handNumber;
      $('sb-hand-n').parentElement.querySelector('.cap').textContent = 'RONDA';
      $('sb-stage').textContent = g.stageLabel.toUpperCase();
      $('sb-blinds').textContent = g.dir > 0 ? 'HORARIO' : 'AL REVES';
      $('sb-blinds').previousElementSibling.textContent = 'SENTIDO';
      $('sb-hand').textContent = g.top ? (SYM[g.top.v] !== undefined ? SYM[g.top.v] : g.top.v) + (g.top.c !== 'w' ? ' ' + COLOR_NAME[g.top.c].toLowerCase() : ' comodin') : '-';
      $('sb-hand-sub').textContent = 'Carta en la mesa';
    },

    render: function (g, you, prev, H) {
      var $ = H.$, el = H.el, esc = H.esc;

      // --- Rivales ---
      var box = $('uno-players');
      box.innerHTML = '';
      g.players.forEach(function (p) {
        if (p.id === you.id) return;
        var d = el('div', 'uno-p' + (g.turnId === p.id ? ' turn' : ''));
        d.dataset.pid = p.id;
        if (p.cardCount === 1) d.appendChild(el('div', 'uno-badge', p.saidUno ? 'UNO' : '1 CARTA'));
        var top = el('div', 'f7-top');
        var av = el('div', 'f7-av', Cards.initials(p.name));
        av.style.background = Cards.avatarColor(p.name);
        top.appendChild(av);
        top.appendChild(el('div', 'f7-name', esc(p.name)));
        top.appendChild(el('div', 'uno-count', String(p.cardCount)));
        d.appendChild(top);
        var mini = el('div', 'uno-mini');
        for (var i = 0; i < Math.min(p.cardCount, 8); i++) mini.appendChild(el('i'));
        if (p.cardCount > 8) mini.appendChild(el('span', 't-dim', '+' + (p.cardCount - 8)));
        d.appendChild(mini);
        if (p.lastAction) d.appendChild(el('div', 'f7-sum', '<span>' + esc(p.lastAction) + '</span><b>' + p.total + '</b>'));
        else d.appendChild(el('div', 'f7-sum', '<span>puntos</span><b>' + p.total + '</b>'));
        box.appendChild(d);
      });

      // --- Centro ---
      var topBox = $('uno-top');
      topBox.innerHTML = '';
      if (g.top) topBox.appendChild(unoCard(g.top, '', H));
      $('uno-deck-count').textContent = g.deckLeft;
      $('uno-color').className = 'uno-colorball' + (g.color ? ' ' + g.color : '');
      $('uno-dir').innerHTML = g.dir > 0 ? '&#8635;' : '&#8634;';

      // --- Mensaje ---
      var msg = '';
      if (!g.handActive) {
        msg = g.winnerId
          ? ((g.players.filter(function (p) { return p.id === g.winnerId; })[0] || {}).name || '') + ' gana la partida'
          : 'Fin de la ronda';
      } else if (you.mustChooseColor) msg = 'Elige el color';
      else if (g.stage === 'color') {
        var ch = g.players.filter(function (p) { return p.id === g.turnId; })[0];
        msg = (ch ? ch.name : 'Alguien') + ' esta eligiendo color...';
      } else if (g.turnId === you.id) msg = you.hasDrawn ? 'Juega la carta robada o pasa' : 'TU TURNO';
      else {
        var tp = g.players.filter(function (p) { return p.id === g.turnId; })[0];
        msg = tp ? 'Turno de ' + tp.name : '';
      }
      $('uno-msg').textContent = msg;

      // --- Mi mano ---
      var hand = $('uno-hand');
      hand.innerHTML = '';
      var beforeN = (prev && prev.you && prev.you.hand) ? prev.you.hand.length : 0;
      you.hand.forEach(function (c, i) {
        var d = unoCard(c, '', H);
        if (c.playable) d.classList.add('playable');
        else if (you.canAct) d.classList.add('dim');
        if (!H.REDUCED && i >= beforeN) { d.classList.add('deal'); d.style.setProperty('--d', i - beforeN); }
        d.title = c.label;
        if (c.playable) d.onclick = function () { H.send({ t: 'action', action: 'play', amount: i }); };
        hand.appendChild(d);
      });
      if (!you.hand.length) hand.appendChild(el('div', 't-dim', 'Sin cartas'));

      // --- Botones ---
      var choosing = you.mustChooseColor;
      $('uno-colors').classList.toggle('hidden', !choosing);
      var row = $('btn-uno-draw').parentElement;
      row.classList.toggle('hidden', choosing);

      $('btn-uno-draw').disabled = !(you.canAct && !you.hasDrawn);
      $('btn-uno-pass').classList.toggle('hidden', !you.hasDrawn);
      $('btn-uno-pass').disabled = !you.hasDrawn;
      var sayBtn = $('btn-uno-say');
      sayBtn.disabled = !(you.hand.length <= 2 && !you.saidUno);
      sayBtn.classList.toggle('btn-gold', !sayBtn.disabled);

      // --- Pillar a quien no canto UNO ---
      var cb = $('uno-catch');
      cb.innerHTML = '';
      if (you.canCatch) {
        cb.classList.remove('hidden');
        var b = el('button', 'btn btn-red btn-wide', '¡PILLAR A ' + esc(you.canCatch.name.toUpperCase()) + '!');
        b.onclick = function () { H.send({ t: 'action', action: 'catch', amount: you.canCatch.id }); };
        cb.appendChild(b);
      } else cb.classList.add('hidden');
    },

    bind: function (H) {
      H.$('btn-uno-draw').onclick = function () { H.send({ t: 'action', action: 'draw' }); };
      H.$('btn-uno-pass').onclick = function () { H.send({ t: 'action', action: 'pass' }); };
      H.$('btn-uno-say').onclick = function () { H.send({ t: 'action', action: 'uno' }); };
      H.$('uno-draw').onclick = function () {
        var st = H.state();
        if (st && st.you && st.you.canAct && !st.you.hasDrawn) H.send({ t: 'action', action: 'draw' });
      };
      Array.prototype.forEach.call(document.querySelectorAll('.uno-cbtn'), function (b) {
        b.onclick = function () { H.send({ t: 'action', action: 'color', amount: b.dataset.color }); };
      });
    },

    results: function (g, H) {
      if (!g.results) return null;
      var el = H.el, esc = H.esc;
      var frag = document.createDocumentFragment();
      g.results.players.forEach(function (r) {
        var row = el('div', 'sd-row' + (r.winner ? ' win' : ''));
        row.appendChild(el('div', 'sd-name', esc(r.name)));
        row.appendChild(el('div', 'sd-cards',
          r.winner ? '<span class="t-green">sin cartas</span>'
                   : '<span class="t-dim">' + r.left + ' cartas (' + r.points + ' pts)</span>'));
        row.appendChild(el('div', 'sd-hand', r.winner ? '+' + (r.gained || 0) : ''));
        row.appendChild(el('div', 'sd-amt', String(r.total)));
        frag.appendChild(row);
      });
      return {
        title: g.results.gameWinnerId ? 'FIN DE LA PARTIDA' : 'FIN DE LA RONDA',
        body: frag,
        ms: g.results.gameWinnerId ? 9000 : 5600
      };
    },

    rules: function () {
      return '<p><b class="t-gold">UNO</b><br>Quitate todas las cartas de la mano. Gana la partida el primero ' +
        'en llegar a <b>500 puntos</b> sumando lo que les queda a los demas al final de cada ronda.</p>' +
        '<p><b class="t-gold">Tu turno</b><br>Juega una carta que coincida en <b>color</b> o en <b>numero</b> ' +
        'con la de la mesa, o un comodin. Si no puedes, <span class="t-blue">ROBAS</span> una: si sirve, puedes ' +
        'jugarla al momento o pasar.</p>' +
        '<p><b class="t-gold">Cartas especiales</b><br>' +
        '<b>&Oslash; Salta</b>: el siguiente pierde el turno.<br>' +
        '<b>&#8644; Cambio</b>: se invierte el sentido. Con dos jugadores actua como un salta.<br>' +
        '<b>+2</b>: el siguiente roba dos y pierde el turno.<br>' +
        '<b>Comodin</b>: eliges el color.<br>' +
        '<b>+4</b>: eliges color y el siguiente roba cuatro. <b>Solo puedes jugarlo si no tienes ninguna carta ' +
        'del color en juego.</b></p>' +
        '<p><b class="t-gold">Cantar UNO</b><br>Al quedarte con una sola carta tienes que cantar ' +
        '<span class="t-gold">&iexcl;UNO!</span>. Si no lo haces, durante unos segundos cualquiera puede pillarte ' +
        'y robaras dos cartas.</p>' +
        '<p><b class="t-gold">Puntos</b><br>Numeros por su valor, cartas de accion 20 y comodines 50.</p>';
    }
  };

  global.GameUI = global.GameUI || {};
  global.GameUI.uno = UI;
})(window);
