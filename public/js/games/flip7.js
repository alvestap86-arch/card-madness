/* ===========================================================================
   flip7.js (cliente) — Interfaz de Flip 7.
   Se registra en window.GameUI y app.js le cede la mesa cuando toca.
   =========================================================================== */
(function (global) {
  'use strict';

  var ACT_LABEL = { freeze: 'CONGELAR', flip3: 'SACA 3', second: 'VIDA EXTRA' };

  /** Dibuja una ficha de Flip 7 (numero, modificador o accion). */
  function chip(c, big, H) {
    var cls = 'f7-card' + (big ? ' big' : '');
    var txt;
    if (c.k === 'n') { txt = String(c.v); }
    else if (c.k === 'm') { cls += ' mod'; txt = '+' + c.v; }
    else if (c.k === 'x2') { cls += ' x2'; txt = 'x2'; }
    else { cls += ' act' + (c.a === 'second' ? ' second' : ''); txt = ACT_LABEL[c.a] || '?'; }
    return H.el('div', cls, H.esc(txt));
  }

  function statusLabel(p) {
    if (p.flip7) return { cls: 'flip7', txt: 'FLIP 7' };
    if (p.status === 'busted') return { cls: 'busted', txt: 'SE PASA' };
    if (p.status === 'frozen') return { cls: 'frozen', txt: 'CONGELADO' };
    if (p.status === 'stayed') return { cls: 'stayed', txt: 'PLANTADO' };
    return null;
  }

  var UI = {
    area: 'area-flip7',
    label: 'FLIP 7',
    name: 'Flip 7',
    desc: 'Pide cartas sin repetir ningun numero. Si repites, pierdes la ronda. ' +
          'Siete numeros distintos son "Flip 7": la ronda acaba y son 15 puntos extra. ' +
          'Gana el primero en llegar a 200.',

    /** Cabecera lateral: aqui no hay fichas ni botes, hay puntos. */
    sidebar: function (g, you, H) {
      var $ = H.$;
      $('sb-mode').textContent = 'FLIP 7';
      $('pot-label').textContent = 'OBJETIVO';
      H.setNum('pot-value', g.target);
      H.setNum('sb-pot', g.target);
      $('sb-pot').previousElementSibling.textContent = 'OBJETIVO';
      H.setNum('sb-chips', you.total);
      $('sb-chips').parentElement.querySelector('.cap').textContent = 'TUS PUNTOS';
      $('sb-bet').textContent = you.roundScore;
      $('sb-bet').parentElement.querySelector('.cap').textContent = 'ESTA RONDA';
      $('sb-tocall').textContent = you.numbers.length + '/7';
      $('sb-tocall').parentElement.querySelector('.cap').textContent = 'NUMEROS';
      $('sb-alive').textContent = g.players.filter(function (p) { return p.status === 'active'; }).length;
      $('sb-hand-n').textContent = g.handNumber;
      $('sb-hand-n').parentElement.querySelector('.cap').textContent = 'RONDA';
      $('sb-stage').textContent = g.stageLabel.toUpperCase();
      $('sb-blinds').textContent = you.second ? 'SI' : 'NO';
      $('sb-blinds').previousElementSibling.textContent = 'VIDA EXTRA';
      $('sb-hand').textContent = you.status === 'busted' ? 'Te has pasado'
        : (you.flip7 ? 'FLIP 7' : you.roundScore + ' puntos');
      $('sb-hand-sub').textContent = you.numbers.length
        ? you.numbers.slice().sort(function (a, b) { return a - b; }).join(' ')
        : 'Sin cartas aun';
    },

    render: function (g, you, prev, H) {
      var $ = H.$, el = H.el, esc = H.esc;

      // --- Jugadores ---
      var box = $('f7-players');
      box.innerHTML = '';
      g.players.forEach(function (p) {
        var st = statusLabel(p);
        var d = el('div', 'f7-p' +
          (g.turnId === p.id ? ' turn' : '') +
          (p.id === you.id ? ' me' : '') +
          (st ? ' ' + st.cls : ''));
        if (st) d.appendChild(el('div', 'f7-state ' + st.cls, st.txt));

        var top = el('div', 'f7-top');
        var av = el('div', 'f7-av', Cards.initials(p.name));
        av.style.background = Cards.avatarColor(p.name);
        top.appendChild(av);
        top.appendChild(el('div', 'f7-name', esc(p.name)));
        top.appendChild(el('div', 'f7-total', String(p.total)));
        d.appendChild(top);

        var cards = el('div', 'f7-cards');
        p.numbers.forEach(function (v) { cards.appendChild(chip({ k: 'n', v: v }, false, H)); });
        p.mods.forEach(function (v) { cards.appendChild(chip({ k: 'm', v: v }, false, H)); });
        if (p.doubled) cards.appendChild(chip({ k: 'x2' }, false, H));
        if (p.second) cards.appendChild(chip({ k: 'a', a: 'second' }, false, H));
        d.appendChild(cards);

        var sum = el('div', 'f7-sum');
        sum.appendChild(el('span', '', p.numbers.length + '/7'));
        sum.appendChild(el('b', '', String(p.roundScore)));
        d.appendChild(sum);
        box.appendChild(d);
      });

      $('f7-deck-count').textContent = g.deckLeft;

      // --- Mensaje central ---
      var msg = '';
      if (g.stage === 'target') {
        var by = g.players.filter(function (p) { return p.id === g.awaitTarget.byId; })[0];
        msg = (by && by.id === you.id)
          ? 'Has sacado ' + g.awaitTarget.label + ': elige a quien'
          : (by ? by.name + ' esta eligiendo objetivo...' : '');
      } else if (!g.handActive) {
        msg = g.winnerId
          ? ((g.players.filter(function (p) { return p.id === g.winnerId; })[0] || {}).name || '') + ' gana la partida'
          : 'Fin de la ronda';
      } else if (g.turnId === you.id) {
        msg = 'TU TURNO';
      } else if (g.turnId) {
        var tp = g.players.filter(function (p) { return p.id === g.turnId; })[0];
        msg = tp ? 'Turno de ' + tp.name : '';
      }
      $('f7-msg').textContent = msg;

      // --- Mi mano, en grande ---
      var me = $('f7-me');
      me.innerHTML = '';
      var mine = el('div', 'f7-cards');
      var before = (prev && prev.you && prev.you.numbers) || [];
      you.numbers.forEach(function (v) {
        var c = chip({ k: 'n', v: v }, true, H);
        if (H.REDUCED || before.indexOf(v) !== -1) c.style.animation = 'none';
        mine.appendChild(c);
      });
      you.mods.forEach(function (v) { mine.appendChild(chip({ k: 'm', v: v }, true, H)); });
      if (you.doubled) mine.appendChild(chip({ k: 'x2' }, true, H));
      if (you.second) mine.appendChild(chip({ k: 'a', a: 'second' }, true, H));
      if (!mine.children.length) mine.appendChild(el('div', 't-dim', 'Esperando reparto...'));
      me.appendChild(mine);
      me.appendChild(el('div', 'f7-me-score',
        you.status === 'busted' ? 'PASADO' : (you.roundScore + ' PTS')));

      // --- Botones ---
      var main = $('f7-main'), tgt = $('f7-target');
      var mustTarget = you.mustTarget;
      main.classList.toggle('hidden', mustTarget);
      tgt.classList.toggle('hidden', !mustTarget);

      if (mustTarget) {
        $('f7-target-title').textContent = 'HAS SACADO ' + you.targetCard.label.toUpperCase() + ': ELIGE A QUIEN';
        var list = $('f7-target-list');
        list.innerHTML = '';
        you.targets.forEach(function (t) {
          var b = el('button', 'btn btn-sm ' + (t.self ? 'btn-gold' : 'btn-blue'),
            esc(t.name) + (t.self ? ' (TU)' : ''));
          b.onclick = function () { H.send({ t: 'action', action: 'target', amount: t.id }); };
          list.appendChild(b);
        });
      } else {
        var canAct = you.canAct && g.handActive;
        $('btn-f7-hit').disabled = !canAct;
        $('btn-f7-stay').disabled = !canAct;
      }
    },

    bind: function (H) {
      H.$('btn-f7-hit').onclick = function () { H.send({ t: 'action', action: 'hit' }); };
      H.$('btn-f7-stay').onclick = function () { H.send({ t: 'action', action: 'stay' }); };
    },

    /** Modal de resultados al acabar la ronda. */
    results: function (g, H) {
      if (!g.results) return null;
      var el = H.el, esc = H.esc;
      var list = document.createDocumentFragment();
      g.results.results.forEach(function (r) {
        var row = el('div', 'sd-row' + (r.flip7 ? ' win' : ''));
        row.appendChild(el('div', 'sd-name', esc(r.name)));
        var mid = el('div', 'sd-cards');
        if (r.skipped) mid.appendChild(el('span', 't-dim', 'no jugo'));
        else if (r.busted) mid.appendChild(el('span', 't-red', 'se paso'));
        else {
          (r.numbers || []).sort(function (a, b) { return a - b; }).forEach(function (v) {
            mid.appendChild(el('div', 'f7-card', String(v)));
          });
          (r.mods || []).forEach(function (v) { mid.appendChild(el('div', 'f7-card mod', '+' + v)); });
          if (r.doubled) mid.appendChild(el('div', 'f7-card x2', 'x2'));
        }
        row.appendChild(mid);
        row.appendChild(el('div', 'sd-hand', (r.flip7 ? 'FLIP 7  ' : '') + '+' + r.round));
        row.appendChild(el('div', 'sd-amt', String(r.total)));
        list.appendChild(row);
      });
      return {
        title: g.results.winnerId ? 'FIN DE LA PARTIDA' : 'FIN DE LA RONDA',
        body: list,
        ms: g.results.winnerId ? 9000 : 5600
      };
    },

    rules: function () {
      return '<p><b class="t-gold">Flip 7</b><br>Gana el primero en llegar a <b>200 puntos</b> a lo largo de varias rondas.</p>' +
        '<p><b class="t-gold">Tu turno</b><br><span class="t-blue">PEDIR CARTA</span> saca una carta mas. ' +
        '<span class="t-gold">PLANTARSE</span> cierra tu ronda y te quedas con los puntos que lleves. ' +
        'Despues de pedir, el turno pasa al siguiente.</p>' +
        '<p><b class="t-gold">Pasarse</b><br>Si sacas un numero que ya tenias, quedas fuera y esa ronda no puntuas ' +
        '(salvo que tengas una Vida Extra).</p>' +
        '<p><b class="t-gold">Flip 7</b><br>Siete numeros distintos terminan la ronda al instante y dan <b>15 puntos extra</b>.</p>' +
        '<p><b class="t-gold">Cartas de accion</b><br>' +
        '<b>Congelar</b>: saca de la ronda a quien elijas, pero conserva sus puntos.<br>' +
        '<b>Saca Tres</b>: obliga a quien elijas a sacar tres cartas seguidas.<br>' +
        '<b>Vida Extra</b>: anula un numero repetido. Solo puedes tener una; si sacas otra, la cedes.</p>' +
        '<p><b class="t-gold">Modificadores</b><br>Las cartas +2 a +10 suman al final. La x2 <b>solo dobla los numeros</b>, ' +
        'no los modificadores ni el bono de Flip 7.</p>' +
        '<p><b class="t-gold">Mazo</b><br>94 cartas: de cada numero hay tantas copias como su valor (doce doces, un cero).</p>';
    }
  };

  global.GameUI = global.GameUI || {};
  global.GameUI.flip7 = UI;
})(window);
