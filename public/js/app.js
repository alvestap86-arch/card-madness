/* ===========================================================================
   app.js — Logica del cliente: conexion, lobby, sala y mesa.
   =========================================================================== */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  };
  var esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  // ------------------------------------------------------------------ estado
  var S = {
    ws: null,
    connected: false,
    playerId: null,
    token: localStorage.getItem('pp_token') || null,
    roomId: null,
    roomCode: null,
    state: null,
    rooms: [],
    createVis: 'public',
    createMode: 'holdem',
    selectedDiscards: [],
    pendingJoin: null,
    lastTurnId: null,
    raiseValue: 0,
    raiseDirty: false,
    bjBet: 50,
    bjDirty: false,
    sdTimer: null,
    reconnectDelay: 800
  };

  var lastShownHand = -1;

  var MODE_SHORT = { holdem: "TEXAS HOLD'EM", draw: '5 CARTAS', blackjack: 'BLACKJACK', flip7: 'FLIP 7', uno: 'UNO', liar: 'MENTIROSO', domino: 'DOMINO', pool: 'BILLAR', golf: 'MINIGOLF', hockey: 'HOCKEY' };
  var MODE_NAME = { holdem: "Texas Hold'em", draw: 'Cinco cartas', blackjack: 'Blackjack' };

  var RULES_COMMON =
    '<p><b class="t-gold">Tiempo</b><br>30 segundos por turno. Si se agota se juega la opcion mas segura ' +
    'automaticamente.</p>' +
    '<p><b class="t-gold">Abandonar</b><br>Puedes salir de la mesa cuando quieras desde el boton de la izquierda.</p>';

  var MODE_TEXT = {
    holdem: 'Cada jugador recibe 2 cartas propias y se reparten 5 cartas comunes en la mesa. Gana la mejor combinacion de 5 entre las 7 disponibles.',
    draw: 'Cada jugador recibe 5 cartas ocultas. Hay una ronda de apuestas, despues puedes cambiar las cartas que quieras y se juega una segunda ronda.',
    blackjack: 'Todos juegan contra la banca. Apuesta, recibe dos cartas y acercate a 21 sin pasarte. Puedes pedir, plantarte, doblar o separar parejas. El blackjack paga 3:2.'
  };

  // --------------------------------------------------------------- animacion
  var REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Marca un numero que acaba de cambiar para que de un pequeno salto. */
  function setNum(id, value) {
    var e = $(id);
    if (!e) return;
    var txt = String(value);
    if (e.textContent === txt) return;
    e.textContent = txt;
    if (REDUCED) return;
    e.classList.remove('pop');
    void e.offsetWidth;
    e.classList.add('pop');
  }

  /** Lanza una ficha desde un elemento hasta el bote. */
  function flyChip(fromEl, n) {
    if (REDUCED || !fromEl) return;
    var target = $('pot-value');
    if (!target) return;
    var a = fromEl.getBoundingClientRect();
    var b = target.getBoundingClientRect();
    var count = Math.max(1, Math.min(4, n || 1));
    for (var i = 0; i < count; i++) {
      (function (k) {
        setTimeout(function () {
          var chip = document.createElement('div');
          chip.className = 'chip-fly';
          var sx = a.left + a.width / 2 - 10 + (Math.random() * 16 - 8);
          var sy = a.top + a.height / 2 - 10 + (Math.random() * 16 - 8);
          chip.style.left = sx + 'px';
          chip.style.top = sy + 'px';
          chip.style.setProperty('--dx', (b.left + b.width / 2 - 10 - sx) + 'px');
          chip.style.setProperty('--dy', (b.top + b.height / 2 - 10 - sy) + 'px');
          document.body.appendChild(chip);
          chip.addEventListener('animationend', function () { chip.remove(); });
          setTimeout(function () { if (chip.parentNode) chip.remove(); }, 1400);
        }, k * 70);
      })(i);
    }
  }

  /** Cartas presentes en el estado anterior, por jugador. */
  function prevCardsOf(prev, playerId) {
    if (!prev || !prev.game) return null;
    if (prev.you && prev.you.id === playerId) return prev.you.cards || [];
    var p = (prev.game.players || []).filter(function (x) { return x.id === playerId; })[0];
    return p ? (p.cards || []) : null;
  }

  // --------------------------------------------------------------- conexion
  function serverUrl() {
    var q = new URLSearchParams(location.search).get('server');
    if (q) return q;
    if (window.POKER_SERVER) return window.POKER_SERVER;
    var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    return proto + location.host + '/ws';
  }

  function connect() {
    var url;
    try { url = serverUrl(); } catch (e) { return; }
    setConn(false, 'Conectando...');
    try { S.ws = new WebSocket(url); }
    catch (e) { setConn(false, 'No se pudo conectar'); return scheduleReconnect(); }

    S.ws.onopen = function () {
      S.connected = true;
      S.reconnectDelay = 800;
      setConn(true, 'Conectado');
      send({ t: 'hello', name: getName(), token: S.token });
    };
    S.ws.onmessage = function (ev) {
      var m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      onMessage(m);
    };
    S.ws.onclose = function () {
      S.connected = false;
      setConn(false, 'Sin conexion. Reintentando...');
      scheduleReconnect();
    };
    S.ws.onerror = function () { };
  }

  function scheduleReconnect() {
    setTimeout(connect, S.reconnectDelay);
    S.reconnectDelay = Math.min(S.reconnectDelay * 1.6, 8000);
  }

  function send(msg) {
    if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(msg));
  }

  function setConn(on, text) {
    $('conn-dot').className = 'dot' + (on ? ' on' : '');
    $('conn-text').textContent = text;
    $('conn-state').classList.toggle('bad', !on);
  }

  // ------------------------------------------------------- registro de juegos
  /** Utilidades que se ceden a cada modulo de juego. */
  var H = {
    $: $, el: el, esc: esc,
    send: function (m) { send(m); },
    setNum: function (id, v) { setNum(id, v); },
    get REDUCED() { return REDUCED; },
    me: function () { return S.playerId; },
    state: function () { return S.state; }
  };

  function gameUI(mode) {
    return (window.GameUI && window.GameUI[mode]) || null;
  }

  /** Muestra el area de la mesa que corresponde al juego. */
  function setArea(id) {
    var areas = document.querySelectorAll('#screen-game .table-inner');
    Array.prototype.forEach.call(areas, function (a) {
      a.classList.toggle('hidden', a.id !== id);
    });
  }

  // ---------------------------------------------------------------- mensajes
  function onMessage(m) {
    switch (m.t) {
      case 'welcome': break;
      case 'rooms': S.rooms = m.list || []; renderRoomList(); break;
      case 'joined':
        S.roomId = m.roomId; S.playerId = m.playerId; S.roomCode = m.code;
        if (m.token) { S.token = m.token; localStorage.setItem('pp_token', m.token); }
        lastShownHand = -1;
        lastBJRound = -1;
        lastModRound = -1;
        S.selectedDiscards = [];
        S.lastTurnId = null;
        clearChat();
        showScreen('room');
        break;
      case 'chatHistory':
        clearChat();
        (m.list || []).forEach(addChatMsg);
        break;
      case 'chat': addChatMsg(m.msg); break;
      case 'state': applyState(m.state); break;
      case 'error': toast(m.msg); break;
      case 'rebuyOffer': $('ov-rebuy').classList.add('show'); break;
      case 'leftTable':
      case 'left':
        $('room-chat').classList.remove('open');
        S.roomId = null; S.playerId = null; S.state = null;
        $('ov-rebuy').classList.remove('show');
        $('ov-showdown').classList.remove('show');
        showScreen('home');
        send({ t: 'listRooms' });
        break;
      case 'rt': {
        // Mensajes de tiempo real: van directos al modulo del juego, sin
        // pasar por el estado de la sala ni redibujar nada mas.
        var ui = S.state && S.state.game ? gameUI(S.state.game.mode) : null;
        if (ui && ui.net) ui.net(m, H);
        break;
      }
      case 'pong': break;
    }
  }

  var lastHandSeen = -1;
  function applyState(st) {
    var prev = S.state;
    S.state = st;
    if (st.game && st.game.handNumber !== lastHandSeen) {
      lastHandSeen = st.game.handNumber;
      S.selectedDiscards = [];
      S.raiseDirty = false;
    }
    if (st.room) { S.roomId = st.room.id; S.roomCode = st.room.code; }
    if (st.you) S.playerId = st.you.id;

    if (st.room.phase === 'playing') {
      if (document.querySelector('#screen-game.active') === null) showScreen('game');
      renderGame(prev);
    } else {
      if (document.querySelector('#screen-room.active') === null) showScreen('room');
      renderRoom();
    }
    if (st.you && st.you.awaitingRebuy) $('ov-rebuy').classList.add('show');
    else $('ov-rebuy').classList.remove('show');
  }

  // ---------------------------------------------------------------- pantallas
  function showScreen(name) {
    ['home', 'room', 'game', 'solitaire'].forEach(function (n) {
      $('screen-' + n).classList.toggle('active', n === name);
    });
    if (name === 'home') { send({ t: 'listRooms' }); }
    if (name === 'room') renderRoom();
    if (name === 'solitaire') { if (window.Solitaire) window.Solitaire.start(); }
    else if (window.Solitaire) window.Solitaire.stop();
  }

  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.remove('show'); }, 3200);
  }

  function getName() {
    var v = ($('inp-name').value || '').trim();
    if (!v) v = 'Jugador' + Math.floor(Math.random() * 900 + 100);
    return v.slice(0, 16);
  }

  // =========================================================== INICIO
  function renderRoomList() {
    var box = $('room-list');
    box.innerHTML = '';
    var list = S.rooms;
    if (!list.length) {
      box.appendChild(el('div', 'empty-note', 'No hay salas abiertas.<br>Crea la primera.'));
      return;
    }
    list.forEach(function (r) {
      var item = el('div', 'room-item');
      var left = el('div', 'ri-name');
      left.appendChild(el('div', 'ri-title',
        (r.isPrivate ? '<span class="badge-lock">&#128274;</span> ' : '') + esc(r.name)));
      left.appendChild(el('div', 'ri-meta',
        (r.mode === 'holdem' ? "Texas Hold'em" : '5 cartas') +
        ' &middot; ' + (r.phase === 'playing' ? '<span class="t-green">en juego</span>' : 'en espera') +
        ' &middot; ' + esc(r.host)));
      item.appendChild(left);
      item.appendChild(el('span', 'room-count' + (r.players >= r.max ? ' full' : ''), r.players + '/' + r.max));
      var btn = el('button', 'btn btn-sm ' + (r.players >= r.max ? '' : 'btn-blue'), r.players >= r.max ? 'LLENA' : 'ENTRAR');
      btn.disabled = r.players >= r.max;
      btn.onclick = function () { tryJoin(r); };
      item.appendChild(btn);
      box.appendChild(item);
    });
  }

  function tryJoin(r) {
    if (r.isPrivate) {
      S.pendingJoin = r.id;
      $('inp-join-code').value = '';
      $('ov-join').classList.add('show');
      setTimeout(function () { $('inp-join-code').focus(); }, 60);
    } else {
      send({ t: 'joinRoom', roomId: r.id, name: getName(), token: S.token });
    }
  }

  // =========================================================== SALA (LOBBY)
  function renderRoom() {
    var st = S.state;
    if (!st) return;
    $('room-title').textContent = st.room.name.toUpperCase();
    $('room-players-count').textContent = st.lobby.length + '/' + st.room.max;
    var chip = $('room-code-chip');
    if (st.room.isPrivate) { chip.classList.remove('hidden'); chip.textContent = st.room.code; }
    else chip.classList.add('hidden');

    // modo
    var isHost = st.you && st.you.isHost;
    Array.prototype.forEach.call(document.querySelectorAll('#room-mode-group .toggle'), function (t) {
      t.classList.toggle('on', t.dataset.rmode === st.room.mode);
      t.classList.toggle('blue', t.dataset.rmode === 'holdem');
      t.style.cursor = isHost ? 'pointer' : 'not-allowed';
      t.style.opacity = isHost ? '1' : '.75';
    });
    var rui = gameUI(st.room.mode);
    $('room-mode-desc').textContent = (rui && rui.desc) || MODE_TEXT[st.room.mode] || '';
    $('room-mode-note').textContent = isHost ? 'Eres el anfitrion: puedes cambiar el modo.' : 'Solo el anfitrion puede cambiar el modo.';

    // asientos
    var grid = $('seat-grid');
    grid.innerHTML = '';
    st.lobby.forEach(function (p, si) {
      var s = el('div', 'seat' + (p.id === S.playerId ? ' me' : '') + (REDUCED ? '' : ' seat-in'));
      s.style.setProperty('--d', si);
      if (p.id === st.room.hostId) s.appendChild(el('span', 'host-star', '&#9733;'));
      var av = el('div', 's-av', Cards.initials(p.name));
      av.style.background = Cards.avatarColor(p.name);
      s.appendChild(av);
      s.appendChild(el('div', 's-name', esc(p.name) + (p.id === S.playerId ? ' (tu)' : '')));
      s.appendChild(el('div', 's-chips', p.chips + ' fichas'));
      s.appendChild(el('div', 's-ready ' + (p.ready ? 'yes' : 'no'), p.ready ? 'LISTO' : 'ESPERANDO'));
      if (!p.connected) s.appendChild(el('div', 't-red', 'desconectado'));
      grid.appendChild(s);
    });
    for (var i = st.lobby.length; i < st.room.max; i++) {
      var e = el('div', 'seat empty');
      e.appendChild(el('div', 's-av', '?'));
      e.appendChild(el('div', 's-name', 'LIBRE'));
      grid.appendChild(e);
    }

    // boton listo
    var me = st.lobby.filter(function (p) { return p.id === S.playerId; })[0];
    var ready = me && me.ready;
    var btn = $('btn-ready');
    btn.textContent = ready ? 'CANCELAR LISTO' : 'ESTOY LISTO';
    btn.className = 'btn ' + (ready ? 'btn-red' : 'btn-green');
    // Hay juegos que se pueden jugar en solitario (blackjack, billar,
    // minigolf): el minimo lo marca el motor, no un 2 fijo.
    var minimo = (st.room && st.room.min) || 2;
    btn.disabled = st.lobby.length < minimo;
    if (st.lobby.length < minimo) btn.textContent = 'FALTAN JUGADORES';

    // cuenta atras
    var cd = $('countdown-box');
    if (st.room.phase === 'countdown' && st.room.countdownEnd) {
      cd.classList.remove('hidden');
      tickCountdown(st.room.countdownEnd);
    } else cd.classList.add('hidden');
  }

  var cdTimer = null;
  function tickCountdown(end) {
    clearInterval(cdTimer);
    function upd() {
      var left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      $('countdown-text').textContent = 'LA PARTIDA EMPIEZA EN ' + left + '...';
      if (left <= 0) clearInterval(cdTimer);
    }
    upd();
    cdTimer = setInterval(upd, 200);
  }

  // =========================================================== CHAT
  function clearChat() { $('chat-log').innerHTML = ''; $('chat-log-2').innerHTML = ''; }

  function addChatMsg(msg) {
    [$('chat-log'), $('chat-log-2')].forEach(function (box) {
      if (!box) return;
      var d = el('div', 'msg' + (msg.kind === 'system' ? ' system' : '') + (REDUCED ? '' : ' msg-in'));
      if (msg.kind === 'system') d.textContent = msg.text;
      else if (msg.kind === 'image') {
        d.innerHTML = '<span class="who">' + esc(msg.from) + '</span>';
        var img = new Image();
        img.src = msg.image;
        img.alt = 'imagen enviada por ' + msg.from;
        img.onclick = function () {
          $('img-viewer').classList.add('show');
          $('img-viewer').querySelector('img').src = msg.image;
        };
        d.appendChild(img);
      } else {
        d.innerHTML = '<span class="who">' + esc(msg.from) + '</span>' + esc(msg.text);
      }
      box.appendChild(d);
      box.scrollTop = box.scrollHeight;
      while (box.children.length > 80) box.removeChild(box.firstChild);
    });
  }

  function sendChat(inputEl) {
    var v = (inputEl.value || '').trim();
    if (!v) return;
    send({ t: 'chat', text: v });
    inputEl.value = '';
  }

  function pickImage() {
    $('file-img').value = '';
    $('file-img').click();
  }

  $('file-img').onchange = function () {
    var f = this.files && this.files[0];
    if (!f) return;
    if (!/^image\//.test(f.type)) return toast('Eso no es una imagen');
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        // Reescala para no saturar la red
        var max = 640;
        var w = img.width, h = img.height;
        if (w > max || h > max) {
          var k = Math.min(max / w, max / h);
          w = Math.round(w * k); h = Math.round(h * k);
        }
        var cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        var q = 0.82, data = cv.toDataURL('image/jpeg', q);
        while (data.length > 280 * 1024 && q > 0.3) { q -= 0.12; data = cv.toDataURL('image/jpeg', q); }
        if (data.length > 380 * 1024) return toast('La imagen es demasiado grande');
        send({ t: 'chat', image: data });
      };
      img.onerror = function () { toast('No se pudo leer la imagen'); };
      img.src = reader.result;
    };
    reader.readAsDataURL(f);
  };

  // =========================================================== MESA
  function renderGame(prev) {
    var st = S.state, g = st.game, you = st.you;
    if (!g || !you) return;

    $('sb-mode').textContent = MODE_SHORT[g.mode] || g.mode.toUpperCase();
    // Los juegos nuevos reaprovechan estos huecos con otros rotulos, asi que
    // al volver a una mesa de cartas hay que devolverles el suyo.
    $('sb-handbox').querySelector('.cap').textContent = 'TU MANO';
    $('sb-chips').parentElement.querySelector('.cap').textContent = 'TUS FICHAS';
    $('sb-bet').parentElement.querySelector('.cap').textContent = 'TU APUESTA';
    setNum('sb-pot', g.pot);
    setNum('pot-value', g.pot);
    setNum('sb-chips', you.chips);
    $('sb-bet').textContent = you.bet;
    $('sb-hand-n').textContent = g.handNumber;
    $('sb-stage').textContent = g.stageLabel.toUpperCase();
    if (g.mode === 'blackjack') {
      $('pot-label').textContent = 'EN JUEGO';
      $('sb-blinds').textContent = 'MIN ' + (g.minBet || 10);
      $('sb-blinds').previousElementSibling.textContent = 'APUESTA MINIMA';
      $('sb-pot').previousElementSibling.textContent = 'EN JUEGO';
      $('sb-tocall').parentElement.querySelector('.cap').textContent = 'CRUPIER';
      $('sb-tocall').textContent = (g.dealer && g.dealer.cards.length)
        ? (g.dealer.revealed ? g.dealer.shownValue : g.dealer.shownValue + '+') : '-';
      $('sb-hand-n').parentElement.querySelector('.cap').textContent = 'RONDA';
    } else {
      $('pot-label').textContent = 'BOTE';
      $('sb-blinds').textContent = g.smallBlind + ' / ' + g.bigBlind;
      $('sb-blinds').previousElementSibling.textContent = 'CIEGAS';
      $('sb-pot').previousElementSibling.textContent = 'BOTE';
      $('sb-tocall').parentElement.querySelector('.cap').textContent = 'PARA IGUALAR';
      $('sb-tocall').textContent = you.toCall;
      $('sb-hand-n').parentElement.querySelector('.cap').textContent = 'MANO';
    }
    $('sb-alive').textContent = g.players.filter(function (p) { return p.inHand; }).length;
    $('stage-chip').textContent = g.stageLabel.toUpperCase();
    $('deck-count').textContent = g.deckLeft;
    $('me-name').textContent = you.name.toUpperCase();
    setNum('me-chips', you.chips);

    var meRow = g.players.filter(function (p) { return p.id === you.id; })[0];
    var statusTxt = '';
    if (g.mode === 'blackjack') {
      if (you.awaitingRebuy) statusTxt = 'Sin fichas';
      else if (you.netLast) statusTxt = '';
      else if (!you.inHand && g.handActive) statusTxt = 'Fuera de esta ronda';
    } else {
      if (meRow && meRow.isDealer) statusTxt = 'Repartes (D)';
      if (you.folded) statusTxt = 'Te has plantado';
      else if (you.allIn) statusTxt = 'ALL-IN';
      else if (!you.inHand) statusTxt = 'Fuera de esta mano';
    }
    $('me-status').textContent = statusTxt || ' ';

    // Juegos con modulo propio: se les cede la mesa entera
    var ui = gameUI(g.mode);
    if (ui) {
      setArea(ui.area);
      ui.sidebar(g, you, H);
      ui.render(g, you, prev, H);
      renderLog(g);
      handleModResults(g, ui);
      var moment = !!(you.canAct || you.mustTarget);
      var mtag = you.mustTarget ? 'target' : g.turnId;
      if (moment && S.lastTurnId !== mtag) { pulseMsg(); beep(); }
      S.lastTurnId = moment ? mtag : g.turnId;
      return;
    }
    setArea('area-classic');

    var isBJ = g.mode === 'blackjack';
    $('dealer-area').classList.toggle('hidden', !isBJ);
    $('community').classList.toggle('hidden', isBJ);
    $('deck-area').style.visibility = isBJ ? 'hidden' : '';

    renderOpponents(g, prev);
    animateBets(g, prev);

    if (isBJ) {
      renderMyHandName_BJ(you);
      renderDealer(g, prev);
      renderMyHandsBJ(you, g, prev);
      renderActionsBJ(you, g);
    } else {
      renderMyHandName(you, g);
      renderCommunity(g, prev);
      renderMyCards(you, g, prev);
      renderActions(you, g);
    }
    renderLog(g);
    if (isBJ) handleBJResults(g); else handleShowdown(g);

    // aviso de turno
    var myMoment = isBJ ? (g.turnId === you.id || you.needsBet) : (g.turnId === you.id);
    var tag = isBJ ? (you.needsBet ? 'bet' : g.turnId) : g.turnId;
    if (myMoment && S.lastTurnId !== tag) { flashTurn(); pulseMsg(); beep(); }
    S.lastTurnId = myMoment ? tag : g.turnId;

    // mensaje central
    $('table-msg').textContent = isBJ ? centerMsgBJ(g, you) : centerMsgPoker(g, you);
  }

  function centerMsgPoker(g, you) {
    if (!g.handActive && g.showdown) return '';
    if (g.stage === 'draw') return you.discardDone ? 'Esperando al resto...' : 'Elige las cartas que quieres cambiar';
    if (g.turnId === you.id) return 'ES TU TURNO';
    if (g.turnId) {
      var tp = g.players.filter(function (p) { return p.id === g.turnId; })[0];
      return tp ? 'Turno de ' + tp.name : '';
    }
    return '';
  }

  function centerMsgBJ(g, you) {
    if (g.stage === 'betting') return you.needsBet ? 'Haz tu apuesta' : 'Esperando al resto de apuestas...';
    if (g.stage === 'dealer') return 'Juega el crupier';
    if (g.stage === 'payout' || !g.handActive) return '';
    if (g.turnId === you.id) return 'ES TU TURNO';
    if (g.turnId) {
      var tp = g.players.filter(function (p) { return p.id === g.turnId; })[0];
      return tp ? 'Turno de ' + tp.name : '';
    }
    return '';
  }

  // ------------------------------------------------------------- blackjack
  function bjValueText(h) {
    if (h.blackjack) return 'BJ';
    if (h.busted) return String(h.value);
    return (h.soft && h.value <= 21 ? '' : '') + h.value;
  }

  function renderMyHandName_BJ(you) {
    var hs = you.hands || [];
    if (!hs.length) {
      $('sb-hand').textContent = '\u2014';
      $('sb-hand-sub').textContent = you.needsBet ? 'Elige tu apuesta' : 'Esperando reparto';
      return;
    }
    var h = hs.filter(function (x) { return x.active; })[0] || hs[0];
    $('sb-hand').textContent = h.blackjack ? 'BLACKJACK' : (h.busted ? 'Te pasas (' + h.value + ')' : h.value + (h.soft ? ' blando' : ''));
    $('sb-hand-sub').textContent = h.cards.map(Cards.cardName).join(' ');
  }

  function renderDealer(g, prev) {
    var box = $('dealer-cards');
    var d = g.dealer || { cards: [] };
    var prevN = prev && prev.game && prev.game.dealer ? (prev.game.dealer.cards || []).length : 0;
    var prevRevealed = prev && prev.game && prev.game.dealer ? prev.game.dealer.revealed : false;
    box.innerHTML = '';
    (d.cards || []).forEach(function (c, i) {
      var isNew = !REDUCED && (i >= prevN || (d.revealed && !prevRevealed && i === 1));
      var card = Cards.makeCard(c || 'back', { size: 'md', cls: isNew ? 'card-flip' : '' });
      if (isNew) card.style.setProperty('--d', Math.max(0, i - prevN));
      box.appendChild(card);
    });
    var v = $('dealer-value');
    v.className = 'dealer-val' + (d.busted ? ' bust' : (d.blackjack ? ' bj' : ''));
    if (!d.cards || !d.cards.length) v.textContent = '\u2014';
    else if (d.blackjack) v.textContent = 'BJ';
    else v.textContent = d.shownValue + (d.revealed ? '' : '+');
  }

  function renderMyHandsBJ(you, g, prev) {
    var box = $('me-cards');
    box.innerHTML = '';
    var hands = you.hands || [];
    if (!hands.length) {
      box.appendChild(el('div', 't-dim',
        you.awaitingRebuy ? 'Sin fichas' : (you.needsBet ? 'Apuesta para entrar en la ronda' : 'Fuera de esta ronda')));
      return;
    }
    var row = el('div', 'hands-row');
    var beforeHands = (prev && prev.you && prev.you.hands) || [];
    hands.forEach(function (h, hi) {
      var grp = el('div', 'hand-group' +
        (h.active ? ' active' : '') +
        (h.done && !h.busted ? ' done' : '') +
        (h.busted ? ' busted' : ''));
      var cards = el('div', 'hand-cards');
      var before = (beforeHands[hi] || {}).cards || [];
      var nd = 0;
      h.cards.forEach(function (code) {
        var isNew = !REDUCED && before.indexOf(code) === -1;
        var c = Cards.makeCard(code, { size: hands.length > 1 ? 'md' : 'lg', cls: isNew ? 'card-deal' : '' });
        if (isNew) c.style.setProperty('--d', nd++);
        cards.appendChild(c);
      });
      grp.appendChild(cards);
      var meta = el('div', 'hand-meta');
      var cls = h.busted ? ' bust' : (h.blackjack ? ' bj' : (h.result === 'win' ? ' win' : (h.result === 'push' ? ' push' : '')));
      meta.appendChild(el('span', 'hand-val' + cls, bjValueText(h)));
      if (h.bet) meta.appendChild(el('span', 'hand-bet', h.bet + ' \u25CF'));
      if (h.result) {
        var L = { win: 'GANA', lose: 'PIERDE', push: 'EMPATE', bust: 'TE PASAS', blackjack: 'BLACKJACK' };
        meta.appendChild(el('span', 'hand-res ' + h.result, L[h.result] || h.result));
      }
      grp.appendChild(meta);
      row.appendChild(grp);
    });
    box.appendChild(row);
  }

  function renderActionsBJ(you, g) {
    $('bet-panel').classList.add('hidden');
    $('discard-panel').classList.add('hidden');
    var betP = $('bj-bet-panel'), playP = $('bj-play-panel');
    var betting = g.stage === 'betting' && you.needsBet;
    betP.classList.toggle('hidden', !betting);
    playP.classList.toggle('hidden', betting || g.stage !== 'player');

    if (betting) {
      var sl = $('bj-slider');
      var max = Math.max(you.minBet, you.maxBet);
      sl.min = you.minBet; sl.max = max; sl.step = 5;
      if (!S.bjDirty || S.bjBet < you.minBet || S.bjBet > max) {
        S.bjBet = Math.min(max, you.lastBet || 50);
        if (S.bjBet < you.minBet) S.bjBet = you.minBet;
      }
      sl.value = S.bjBet;
      $('bj-amount').textContent = S.bjBet;
      $('btn-bj-bet').textContent = 'APOSTAR ' + S.bjBet;
      $('btn-bj-bet').disabled = you.maxBet < you.minBet;
      return;
    }
    if (g.stage !== 'player') return;
    var can = you.can || {};
    $('btn-bj-hit').disabled = !can.hit;
    $('btn-bj-stand').disabled = !can.stand;
    $('btn-bj-double').disabled = !can.double;
    $('btn-bj-split').disabled = !can.split;
  }

  var lastBJRound = -1;
  function handleBJResults(g) {
    if (g.handActive || !g.results || g.results.empty) return;
    if (lastBJRound === g.handNumber) return;
    lastBJRound = g.handNumber;

    var ov = $('ov-showdown'), list = $('sd-list'), com = $('sd-community');
    list.innerHTML = ''; com.innerHTML = '';
    $('sd-title').textContent = 'RESULTADO DE LA RONDA';

    var d = g.results.dealer;
    if (d) {
      (d.cards || []).forEach(function (c) { com.appendChild(Cards.makeCard(c, { size: 'sm' })); });
      com.appendChild(el('span', 'hand-val' + (d.busted ? ' bust' : ''),
        'CRUPIER ' + (d.blackjack ? 'BJ' : d.value)));
    }
    (g.results.players || []).forEach(function (p) {
      p.hands.forEach(function (h, i) {
        var row = el('div', 'sd-row' + (h.result === 'win' || h.result === 'blackjack' ? ' win' : ''));
        row.appendChild(el('div', 'sd-name', esc(p.name) + (p.hands.length > 1 ? ' #' + (i + 1) : '')));
        var cb = el('div', 'sd-cards');
        h.cards.forEach(function (c) { cb.appendChild(Cards.makeCard(c, { size: 'sm' })); });
        row.appendChild(cb);
        var L = { win: 'Gana', lose: 'Pierde', push: 'Empate', bust: 'Se pasa', blackjack: 'Blackjack' };
        row.appendChild(el('div', 'sd-hand', (L[h.result] || '') + ' con ' + h.value));
        var net = h.payout - h.bet;
        row.appendChild(el('div', 'sd-amt', net > 0 ? '+' + net : (net < 0 ? String(net) : '0')));
        list.appendChild(row);
      });
    });
    ov.classList.add('show');
    clearTimeout(S.sdTimer);
    S.sdTimer = setTimeout(function () { ov.classList.remove('show'); }, 5600);
  }

  function renderMyHandName(you, g) {
    var codes = (you.cards || []).slice();
    if (g.mode === 'holdem') codes = codes.concat(g.community || []);
    if (codes.length >= 5) {
      var ev = Evaluator.best(codes);
      var ORD = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };
      var best = (ev.codes || []).slice().sort(function (a, b) { return ORD[b[0]] - ORD[a[0]]; });
      $('sb-hand').textContent = Evaluator.describe(ev);
      $('sb-hand-sub').textContent = best.map(Cards.cardName).join(' ');
    } else if (codes.length > 0) {
      var R = { T: '10' };
      $('sb-hand').textContent = codes.map(Cards.cardName).join(' ');
      $('sb-hand-sub').textContent = codes.length === 2 && codes[0][0] === codes[1][0]
        ? 'Pareja servida' : 'Mano incompleta';
    } else {
      $('sb-hand').textContent = '—';
      $('sb-hand-sub').textContent = 'Esperando cartas';
    }
  }

  function renderOpponents(g, prev) {
    var box = $('opponents');
    var me = g.players.filter(function (p) { return p.id === S.playerId; })[0];
    var myIdx = me ? me.seat : 0;
    var others = g.players.slice();
    others.sort(function (a, b) {
      return ((a.seat - myIdx + 99) % g.players.length) - ((b.seat - myIdx + 99) % g.players.length);
    });
    others = others.filter(function (p) { return p.id !== S.playerId; });

    box.innerHTML = '';
    others.forEach(function (p) {
      var o = el('div', 'opp' +
        (g.turnId === p.id ? ' turn' : '') +
        (p.folded ? ' folded' : '') +
        (p.wonLast > 0 && !g.handActive ? ' winner' : ''));
      o.dataset.pid = p.id;

      var top = el('div', 'opp-top');
      var av = el('div', 'opp-av', Cards.initials(p.name));
      av.style.background = Cards.avatarColor(p.name);
      top.appendChild(av);
      var nm = el('div', 'opp-name', esc(p.name));
      if (!p.connected) nm.innerHTML += ' <span class="t-red">&#9888;</span>';
      top.appendChild(nm);
      o.appendChild(top);

      if (p.isDealer) o.appendChild(el('div', 'dealer-chip', 'D'));
      o.appendChild(el('div', 'opp-chips', p.chips + ' ●'));

      if (g.mode === 'blackjack') {
        renderOppBJ(o, p, g);
        box.appendChild(o);
        return;
      }

      var cards = el('div', 'opp-cards' + ((p.cardCount || 0) >= 4 ? ' fan' : ''));
      var hadCards = prev && prev.game
        ? ((prev.game.players || []).filter(function (x) { return x.id === p.id; })[0] || {}).cardCount || 0
        : 0;
      var dealNow = !REDUCED && hadCards === 0 && (p.cardCount || 0) > 0;
      if (p.cards) {
        p.cards.forEach(function (c) { cards.appendChild(Cards.makeCard(c, { size: 'sm' })); });
      } else if (p.inHand && p.cardCount > 0 && !p.folded) {
        for (var i = 0; i < p.cardCount; i++) {
          var cb = Cards.makeCard('back', { size: 'sm', deal: dealNow });
          if (dealNow) cb.style.setProperty('--d', i);
          cards.appendChild(cb);
        }
      } else {
        cards.appendChild(el('div', 't-dim', p.awaitingRebuy ? 'sin fichas' : (p.folded ? 'retirado' : 'fuera')));
      }
      o.appendChild(cards);

      if (p.lastAction) {
        var k = /ALL-IN/.test(p.lastAction) ? 'allin'
              : /PLANTA/.test(p.lastAction) ? 'fold'
              : /SUBE/.test(p.lastAction) ? 'raise'
              : /SIGUE|PASA/.test(p.lastAction) ? 'call' : '';
        o.appendChild(el('div', 'opp-act ' + k, esc(p.lastAction)));
      }
      if (p.bet > 0) o.appendChild(el('div', 'opp-bet', p.bet + ' ●'));

      if (g.turnId === p.id && g.deadline) {
        var bar = el('div', 'timer-bar');
        var fill = el('div', 'timer-fill');
        bar.appendChild(fill);
        o.appendChild(bar);
        registerTimer(fill, g.deadline, g.turnMs);
      }
      box.appendChild(o);
    });
  }

  /** Pinta las manos de un rival en blackjack dentro de su panel. */
  function renderOppBJ(o, p, g) {
    if (p.bet > 0) o.appendChild(el('div', 'opp-bet', p.bet + ' \u25CF'));
    if (p.lastAction) {
      var k = /BLACKJACK/.test(p.lastAction) ? 'raise'
            : /PASA|NO JUEGA/.test(p.lastAction) ? 'fold'
            : /PIDE|DOBLA|SEPARA/.test(p.lastAction) ? 'call' : '';
      o.appendChild(el('div', 'opp-act ' + k, esc(p.lastAction)));
    }
    var hands = p.hands || [];
    if (!hands.length) {
      o.appendChild(el('div', 'bet-waiting',
        p.awaitingRebuy ? 'SIN FICHAS' : (g.stage === 'betting'
          ? (p.betPlaced ? (p.inHand ? 'LISTO' : 'NO JUEGA') : 'APUESTA')
          : 'FUERA')));
      return;
    }
    var wrap = el('div', 'opp-hands');
    hands.forEach(function (h) {
      var line = el('div', 'opp-hand' + (h.active ? ' active' : ''));
      var cs = el('div', 'opp-cards' + (h.cards.length >= 4 ? ' fan' : ''));
      cs.style.minHeight = '0';
      cs.style.marginTop = '0';
      h.cards.forEach(function (c) { cs.appendChild(Cards.makeCard(c, { size: 'sm' })); });
      line.appendChild(cs);
      var cls = h.busted ? ' bust' : (h.blackjack ? ' bj' : '');
      line.appendChild(el('span', 'ohv' + cls, h.blackjack ? 'BJ' : String(h.value)));
      wrap.appendChild(line);
    });
    o.appendChild(wrap);
    if (hands.some(function (h) { return h.active; })) o.classList.add('turn');
  }

  function renderCommunity(g, prev) {
    var box = $('community');
    if (g.mode !== 'holdem') {
      box.innerHTML = '';
      if (!g.handActive && !g.showdown) box.appendChild(el('div', 't-dim', ''));
      return;
    }
    var prevN = prev && prev.game ? (prev.game.community || []).length : 0;
    box.innerHTML = '';
    var winCards = {};
    if (g.showdown && g.showdown.players) {
      g.showdown.players.forEach(function (sp) {
        if (sp.amount > 0) (sp.best || []).forEach(function (c) { winCards[c] = 1; });
      });
    }
    (g.community || []).forEach(function (c, i) {
      var isNew = i >= prevN && !REDUCED;
      var opts = { size: 'md', cls: (winCards[c] ? 'win ' : '') + (isNew ? 'card-flip' : '') };
      var card = Cards.makeCard(c, opts);
      if (isNew) card.style.setProperty('--d', i - prevN);
      box.appendChild(card);
    });
    for (var i = (g.community || []).length; i < 5; i++) {
      var ph = el('div', 'card');
      ph.classList.add('md');
      ph.style.background = 'rgba(0,0,0,.18)';
      ph.style.borderStyle = 'dashed';
      ph.style.borderColor = 'rgba(255,255,255,.18)';
      ph.style.boxShadow = 'none';
      box.appendChild(ph);
    }
  }

  function renderMyCards(you, g, prev) {
    var box = $('me-cards');
    var before = prevCardsOf(prev, you.id) || [];
    var firstDeal = before.length === 0 && (you.cards || []).length > 0;
    var newIdx = 0;
    box.innerHTML = '';
    var canSelect = g.stage === 'draw' && !you.discardDone && you.inHand && !you.folded;
    var winCards = {};
    if (g.showdown && g.showdown.players) {
      g.showdown.players.forEach(function (sp) {
        if (sp.id === you.id && sp.amount > 0) (sp.best || []).forEach(function (c) { winCards[c] = 1; });
      });
    }
    (you.cards || []).forEach(function (code, i) {
      var opts = { size: 'lg', cls: '' };
      if (canSelect) opts.cls = 'clickable';
      if (S.selectedDiscards.indexOf(i) !== -1 && canSelect) opts.cls = (opts.cls || '') + ' sel';
      if (winCards[code]) opts.cls = (opts.cls || '') + ' win';
      if (you.folded) opts.cls = (opts.cls || '') + ' dim';
      var isNew = !REDUCED && before.indexOf(code) === -1;
      if (isNew) opts.cls = (opts.cls || '') + (firstDeal ? ' card-deal' : ' card-swap');
      var c = Cards.makeCard(code, opts);
      if (isNew) c.style.setProperty('--d', newIdx++);
      if (canSelect) {
        c.onclick = function () {
          // Alterna solo esta carta: evita reconstruir la mano entera
          var k = S.selectedDiscards.indexOf(i);
          if (k === -1) S.selectedDiscards.push(i); else S.selectedDiscards.splice(k, 1);
          c.classList.toggle('sel', k === -1);
          updateDiscardUI();
        };
      }
      box.appendChild(c);
    });
    if (!you.cards || !you.cards.length) {
      box.appendChild(el('div', 't-dim', you.awaitingRebuy ? 'Sin fichas' : 'Esperando reparto...'));
    }
  }

  function renderActions(you, g) {
    var betPanel = $('bet-panel'), discPanel = $('discard-panel');
    var isDraw = g.stage === 'draw';
    var myTurn = g.turnId === you.id && !isDraw;
    var canDiscard = isDraw && you.inHand && !you.folded && !you.discardDone;

    discPanel.classList.toggle('hidden', !canDiscard);
    betPanel.classList.toggle('hidden', isDraw);

    if (canDiscard) { updateDiscardUI(); return; }
    if (isDraw) return;

    var fold = $('btn-fold'), call = $('btn-call'), raise = $('btn-raise');
    fold.disabled = call.disabled = raise.disabled = !myTurn;
    $('raise-slider').disabled = !myTurn;
    Array.prototype.forEach.call($('quick-row').children, function (b) { b.disabled = !myTurn; });

    var toCall = you.toCall;
    call.textContent = toCall <= 0 ? 'PASAR'
      : (toCall >= you.chips ? 'ALL-IN ' + you.chips : 'SEGUIR ' + toCall);

    var minTo = Math.min(g.minRaiseTo, you.maxRaiseTo);
    var maxTo = you.maxRaiseTo;
    var sl = $('raise-slider');
    sl.min = minTo; sl.max = Math.max(minTo, maxTo); sl.step = 1;
    if (!S.raiseDirty || S.raiseValue < minTo || S.raiseValue > maxTo) {
      S.raiseValue = minTo;
    }
    sl.value = S.raiseValue;
    $('raise-amount').textContent = S.raiseValue;
    var canRaise = myTurn && maxTo > g.currentBet && you.chips > 0;
    raise.disabled = !canRaise;
    raise.textContent = S.raiseValue >= maxTo ? 'ALL-IN ' + maxTo : 'SUBIR ' + S.raiseValue;
    $('raise-row').style.opacity = canRaise ? '1' : '.5';
  }

  function updateDiscardUI() {
    var n = S.selectedDiscards.length;
    $('discard-count').textContent = n;
    $('btn-discard').textContent = n ? 'CAMBIAR ' + n : 'DESCARTAR';
    $('btn-stand').textContent = n ? 'CANCELAR' : 'ME QUEDO';
  }

  /** Lanza fichas hacia el bote cuando alguien aumenta su apuesta. */
  function animateBets(g, prev) {
    if (REDUCED || !prev || !prev.game) return;
    var before = {};
    (prev.game.players || []).forEach(function (p) { before[p.id] = p.bet || 0; });
    (g.players || []).forEach(function (p) {
      var was = before[p.id];
      if (was === undefined || (p.bet || 0) <= was) return;
      var src = p.id === S.playerId
        ? document.querySelector('#screen-game .me-info')
        : document.querySelector('#opponents .opp[data-pid="' + p.id + '"]');
      var delta = (p.bet || 0) - was;
      flyChip(src, delta >= g.bigBlind * 8 ? 4 : (delta >= g.bigBlind * 3 ? 3 : 2));
    });
  }

  function renderLog(g) {
    var box = $('log-box');
    var lines = g.log || [];
    var sig = lines.length + '|' + (lines[lines.length - 1] || '');
    if (box._sig === sig) return;
    box._sig = sig;
    box.innerHTML = '';
    lines.forEach(function (t) {
      var d = el('div', /^---/.test(t) ? 'hl' : '');
      d.textContent = t;
      box.appendChild(d);
    });
    box.scrollTop = box.scrollHeight;
  }

  // temporizadores visuales -------------------------------------------------
  var timers = [];
  function registerTimer(fill, deadline, total) {
    timers.push({ fill: fill, deadline: deadline, total: total || 30000, start: Date.now() });
  }
  setInterval(function () {
    var now = Date.now();
    timers = timers.filter(function (t) { return document.body.contains(t.fill); });
    timers.forEach(function (t) {
      var left = Math.max(0, t.deadline - now);
      // El total real es el mayor entre lo que quedaba al registrarlo y el limite nominal
      if (!t.span) t.span = Math.max(left, 1);
      var pct = Math.max(0, Math.min(100, (left / t.span) * 100));
      t.fill.style.width = pct + '%';
      t.fill.classList.toggle('low', pct < 34);
    });
  }, 200);

  /** En pantallas pequenas el cartel estorba: late el mensaje central. */
  function pulseMsg() {
    if (REDUCED) return;
    var m = $('table-msg');
    m.classList.remove('pulse');
    void m.offsetWidth;
    m.classList.add('pulse');
  }

  function flashTurn() {
    var b = $('turn-banner');
    b.classList.remove('hidden');
    b.style.animation = 'none';
    void b.offsetWidth;
    b.style.animation = '';
    setTimeout(function () { b.classList.add('hidden'); }, 1500);
  }

  var actx = null;
  function beep() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') return;
      var o = actx.createOscillator(), gn = actx.createGain();
      o.type = 'square'; o.frequency.value = 660;
      gn.gain.value = 0.045;
      o.connect(gn); gn.connect(actx.destination);
      o.start();
      o.frequency.setValueAtTime(880, actx.currentTime + 0.08);
      o.stop(actx.currentTime + 0.16);
    } catch (e) {}
  }

  // resultados de los juegos con modulo ---------------------------------------
  var lastModRound = -1;
  function handleModResults(g, ui) {
    if (g.handActive || !ui.results) return;
    if (lastModRound === g.handNumber) return;
    var r = ui.results(g, H);
    if (!r) return;
    lastModRound = g.handNumber;
    var ov = $('ov-showdown');
    $('sd-title').textContent = r.title;
    $('sd-community').innerHTML = '';
    var list = $('sd-list');
    list.innerHTML = '';
    list.appendChild(r.body);
    ov.classList.add('show');
    clearTimeout(S.sdTimer);
    S.sdTimer = setTimeout(function () { ov.classList.remove('show'); }, r.ms || 5600);
  }

  // showdown ---------------------------------------------------------------
  function handleShowdown(g) {
    if (!g.showdown || g.handActive) return;
    if (lastShownHand === g.handNumber) return;
    lastShownHand = g.handNumber;

    var ov = $('ov-showdown');
    var list = $('sd-list');
    var com = $('sd-community');
    list.innerHTML = ''; com.innerHTML = '';

    if (g.showdown.reveal) {
      $('sd-title').textContent = 'SHOWDOWN';
      (g.showdown.community || []).forEach(function (c) { com.appendChild(Cards.makeCard(c, { size: 'sm' })); });
      (g.showdown.players || []).forEach(function (p) {
        var row = el('div', 'sd-row' + (p.amount > 0 ? ' win' : ''));
        row.appendChild(el('div', 'sd-name', esc(p.name)));
        var cb = el('div', 'sd-cards');
        p.cards.forEach(function (c) {
          cb.appendChild(Cards.makeCard(c, { size: 'sm', cls: (p.best || []).indexOf(c) !== -1 ? 'win' : 'dim' }));
        });
        row.appendChild(cb);
        row.appendChild(el('div', 'sd-hand', esc(p.hand)));
        row.appendChild(el('div', 'sd-amt', p.amount > 0 ? '+' + p.amount : ''));
        list.appendChild(row);
      });
    } else {
      $('sd-title').textContent = 'FIN DE LA MANO';
      (g.showdown.winners || []).forEach(function (w) {
        var row = el('div', 'sd-row win');
        row.appendChild(el('div', 'sd-name', esc(w.name)));
        row.appendChild(el('div', 'sd-hand', 'Se lleva el bote'));
        row.appendChild(el('div', 'sd-amt', '+' + w.amount));
        list.appendChild(row);
      });
    }
    ov.classList.add('show');
    clearTimeout(S.sdTimer);
    S.sdTimer = setTimeout(function () { ov.classList.remove('show'); },
      g.showdown.reveal ? 6200 : 3000);
    S.selectedDiscards = [];
  }

  // =========================================================== EVENTOS UI
  function bind() {
    // nombre persistente
    var saved = localStorage.getItem('pp_name');
    if (saved) $('inp-name').value = saved;
    $('inp-name').oninput = function () { localStorage.setItem('pp_name', this.value); };

    // toggles de creacion
    Array.prototype.forEach.call(document.querySelectorAll('[data-vis]'), function (t) {
      t.onclick = function () {
        S.createVis = t.dataset.vis;
        document.querySelectorAll('[data-vis]').forEach(function (x) {
          x.classList.toggle('on', x.dataset.vis === S.createVis);
        });
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-mode]'), function (t) {
      t.onclick = function () {
        S.createMode = t.dataset.mode;
        document.querySelectorAll('[data-mode]').forEach(function (x) {
          x.classList.toggle('on', x.dataset.mode === S.createMode);
          x.classList.toggle('blue', x.dataset.mode === 'holdem');
        });
        var cui = gameUI(S.createMode);
        $('mode-desc').textContent = (cui && cui.desc) || MODE_TEXT[S.createMode] || '';
      };
    });
    $('mode-desc').textContent = MODE_TEXT.holdem;

    $('btn-create').onclick = function () {
      var rn = ($('inp-room-name').value || '').trim() || (getName() + ' poker');
      localStorage.setItem('pp_name', getName());
      send({
        t: 'createRoom', roomName: rn, isPrivate: S.createVis === 'private',
        mode: S.createMode, name: getName(), token: S.token
      });
    };
    $('btn-solitaire').onclick = function () { showScreen('solitaire'); };
    $('sol-back').onclick = function () { showScreen('home'); };
    $('btn-refresh').onclick = function () { send({ t: 'listRooms' }); };
    $('btn-join-code').onclick = function () {
      var code = ($('inp-code').value || '').trim();
      if (!/^\d{5}$/.test(code)) return toast('El codigo son 5 digitos');
      send({ t: 'joinRoom', code: code, name: getName(), token: S.token });
    };
    $('inp-code').onkeydown = function (e) { if (e.key === 'Enter') $('btn-join-code').click(); };
    $('inp-code').oninput = function () { this.value = this.value.replace(/\D/g, '').slice(0, 5); };

    $('btn-join-confirm').onclick = function () {
      var code = ($('inp-join-code').value || '').trim();
      if (!/^\d{5}$/.test(code)) return toast('El codigo son 5 digitos');
      send({ t: 'joinRoom', roomId: S.pendingJoin, code: code, name: getName(), token: S.token });
      $('ov-join').classList.remove('show');
    };
    $('btn-join-cancel').onclick = function () { $('ov-join').classList.remove('show'); };
    $('inp-join-code').oninput = function () { this.value = this.value.replace(/\D/g, '').slice(0, 5); };
    $('inp-join-code').onkeydown = function (e) { if (e.key === 'Enter') $('btn-join-confirm').click(); };

    // sala
    $('btn-leave-room').onclick = function () { send({ t: 'leaveRoom' }); };
    $('btn-game-leave').onclick = function () {
      if (confirm('Vas a salir de la mesa. Perderas tus fichas de esta partida.')) send({ t: 'leaveRoom' });
    };
    $('btn-ready').onclick = function () {
      var me = (S.state && S.state.lobby || []).filter(function (p) { return p.id === S.playerId; })[0];
      send({ t: 'ready', value: !(me && me.ready) });
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-rmode]'), function (t) {
      t.onclick = function () {
        if (!S.state || !S.state.you || !S.state.you.isHost) return toast('Solo el anfitrion puede cambiar el modo');
        send({ t: 'setMode', mode: t.dataset.rmode });
      };
    });
    $('room-code-chip').onclick = function () {
      var code = this.textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(code).then(function () { toast('Codigo copiado: ' + code); });
      else toast('Codigo: ' + code);
    };

    // chat
    $('btn-chat-send').onclick = function () { sendChat($('chat-input')); };
    $('chat-input').onkeydown = function (e) { if (e.key === 'Enter') sendChat(this); };
    $('btn-chat-img').onclick = pickImage;
    $('btn-chat-send-2').onclick = function () { sendChat($('chat-input-2')); };
    $('chat-input-2').onkeydown = function (e) { if (e.key === 'Enter') sendChat(this); };
    $('btn-chat-img-2').onclick = pickImage;
    $('img-viewer').onclick = function () { this.classList.remove('show'); };

    // acciones de juego
    $('btn-fold').onclick = function () { send({ t: 'action', action: 'fold' }); };
    $('btn-call').onclick = function () {
      var you = S.state && S.state.you;
      send({ t: 'action', action: (you && you.toCall > 0) ? 'call' : 'check' });
    };
    $('btn-raise').onclick = function () {
      var you = S.state && S.state.you;
      if (!you) return;
      if (S.raiseValue >= you.maxRaiseTo) send({ t: 'action', action: 'allin' });
      else send({ t: 'action', action: 'raise', amount: S.raiseValue });
      S.raiseDirty = false;
    };
    $('raise-slider').oninput = function () {
      S.raiseValue = parseInt(this.value, 10) || 0;
      S.raiseDirty = true;
      $('raise-amount').textContent = S.raiseValue;
      var you = S.state && S.state.you;
      if (you) $('btn-raise').textContent = S.raiseValue >= you.maxRaiseTo ? 'ALL-IN ' + you.maxRaiseTo : 'SUBIR ' + S.raiseValue;
    };
    Array.prototype.forEach.call($('quick-row').children, function (b) {
      b.onclick = function () {
        var st = S.state; if (!st) return;
        var g = st.game, you = st.you;
        var minTo = Math.min(g.minRaiseTo, you.maxRaiseTo);
        var v = minTo;
        if (b.dataset.q === 'half') v = Math.round(g.currentBet + (g.pot + you.toCall) * 0.5);
        else if (b.dataset.q === 'pot') v = Math.round(g.currentBet + (g.pot + you.toCall));
        else if (b.dataset.q === 'max') v = you.maxRaiseTo;
        v = Math.max(minTo, Math.min(you.maxRaiseTo, v));
        S.raiseValue = v; S.raiseDirty = true;
        $('raise-slider').value = v;
        $('raise-amount').textContent = v;
        $('btn-raise').textContent = v >= you.maxRaiseTo ? 'ALL-IN ' + you.maxRaiseTo : 'SUBIR ' + v;
      };
    });
    $('btn-discard').onclick = function () {
      send({ t: 'discard', indices: S.selectedDiscards.slice() });
      S.selectedDiscards = [];
    };
    $('btn-stand').onclick = function () {
      if (S.selectedDiscards.length) {
        // Hay cartas marcadas: el boton deshace la seleccion
        S.selectedDiscards = [];
        Array.prototype.forEach.call($('me-cards').children, function (c) { c.classList.remove('sel'); });
        updateDiscardUI();
        return;
      }
      send({ t: 'discard', indices: [] });
    };

    // blackjack
    $('bj-slider').oninput = function () {
      S.bjBet = parseInt(this.value, 10) || 10;
      S.bjDirty = true;
      $('bj-amount').textContent = S.bjBet;
      $('btn-bj-bet').textContent = 'APOSTAR ' + S.bjBet;
    };
    Array.prototype.forEach.call($('bj-quick').children, function (b) {
      b.onclick = function () {
        var you = S.state && S.state.you; if (!you) return;
        var v = b.dataset.b === 'max' ? you.maxBet : parseInt(b.dataset.b, 10);
        v = Math.max(you.minBet, Math.min(you.maxBet, v));
        S.bjBet = v; S.bjDirty = true;
        $('bj-slider').value = v;
        $('bj-amount').textContent = v;
        $('btn-bj-bet').textContent = 'APOSTAR ' + v;
      };
    });
    $('btn-bj-bet').onclick = function () {
      send({ t: 'action', action: 'bet', amount: S.bjBet });
      S.bjDirty = false;
    };
    $('btn-bj-skip').onclick = function () { send({ t: 'action', action: 'skip' }); };
    $('btn-bj-hit').onclick = function () { send({ t: 'action', action: 'hit' }); };
    $('btn-bj-stand').onclick = function () { send({ t: 'action', action: 'stand' }); };
    $('btn-bj-double').onclick = function () { send({ t: 'action', action: 'double' }); };
    $('btn-bj-split').onclick = function () { send({ t: 'action', action: 'split' }); };

    // rebuy
    $('btn-rebuy-yes').onclick = function () { send({ t: 'rebuy', accept: true }); $('ov-rebuy').classList.remove('show'); };
    $('btn-rebuy-no').onclick = function () { send({ t: 'rebuy', accept: false }); $('ov-rebuy').classList.remove('show'); };

    // modales
    $('btn-sd-close').onclick = function () { $('ov-showdown').classList.remove('show'); };
    $('btn-rules').onclick = showRules;
    $('btn-game-rules').onclick = showRules;
    $('btn-rules-close').onclick = function () { $('ov-rules').classList.remove('show'); };
    $('btn-game-chat').onclick = function () {
      var c = $('sidebar-chat');
      // Pantallas anchas: el panel es una columna fija y se pliega.
      // Pantallas estrechas: es un panel superpuesto que se abre y cierra.
      if (window.matchMedia('(max-width:1250px)').matches) c.classList.toggle('open');
      else c.classList.toggle('collapsed');
    };
    $('btn-chat-close').onclick = function () { $('sidebar-chat').classList.remove('open'); };
    $('btn-room-chat').onclick = function () { $('room-chat').classList.add('open'); };
    $('btn-room-chat-close').onclick = function () { $('room-chat').classList.remove('open'); };

    // atajos de teclado en la mesa
    document.addEventListener('keydown', function (e) {
      if (!document.querySelector('#screen-game.active')) return;
      if (/input|textarea/i.test((e.target.tagName || ''))) return;
      var bj = S.state && S.state.game && S.state.game.mode === 'blackjack';
      if (bj) {
        if (e.key === 'h' || e.key === 'H') clickIf('btn-bj-hit');
        if (e.key === 's' || e.key === 'S') clickIf('btn-bj-stand');
        if (e.key === 'd' || e.key === 'D') clickIf('btn-bj-double');
        return;
      }
      if (e.key === 'f' || e.key === 'F') clickIf('btn-fold');
      if (e.key === 'c' || e.key === 'C') clickIf('btn-call');
      if (e.key === 'r' || e.key === 'R') clickIf('btn-raise');
    });
  }

  function clickIf(id) { var b = $(id); if (b && !b.disabled && !b.closest('.hidden')) b.click(); }

  function showRules() {
    var mode = (S.state && S.state.room && S.state.room.mode) || S.createMode;
    var ui = gameUI(mode);
    if (ui && ui.rules) {
      $('rules-body').innerHTML = ui.rules() + RULES_COMMON;
      $('ov-rules').classList.add('show');
      return;
    }
    var common =
      '<p><b class="t-gold">Fichas y ciegas</b><br>Todos empiezan con 1000 fichas. Ciega pequena 10, ciega grande 20. ' +
      'El boton del repartidor rota una posicion cada mano.</p>' +
      '<p><b class="t-gold">Acciones</b><br>' +
      '<span style="color:var(--grey)">PLANTARSE</span>: abandonas la mano.<br>' +
      '<span class="t-blue">SEGUIR / PASAR</span>: igualas la apuesta, o pasas si no hay nada que igualar.<br>' +
      '<span class="t-gold">SUBIR</span>: aumentas la apuesta con el deslizador.<br>' +
      (mode === 'draw' ? '<span class="t-red">DESCARTAR</span>: cambias hasta 5 cartas de tu mano.<br>' : '') +
      '</p>' +
      '<p><b class="t-gold">Tiempo</b><br>30 segundos por turno (35 en el descarte). Si se agota: pasas si puedes, ' +
      'y si no, te plantas automaticamente.</p>' +
      '<p><b class="t-gold">Quedarse sin fichas</b><br>Puedes volver a entrar con 1000 fichas en la siguiente ronda o retirarte.</p>' +
      '<p><b class="t-gold">Orden de las manos</b> (de mayor a menor)<br>Escalera real, escalera de color, poker, full, color, ' +
      'escalera, trio, doble pareja, pareja, carta alta.</p>' +
      '<p><b class="t-gold">Atajos</b><br>F = plantarse, C = seguir/pasar, R = subir.</p>';
    var specific = mode === 'holdem'
      ? '<p><b class="t-gold">Texas Hold\'em</b><br>Recibes 2 cartas propias. Se reparten 5 comunes en la mesa ' +
        '(flop de 3, turn y river) con una ronda de apuestas antes de cada reparto. Gana la mejor mano de 5 ' +
        'cartas combinando las tuyas con las de la mesa.</p>'
      : mode === 'draw'
      ? '<p><b class="t-gold">Cinco cartas con descarte</b><br>Recibes 5 cartas ocultas. Primera ronda de apuestas, ' +
        'despues cada jugador cambia las cartas que quiera (hasta 5) y se juega una segunda ronda de apuestas ' +
        'antes de ensenar las manos.</p>'
      : '';

    if (mode === 'blackjack') {
      $('rules-body').innerHTML =
        '<p><b class="t-gold">Blackjack</b><br>Todos juegan contra la banca, no entre vosotros. El objetivo es ' +
        'acercarse a 21 sin pasarse.</p>' +
        '<p><b class="t-gold">La ronda</b><br>Primero cada uno hace su apuesta (minimo 10). Despues recibes dos ' +
        'cartas descubiertas y el crupier una descubierta y otra tapada.</p>' +
        '<p><b class="t-gold">Acciones</b><br>' +
        '<span class="t-blue">PEDIR</span>: recibes otra carta.<br>' +
        '<span style="color:var(--grey)">PLANTARSE</span>: te quedas como estas.<br>' +
        '<span class="t-gold">DOBLAR</span>: solo con dos cartas. Duplicas la apuesta y recibes una unica carta.<br>' +
        '<span class="t-red">SEPARAR</span>: con dos cartas del mismo valor, juegas dos manos. ' +
        'Separando ases recibes una sola carta por mano.</p>' +
        '<p><b class="t-gold">El crupier</b><br>Descubre su carta y pide hasta llegar a 17. Se planta en cualquier ' +
        '17, tambien si lleva un as contado como 11.</p>' +
        '<p><b class="t-gold">Pagos</b><br>Blackjack natural (as + figura o diez con las dos primeras cartas) paga ' +
        '<b>3:2</b>. Ganar al crupier paga 1:1. El empate devuelve la apuesta. Pasarse de 21 pierde, aunque el ' +
        'crupier se pase despues.</p>' +
        '<p><b class="t-gold">Valor de las cartas</b><br>Las figuras valen 10 y el as vale 11 o 1, lo que mas te ' +
        'convenga en cada momento.</p>' +
        '<p><b class="t-gold">Tiempo</b><br>20 segundos para apostar y 30 por decision. Si se agota: te saltas la ' +
        'ronda o te plantas.</p>' +
        '<p><b class="t-gold">Atajos</b><br>H = pedir, S = plantarse, D = doblar.</p>';
      $('ov-rules').classList.add('show');
      return;
    }
    $('rules-body').innerHTML = specific + common;
    $('ov-rules').classList.add('show');
  }

  // arranque
  bind();
  if (window.GameUI) {
    Object.keys(window.GameUI).forEach(function (k) {
      if (window.GameUI[k].bind) window.GameUI[k].bind(H);
    });
  }
  if (window.Solitaire) window.Solitaire.init();
  connect();
  setInterval(function () { if (S.connected) send({ t: 'ping' }); }, 25000);
})();
