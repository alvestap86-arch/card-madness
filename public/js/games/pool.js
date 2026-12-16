/* ===========================================================================
   pool.js (cliente) — Interfaz del billar.

   La mesa se dibuja en un lienzo. Al apuntar se traza la linea de tiro con la
   bola fantasma y la direccion en la que saldria la bola objetivo, igual que
   en los juegos de movil.

   Las tiradas no llegan como una lista de posiciones: el servidor manda el
   golpe (un vector y el efecto) y aqui se repite la misma simulacion con
   public/js/pool-sim.js, que es el mismo archivo que usa el servidor. Al
   acabar se encaja el estado que mando el servidor, que es el que manda.
   =========================================================================== */
(function (global) {
  'use strict';

  var S = global.PoolSim;

  var COLORS = {
    1: '#f2c230', 2: '#2f6fd0', 3: '#d8422c', 4: '#8048c0',
    5: '#e5802b', 6: '#2f9e55', 7: '#9c4426', 8: '#141414'
  };
  function ballColor(id) { return COLORS[id > 8 ? id - 8 : id] || '#f4f1e8'; }

  // Estado local de la interfaz
  var aim = 0;          // angulo en grados
  var power = 0.6;
  var spin = 0;
  var placing = false;  // arrastrando la blanca (bola en mano)
  var cur = null;       // ultimo estado recibido
  var you = null;
  var H = null;
  var anim = null;      // tirada en curso { frames, ids, t0 }
  var lastSeq = -1;
  var pend = null;      // estado del servidor en espera de que acabe la animacion
  var raf = 0;
  var geo = { s: 1, px: 0, py: 0, rot: false, w: 0, h: 0 };

  // ------------------------------------------------------------ geometria
  function layout(canvas) {
    var wrap = canvas.parentElement;
    var cw = wrap.clientWidth, ch = wrap.clientHeight;
    if (cw < 40 || ch < 40) return false;
    var rot = (cw / ch) < 1.35;              // movil en vertical: mesa de pie
    var tw = rot ? S.H : S.W, th = rot ? S.W : S.H;
    var pad = 22;
    var s = Math.min((cw - pad * 2) / tw, (ch - pad * 2) / th);
    if (!(s > 0)) return false;
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    var W = Math.round(cw), Ht = Math.round(ch);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(Ht * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(Ht * dpr);
    }
    canvas.style.width = W + 'px';
    canvas.style.height = Ht + 'px';
    geo.dpr = dpr; geo.rot = rot; geo.s = s;
    geo.px = (cw - tw * s) / 2;
    geo.py = (ch - th * s) / 2;
    geo.w = cw; geo.h = ch;
    return true;
  }

  function toCanvasX(tx, ty) { return geo.rot ? geo.px + (S.H - ty) * geo.s : geo.px + tx * geo.s; }
  function toCanvasY(tx, ty) { return geo.rot ? geo.py + tx * geo.s : geo.py + ty * geo.s; }
  function toTableX(cx, cy) { return geo.rot ? (cy - geo.py) / geo.s : (cx - geo.px) / geo.s; }
  function toTableY(cx, cy) { return geo.rot ? S.H - (cx - geo.px) / geo.s : (cy - geo.py) / geo.s; }

  // ------------------------------------------------------------- dibujado
  function drawTable(ctx) {
    var s = geo.s;
    var x0 = toCanvasX(0, 0), y0 = toCanvasY(0, 0);
    var x1 = toCanvasX(S.W, S.H), y1 = toCanvasY(S.W, S.H);
    var lx = Math.min(x0, x1), ly = Math.min(y0, y1);
    var lw = Math.abs(x1 - x0), lh = Math.abs(y1 - y0);
    var rail = Math.max(9, 16 * s);

    // marco de madera
    ctx.fillStyle = '#4a2f1b';
    roundRect(ctx, lx - rail, ly - rail, lw + rail * 2, lh + rail * 2, rail * 0.6);
    ctx.fill();
    ctx.strokeStyle = '#2a1a0f';
    ctx.lineWidth = Math.max(2, 3 * s);
    ctx.stroke();

    // pano
    var grad = ctx.createLinearGradient(lx, ly, lx + lw, ly + lh);
    grad.addColorStop(0, '#1d7a4a');
    grad.addColorStop(0.5, '#17663d');
    grad.addColorStop(1, '#125231');
    ctx.fillStyle = grad;
    ctx.fillRect(lx, ly, lw, lh);

    // linea de cabecera
    var hx0 = toCanvasX(S.W * 0.25, 0), hy0 = toCanvasY(S.W * 0.25, 0);
    var hx1 = toCanvasX(S.W * 0.25, S.H), hy1 = toCanvasY(S.W * 0.25, S.H);
    ctx.strokeStyle = 'rgba(255,255,255,.16)';
    ctx.lineWidth = Math.max(1, 2 * s);
    ctx.beginPath(); ctx.moveTo(hx0, hy0); ctx.lineTo(hx1, hy1); ctx.stroke();

    // troneras
    for (var i = 0; i < S.POCKETS.length; i++) {
      var p = S.POCKETS[i];
      var cx = toCanvasX(p.x, p.y), cy = toCanvasY(p.x, p.y);
      ctx.fillStyle = '#0b0d10';
      ctx.beginPath(); ctx.arc(cx, cy, S.POCKET_R * s * 0.82, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.6)';
      ctx.lineWidth = Math.max(2, 3 * s);
      ctx.stroke();
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawBall(ctx, id, tx, ty, ghost) {
    var r = S.R * geo.s;
    var cx = toCanvasX(tx, ty), cy = toCanvasY(tx, ty);
    if (ghost) {
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = Math.max(1, 1.5 * geo.s);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    // sombra
    ctx.fillStyle = 'rgba(0,0,0,.33)';
    ctx.beginPath(); ctx.arc(cx + r * 0.16, cy + r * 0.2, r, 0, Math.PI * 2); ctx.fill();

    if (id === 0) {
      ctx.fillStyle = '#f6f3ea';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    } else if (id > 8) {
      // rayada: bola blanca con una banda de color
      ctx.fillStyle = '#f6f3ea';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = ballColor(id);
      ctx.fillRect(cx - r, cy - r * 0.56, r * 2, r * 1.12);
      ctx.restore();
    } else {
      ctx.fillStyle = ballColor(id);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    }

    // brillo
    ctx.fillStyle = 'rgba(255,255,255,.3)';
    ctx.beginPath(); ctx.arc(cx - r * 0.3, cy - r * 0.34, r * 0.3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.45)';
    ctx.lineWidth = Math.max(1, 1.4 * geo.s);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();

    if (id > 0 && r > 7) {
      ctx.fillStyle = '#fbf8f0';
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.46, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#15181d';
      ctx.font = 'bold ' + Math.round(r * 0.72) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(id), cx, cy + r * 0.04);
    }
  }

  /** Primera bola que se cruza en la linea de tiro, con su punto de contacto. */
  function firstContact(balls, cue, ux, uy) {
    var best = null, bestT = Infinity;
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      if (b.in || b.id === 0) continue;
      var ex = b.x - cue.x, ey = b.y - cue.y;
      var proy = ex * ux + ey * uy;
      if (proy <= 0) continue;
      var perp2 = ex * ex + ey * ey - proy * proy;
      var rr = S.D * S.D;
      if (perp2 >= rr) continue;
      var t = proy - Math.sqrt(rr - perp2);
      if (t < 0 || t >= bestT) continue;
      bestT = t; best = b;
    }
    if (!best) return null;
    return { ball: best, t: bestT, gx: cue.x + ux * bestT, gy: cue.y + uy * bestT };
  }

  /** Hasta donde llega la linea antes de tocar banda. */
  function railDistance(cue, ux, uy) {
    var t = 1e9;
    if (ux > 0) t = Math.min(t, (S.W - S.R - cue.x) / ux);
    if (ux < 0) t = Math.min(t, (S.R - cue.x) / ux);
    if (uy > 0) t = Math.min(t, (S.H - S.R - cue.y) / uy);
    if (uy < 0) t = Math.min(t, (S.R - cue.y) / uy);
    return Math.max(0, t);
  }

  function drawAim(ctx, g, cue) {
    var rad = aim * Math.PI / 180;
    var ux = Math.cos(rad), uy = Math.sin(rad);
    var hit = firstContact(g.balls, cue, ux, uy);
    var largo = hit ? hit.t : railDistance(cue, ux, uy);
    var ex = cue.x + ux * largo, ey = cue.y + uy * largo;

    ctx.strokeStyle = 'rgba(255,255,255,.7)';
    ctx.lineWidth = Math.max(1.5, 2 * geo.s);
    ctx.setLineDash([9 * geo.s, 7 * geo.s]);
    ctx.beginPath();
    ctx.moveTo(toCanvasX(cue.x, cue.y), toCanvasY(cue.x, cue.y));
    ctx.lineTo(toCanvasX(ex, ey), toCanvasY(ex, ey));
    ctx.stroke();
    ctx.setLineDash([]);

    if (hit) {
      drawBall(ctx, 0, hit.gx, hit.gy, true);
      // hacia donde saldria la bola tocada
      var dx = hit.ball.x - hit.gx, dy = hit.ball.y - hit.gy;
      var d = Math.sqrt(dx * dx + dy * dy) || 1;
      var sx = hit.ball.x + (dx / d) * S.R * 5.5, sy = hit.ball.y + (dy / d) * S.R * 5.5;
      ctx.strokeStyle = 'rgba(255,214,102,.85)';
      ctx.lineWidth = Math.max(1.5, 2 * geo.s);
      ctx.beginPath();
      ctx.moveTo(toCanvasX(hit.ball.x, hit.ball.y), toCanvasY(hit.ball.x, hit.ball.y));
      ctx.lineTo(toCanvasX(sx, sy), toCanvasY(sx, sy));
      ctx.stroke();
    }

    // taco
    var back = S.R * 2.2 + power * S.R * 4.5;
    var bx = cue.x - ux * back, by = cue.y - uy * back;
    var tx = bx - ux * S.R * 17, ty = by - uy * S.R * 17;
    ctx.strokeStyle = '#c99a53';
    ctx.lineWidth = Math.max(3, 7 * geo.s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(toCanvasX(bx, by), toCanvasY(bx, by));
    ctx.lineTo(toCanvasX(tx, ty), toCanvasY(tx, ty));
    ctx.stroke();
    ctx.strokeStyle = '#2d2a3a';
    ctx.lineWidth = Math.max(3, 7 * geo.s);
    ctx.beginPath();
    ctx.moveTo(toCanvasX(bx, by), toCanvasY(bx, by));
    ctx.lineTo(toCanvasX(bx - ux * S.R * 2.6, by - uy * S.R * 2.6), toCanvasY(bx - ux * S.R * 2.6, by - uy * S.R * 2.6));
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  function draw() {
    var canvas = H.$('pool-canvas');
    if (!canvas || !cur) return;
    if (!layout(canvas)) return;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(geo.dpr, 0, 0, geo.dpr, 0, 0);
    ctx.clearRect(0, 0, geo.w, geo.h);
    drawTable(ctx);

    var balls = cur.balls;
    if (anim) {
      var f = anim.frames[anim.i] || anim.frames[anim.frames.length - 1];
      balls = [];
      for (var k = 0; k < anim.ids.length; k++) {
        if (anim.gone[k] && anim.gone[k] <= anim.i) continue;
        balls.push({ id: anim.ids[k], x: f[k * 2], y: f[k * 2 + 1], in: false });
      }
    }

    for (var i = 0; i < balls.length; i++) {
      if (balls[i].in) continue;
      drawBall(ctx, balls[i].id, balls[i].x, balls[i].y, false);
    }

    var cue = null;
    for (var j = 0; j < balls.length; j++) if (balls[j].id === 0 && !balls[j].in) cue = balls[j];
    if (!anim && cue && you && you.canShoot && cur.stage === 'aiming') drawAim(ctx, { balls: balls }, cue);

    if (!anim && you && you.canPlace) {
      // zona valida para poner la blanca
      if (cur.behindLine) {
        var ax = toCanvasX(0, 0), ay = toCanvasY(0, 0);
        var bx = toCanvasX(cur.headString, S.H), by = toCanvasY(cur.headString, S.H);
        ctx.fillStyle = 'rgba(255,214,102,.12)';
        ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
      }
    }
  }

  // ----------------------------------------------------------- animacion
  function startAnim(shot) {
    var balls0 = shot.balls.map(function (b) { return { id: b.id, x: b.x, y: b.y, vx: 0, vy: 0, in: b.in }; });
    var res = S.simulate(balls0, { vx: shot.vx, vy: shot.vy, spin: shot.spin }, { record: true });
    // en que fotograma desaparece cada bola
    var gone = {};
    var idx = {};
    balls0.forEach(function (b, k) { idx[b.id] = k; if (b.in) gone[k] = 0; });
    res.events.forEach(function (e) {
      if (e.type === 'pocket' && gone[idx[e.id]] === undefined) {
        gone[idx[e.id]] = Math.max(0, Math.round(e.t * 60));
      }
    });
    anim = {
      frames: res.frames, ids: balls0.map(function (b) { return b.id; }),
      gone: gone, i: 0, t0: 0, n: res.frames.length
    };
    if (H.REDUCED) { anim.i = anim.n - 1; }
    loop();
  }

  function loop() {
    if (!anim) return;
    if (raf) global.cancelAnimationFrame(raf);
    raf = global.requestAnimationFrame(function (ts) {
      if (!anim) return;
      if (!anim.t0) anim.t0 = ts;
      anim.i = Math.floor((ts - anim.t0) / (1000 / 60));
      if (anim.i >= anim.n - 1) {
        anim = null;
        if (pend) { cur = pend; pend = null; }
        draw();
        refreshControls();
        return;
      }
      draw();
      loop();
    });
  }

  // ------------------------------------------------------------- controles
  function refreshControls() {
    if (!H || !cur || !you) return;
    var puede = !anim && you.canShoot && cur.stage === 'aiming';
    var sh = H.$('btn-pool-shoot');
    sh.disabled = !puede;
    sh.textContent = you.canPlace ? 'COLOCA Y GOLPEA' : 'GOLPEAR';
    H.$('btn-pool-left').disabled = !puede;
    H.$('btn-pool-right').disabled = !puede;
    H.$('pool-power').disabled = !puede;
    var spins = H.$('pool-spin').children;
    for (var i = 0; i < spins.length; i++) {
      spins[i].classList.toggle('on', Number(spins[i].getAttribute('data-spin')) === spin);
    }
  }

  function setAimFromPointer(ev) {
    var canvas = H.$('pool-canvas');
    var r = canvas.getBoundingClientRect();
    var cx = ev.clientX - r.left, cy = ev.clientY - r.top;
    var tx = toTableX(cx, cy), ty = toTableY(cx, cy);
    var cue = null;
    for (var i = 0; i < cur.balls.length; i++) if (cur.balls[i].id === 0 && !cur.balls[i].in) cue = cur.balls[i];
    if (!cue) return;
    if (placing) {
      var nx = Math.max(S.R, Math.min(S.W - S.R, tx));
      var ny = Math.max(S.R, Math.min(S.H - S.R, ty));
      if (cur.behindLine) nx = Math.min(nx, cur.headString);
      if (S.spotFree(cur.balls, nx, ny, 0)) { cue.x = nx; cue.y = ny; }
      draw();
      return;
    }
    var dx = tx - cue.x, dy = ty - cue.y;
    if (dx * dx + dy * dy < 4) return;
    aim = Math.atan2(dy, dx) * 180 / Math.PI;
    draw();
  }

  var UI = {
    area: 'area-pool',
    label: 'BILLAR',
    name: 'Billar',
    desc: 'Bola 8 de 1 a 4 jugadores. Con dos o mas se juega por equipos: unos las lisas y otros ' +
          'las rayadas. Mete todas las tuyas y cierra con la 8.',

    sidebar: function (g, yo, Hh) {
      var $ = Hh.$;
      $('sb-mode').textContent = 'BILLAR';
      $('pot-label').textContent = 'TU GRUPO';
      $('pot-value').textContent = yo.group === 'solids' ? 'LISAS' : yo.group === 'stripes' ? 'RAYADAS' : 'ABIERTA';
      Hh.setNum('sb-pot', g.target);
      $('sb-pot').previousElementSibling.textContent = 'PARTIDAS';
      Hh.setNum('sb-chips', g.scores[yo.team] || 0);
      $('sb-chips').parentElement.querySelector('.cap').textContent = 'TU MARCADOR';
      $('sb-bet').textContent = yo.remaining < 0 ? '-' : yo.remaining;
      $('sb-bet').parentElement.querySelector('.cap').textContent = 'TE QUEDAN';
      $('sb-tocall').textContent = yo.fouls;
      $('sb-tocall').parentElement.querySelector('.cap').textContent = 'TUS FALTAS';
      $('sb-alive').textContent = g.players.length;
      $('sb-blinds').textContent = g.open ? 'ABIERTA' : (g.teams > 1 ? g.teamNames[g.turnTeam] || '-' : 'EN JUEGO');
      $('sb-blinds').previousElementSibling.textContent = g.open ? 'MESA' : 'TIRA';
      $('sb-hand-n').textContent = g.handNumber;
      $('sb-hand-n').parentElement.querySelector('.cap').textContent = 'PARTIDA';
      $('sb-hand').textContent = yo.group === 'solids' ? 'Lisas (1-7)'
        : yo.group === 'stripes' ? 'Rayadas (9-15)' : 'Mesa abierta';
      $('sb-hand-sub').textContent = g.teams > 1
        ? (g.teamNames[0] + ' ' + g.scores[0] + ' - ' + g.scores[1] + ' ' + g.teamNames[1])
        : (yo.shots + ' tiradas, ' + yo.fouls + ' faltas');
    },

    render: function (g, yo, prev, Hh) {
      H = Hh; cur = g; you = yo;

      // jugadores
      var cont = Hh.$('pool-players');
      cont.innerHTML = '';
      g.players.forEach(function (p) {
        var d = Hh.el('div', 'pool-p' + (p.id === g.turnId ? ' turn' : '') + (g.teams > 1 ? ' t' + p.team : ''));
        var top = Hh.el('div', 'pool-p-top');
        top.appendChild(Hh.el('div', 'pool-p-name', Hh.esc(p.name)));
        d.appendChild(top);
        var g2 = p.group === 'solids' ? 'LISAS' : p.group === 'stripes' ? 'RAYADAS' : '—';
        d.appendChild(Hh.el('div', 'pool-p-grp', g2));
        d.appendChild(Hh.el('div', 'pool-p-rest', p.remaining < 0 ? '' : p.remaining + ' por meter'));
        cont.appendChild(d);
      });

      // mensaje
      var msg = '';
      if (g.stage === 'shooting') msg = 'Tirada de ' + nameOf(g, g.lastShot && g.lastShot.by);
      else if (g.stage === 'roundEnd' || g.stage === 'gameOver') msg = '';
      else if (yo.canPlace) msg = g.behindLine ? 'Coloca la blanca en la cabecera y apunta' : 'Bola en mano: coloca la blanca donde quieras';
      else if (yo.canShoot) msg = 'Tu turno: arrastra en la mesa para apuntar';
      else if (g.turnId) msg = 'Turno de ' + nameOf(g, g.turnId);
      Hh.$('pool-msg').textContent = msg;

      placing = !!yo.canPlace;

      // ¿tirada nueva que repetir? El estado que llega con la fase
      // 'shooting' trae las bolas tal y como estaban antes del golpe.
      if (g.lastShot && g.lastShot.seq !== lastSeq && g.stage === 'shooting') {
        lastSeq = g.lastShot.seq;
        cur = g;
        pend = null;
        startAnim(g.lastShot);
      } else if (anim) {
        // Mientras dura la animacion el estado final espera su turno
        pend = g;
      } else {
        cur = g;
        pend = null;
      }

      if (!anim) draw();
      refreshControls();
    },

    bind: function (Hh) {
      H = Hh;
      var canvas = Hh.$('pool-canvas');
      var down = false;

      canvas.addEventListener('pointerdown', function (ev) {
        if (!cur || !you || !you.canShoot || anim) return;
        down = true;
        try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
        setAimFromPointer(ev);
        ev.preventDefault();
      });
      canvas.addEventListener('pointermove', function (ev) {
        if (!down) return;
        setAimFromPointer(ev);
        ev.preventDefault();
      });
      function end(ev) {
        if (!down) return;
        down = false;
        try { canvas.releasePointerCapture(ev.pointerId); } catch (e) {}
      }
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);

      Hh.$('btn-pool-left').onclick = function () { aim -= 0.6; draw(); };
      Hh.$('btn-pool-right').onclick = function () { aim += 0.6; draw(); };

      var pw = Hh.$('pool-power');
      pw.oninput = function () {
        power = Math.max(0.05, Math.min(1, Number(pw.value) / 100));
        Hh.$('pool-pw-val').textContent = pw.value;
        draw();
      };

      Hh.$('pool-spin').onclick = function (ev) {
        var t = ev.target.closest('.toggle');
        if (!t) return;
        spin = Number(t.getAttribute('data-spin')) || 0;
        refreshControls();
      };

      Hh.$('btn-pool-shoot').onclick = function () {
        if (!cur || !you || !you.canShoot || anim) return;
        if (you.canPlace) {
          var cue = null;
          for (var i = 0; i < cur.balls.length; i++) if (cur.balls[i].id === 0) cue = cur.balls[i];
          if (cue) Hh.send({ t: 'action', action: 'place', amount: { x: cue.x, y: cue.y } });
        }
        Hh.send({ t: 'action', action: 'shoot', amount: { angle: aim, power: power, spin: spin } });
      };

      global.addEventListener('resize', function () { if (cur) draw(); });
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
        row.appendChild(el('div', 'sd-amt', ''));
        frag.appendChild(row);
      });
      var nota = el('div', 'sd-note', esc(g.results.note || ''));
      frag.appendChild(nota);
      return {
        title: g.stage === 'gameOver' ? 'FIN DEL DUELO' : (g.results.title || 'FIN DE LA PARTIDA'),
        body: frag,
        ms: g.stage === 'gameOver' ? 9000 : 6000
      };
    },

    rules: function () {
      return '<p><b class="t-gold">Billar, bola 8</b><br>De 1 a 4 jugadores. Con dos o mas se forman ' +
        '<b>dos equipos</b> y el turno va alternando de equipo.</p>' +
        '<p><b class="t-gold">Apuntar</b><br>Arrastra el dedo o el raton por la mesa para girar el taco. ' +
        'Las flechas afinan el angulo, la barra elige la fuerza y el efecto decide si la blanca ' +
        '<b>retrocede</b> (bajo) o <b>sigue</b> (alto) tras el choque. La linea blanca marca el recorrido de la blanca, ' +
        'el circulo punteado donde la tocaria y la linea dorada por donde saldria la bola tocada. <b>Bajo</b> es efecto de retroceso y <b>alto</b> de seguimiento.</p>' +
        '<p><b class="t-gold">Grupos</b><br>La mesa empieza <b>abierta</b>. En cuanto alguien mete una ' +
        'bola legal, su equipo se queda con las <b>lisas</b> (1 a 7) o las <b>rayadas</b> (9 a 15).</p>' +
        '<p><b class="t-gold">Sigues tirando</b><br>Si metes una de las tuyas, repites.</p>' +
        '<p><b class="t-gold">Faltas</b><br>Meter la blanca, no tocar ninguna bola, tocar primero una del ' +
        'rival o la 8, o que no entre nada y ninguna bola llegue a banda. El rival se lleva ' +
        '<b>bola en mano</b>: coloca la blanca donde quiera.</p>' +
        '<p><b class="t-gold">La 8</b><br>Solo cuando ya no te quede ninguna de tu grupo. Meterla antes, ' +
        'o meterla a la vez que la blanca, es perder la partida.</p>';
    }
  };

  function nameOf(g, id) {
    for (var i = 0; i < g.players.length; i++) if (g.players[i].id === id) return g.players[i].name;
    return 'alguien';
  }

  global.GameUI = global.GameUI || {};
  global.GameUI.pool = UI;
})(window);
