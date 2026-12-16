/* ===========================================================================
   solitaire.js — Solitario Klondike clasico (el de toda la vida).
   Se juega entero en el navegador: no necesita servidor ni sala.
   =========================================================================== */
(function (global) {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var SUITS = ['s', 'h', 'd', 'c'];
  var SUIT_SYM = { s: '♠', h: '♥', d: '♦', c: '♣' };
  var RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
  var RANK_VAL = {};
  RANKS.forEach(function (r, i) { RANK_VAL[r] = i + 1; });   // A=1 ... K=13

  var isRed = function (code) { return code[1] === 'h' || code[1] === 'd'; };
  var val = function (code) { return RANK_VAL[code[0]]; };
  var suit = function (code) { return code[1]; };

  // --------------------------------------------------------------- estado
  var G = null;
  var drag = null;
  var tickTimer = null;
  var bounceAnim = null;

  function newGame(drawCount) {
    var deck = [];
    for (var s = 0; s < 4; s++) for (var r = 0; r < 13; r++) deck.push(RANKS[r] + SUITS[s]);
    shuffle(deck);

    G = {
      stock: [], waste: [],
      foundations: [[], [], [], []],
      tableau: [[], [], [], [], [], [], []],
      draw: drawCount || (G ? G.draw : 1),
      moves: 0, score: 0,
      started: 0, elapsed: 0,
      passes: 0,
      history: [],
      won: false
    };

    var k = 0;
    for (var col = 0; col < 7; col++) {
      for (var j = 0; j <= col; j++) {
        G.tableau[col].push({ code: deck[k++], up: j === col });
      }
    }
    while (k < deck.length) G.stock.push({ code: deck[k++], up: false });

    stopBounce();
    $('ov-sol-win').classList.remove('show');
    render();
    startClock();
  }

  /** Fisher-Yates con aleatoriedad criptografica cuando esta disponible. */
  function shuffle(a) {
    var rnd = function (n) {
      if (global.crypto && global.crypto.getRandomValues) {
        var buf = new Uint32Array(1);
        var limit = 4294967296 - (4294967296 % n);
        do { global.crypto.getRandomValues(buf); } while (buf[0] >= limit);
        return buf[0] % n;
      }
      return Math.floor(Math.random() * n);
    };
    for (var i = a.length - 1; i > 0; i--) {
      var j = rnd(i + 1);
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // --------------------------------------------------------------- historial
  function snapshot() {
    G.history.push(JSON.stringify({
      stock: G.stock, waste: G.waste, foundations: G.foundations,
      tableau: G.tableau, moves: G.moves, score: G.score, passes: G.passes
    }));
    if (G.history.length > 300) G.history.shift();
  }

  function undo() {
    if (!G.history.length) return;
    var prev = JSON.parse(G.history.pop());
    G.stock = prev.stock; G.waste = prev.waste;
    G.foundations = prev.foundations; G.tableau = prev.tableau;
    G.moves = prev.moves; G.score = prev.score; G.passes = prev.passes;
    render();
  }

  function addScore(n) { G.score = Math.max(0, G.score + n); }

  // --------------------------------------------------------------- reglas
  /** Un naipe puede ir a una base si continua su palo en orden ascendente. */
  function canToFoundation(code, fi) {
    var f = G.foundations[fi];
    if (!f.length) return val(code) === 1;
    var top = f[f.length - 1];
    return suit(top) === suit(code) && val(code) === val(top) + 1;
  }

  /** Un naipe puede ir a una columna si alterna color y baja de uno en uno. */
  function canToTableau(code, ci) {
    var col = G.tableau[ci];
    if (!col.length) return val(code) === 13;         // solo el rey abre hueco
    var top = col[col.length - 1];
    if (!top.up) return false;
    return isRed(top.code) !== isRed(code) && val(code) === val(top.code) - 1;
  }

  /** Comprueba que un grupo de cartas forma una secuencia movible. */
  function isSequence(cards) {
    for (var i = 0; i < cards.length; i++) {
      if (!cards[i].up) return false;
      if (i > 0) {
        var a = cards[i - 1].code, b = cards[i].code;
        if (isRed(a) === isRed(b) || val(b) !== val(a) - 1) return false;
      }
    }
    return true;
  }

  // --------------------------------------------------------------- acciones
  function drawFromStock() {
    if (!G.stock.length) {
      if (!G.waste.length) return;
      snapshot();
      // Se recicla el descarte: en el solitario clasico las pasadas son ilimitadas
      while (G.waste.length) {
        var c = G.waste.pop();
        c.up = false;
        G.stock.push(c);
      }
      G.passes++;
      addScore(G.draw === 1 ? -100 : -20);
      G.moves++;
      render();
      return;
    }
    snapshot();
    var n = Math.min(G.draw, G.stock.length);
    for (var i = 0; i < n; i++) {
      var card = G.stock.pop();
      card.up = true;
      G.waste.push(card);
    }
    G.moves++;
    render();
  }

  /** Mueve cartas desde un origen a un destino ya validado. */
  function doMove(src, dst) {
    snapshot();
    var cards = takeFrom(src);
    if (!cards.length) { G.history.pop(); return false; }

    if (dst.zone === 'foundation') {
      G.foundations[dst.i].push(cards[0].code);
      addScore(10);
    } else {
      cards.forEach(function (c) { G.tableau[dst.i].push(c); });
      if (src.zone === 'waste') addScore(5);
      if (src.zone === 'foundation') addScore(-15);
    }

    // Al destapar una carta del tablero se suman puntos
    if (src.zone === 'tableau') {
      var col = G.tableau[src.i];
      if (col.length && !col[col.length - 1].up) {
        col[col.length - 1].up = true;
        addScore(5);
      }
    }
    G.moves++;
    checkWin();
    render();
    return true;
  }

  function takeFrom(src) {
    if (src.zone === 'waste') {
      var c = G.waste.pop();
      return c ? [c] : [];
    }
    if (src.zone === 'foundation') {
      var code = G.foundations[src.i].pop();
      return code ? [{ code: code, up: true }] : [];
    }
    return G.tableau[src.i].splice(src.idx);
  }

  /** Datos de las cartas que se arrastrarian desde un punto dado. */
  function cardsAt(src) {
    if (src.zone === 'waste') {
      var c = G.waste[G.waste.length - 1];
      return c ? [c] : [];
    }
    if (src.zone === 'foundation') {
      var f = G.foundations[src.i];
      return f.length ? [{ code: f[f.length - 1], up: true }] : [];
    }
    return G.tableau[src.i].slice(src.idx);
  }

  /** Envia una carta a la base si cabe (doble clic o boton automatico). */
  function sendToFoundation(src) {
    var cards = cardsAt(src);
    if (cards.length !== 1) return false;
    for (var fi = 0; fi < 4; fi++) {
      if (canToFoundation(cards[0].code, fi)) return doMove(src, { zone: 'foundation', i: fi });
    }
    return false;
  }

  function checkWin() {
    var total = G.foundations.reduce(function (s, f) { return s + f.length; }, 0);
    if (total === 52 && !G.won) {
      G.won = true;
      stopClock();
      // Primero la cascada de cartas; el aviso llega despues, como en el original
      setTimeout(startBounce, 250);
      setTimeout(function () {
        $('sol-win-text').textContent =
          'Terminado en ' + fmtTime(G.elapsed) + ' con ' + G.moves + ' movimientos y ' + G.score + ' puntos.';
        $('ov-sol-win').classList.add('show');
      }, 2600);
    }
  }

  /** Todas las cartas estan descubiertas: se puede resolver solo. */
  function canAuto() {
    if (G.won) return false;
    if (G.stock.length || G.waste.length) return false;
    return G.tableau.every(function (col) { return col.every(function (c) { return c.up; }); });
  }

  function autoComplete() {
    var guard = 0;
    function step() {
      if (G.won || guard++ > 200) return;
      for (var ci = 0; ci < 7; ci++) {
        var col = G.tableau[ci];
        if (!col.length) continue;
        var src = { zone: 'tableau', i: ci, idx: col.length - 1 };
        if (sendToFoundation(src)) { setTimeout(step, 90); return; }
      }
    }
    step();
  }

  // --------------------------------------------------------------- reloj
  function startClock() {
    stopClock();
    G.started = Date.now() - (G.elapsed * 1000);
    tickTimer = setInterval(function () {
      if (!G || G.won) return;
      G.elapsed = Math.floor((Date.now() - G.started) / 1000);
      $('sol-time').textContent = fmtTime(G.elapsed);
    }, 1000);
  }
  function stopClock() { if (tickTimer) clearInterval(tickTimer); tickTimer = null; }
  function fmtTime(s) {
    var m = Math.floor(s / 60);
    return m + ':' + String(s % 60).padStart(2, '0');
  }

  // --------------------------------------------------------------- pintado
  function cardEl(code, extraCls) {
    var c = Cards.makeCard(code, { cls: 'sol-card ' + (extraCls || '') });
    c.style.width = 'var(--scw,86px)';
    c.style.height = 'var(--sch,120px)';
    c.style.setProperty('--cw', 'var(--scw,86px)');
    c.style.setProperty('--ch', 'var(--sch,120px)');
    return c;
  }

  function backEl() {
    var c = Cards.makeCard('back', {});
    c.style.width = 'var(--scw,86px)';
    c.style.height = 'var(--sch,120px)';
    return c;
  }

  var SAVE_KEY = 'cm_solitaire';

  function save() {
    if (!G) return;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        stock: G.stock, waste: G.waste, foundations: G.foundations, tableau: G.tableau,
        draw: G.draw, moves: G.moves, score: G.score, elapsed: G.elapsed,
        passes: G.passes, won: G.won
      }));
    } catch (e) { /* almacenamiento lleno o bloqueado: se juega igual */ }
  }

  function load() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return false;
      var d = JSON.parse(raw);
      if (!d || !d.tableau || d.tableau.length !== 7) return false;
      G = {
        stock: d.stock || [], waste: d.waste || [],
        foundations: d.foundations || [[], [], [], []],
        tableau: d.tableau,
        draw: d.draw || 1, moves: d.moves || 0, score: d.score || 0,
        started: 0, elapsed: d.elapsed || 0, passes: d.passes || 0,
        history: [], won: !!d.won
      };
      document.querySelectorAll('[data-draw]').forEach(function (x) {
        x.classList.toggle('on', +x.dataset.draw === G.draw);
      });
      return true;
    } catch (e) { return false; }
  }

  function render() {
    if (!G) return;
    save();
    $('sol-moves').textContent = G.moves;
    $('sol-score').textContent = G.score;
    $('sol-time').textContent = fmtTime(G.elapsed);
    $('sol-undo').disabled = !G.history.length;
    $('sol-auto').classList.toggle('hidden', !canAuto());

    // Mazo
    var stock = $('sol-stock');
    stock.innerHTML = '';
    if (G.stock.length) {
      var depth = Math.min(3, G.stock.length);
      for (var d = depth - 1; d >= 0; d--) {
        var b = backEl();
        b.style.top = (-d * 1.5) + 'px';
        b.style.left = (d * 1.5) + 'px';
        stock.appendChild(b);
      }
    } else {
      var empty = document.createElement('div');
      empty.className = 'sol-stock-empty';
      empty.innerHTML = G.waste.length ? '↻' : '×';
      stock.appendChild(empty);
    }

    // Descarte: se ven hasta tres, la ultima es la jugable
    var waste = $('sol-waste');
    waste.innerHTML = '';
    var show = G.waste.slice(-3);
    show.forEach(function (c, i) {
      var e = cardEl(c.code);
      e.style.left = (i * Math.round(parseFloat(getCardW()) * 0.26)) + 'px';
      if (i === show.length - 1) {
        e.dataset.src = JSON.stringify({ zone: 'waste' });
      } else {
        e.style.pointerEvents = 'none';
      }
      waste.appendChild(e);
    });

    // Bases
    for (var fi = 0; fi < 4; fi++) {
      var pile = $('sol-f' + fi);
      pile.innerHTML = '';
      var f = G.foundations[fi];
      pile.dataset.suit = f.length ? SUIT_SYM[suit(f[f.length - 1])] : '♣♠';
      if (f.length) {
        if (f.length > 1) pile.appendChild(cardEl(f[f.length - 2]));
        var topc = cardEl(f[f.length - 1]);
        topc.dataset.src = JSON.stringify({ zone: 'foundation', i: fi });
        pile.appendChild(topc);
      }
    }

    // Columnas
    var tab = $('sol-tableau');
    tab.innerHTML = '';
    var cw = parseFloat(getCardH());
    var upStep = Math.round(cw * 0.235);
    var downStep = Math.round(cw * 0.12);
    for (var ci = 0; ci < 7; ci++) {
      var col = document.createElement('div');
      col.className = 'sol-col' + (G.tableau[ci].length ? '' : ' empty');
      col.dataset.zone = 'tableau';
      col.dataset.i = ci;
      var y = 0;
      G.tableau[ci].forEach(function (card, idx) {
        var e = card.up ? cardEl(card.code) : backEl();
        e.style.top = y + 'px';
        if (card.up) e.dataset.src = JSON.stringify({ zone: 'tableau', i: ci, idx: idx });
        else e.style.pointerEvents = 'none';
        col.appendChild(e);
        y += card.up ? upStep : downStep;
      });
      col.style.height = Math.max(parseFloat(getCardH()), y + parseFloat(getCardH())) + 'px';
      tab.appendChild(col);
    }
  }

  function getCardW() {
    return getComputedStyle($('screen-solitaire')).getPropertyValue('--scw') || '86px';
  }
  function getCardH() {
    return getComputedStyle($('screen-solitaire')).getPropertyValue('--sch') || '120px';
  }

  // --------------------------------------------------------------- arrastre
  function onPointerDown(ev) {
    if (!G || G.won) return;
    var cardNode = ev.target.closest ? ev.target.closest('.card[data-src]') : null;

    // Pulsar el mazo roba cartas
    var stockNode = ev.target.closest ? ev.target.closest('#sol-stock') : null;
    if (stockNode) { ev.preventDefault(); drawFromStock(); return; }

    if (!cardNode) return;
    var src = JSON.parse(cardNode.dataset.src);
    var cards = cardsAt(src);
    if (!cards.length || !isSequence(cards)) return;

    ev.preventDefault();

    var rect = cardNode.getBoundingClientRect();
    var layer = $('sol-drag');
    layer.innerHTML = '';
    layer.classList.add('on');
    var step = Math.round(rect.height * 0.235);
    cards.forEach(function (c, i) {
      var e = cardEl(c.code);
      e.style.top = (i * step) + 'px';
      e.style.width = rect.width + 'px';
      e.style.height = rect.height + 'px';
      e.style.setProperty('--cw', rect.width + 'px');
      e.style.setProperty('--ch', rect.height + 'px');
      layer.appendChild(e);
    });

    drag = {
      src: src,
      node: cardNode,
      pointerId: ev.pointerId,
      dx: ev.clientX - rect.left,
      dy: ev.clientY - rect.top,
      moved: false,
      startX: ev.clientX,
      startY: ev.clientY
    };
    cardNode.classList.add('dragging');
    moveLayer(ev.clientX, ev.clientY);

    // Con el dedo, el navegador intenta quedarse el gesto para hacer scroll y
    // dispara pointercancel: capturar el puntero y escuchar la cancelacion
    // evita que la carta se quede a medias.
    try { cardNode.setPointerCapture(ev.pointerId); } catch (_) {}
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);
  }

  /** Suelta el arrastre y deja la mesa como estaba. */
  function endDrag() {
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerCancel);
    const layer = $('sol-drag');
    layer.classList.remove('on');
    layer.innerHTML = '';
    if (drag) {
      if (drag.node) {
        drag.node.classList.remove('dragging');
        try { drag.node.releasePointerCapture(drag.pointerId); } catch (_) {}
      }
    }
    clearHighlights();
    const d = drag;
    drag = null;
    return d;
  }

  function onPointerCancel() {
    if (!drag) return;
    endDrag();
    render();
  }

  function moveLayer(x, y) {
    var layer = $('sol-drag');
    layer.style.transform = 'translate(' + (x - drag.dx) + 'px,' + (y - drag.dy) + 'px)';
  }

  function onPointerMove(ev) {
    if (!drag) return;
    var thr = (ev.pointerType === 'touch') ? 8 : 4;
    if (Math.abs(ev.clientX - drag.startX) > thr || Math.abs(ev.clientY - drag.startY) > thr) drag.moved = true;
    moveLayer(ev.clientX, ev.clientY);
    highlightTarget(ev.clientX, ev.clientY);
  }

  function dropTargetAt(x, y) {
    var layer = $('sol-drag');
    layer.style.display = 'none';
    var node = document.elementFromPoint(x, y);
    layer.style.display = '';
    if (!node || !node.closest) return null;
    var zone = node.closest('[data-zone]');
    if (!zone) return null;
    var z = zone.dataset.zone;
    if (z === 'foundation') return { zone: 'foundation', i: +zone.dataset.i, node: zone };
    if (z === 'tableau') return { zone: 'tableau', i: +zone.dataset.i, node: zone };
    return null;
  }

  function clearHighlights() {
    Array.prototype.forEach.call(document.querySelectorAll('.ok-drop'), function (e) {
      e.classList.remove('ok-drop');
    });
  }

  function highlightTarget(x, y) {
    clearHighlights();
    var t = dropTargetAt(x, y);
    if (!t) return;
    var cards = cardsAt(drag.src);
    if (!cards.length) return;
    var ok = t.zone === 'foundation'
      ? (cards.length === 1 && canToFoundation(cards[0].code, t.i))
      : canToTableau(cards[0].code, t.i);
    if (ok) t.node.classList.add('ok-drop');
  }

  function onPointerUp(ev) {
    if (!drag) { endDrag(); return; }
    var d = endDrag();
    var src = d.src;
    var wasDrag = d.moved;

    if (!wasDrag) {
      // Un clic simple intenta subir la carta a su base
      sendToFoundation(src);
      return;
    }

    var t = dropTargetAt(ev.clientX, ev.clientY);
    if (!t) { render(); return; }
    var cards = cardsAt(src);
    if (!cards.length) { render(); return; }

    if (t.zone === 'foundation' && cards.length === 1 && canToFoundation(cards[0].code, t.i)) {
      doMove(src, t);
    } else if (t.zone === 'tableau' && canToTableau(cards[0].code, t.i)) {
      if (!(src.zone === 'tableau' && src.i === t.i)) doMove(src, t);
      else render();
    } else {
      render();
    }
  }

  // --------------------------------------------------------------- victoria
  /** Las cartas rebotan por la pantalla, como en el solitario de siempre. */
  function startBounce() {
    var cv = $('sol-bounce');
    cv.classList.remove('hidden');
    var ctx = cv.getContext('2d');
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    function size() {
      cv.width = Math.floor(innerWidth * dpr);
      cv.height = Math.floor(innerHeight * dpr);
      cv.style.width = innerWidth + 'px';
      cv.style.height = innerHeight + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    size();

    var w = Math.round(parseFloat(getCardW()));
    var h = Math.round(parseFloat(getCardH()));

    // Cada base se vacia de arriba abajo
    var queue = [];
    for (var fi = 3; fi >= 0; fi--) {
      var pile = $('sol-f' + fi);
      var r = pile.getBoundingClientRect();
      for (var k = 12; k >= 0; k--) {
        queue.push({ code: G.foundations[fi][k], x: r.left, y: r.top });
      }
    }

    var live = [];
    var qi = 0;
    var last = performance.now();

    function spawn() {
      if (qi >= queue.length) return;
      var q = queue[qi++];
      if (!q.code) return;
      live.push({
        code: q.code, x: q.x, y: q.y,
        vx: (Math.random() * 7 + 3) * (Math.random() < 0.5 ? -1 : 1),
        vy: -(Math.random() * 6 + 2)
      });
    }

    var spawnTimer = setInterval(function () {
      spawn();
      if (qi >= queue.length) clearInterval(spawnTimer);
    }, 110);

    var imgs = {};
    function drawCard(c) {
      // Dibujo simple y rapido: fondo claro, borde y el indice en la esquina
      ctx.save();
      ctx.fillStyle = '#fdfaf0';
      ctx.strokeStyle = '#15171d';
      ctx.lineWidth = 2;
      roundRect(ctx, c.x, c.y, w, h, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isRed(c.code) ? '#d8262c' : '#16181e';
      ctx.font = 'bold ' + Math.round(w * 0.3) + 'px monospace';
      ctx.textBaseline = 'top';
      var label = (c.code[0] === 'T' ? '10' : c.code[0]);
      ctx.fillText(label, c.x + w * 0.1, c.y + h * 0.06);
      ctx.font = Math.round(w * 0.46) + 'px serif';
      ctx.textAlign = 'center';
      ctx.fillText(SUIT_SYM[suit(c.code)], c.x + w / 2, c.y + h * 0.36);
      ctx.restore();
    }

    function roundRect(c, x, y, ww, hh, r) {
      c.beginPath();
      c.moveTo(x + r, y);
      c.arcTo(x + ww, y, x + ww, y + hh, r);
      c.arcTo(x + ww, y + hh, x, y + hh, r);
      c.arcTo(x, y + hh, x, y, r);
      c.arcTo(x, y, x + ww, y, r);
      c.closePath();
    }

    function frame(now) {
      var dt = Math.min(2.5, (now - last) / 16.67);
      last = now;
      for (var i = live.length - 1; i >= 0; i--) {
        var c = live[i];
        c.vy += 0.42 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        if (c.y + h > innerHeight) { c.y = innerHeight - h; c.vy *= -0.74; }
        if (c.x < -w * 1.5 || c.x > innerWidth + w * 1.5) live.splice(i, 1);
        else drawCard(c);
      }
      if (live.length || qi < queue.length) bounceAnim = requestAnimationFrame(frame);
      else stopBounce();
    }
    bounceAnim = requestAnimationFrame(frame);
    window.addEventListener('resize', size);
    G._bounceCleanup = function () {
      clearInterval(spawnTimer);
      window.removeEventListener('resize', size);
    };
  }

  function stopBounce() {
    if (bounceAnim) cancelAnimationFrame(bounceAnim);
    bounceAnim = null;
    if (G && G._bounceCleanup) { G._bounceCleanup(); G._bounceCleanup = null; }
    var cv = $('sol-bounce');
    if (cv) {
      cv.classList.add('hidden');
      var ctx = cv.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, cv.width, cv.height);
    }
  }

  // --------------------------------------------------------------- arranque
  function bind() {
    var board = $('sol-board');
    board.addEventListener('pointerdown', onPointerDown);
    board.addEventListener('dblclick', function (ev) {
      var n = ev.target.closest ? ev.target.closest('.card[data-src]') : null;
      if (n) sendToFoundation(JSON.parse(n.dataset.src));
    });
    board.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });

    $('sol-new').onclick = function () { newGame(G ? G.draw : 1); };
    $('sol-undo').onclick = undo;
    $('sol-auto').onclick = autoComplete;
    $('btn-sol-again').onclick = function () { $('ov-sol-win').classList.remove('show'); stopBounce(); newGame(G.draw); };
    $('btn-sol-close').onclick = function () { $('ov-sol-win').classList.remove('show'); };

    Array.prototype.forEach.call(document.querySelectorAll('[data-draw]'), function (t) {
      t.onclick = function () {
        var d = +t.dataset.draw;
        document.querySelectorAll('[data-draw]').forEach(function (x) {
          x.classList.toggle('on', +x.dataset.draw === d);
        });
        newGame(d);
      };
    });

    document.addEventListener('keydown', function (e) {
      if (!$('screen-solitaire').classList.contains('active')) return;
      if (/input|textarea/i.test(e.target.tagName || '')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
      if (e.key === ' ') { e.preventDefault(); drawFromStock(); }
    });

    window.addEventListener('resize', function () { if (G && $('screen-solitaire').classList.contains('active')) render(); });
  }

  global.Solitaire = {
    start: function () {
      if (!G) {
        // Si habia una partida a medias se recupera tal cual estaba
        if (load()) { render(); startClock(); }
        else newGame(1);
      } else { render(); startClock(); }
    },
    stop: function () { stopClock(); stopBounce(); },
    isActive: function () { return !!G; },
    getState: function () { return G ? JSON.parse(JSON.stringify(G)) : null; },
    loadSaved: function () { if (load()) { render(); startClock(); return true; } return false; },
    init: bind
  };
})(window);
