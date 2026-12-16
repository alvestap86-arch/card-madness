/* ===========================================================================
   liar.js (cliente) — Interfaz de El Mentiroso.
   =========================================================================== */
(function (global) {
  'use strict';

  var KIND_LABEL = { K: 'REYES', Q: 'REINAS', A: 'ASES' };
  var CARD_TXT = { K: 'K', Q: 'Q', A: 'A', J: '★' };
  var sel = [];   // indices seleccionados de mi mano

  function liarCard(c, size, H) {
    var d = H.el('div', 'liar-card' + (c === 'J' ? ' j' : '') + (size ? ' ' + size : ''));
    d.textContent = CARD_TXT[c] || c;
    if (c === 'J') d.appendChild(H.el('small', '', 'J'));
    return d;
  }

  function glassRow(glasses, H, dead) {
    var g = H.el('div', 'glasses');
    (glasses || []).forEach(function (full) {
      g.appendChild(H.el('div', 'glass' + (full ? '' : ' empty')));
    });
    if (dead) g.style.opacity = '.4';
    return g;
  }

  var UI = {
    area: 'area-liar',
    label: 'MENTIROSO',
    name: 'El Mentiroso',
    desc: 'Cada ronda se anuncia una carta. Dejas de una a tres cartas boca abajo diciendo que son esa, ' +
          'aunque no lo sean. Si alguien te acusa y mentias, bebes. Tienes tres vasos y uno esta envenenado.',

    sidebar: function (g, you, H) {
      var $ = H.$;
      $('sb-mode').textContent = 'MENTIROSO';
      $('pot-label').textContent = 'EN LA MESA';
      H.setNum('pot-value', g.pileCount);
      H.setNum('sb-pot', g.pileCount);
      $('sb-pot').previousElementSibling.textContent = 'CARTAS EN LA MESA';
      $('sb-chips').textContent = (you.glasses || []).filter(Boolean).length;
      $('sb-chips').parentElement.querySelector('.cap').textContent = 'TUS VASOS';
      $('sb-bet').textContent = (you.hand || []).length;
      $('sb-bet').parentElement.querySelector('.cap').textContent = 'TUS CARTAS';
      $('sb-tocall').textContent = KIND_LABEL[g.kind] || '-';
      $('sb-tocall').parentElement.querySelector('.cap').textContent = 'SE JUEGAN';
      $('sb-alive').textContent = g.players.filter(function (p) { return p.alive; }).length;
      $('sb-alive').parentElement.querySelector('.cap').textContent = 'VIVOS';
      $('sb-hand-n').textContent = g.handNumber;
      $('sb-hand-n').parentElement.querySelector('.cap').textContent = 'RONDA';
      $('sb-stage').textContent = g.stageLabel.toUpperCase();
      $('sb-blinds').textContent = you.alive ? 'EN JUEGO' : 'FUERA';
      $('sb-blinds').previousElementSibling.textContent = 'ESTADO';
      $('sb-hand').textContent = (you.hand || []).map(function (c) { return CARD_TXT[c]; }).join(' ') || '-';
      $('sb-hand-sub').textContent = 'Tu mano';
    },

    render: function (g, you, prev, H) {
      var $ = H.$, el = H.el, esc = H.esc;

      // Al cambiar de ronda se limpia la seleccion
      if (!prev || !prev.game || prev.game.handNumber !== g.handNumber) sel = [];
      if (!g.handActive) sel = [];

      // --- Rivales ---
      var box = $('liar-players');
      box.innerHTML = '';
      g.players.forEach(function (p) {
        if (p.id === you.id) return;
        var d = el('div', 'liar-p' + (g.turnId === p.id ? ' turn' : '') + (p.alive ? '' : ' dead'));
        if (!p.alive) d.appendChild(el('div', 'liar-dead-tag', 'ELIMINADO'));
        var top = el('div', 'f7-top');
        var av = el('div', 'f7-av', Cards.initials(p.name));
        av.style.background = Cards.avatarColor(p.name);
        top.appendChild(av);
        top.appendChild(el('div', 'f7-name', esc(p.name)));
        top.appendChild(el('div', 'uno-count', String(p.cardCount)));
        d.appendChild(top);
        var cs = el('div', 'liar-cards');
        for (var i = 0; i < p.cardCount; i++) cs.appendChild(el('i'));
        if (!p.cardCount) cs.appendChild(el('span', 't-dim', 'sin cartas'));
        d.appendChild(cs);
        d.appendChild(glassRow(p.glasses, H, !p.alive));
        if (p.lastAction) d.appendChild(el('div', 'f7-sum', '<span>' + esc(p.lastAction) + '</span>'));
        box.appendChild(d);
      });

      // --- Centro ---
      $('liar-kind').textContent = KIND_LABEL[g.kind] || '';
      var pile = $('liar-pile');
      pile.innerHTML = '';
      var rev = g.reveal;
      if (rev && (g.stage === 'drink' || g.stage === 'roundEnd' || g.stage === 'gameOver')) {
        rev.cards.forEach(function (c) {
          var d = liarCard(c, 'small', H);
          d.classList.add((c === rev.kind || c === 'J') ? 'reveal-ok' : 'reveal-lie');
          pile.appendChild(d);
        });
      } else if (g.lastPlay) {
        for (var i = 0; i < g.lastPlay.count; i++) pile.appendChild(el('div', 'liar-card back small'));
      }

      var msg = '';
      if (!g.handActive && g.winnerId) {
        msg = ((g.players.filter(function (p) { return p.id === g.winnerId; })[0] || {}).name || '') + ' es el ultimo en pie';
      } else if (g.stage === 'drink' && rev) {
        var loser = g.players.filter(function (p) { return p.id === rev.loserId; })[0];
        msg = (rev.lying ? rev.accusedName + ' MENTIA' : rev.accusedName + ' decia la verdad') +
              ' — ' + (loser ? loser.name : '') + ' tiene que beber';
      } else if (rev && !g.handActive) {
        msg = rev.poisoned ? 'El vaso estaba envenenado' : 'Se salvo del veneno';
      } else if (g.turnId === you.id) {
        msg = you.canAccuse ? 'Juega tus cartas o acusa al anterior' : 'Te toca: deja de 1 a 3 cartas';
      } else if (g.turnId) {
        var tp = g.players.filter(function (p) { return p.id === g.turnId; })[0];
        msg = tp ? 'Turno de ' + tp.name : '';
      }
      $('liar-msg').textContent = msg;

      // --- Mi mano ---
      var hand = $('liar-hand');
      hand.innerHTML = '';
      (you.hand || []).forEach(function (c, i) {
        var d = liarCard(c, '', H);
        if (sel.indexOf(i) !== -1) d.classList.add('sel');
        d.onclick = function () {
          var k = sel.indexOf(i);
          if (k !== -1) sel.splice(k, 1);
          else { if (sel.length >= 3) return; sel.push(i); }
          d.classList.toggle('sel', k === -1);
          UI.refreshButtons(g, you, H);
        };
        hand.appendChild(d);
      });
      if (!(you.hand || []).length) hand.appendChild(el('div', 't-dim', 'Sin cartas'));

      var mg = $('liar-myglasses');
      mg.innerHTML = '';
      mg.appendChild(el('span', 'cap pixel', 'TUS VASOS'));
      mg.appendChild(glassRow(you.glasses, H, !you.alive));

      // --- Botones ---
      var drinking = you.mustDrink;
      $('liar-main').classList.toggle('hidden', drinking);
      $('liar-drink').classList.toggle('hidden', !drinking);

      if (drinking) {
        var row = $('liar-glass-row');
        row.innerHTML = '';
        (you.glasses || []).forEach(function (full, i) {
          var b = el('button', 'liar-glass-btn');
          b.appendChild(el('div', 'glass' + (full ? '' : ' empty')));
          b.appendChild(el('span', '', 'VASO ' + (i + 1)));
          b.disabled = !full;
          b.onclick = function () { H.send({ t: 'action', action: 'drink', amount: i }); };
          row.appendChild(b);
        });
      } else {
        UI.refreshButtons(g, you, H);
      }
    },

    refreshButtons: function (g, you, H) {
      var $ = H.$;
      var play = $('btn-liar-play'), acc = $('btn-liar-accuse');
      var canPlay = you.canAct && sel.length >= 1 && sel.length <= 3;
      play.disabled = !canPlay;
      play.textContent = sel.length ? 'JUGAR ' + sel.length : 'ELIGE CARTAS';
      acc.disabled = !you.canAccuse;
    },

    bind: function (H) {
      H.$('btn-liar-play').onclick = function () {
        if (!sel.length) return;
        H.send({ t: 'action', action: 'play', amount: sel.slice() });
        sel = [];
      };
      H.$('btn-liar-accuse').onclick = function () {
        H.send({ t: 'action', action: 'liar' });
        sel = [];
      };
    },

    results: function (g, H) {
      if (!g.results) return null;
      var el = H.el, esc = H.esc;
      var frag = document.createDocumentFragment();
      var rev = g.results.reveal;
      if (rev) {
        var head = el('div', 'sd-row' + (rev.lying ? '' : ' win'));
        head.appendChild(el('div', 'sd-name', esc(rev.accusedName)));
        var cb = el('div', 'sd-cards');
        rev.cards.forEach(function (c) {
          var d = el('div', 'liar-card small', CARD_TXT[c] || c);
          d.classList.add((c === rev.kind || c === 'J') ? 'reveal-ok' : 'reveal-lie');
          cb.appendChild(d);
        });
        head.appendChild(cb);
        head.appendChild(el('div', 'sd-hand', rev.lying ? 'MENTIA' : 'decia la verdad'));
        head.appendChild(el('div', 'sd-amt', ''));
        frag.appendChild(head);

        if (rev.glass !== undefined) {
          var loser = g.results.players.filter(function (p) { return p.id === rev.loserId; })[0];
          var r2 = el('div', 'sd-row' + (rev.poisoned ? '' : ' win'));
          r2.appendChild(el('div', 'sd-name', esc(loser ? loser.name : '')));
          r2.appendChild(el('div', 'sd-cards',
            '<span class="' + (rev.poisoned ? 't-red' : 't-green') + '">bebio del vaso ' + (rev.glass + 1) + '</span>'));
          r2.appendChild(el('div', 'sd-hand', rev.poisoned ? 'ENVENENADO' : 'se salva'));
          r2.appendChild(el('div', 'sd-amt', ''));
          frag.appendChild(r2);
        }
      }
      g.results.players.forEach(function (p) {
        var row = el('div', 'sd-row');
        row.appendChild(el('div', 'sd-name', esc(p.name)));
        var gl = el('div', 'sd-cards');
        var gr = el('div', 'glasses');
        p.glasses.forEach(function (full) { gr.appendChild(el('div', 'glass' + (full ? '' : ' empty'))); });
        gl.appendChild(gr);
        row.appendChild(gl);
        row.appendChild(el('div', 'sd-hand', p.alive ? 'en juego' : 'eliminado'));
        row.appendChild(el('div', 'sd-amt', ''));
        frag.appendChild(row);
      });
      return {
        title: g.results.winnerId ? 'FIN DE LA PARTIDA' : 'FIN DE LA RONDA',
        body: frag,
        ms: g.results.winnerId ? 9000 : 6200
      };
    },

    rules: function () {
      return '<p><b class="t-gold">El Mentiroso</b><br>Gana el ultimo que quede en pie.</p>' +
        '<p><b class="t-gold">La ronda</b><br>Se reparten 5 cartas a cada uno y se anuncia una carta: ' +
        '<b>reyes</b>, <b>reinas</b> o <b>ases</b>. Por turnos, dejas de <b>1 a 3 cartas boca abajo</b> ' +
        'diciendo que son esa carta. Puedes mentir todo lo que quieras.</p>' +
        '<p><b class="t-gold">Acusar</b><br>Cuando te toca, en vez de jugar puedes gritar ' +
        '<span class="t-red">&iexcl;MIENTES!</span> al anterior. Se descubren sus cartas:<br>' +
        '&bull; Si alguna no era la carta en juego, <b>bebe el mentiroso</b>.<br>' +
        '&bull; Si todas lo eran, <b>bebe quien acuso</b>.</p>' +
        '<p><b class="t-gold">Los comodines</b><br>Valen como la carta en juego, asi que jugarlos nunca es mentir.</p>' +
        '<p><b class="t-gold">Los tres vasos</b><br>Cada jugador tiene tres vasos y <b>uno esta envenenado</b>. ' +
        'Al perder un envite eliges de cual bebes. Si aciertas con el envenenado, quedas eliminado. ' +
        'Cada vaso que bebes a salvo desaparece, asi que cada vez es mas peligroso.</p>' +
        '<p><b class="t-gold">Mazo</b><br>20 cartas: seis reyes, seis reinas, seis ases y dos comodines.</p>';
    }
  };

  global.GameUI = global.GameUI || {};
  global.GameUI.liar = UI;
})(window);
