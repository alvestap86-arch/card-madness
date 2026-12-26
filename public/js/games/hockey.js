/* ===========================================================================
   hockey.js (cliente) — Interfaz del air hockey.

   Es el unico juego de la pagina en tiempo real, asi que funciona distinto a
   los demas:

   - Tu mazo lo mueves tu y se dibuja al instante, sin esperar al servidor:
     si hubiera que ir y volver por la red antes de moverlo, se notaria.
   - Tu posicion sale por el canal rt veinte veces por segundo.
   - El disco lo lleva el navegador del anfitrion. Los demas tambien calculan
     la fisica por su cuenta para que se vea fluido, y van corrigiendo hacia
     las fotos que manda el anfitrion quince veces por segundo.
   - Los goles los canta el anfitrion, pero el marcador lo lleva el servidor.
   =========================================================================== */
(function (global) {
  'use strict';

  var S = global.HockeySim;

  var TEAM_COLORS = ['#3b8ff0', '#e0584a'];
  var SEND_MALLET_MS = 50;     // 20 veces por segundo
  var SEND_PUCK_MS = 66;       // 15 veces por segundo
  var CORRECT = 0.22;          // cuanto se corrige hacia la foto del anfitrion

  var H = null, cur = null, you = null;
  var raf = 0, running = false, lastTs = 0;
  var mine = { x: 0, y: 0, px: 0, py: 0 };
  var others = {};             // id -> {x,y,px,py,tx,ty,team,slot}
  var puck = null;
  var snap = null;             // ultima foto del disco del anfitrion
  var lastMalletSent = 0, lastPuckSent = 0;
  var lastFaceoff = -1;
  var goalFlash = 0;
  var clock = { left: 0, at: 0 };
  var geo = { s: 1, px: 0, py: 0, rot: false, w: 0, h: 0, dpr: 1 };
  var pointerDown = false;

  function esHost() { return !!(cur && you && cur.hostId === you.id); }

  // ------------------------------------------------------------ geometria
  function layout(canvas) {
    var wrap = canvas.parentElement;
    var cw = wrap.clientWidth, ch = wrap.clientHeight;
    if (cw < 40 || ch < 40) return false;
    var pad = 8;
    var recto = Math.min((cw - pad * 2) / S.W, (ch - pad * 2) / S.H);
    var girado = Math.min((cw - pad * 2) / S.H, (ch - pad * 2) / S.W);
    var rot = girado > recto * 1.05;
    var s = rot ? girado : recto;
    if (!(s > 0)) return false;
    var fw = rot ? S.H : S.W, fh = rot ? S.W : S.H;
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    geo.dpr = dpr; geo.rot = rot; geo.s = s;
    geo.px = (cw - fw * s) / 2;
    geo.py = (ch - fh * s) / 2;
    geo.w = cw; geo.h = ch;
    return true;
  }

  // Al girar la pista, el equipo 0 queda abajo para que cada uno vea su campo
  // en la parte de la pantalla que le toca.
  function cX(x, y) { return geo.rot ? geo.px + (S.H - y) * geo.s : geo.px + x * geo.s; }
  function cY(x, y) { return geo.rot ? geo.py + (S.W - x) * geo.s : geo.py + y * geo.s; }
  function tX(cx, cy) { return geo.rot ? S.W - (cy - geo.py) / geo.s : (cx - geo.px) / geo.s; }
  function tY(cx, cy) { return geo.rot ? S.H - (cx - geo.px) / geo.s : (cy - geo.py) / geo.s; }

  // ------------------------------------------------------------- dibujado
  function rink(ctx) {
    var a = { x: cX(0, 0), y: cY(0, 0) }, b = { x: cX(S.W, S.H), y: cY(S.W, S.H) };
    var x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    var w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    var borde = Math.max(5, 11 * geo.s);

    ctx.fillStyle = '#d8dee8';
    ctx.fillRect(x - borde, y - borde, w + borde * 2, h + borde * 2);
    ctx.fillStyle = '#eef3f9';
    ctx.fillRect(x, y, w, h);

    // mitades de color
    var mid = { x: cX(S.W / 2, 0), y: cY(S.W / 2, 0) };
    var mid2 = { x: cX(S.W / 2, S.H), y: cY(S.W / 2, S.H) };
    ctx.save();
    ctx.globalAlpha = 0.1;
    if (geo.rot) {
      ctx.fillStyle = TEAM_COLORS[1]; ctx.fillRect(x, y, w, Math.abs(mid.y - y));
      ctx.fillStyle = TEAM_COLORS[0]; ctx.fillRect(x, Math.min(mid.y, mid2.y), w, h - Math.abs(mid.y - y));
    } else {
      ctx.fillStyle = TEAM_COLORS[0]; ctx.fillRect(x, y, Math.abs(mid.x - x), h);
      ctx.fillStyle = TEAM_COLORS[1]; ctx.fillRect(Math.min(mid.x, mid2.x), y, w - Math.abs(mid.x - x), h);
    }
    ctx.restore();

    // linea y circulo centrales
    ctx.strokeStyle = 'rgba(40,60,90,.45)';
    ctx.lineWidth = Math.max(1.5, 3 * geo.s);
    ctx.beginPath();
    ctx.moveTo(cX(S.W / 2, 0), cY(S.W / 2, 0));
    ctx.lineTo(cX(S.W / 2, S.H), cY(S.W / 2, S.H));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cX(S.W / 2, S.H / 2), cY(S.W / 2, S.H / 2), S.CENTER_R * geo.s, 0, Math.PI * 2);
    ctx.stroke();

    // porterias
    for (var t = 0; t < 2; t++) {
      var gx = t === 0 ? 0 : S.W;
      var p1 = { x: cX(gx, S.GOAL_TOP), y: cY(gx, S.GOAL_TOP) };
      var p2 = { x: cX(gx, S.GOAL_BOT), y: cY(gx, S.GOAL_BOT) };
      ctx.strokeStyle = TEAM_COLORS[t];
      ctx.lineWidth = Math.max(4, 10 * geo.s);
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      // red
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = Math.max(1, 1.5 * geo.s);
      for (var k = 0; k <= 6; k++) {
        var yy = S.GOAL_TOP + (S.GOAL_BOT - S.GOAL_TOP) * (k / 6);
        var ox = t === 0 ? -S.GOAL_DEPTH : S.GOAL_DEPTH;
        ctx.beginPath();
        ctx.moveTo(cX(gx, yy), cY(gx, yy));
        ctx.lineTo(cX(gx + ox, yy), cY(gx + ox, yy));
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.strokeStyle = 'rgba(40,60,90,.3)';
    ctx.lineWidth = Math.max(2, 4 * geo.s);
    ctx.strokeRect(x, y, w, h);
  }

  function mallet(ctx, mx, my, color, etiqueta, propio) {
    var r = S.MALLET_R * geo.s;
    var px = cX(mx, my), py = cY(mx, my);
    ctx.fillStyle = 'rgba(0,0,0,.22)';
    ctx.beginPath(); ctx.arc(px + r * 0.12, py + r * 0.16, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.3)';
    ctx.beginPath(); ctx.arc(px, py, r * 0.56, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = propio ? '#ffffff' : 'rgba(0,0,0,.35)';
    ctx.lineWidth = Math.max(2, (propio ? 3.5 : 2) * geo.s);
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.stroke();
    if (etiqueta && r > 12) {
      ctx.fillStyle = 'rgba(16,22,32,.85)';
      ctx.font = Math.max(8, Math.round(r * 0.44)) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(etiqueta, px, py - r - Math.max(7, r * 0.42));
    }
  }

  function dibuja() {
    var canvas = H && H.$('hk-canvas');
    if (!canvas || !cur || !puck) return;
    if (!layout(canvas)) return;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(geo.dpr, 0, 0, geo.dpr, 0, 0);
    ctx.clearRect(0, 0, geo.w, geo.h);
    rink(ctx);

    // rastro del disco
    var v = Math.sqrt(puck.vx * puck.vx + puck.vy * puck.vy);
    if (v > 260) {
      var largo = Math.min(0.055, 60 / v);
      ctx.strokeStyle = 'rgba(20,28,40,.18)';
      ctx.lineWidth = S.PUCK_R * 1.7 * geo.s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cX(puck.x, puck.y), cY(puck.x, puck.y));
      ctx.lineTo(cX(puck.x - puck.vx * largo, puck.y - puck.vy * largo),
                 cY(puck.x - puck.vx * largo, puck.y - puck.vy * largo));
      ctx.stroke();
      ctx.lineCap = 'butt';
    }

    for (var id in others) {
      var o = others[id];
      mallet(ctx, o.x, o.y, TEAM_COLORS[o.team], o.name, false);
    }
    if (you) mallet(ctx, mine.x, mine.y, TEAM_COLORS[you.team], 'TU', true);

    // disco
    var r = S.PUCK_R * geo.s;
    var dx = cX(puck.x, puck.y), dy = cY(puck.x, puck.y);
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath(); ctx.arc(dx + r * 0.15, dy + r * 0.2, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#20262f';
    ctx.beginPath(); ctx.arc(dx, dy, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.22)';
    ctx.beginPath(); ctx.arc(dx - r * 0.3, dy - r * 0.32, r * 0.34, 0, Math.PI * 2); ctx.fill();

    if (goalFlash > 0) {
      ctx.fillStyle = 'rgba(255,214,102,' + (0.34 * goalFlash) + ')';
      ctx.fillRect(0, 0, geo.w, geo.h);
    }
  }

  // ------------------------------------------------------------ el bucle
  function mallets() {
    var lista = [];
    if (you) lista.push({ x: mine.x, y: mine.y, px: mine.px, py: mine.py, team: you.team });
    for (var id in others) {
      var o = others[id];
      lista.push({ x: o.x, y: o.y, px: o.px, py: o.py, team: o.team });
    }
    return lista;
  }

  function tick(ts) {
    raf = 0;
    if (!running) return;
    var dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 1 / 60;
    lastTs = ts;
    if (goalFlash > 0) goalFlash = Math.max(0, goalFlash - dt * 2);

    if (cur && puck) {
      // los mazos de los demas se acercan suavemente a su ultima posicion
      for (var id in others) {
        var o = others[id];
        o.px = o.x; o.py = o.y;
        o.x += (o.tx - o.x) * Math.min(1, dt * 18);
        o.y += (o.ty - o.y) * Math.min(1, dt * 18);
      }

      if (cur.stage === 'playing') {
        var res = S.step(puck, mallets(), dt);
        if (res.goal >= 0 && esHost()) {
          H.send({ t: 'action', action: 'goal', amount: { team: res.goal, faceoff: cur.faceoff } });
          puck.vx = 0; puck.vy = 0;
        }
        if (!esHost() && snap) corrige(dt);
        if (esHost()) mandaPuck(ts);
      }
      mandaMazo(ts);
      dibuja();
      pintaHud();
    }
    raf = global.requestAnimationFrame(tick);
  }

  /** Acerca el disco a la foto del anfitrion sin dar saltos. */
  function corrige(dt) {
    var t = (Date.now() - snap.at) / 1000;
    if (t > 0.6) return;                 // foto demasiado vieja
    var px = snap.x + snap.vx * t;
    var py = snap.y + snap.vy * t;
    var d = Math.hypot(px - puck.x, py - puck.y);
    if (d > 180) {                       // diferencia grande: se encaja de golpe
      puck.x = px; puck.y = py; puck.vx = snap.vx; puck.vy = snap.vy;
      return;
    }
    var k = Math.min(1, CORRECT + dt);
    puck.x += (px - puck.x) * k;
    puck.y += (py - puck.y) * k;
    puck.vx += (snap.vx - puck.vx) * k;
    puck.vy += (snap.vy - puck.vy) * k;
  }

  function mandaMazo(ts) {
    if (!you || !H) return;
    if (ts - lastMalletSent < SEND_MALLET_MS) return;
    lastMalletSent = ts;
    H.send({ t: 'rt', k: 'm', x: mine.x, y: mine.y });
  }

  function mandaPuck(ts) {
    if (ts - lastPuckSent < SEND_PUCK_MS) return;
    lastPuckSent = ts;
    H.send({ t: 'rt', k: 'p', x: puck.x, y: puck.y, vx: puck.vx, vy: puck.vy, f: cur.faceoff });
  }

  function arranca() {
    if (running) return;
    running = true; lastTs = 0;
    if (!raf) raf = global.requestAnimationFrame(tick);
  }

  function para() {
    running = false;
    if (raf) { global.cancelAnimationFrame(raf); raf = 0; }
  }

  // ------------------------------------------------------------ colocacion
  /** Deja todo listo para un saque: mazos en su sitio y disco en el centro. */
  function coloca(g) {
    if (you) {
      var home = S.malletHome(you.team, you.slot, you.teamSize);
      mine.x = home.x; mine.y = home.y; mine.px = home.x; mine.py = home.y;
    }
    (g.players || []).forEach(function (p) {
      if (!you || p.id === you.id) return;
      var h = S.malletHome(p.team, p.slot, p.teamSize);
      others[p.id] = others[p.id] || { x: h.x, y: h.y, px: h.x, py: h.y, tx: h.x, ty: h.y, team: p.team, name: p.name };
      var o = others[p.id];
      o.x = h.x; o.y = h.y; o.px = h.x; o.py = h.y; o.tx = h.x; o.ty = h.y;
      o.team = p.team; o.name = p.name;
    });
    puck = S.centerPuck();
    snap = null;
  }

  function pintaHud() {
    if (!cur || !H) return;
    var $ = H.$;
    $('hk-score-0').textContent = cur.scores[0];
    $('hk-score-1').textContent = cur.scores[1];
    var txt = '';
    if (cur.stage === 'countdown') {
      var falta = Math.max(0, cur.deadline - Date.now());
      txt = cur.suddenDeath ? 'GOL DE ORO' : String(Math.ceil(falta / 1000));
    } else if (cur.stage === 'goal') {
      txt = '¡GOL!';
    } else if (cur.stage === 'gameOver') {
      txt = 'FINAL';
    } else if (cur.suddenDeath) {
      txt = 'GOL DE ORO';
    } else {
      var left = Math.max(0, clock.left - (Date.now() - clock.at));
      var m = Math.floor(left / 60000), sg = Math.floor((left % 60000) / 1000);
      txt = m + ':' + (sg < 10 ? '0' : '') + sg;
    }
    $('hk-clock').textContent = txt;
  }

  // ------------------------------------------------------------- puntero
  function mueve(ev) {
    if (!cur || !you) return;
    var canvas = H.$('hk-canvas');
    var r = canvas.getBoundingClientRect();
    var x = tX(ev.clientX - r.left, ev.clientY - r.top);
    var y = tY(ev.clientX - r.left, ev.clientY - r.top);
    var c = S.clampMallet(x, y, you.team);
    mine.px = mine.x; mine.py = mine.y;
    mine.x = c.x; mine.y = c.y;
  }

  var UI = {
    area: 'area-hockey',
    label: 'AIR HOCKEY',
    name: 'Air hockey',
    desc: 'De 2 a 4 jugadores en dos equipos. Mueve tu mazo por tu mitad y mete el disco ' +
          'en la porteria contraria. Partido a 7 goles o cinco minutos.',

    sidebar: function (g, yo, Hh) {
      var $ = Hh.$;
      $('sb-mode').textContent = 'AIR HOCKEY';
      $('pot-label').textContent = 'MARCADOR';
      $('pot-value').textContent = g.scores[0] + ' - ' + g.scores[1];
      Hh.setNum('sb-pot', g.target);
      $('sb-pot').previousElementSibling.textContent = 'GOLES PARA GANAR';
      Hh.setNum('sb-chips', g.scores[yo.team] || 0);
      $('sb-chips').parentElement.querySelector('.cap').textContent = 'TU EQUIPO';
      $('sb-bet').textContent = g.scores[yo.team === 0 ? 1 : 0] || 0;
      $('sb-bet').parentElement.querySelector('.cap').textContent = 'EL RIVAL';
      $('sb-tocall').textContent = yo.team === 0 ? 'IZQ.' : 'DER.';
      $('sb-tocall').parentElement.querySelector('.cap').textContent = 'TU CAMPO';
      $('sb-alive').textContent = g.players.length;
      $('sb-blinds').textContent = yo.isHost ? 'TU' : (nombre(g, g.hostId) || '-');
      $('sb-blinds').previousElementSibling.textContent = 'LLEVA EL DISCO';
      $('sb-hand-n').textContent = g.handNumber;
      $('sb-hand-n').parentElement.querySelector('.cap').textContent = 'PARTIDO';
      $('sb-handbox').querySelector('.cap').textContent = 'TU EQUIPO';
      $('sb-hand').textContent = g.teamNames[yo.team] || '';
      $('sb-hand-sub').textContent = 'contra ' + (g.teamNames[yo.team === 0 ? 1 : 0] || '');
    },

    render: function (g, yo, prev, Hh) {
      H = Hh; cur = g; you = yo;

      clock = { left: g.matchLeft, at: Date.now() };

      var cont = Hh.$('hk-players');
      cont.innerHTML = '';
      [0, 1].forEach(function (t) {
        var box = Hh.el('div', 'hk-team t' + t);
        box.appendChild(Hh.el('div', 'hk-team-name', t === 0 ? 'IZQUIERDA' : 'DERECHA'));
        var ms = g.players.filter(function (p) { return p.team === t; });
        var fila = Hh.el('div', 'hk-team-players');
        ms.forEach(function (p) {
          fila.appendChild(Hh.el('span', 'hk-chip' + (p.id === g.hostId ? ' host' : ''), Hh.esc(p.name)));
        });
        box.appendChild(fila);
        cont.appendChild(box);
      });

      var msg = '';
      if (g.stage === 'countdown') msg = g.faceoff <= 1 ? 'Preparados…' : 'Saque';
      else if (g.stage === 'goal') msg = '¡Gol de ' + (g.teamNames[g.lastGoalTeam] || '') + '!';
      else if (g.stage === 'gameOver') msg = '';
      else if (g.suddenDeath) msg = 'Empate: gana el siguiente gol';
      else msg = yo.team === 0 ? 'Defiendes la izquierda' : 'Defiendes la derecha';
      Hh.$('hk-msg').textContent = msg;

      // Saque nuevo: todo a su sitio
      if (g.faceoff !== lastFaceoff) {
        lastFaceoff = g.faceoff;
        coloca(g);
      }
      // El disco solo se lanza al pasar de la cuenta atras al juego. Si se
      // hiciera cada vez que llega un estado, un disco parado por el
      // rozamiento saldria disparado solo.
      if (g.stage === 'playing' && (!prev || prev.stage !== 'playing') && puck) {
        var f = S.facePuck(g.puckTo);
        puck.vx = f.vx; puck.vy = f.vy;
      }
      if (prev && prev.stage !== 'goal' && g.stage === 'goal') goalFlash = 1;

      // nombres y equipos por si alguien entra o sale
      (g.players || []).forEach(function (p) {
        if (you && p.id === you.id) return;
        if (!others[p.id]) {
          var h = S.malletHome(p.team, p.slot, p.teamSize);
          others[p.id] = { x: h.x, y: h.y, px: h.x, py: h.y, tx: h.x, ty: h.y, team: p.team, name: p.name };
        }
        others[p.id].team = p.team;
        others[p.id].name = p.name;
      });
      for (var id in others) {
        if (!g.players.some(function (p) { return p.id === id; })) delete others[id];
      }

      if (g.handActive) arranca(); else { para(); dibuja(); pintaHud(); }
    },

    /** Mensajes del canal de tiempo real. */
    net: function (m, Hh) {
      if (m.k === 'm') {
        var o = others[m.id];
        if (!o) return;
        o.tx = m.x; o.ty = m.y;
        return;
      }
      if (m.k === 'p') {
        if (!cur || m.id !== cur.hostId) return;
        if (m.f !== cur.faceoff) return;         // foto de un saque anterior
        snap = { x: m.x, y: m.y, vx: m.vx, vy: m.vy, at: Date.now() };
        if (!puck) puck = S.centerPuck();
      }
    },

    bind: function (Hh) {
      H = Hh;
      var canvas = Hh.$('hk-canvas');
      canvas.addEventListener('pointerdown', function (ev) {
        pointerDown = true;
        try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
        mueve(ev); ev.preventDefault();
      });
      canvas.addEventListener('pointermove', function (ev) {
        // Con raton se sigue el puntero siempre; con el dedo, solo mientras toca
        if (ev.pointerType !== 'touch' || pointerDown) { mueve(ev); ev.preventDefault(); }
      });
      function fin(ev) {
        pointerDown = false;
        try { canvas.releasePointerCapture(ev.pointerId); } catch (e) {}
      }
      canvas.addEventListener('pointerup', fin);
      canvas.addEventListener('pointercancel', fin);
      global.addEventListener('resize', function () { if (cur) dibuja(); });
    },

    results: function (g, Hh) {
      if (!g.results) return null;
      var el = Hh.el, esc = Hh.esc;
      var frag = document.createDocumentFragment();
      (g.results.rows || []).forEach(function (r) {
        var row = el('div', 'sd-row' + (r.won ? ' win' : ''));
        row.appendChild(el('div', 'sd-name', esc(r.name)));
        row.appendChild(el('div', 'sd-cards', '<span class="t-dim">' + esc(r.detail) + '</span>'));
        row.appendChild(el('div', 'sd-hand', r.won ? '<span class="t-green">gana</span>' : ''));
        row.appendChild(el('div', 'sd-amt', String(r.score)));
        frag.appendChild(row);
      });
      frag.appendChild(el('div', 'sd-note', esc(g.results.note || '')));
      return { title: g.results.title || 'FINAL', body: frag, ms: 9000 };
    },

    rules: function () {
      return '<p><b class="t-gold">Air hockey</b><br>De 2 a 4 jugadores repartidos en ' +
        '<b>dos equipos</b>: unos defienden la porteria de la izquierda y otros la de la derecha. ' +
        'Con tres jugadores sale dos contra uno.</p>' +
        '<p><b class="t-gold">Mover el mazo</b><br>Arrastra el dedo o mueve el raton por tu mitad de ' +
        'la pista. El mazo no puede pasar de la linea central. Cuanto mas rapido lo muevas al tocar ' +
        'el disco, mas fuerte sale.</p>' +
        '<p><b class="t-gold">Marcar</b><br>El disco tiene que entrar entero por la boca de la ' +
        'porteria contraria. Si da en el poste, rebota.</p>' +
        '<p><b class="t-gold">El partido</b><br>Gana quien llegue antes a <b>7 goles</b>. Si pasan ' +
        'cinco minutos, gana quien vaya por delante; si hay empate, <b>gol de oro</b>.</p>' +
        '<p><b class="t-gold">Quien lleva el disco</b><br>El disco lo calcula el navegador de uno de ' +
        'vosotros (sale indicado en la barra lateral) y el servidor valida los goles. Si esa persona ' +
        'se desconecta, el relevo es automatico y se repite el saque.</p>';
    }
  };

  /** Ventana al estado interno. La usan las pruebas automaticas. */
  UI.debug = function () {
    return {
      stage: cur ? cur.stage : null,
      host: !!esHost(),
      puck: puck ? { x: puck.x, y: puck.y, vx: puck.vx, vy: puck.vy } : null,
      mine: { x: mine.x, y: mine.y },
      others: Object.keys(others).map(function (k) { return { id: k, x: others[k].x, y: others[k].y }; }),
      faceoff: lastFaceoff
    };
  };

  function nombre(g, id) {
    for (var i = 0; i < g.players.length; i++) if (g.players[i].id === id) return g.players[i].name;
    return null;
  }

  global.GameUI = global.GameUI || {};
  global.GameUI.hockey = UI;
})(window);
