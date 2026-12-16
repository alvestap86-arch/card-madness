/* ===========================================================================
   golf.js (cliente) — Interfaz del minigolf.

   El recorrido no viaja por el cable: los nueve hoyos estan descritos en
   public/js/golf-sim.js, que cargan tanto el servidor como el navegador. Del
   servidor solo llega el numero de hoyo y el golpe, y aqui se repite la misma
   simulacion para ver rodar la bola igual que los demas.
   =========================================================================== */
(function (global) {
  'use strict';

  var S = global.GolfSim;

  var COLORS = ['#f2c230', '#2f6fd0', '#d8422c', '#3fb86a', '#b06fe0'];

  var aim = 0;
  var power = 0.55;
  var cur = null, you = null, H = null;
  var anim = null, lastSeq = -1, pend = null, raf = 0;
  var geo = { s: 1, px: 0, py: 0, rot: false, w: 0, h: 0, dpr: 1, b: { x: 0, y: 0, w: 1200, h: 800 } };

  // ------------------------------------------------------------ geometria
  /** Rectangulo que ocupa el hoyo, con un margen para los muros. */
  function bounds(hol) {
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (var i = 0; i < hol.rects.length; i++) {
      var r = hol.rects[i];
      if (r[0] < x0) x0 = r[0];
      if (r[1] < y0) y0 = r[1];
      if (r[0] + r[2] > x1) x1 = r[0] + r[2];
      if (r[1] + r[3] > y1) y1 = r[1] + r[3];
    }
    var m = 26;
    return { x: x0 - m, y: y0 - m, w: (x1 - x0) + m * 2, h: (y1 - y0) + m * 2 };
  }

  /**
   * Ajusta el lienzo al hoyo, no al campo entero: cada hoyo ocupa una parte
   * distinta y asi se ve grande. Tambien decide si conviene girarlo 90
   * grados, eligiendo la orientacion en la que entra mas grande.
   */
  function layout(canvas, hol) {
    var wrap = canvas.parentElement;
    var cw = wrap.clientWidth, ch = wrap.clientHeight;
    if (cw < 40 || ch < 40) return false;
    var b = bounds(hol);
    var pad = 10;
    var recto = Math.min((cw - pad * 2) / b.w, (ch - pad * 2) / b.h);
    var girado = Math.min((cw - pad * 2) / b.h, (ch - pad * 2) / b.w);
    var rot = girado > recto * 1.03;
    var s = rot ? girado : recto;
    if (!(s > 0)) return false;
    var fw = rot ? b.h : b.w, fh = rot ? b.w : b.h;
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    geo.dpr = dpr; geo.rot = rot; geo.s = s; geo.b = b;
    geo.px = (cw - fw * s) / 2;
    geo.py = (ch - fh * s) / 2;
    geo.w = cw; geo.h = ch;
    return true;
  }

  function cX(x, y) {
    return geo.rot ? geo.px + (geo.b.y + geo.b.h - y) * geo.s : geo.px + (x - geo.b.x) * geo.s;
  }
  function cY(x, y) {
    return geo.rot ? geo.py + (x - geo.b.x) * geo.s : geo.py + (y - geo.b.y) * geo.s;
  }
  function tX(cx, cy) {
    return geo.rot ? geo.b.x + (cy - geo.py) / geo.s : geo.b.x + (cx - geo.px) / geo.s;
  }
  function tY(cx, cy) {
    return geo.rot ? geo.b.y + geo.b.h - (cx - geo.px) / geo.s : geo.b.y + (cy - geo.py) / geo.s;
  }

  /** Dibuja un rectangulo del campo respetando el giro. */
  function fillRect(ctx, x, y, w, h) {
    var a = { x: cX(x, y), y: cY(x, y) };
    var b = { x: cX(x + w, y + h), y: cY(x + w, y + h) };
    ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  }

  // ------------------------------------------------------------- dibujado
  function drawHole(ctx, hol) {
    // cesped
    ctx.fillStyle = '#2e8a52';
    for (var i = 0; i < hol.rects.length; i++) {
      var r = hol.rects[i];
      fillRect(ctx, r[0], r[1], r[2], r[3]);
    }
    // bloques: se pintan del color de fuera
    ctx.fillStyle = '#123021';
    for (var k = 0; k < hol.blocks.length; k++) {
      var b = hol.blocks[k];
      fillRect(ctx, b[0], b[1], b[2], b[3]);
    }
    // arena y agua
    ctx.fillStyle = '#e3cf92';
    for (var a = 0; a < hol.sand.length; a++) fillRect(ctx, hol.sand[a].x, hol.sand[a].y, hol.sand[a].w, hol.sand[a].h);
    ctx.fillStyle = '#2f7fd0';
    for (var w = 0; w < hol.water.length; w++) fillRect(ctx, hol.water[w].x, hol.water[w].y, hol.water[w].w, hol.water[w].h);

    // muros
    ctx.strokeStyle = '#6b4526';
    ctx.lineWidth = Math.max(3, 9 * geo.s);
    ctx.lineCap = 'square';
    ctx.beginPath();
    for (var m = 0; m < hol.walls.length; m++) {
      var s = hol.walls[m];
      ctx.moveTo(cX(s.x1, s.y1), cY(s.x1, s.y1));
      ctx.lineTo(cX(s.x2, s.y2), cY(s.x2, s.y2));
    }
    ctx.stroke();

    // topes
    for (var c = 0; c < hol.circles.length; c++) {
      var o = hol.circles[c];
      var px = cX(o.x, o.y), py = cY(o.x, o.y);
      ctx.fillStyle = '#d8584a';
      ctx.beginPath(); ctx.arc(px, py, o.r * geo.s, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#8c2f28';
      ctx.lineWidth = Math.max(2, 3 * geo.s);
      ctx.stroke();
    }

    // salida
    var sx = cX(hol.start.x, hol.start.y), sy = cY(hol.start.x, hol.start.y);
    ctx.strokeStyle = 'rgba(255,255,255,.3)';
    ctx.lineWidth = Math.max(1, 2 * geo.s);
    ctx.beginPath(); ctx.arc(sx, sy, S.R * geo.s * 1.7, 0, Math.PI * 2); ctx.stroke();

    // hoyo y bandera
    var hx = cX(hol.cup.x, hol.cup.y), hy = cY(hol.cup.x, hol.cup.y);
    ctx.fillStyle = '#0c0f12';
    ctx.beginPath(); ctx.arc(hx, hy, S.CUP_R * geo.s, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.5)';
    ctx.lineWidth = Math.max(2, 3 * geo.s);
    ctx.stroke();
    var fh = Math.max(16, 54 * geo.s);
    ctx.strokeStyle = '#efe6cf';
    ctx.lineWidth = Math.max(2, 3 * geo.s);
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx, hy - fh); ctx.stroke();
    ctx.fillStyle = '#e04a3c';
    ctx.beginPath();
    ctx.moveTo(hx, hy - fh);
    ctx.lineTo(hx + fh * 0.5, hy - fh * 0.78);
    ctx.lineTo(hx, hy - fh * 0.56);
    ctx.closePath(); ctx.fill();
  }

  function drawBall(ctx, x, y, color, grande) {
    var r = S.R * geo.s * (grande ? 1 : 0.92);
    var px = cX(x, y), py = cY(x, y);
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.beginPath(); ctx.arc(px + r * 0.2, py + r * 0.25, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.45)';
    ctx.beginPath(); ctx.arc(px - r * 0.3, py - r * 0.33, r * 0.32, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.5)';
    ctx.lineWidth = Math.max(1, 1.4 * geo.s);
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.stroke();
  }

  function drawAim(ctx, hol, bx, by) {
    var rad = aim * Math.PI / 180;
    var ux = Math.cos(rad), uy = Math.sin(rad);
    var largo = 60 + power * 300;
    var ex = bx + ux * largo, ey = by + uy * largo;
    ctx.strokeStyle = 'rgba(255,255,255,.8)';
    ctx.lineWidth = Math.max(1.5, 2.5 * geo.s);
    ctx.setLineDash([8 * geo.s, 6 * geo.s]);
    ctx.beginPath();
    ctx.moveTo(cX(bx, by), cY(bx, by));
    ctx.lineTo(cX(ex, ey), cY(ex, ey));
    ctx.stroke();
    ctx.setLineDash([]);
    // punta
    ctx.fillStyle = 'rgba(255,214,102,.95)';
    ctx.beginPath();
    ctx.arc(cX(ex, ey), cY(ex, ey), Math.max(2.5, 4 * geo.s), 0, Math.PI * 2);
    ctx.fill();
    // palo
    var tx = bx - ux * 46, ty = by - uy * 46;
    ctx.strokeStyle = '#cfd4da';
    ctx.lineWidth = Math.max(2, 4 * geo.s);
    ctx.beginPath();
    ctx.moveTo(cX(bx - ux * 18, by - uy * 18), cY(bx - ux * 18, by - uy * 18));
    ctx.lineTo(cX(tx, ty), cY(tx, ty));
    ctx.stroke();
  }

  function draw() {
    var canvas = H && H.$('golf-canvas');
    if (!canvas || !cur) return;
    var hol = S.hole(anim ? anim.hole : cur.holeIndex);
    if (!layout(canvas, hol)) return;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(geo.dpr, 0, 0, geo.dpr, 0, 0);
    ctx.clearRect(0, 0, geo.w, geo.h);
    drawHole(ctx, hol);

    // bolas de los demas
    for (var i = 0; i < cur.players.length; i++) {
      var p = cur.players[i];
      if (p.holed) continue;
      if (anim && p.id === anim.by) continue;
      if (you && p.id === you.id) continue;
      drawBall(ctx, p.x, p.y, COLORS[i % COLORS.length], false);
    }

    // la bola que rueda (o la del jugador en curso)
    if (anim) {
      var f = Math.min(anim.i, anim.n - 1);
      drawBall(ctx, anim.frames[f * 2], anim.frames[f * 2 + 1], anim.color, true);
    } else if (you && !you.holed) {
      var k = cur.players.findIndex(function (q) { return q.id === you.id; });
      drawBall(ctx, you.x, you.y, COLORS[(k < 0 ? 0 : k) % COLORS.length], true);
      if (you.canShoot && cur.stage === 'aiming') drawAim(ctx, hol, you.x, you.y);
    }
  }

  // ----------------------------------------------------------- animacion
  function startAnim(shot) {
    var hol = S.hole(shot.hole);
    var res = S.simulate(hol, shot.from, { vx: shot.vx, vy: shot.vy }, { record: true });
    var idx = cur.players.findIndex(function (q) { return q.id === shot.by; });
    anim = {
      frames: res.frames, n: Math.floor(res.frames.length / 2),
      i: 0, t0: 0, by: shot.by, hole: shot.hole,
      color: COLORS[(idx < 0 ? 0 : idx) % COLORS.length]
    };
    if (H.REDUCED) anim.i = anim.n - 1;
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
        refresh();
        return;
      }
      draw();
      loop();
    });
  }

  function refresh() {
    if (!H || !cur || !you) return;
    var puede = !anim && you.canShoot && cur.stage === 'aiming';
    H.$('btn-golf-shoot').disabled = !puede;
    H.$('btn-golf-left').disabled = !puede;
    H.$('btn-golf-right').disabled = !puede;
    H.$('golf-power').disabled = !puede;
  }

  function aimFrom(ev) {
    if (!cur || !you) return;
    var canvas = H.$('golf-canvas');
    var r = canvas.getBoundingClientRect();
    var x = tX(ev.clientX - r.left, ev.clientY - r.top);
    var y = tY(ev.clientX - r.left, ev.clientY - r.top);
    var dx = x - you.x, dy = y - you.y;
    if (dx * dx + dy * dy < 9) return;
    aim = Math.atan2(dy, dx) * 180 / Math.PI;
    draw();
  }

  var UI = {
    area: 'area-golf',
    label: 'MINIGOLF',
    name: 'Minigolf',
    desc: 'Recorrido de nueve hoyos para hasta 5 jugadores. Arena, agua, topes y paredes. ' +
          'Gana quien sume menos golpes al final.',

    sidebar: function (g, yo, Hh) {
      var $ = Hh.$;
      $('sb-mode').textContent = 'MINIGOLF';
      $('pot-label').textContent = 'HOYO';
      $('pot-value').textContent = (g.holeIndex + 1) + '/' + g.holeCount;
      Hh.setNum('sb-pot', g.par);
      $('sb-pot').previousElementSibling.textContent = 'PAR DEL HOYO';
      Hh.setNum('sb-chips', yo.total);
      $('sb-chips').parentElement.querySelector('.cap').textContent = 'TUS GOLPES';
      $('sb-bet').textContent = yo.strokes;
      $('sb-bet').parentElement.querySelector('.cap').textContent = 'EN ESTE HOYO';
      $('sb-tocall').textContent = g.maxStrokes;
      $('sb-tocall').parentElement.querySelector('.cap').textContent = 'LIMITE';
      $('sb-alive').textContent = g.players.length;
      var dif = yo.total - g.parSoFar;
      $('sb-blinds').textContent = dif === 0 ? 'PAR' : (dif > 0 ? '+' + dif : String(dif));
      $('sb-blinds').previousElementSibling.textContent = 'SOBRE EL PAR';
      $('sb-hand-n').textContent = g.holeIndex + 1;
      $('sb-hand-n').parentElement.querySelector('.cap').textContent = 'HOYO';
      $('sb-hand').textContent = g.holeName;
      $('sb-hand-sub').textContent = yo.holed ? 'Ya has embocado' : (yo.done ? 'Hoyo agotado' : 'Par ' + g.par);
    },

    render: function (g, yo, prev, Hh) {
      H = Hh; you = yo;

      var cont = Hh.$('golf-players');
      cont.innerHTML = '';
      g.players.forEach(function (p, i) {
        var d = Hh.el('div', 'golf-p' + (p.id === g.turnId ? ' turn' : '') + (p.holed ? ' in' : ''));
        var pt = Hh.el('span', 'golf-dot');
        pt.style.background = COLORS[i % COLORS.length];
        var top = Hh.el('div', 'golf-p-top');
        top.appendChild(pt);
        top.appendChild(Hh.el('span', 'golf-p-name', Hh.esc(p.name)));
        d.appendChild(top);
        d.appendChild(Hh.el('div', 'golf-p-sc',
          (p.holed ? '<span class="t-green">' + p.strokes + '</span>' : (p.done ? '<span class="t-red">—</span>' : String(p.strokes)))
          + ' <span class="t-dim">/ ' + p.total + '</span>'));
        cont.appendChild(d);
      });

      var msg = '';
      if (g.stage === 'shooting') msg = 'Golpe de ' + nameOf(g, g.lastShot && g.lastShot.by);
      else if (g.stage === 'holeEnd' || g.stage === 'gameOver') msg = '';
      else if (yo.canShoot) msg = 'Tu turno: arrastra para apuntar';
      else if (yo.holed) msg = 'Ya has embocado, espera a los demas';
      else if (g.turnId) msg = 'Turno de ' + nameOf(g, g.turnId);
      Hh.$('golf-msg').textContent = msg;

      if (g.lastShot && g.lastShot.seq !== lastSeq && g.stage === 'shooting') {
        lastSeq = g.lastShot.seq;
        cur = g; pend = null;
        startAnim(g.lastShot);
      } else if (anim) {
        pend = g;
      } else {
        cur = g; pend = null;
      }
      if (!anim) draw();
      refresh();
    },

    bind: function (Hh) {
      H = Hh;
      var canvas = Hh.$('golf-canvas');
      var down = false;
      canvas.addEventListener('pointerdown', function (ev) {
        if (!cur || !you || !you.canShoot || anim) return;
        down = true;
        try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
        aimFrom(ev); ev.preventDefault();
      });
      canvas.addEventListener('pointermove', function (ev) { if (down) { aimFrom(ev); ev.preventDefault(); } });
      function end(ev) {
        if (!down) return;
        down = false;
        try { canvas.releasePointerCapture(ev.pointerId); } catch (e) {}
      }
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);

      Hh.$('btn-golf-left').onclick = function () { aim -= 1.5; draw(); };
      Hh.$('btn-golf-right').onclick = function () { aim += 1.5; draw(); };
      var pw = Hh.$('golf-power');
      pw.oninput = function () {
        power = Math.max(0.05, Math.min(1, Number(pw.value) / 100));
        Hh.$('golf-pw-val').textContent = pw.value;
        draw();
      };
      Hh.$('btn-golf-shoot').onclick = function () {
        if (!cur || !you || !you.canShoot || anim) return;
        Hh.send({ t: 'action', action: 'shoot', amount: { angle: aim, power: power } });
      };
      global.addEventListener('resize', function () { if (cur) draw(); });
    },

    results: function (g, Hh) {
      if (!g.results) return null;
      var el = Hh.el, esc = Hh.esc;
      var frag = document.createDocumentFragment();
      (g.results.rows || []).forEach(function (r, i) {
        var row = el('div', 'sd-row' + (i === 0 && g.results.last ? ' win' : ''));
        row.appendChild(el('div', 'sd-name', esc(r.name)));
        row.appendChild(el('div', 'sd-cards', r.holed
          ? '<span class="t-green">' + r.hole + (r.hole === 1 ? ' golpe' : ' golpes') + '</span>'
          : '<span class="t-red">sin embocar</span>'));
        row.appendChild(el('div', 'sd-hand', '<span class="t-dim">' + (r.diff === 0 ? 'par' : (r.diff > 0 ? '+' + r.diff : r.diff)) + '</span>'));
        row.appendChild(el('div', 'sd-amt', String(r.total)));
        frag.appendChild(row);
      });
      return {
        title: g.results.last ? 'FIN DEL RECORRIDO' : ('HOYO ' + g.results.hole + ' · ' + g.results.holeName.toUpperCase()),
        body: frag,
        ms: g.results.last ? 9000 : 5200
      };
    },

    rules: function () {
      return '<p><b class="t-gold">Minigolf</b><br>Recorrido de nueve hoyos para hasta 5 jugadores. ' +
        'En cada hoyo golpeais por turnos hasta embocar. Gana quien <b>menos golpes</b> sume al final.</p>' +
        '<p><b class="t-gold">Apuntar</b><br>Arrastra por el campo para girar el palo, las flechas afinan ' +
        'y la barra elige la fuerza. La punta dorada marca hasta donde llega la linea de tiro.</p>' +
        '<p><b class="t-gold">El terreno</b><br>La <b>arena</b> frena mucho, el <b>agua</b> devuelve la bola ' +
        'a donde estaba y suma un golpe de castigo, y los topes rojos la devuelven con fuerza.</p>' +
        '<p><b class="t-gold">Entrar</b><br>La bola tiene que llegar al hoyo sin exceso de velocidad: ' +
        'si pasa demasiado rapido, lo sobrevuela.</p>' +
        '<p><b class="t-gold">Limite</b><br>Ocho golpes por hoyo. Quien no emboque se lleva nueve.</p>';
    }
  };

  function nameOf(g, id) {
    for (var i = 0; i < g.players.length; i++) if (g.players[i].id === id) return g.players[i].name;
    return 'alguien';
  }

  global.GameUI = global.GameUI || {};
  global.GameUI.golf = UI;
})(window);
