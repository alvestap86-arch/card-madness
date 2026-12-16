/**
 * golf-sim.js — Minigolf 2D: recorrido y fisica, compartidos.
 *
 * Igual que en el billar, este archivo lo cargan el servidor (require) y el
 * navegador (<script>). El servidor manda el golpe y el cliente repite la
 * misma simulacion, asi que todos ven el mismo recorrido de la bola.
 *
 * Los muros no se dibujan a mano: cada hoyo se describe como una union de
 * rectangulos jugables menos unos bloques, y de ahi se saca automaticamente
 * el contorno. Asi es imposible dejarse un hueco por el que la bola se
 * escape, que es el fallo tipico al escribir paredes a mano.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GolfSim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const W = 1200;          // ancho del campo
  const H = 800;           // alto del campo
  const CELL = 20;         // rejilla con la que se calcula el contorno
  const R = 11;            // radio de la bola
  const CUP_R = 19;        // radio del hoyo
  const CUP_V = 520;       // velocidad maxima para que la bola entre y no salte
  const WALL_E = 0.72;     // rebote en los muros
  const BUMP_E = 1.02;     // los topes circulares devuelven algo mas
  const DECEL = 430;       // rozamiento del cesped
  const SAND_DECEL = 1900; // rozamiento de la arena
  const STOP_V = 9;
  const STEP_UNITS = 6;    // avance maximo por paso
  const DT_MIN = 1 / 600;
  const DT_MAX = 1 / 120;
  const MAX_T = 14;
  const MAX_STEPS = 20000;
  const FRAME_DT = 1 / 60;
  const MAX_POWER_V = 1550;
  const MAX_STROKES = 8;   // limite de golpes por hoyo

  // ------------------------------------------------------- contorno
  /**
   * Convierte una lista de rectangulos jugables (menos los bloques) en los
   * muros contra los que rebota la bola. Devuelve segmentos horizontales y
   * verticales con su normal hacia dentro del campo.
   */
  function buildWalls(rects, blocks) {
    const cols = Math.ceil(W / CELL), rows = Math.ceil(H / CELL);
    const ok = new Uint8Array(cols * rows);
    const dentro = (r, cx, cy) => cx >= r[0] && cx <= r[0] + r[2] && cy >= r[1] && cy <= r[1] + r[3];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const cx = i * CELL + CELL / 2, cy = j * CELL + CELL / 2;
        let jugable = false;
        for (let k = 0; k < rects.length; k++) if (dentro(rects[k], cx, cy)) { jugable = true; break; }
        if (jugable && blocks) {
          for (let k = 0; k < blocks.length; k++) if (dentro(blocks[k], cx, cy)) { jugable = false; break; }
        }
        ok[j * cols + i] = jugable ? 1 : 0;
      }
    }

    const segs = [];
    const libre = (i, j) => (i < 0 || j < 0 || i >= cols || j >= rows) ? 0 : ok[j * cols + i];

    // Muros verticales: entre celda jugable y celda no jugable
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const a = libre(i - 1, j), b = libre(i, j);
        if (a === b) continue;
        const x = i * CELL, y1 = j * CELL, y2 = (j + 1) * CELL;
        segs.push({ x1: x, y1: y1, x2: x, y2: y2, nx: a ? -1 : 1, ny: 0 });
      }
    }
    // Muros horizontales
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = libre(i, j - 1), b = libre(i, j);
        if (a === b) continue;
        const y = j * CELL, x1 = i * CELL, x2 = (i + 1) * CELL;
        segs.push({ x1: x1, y1: y, x2: x2, y2: y, nx: 0, ny: a ? -1 : 1 });
      }
    }
    return mergeSegs(segs);
  }

  /** Junta tramos seguidos en linea recta para que haya menos muros. */
  function mergeSegs(segs) {
    const vert = segs.filter(s => s.x1 === s.x2);
    const hori = segs.filter(s => s.y1 === s.y2);
    const out = [];

    const agrupa = (lista, eje) => {
      const mapa = new Map();
      for (const s of lista) {
        const clave = (eje === 'v' ? s.x1 : s.y1) + '|' + s.nx + '|' + s.ny;
        if (!mapa.has(clave)) mapa.set(clave, []);
        mapa.get(clave).push(s);
      }
      for (const [, grupo] of mapa) {
        grupo.sort((a, b) => (eje === 'v' ? a.y1 - b.y1 : a.x1 - b.x1));
        let act = null;
        for (const s of grupo) {
          if (act && (eje === 'v' ? act.y2 === s.y1 : act.x2 === s.x1)) {
            if (eje === 'v') act.y2 = s.y2; else act.x2 = s.x2;
          } else {
            if (act) out.push(act);
            act = { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, nx: s.nx, ny: s.ny };
          }
        }
        if (act) out.push(act);
      }
    };
    agrupa(vert, 'v');
    agrupa(hori, 'h');
    return out;
  }

  // ------------------------------------------------------- recorrido
  // Cada hoyo: rectangulos jugables, bloques que se restan, topes redondos,
  // arena, agua, salida y hoyo.
  const HOLES = [
    {
      name: 'Calle recta', par: 2,
      rects: [[120, 320, 960, 160]],
      start: [220, 400], cup: [1000, 400]
    },
    {
      name: 'El codo', par: 3,
      rects: [[120, 140, 220, 520], [120, 480, 900, 180]],
      start: [230, 240], cup: [940, 570]
    },
    {
      name: 'La isla', par: 3,
      rects: [[120, 180, 960, 440]],
      blocks: [[460, 320, 280, 160]],
      start: [220, 400], cup: [980, 400]
    },
    {
      name: 'Embudo', par: 3,
      rects: [[120, 140, 960, 520]],
      blocks: [[420, 140, 120, 220], [420, 440, 120, 220], [700, 140, 380, 180], [700, 480, 380, 180]],
      start: [220, 400], cup: [960, 400]
    },
    {
      name: 'El arenal', par: 4,
      rects: [[120, 180, 960, 440]],
      sand: [[480, 180, 260, 440]],
      start: [220, 400], cup: [1000, 400]
    },
    {
      name: 'El lago', par: 4,
      rects: [[120, 160, 960, 480]],
      water: [[440, 160, 220, 180], [440, 460, 220, 180]],
      start: [220, 400], cup: [1000, 400]
    },
    {
      name: 'Pinball', par: 4,
      rects: [[120, 140, 960, 520]],
      circles: [[520, 260, 42], [520, 540, 42], [700, 400, 48], [880, 260, 38], [880, 540, 38]],
      start: [200, 400], cup: [1020, 400]
    },
    {
      name: 'Zigzag', par: 4,
      rects: [[120, 140, 960, 520]],
      blocks: [[320, 140, 110, 380], [560, 280, 110, 380], [800, 140, 110, 380]],
      start: [200, 600], cup: [1020, 600]
    },
    {
      name: 'Gran final', par: 5,
      rects: [[100, 120, 240, 560], [100, 560, 1000, 120], [860, 120, 240, 560], [340, 120, 520, 160]],
      circles: [[1000, 380, 44], [200, 380, 44]],
      sand: [[480, 560, 240, 120]],
      start: [200, 200], cup: [980, 200]
    }
  ];

  // El contorno de cada hoyo se calcula la primera vez que se pide ese hoyo,
  // no los nueve de golpe: calcularlos todos juntos son 6 ms de CPU y en el
  // plan gratuito de Cloudflare cada mensaje solo tiene 10 ms.
  const CACHE = new Array(HOLES.length).fill(null);

  function hole(i) {
    const n = ((i % HOLES.length) + HOLES.length) % HOLES.length;
    if (CACHE[n]) return CACHE[n];
    const h = HOLES[n];
    CACHE[n] = {
      index: n,
      name: h.name,
      par: h.par,
      rects: h.rects,
      blocks: h.blocks || [],
      circles: (h.circles || []).map(c => ({ x: c[0], y: c[1], r: c[2] })),
      sand: (h.sand || []).map(s => ({ x: s[0], y: s[1], w: s[2], h: s[3] })),
      water: (h.water || []).map(s => ({ x: s[0], y: s[1], w: s[2], h: s[3] })),
      start: { x: h.start[0], y: h.start[1] },
      cup: { x: h.cup[0], y: h.cup[1] },
      walls: buildWalls(h.rects, h.blocks || [])
    };
    return CACHE[n];
  }

  /** Solo los datos de cabecera: nombre y par, sin calcular contornos. */
  function holeInfo() {
    return HOLES.map((h, i) => ({ index: i, name: h.name, par: h.par }));
  }

  /** Los nueve hoyos ya preparados. Util en pruebas y al dibujar. */
  function course() {
    const out = [];
    for (let i = 0; i < HOLES.length; i++) out.push(hole(i));
    return out;
  }

  function inRect(r, x, y) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }

  // --------------------------------------------------------- simulacion
  /**
   * Un golpe. Devuelve donde acaba la bola, si ha entrado y si ha caido al
   * agua. Con record:true devuelve ademas los fotogramas para la animacion.
   */
  function simulate(hol, from, shot, opts) {
    const o = opts || {};
    const record = !!o.record;
    let x = from.x, y = from.y;
    let vx = shot.vx, vy = shot.vy;
    const walls = hol.walls, circles = hol.circles;
    const frames = [];
    const events = [];
    let t = 0, steps = 0, nextFrame = 0;
    let holed = false, water = false;
    const stop2 = STOP_V * STOP_V;

    if (record) frames.push(x, y);

    while (steps < MAX_STEPS && t < MAX_T) {
      const v2 = vx * vx + vy * vy;
      if (v2 < stop2) { vx = 0; vy = 0; break; }
      const v = Math.sqrt(v2);
      let dt = STEP_UNITS / v;
      if (dt < DT_MIN) dt = DT_MIN;
      else if (dt > DT_MAX) dt = DT_MAX;

      // rozamiento (la arena frena mucho mas)
      let dec = DECEL;
      for (let i = 0; i < hol.sand.length; i++) if (inRect(hol.sand[i], x, y)) { dec = SAND_DECEL; break; }
      const nv = v - dec * dt;
      const f = nv > 0 ? nv / v : 0;
      vx *= f; vy *= f;
      x += vx * dt;
      y += vy * dt;

      // muros
      for (let i = 0; i < walls.length; i++) {
        const s = walls[i];
        let cx, cy;
        if (s.x1 === s.x2) {
          cx = s.x1;
          cy = y < s.y1 ? s.y1 : (y > s.y2 ? s.y2 : y);
        } else {
          cy = s.y1;
          cx = x < s.x1 ? s.x1 : (x > s.x2 ? s.x2 : x);
        }
        const dx = x - cx, dy = y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R * R) continue;
        // separar y rebotar usando la normal del muro
        const d = Math.sqrt(d2);
        let nx = s.nx, ny = s.ny;
        if (d > 0.0001 && (dx * nx + dy * ny) < 0) {
          // la bola llego por el lado de fuera (esquina): usa la direccion real
          nx = dx / d; ny = dy / d;
        }
        const pen = R - (dx * nx + dy * ny);
        if (pen > 0) { x += nx * pen; y += ny * pen; }
        const vn = vx * nx + vy * ny;
        if (vn < 0) {
          vx -= (1 + WALL_E) * vn * nx;
          vy -= (1 + WALL_E) * vn * ny;
          events.push({ t: t, type: 'wall' });
        }
      }

      // topes redondos
      for (let i = 0; i < circles.length; i++) {
        const c = circles[i];
        const dx = x - c.x, dy = y - c.y;
        const rr = c.r + R;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d;
        x = c.x + nx * rr; y = c.y + ny * rr;
        const vn = vx * nx + vy * ny;
        if (vn < 0) {
          vx -= (1 + BUMP_E) * vn * nx;
          vy -= (1 + BUMP_E) * vn * ny;
          events.push({ t: t, type: 'bumper' });
        }
      }

      // agua
      let mojada = false;
      for (let i = 0; i < hol.water.length; i++) if (inRect(hol.water[i], x, y)) { mojada = true; break; }
      if (mojada) {
        water = true;
        events.push({ t: t, type: 'water' });
        vx = 0; vy = 0;
        if (record) { frames.push(x, y); }
        break;
      }

      // el hoyo: hay que llegar sin exceso de velocidad
      const hx = x - hol.cup.x, hy = y - hol.cup.y;
      if (hx * hx + hy * hy < CUP_R * CUP_R) {
        const vv = Math.sqrt(vx * vx + vy * vy);
        if (vv < CUP_V) {
          holed = true;
          x = hol.cup.x; y = hol.cup.y;
          vx = 0; vy = 0;
          events.push({ t: t, type: 'cup' });
          if (record) frames.push(x, y);
          break;
        }
      }

      t += dt;
      steps++;
      if (record && t >= nextFrame) {
        nextFrame += FRAME_DT;
        frames.push(x, y);
      }
    }

    if (record && !holed && !water) frames.push(x, y);
    return {
      x: x, y: y, holed: holed, water: water,
      frames: frames, events: events, steps: steps, duration: t
    };
  }

  /** Angulo (grados) y fuerza (0..1) al vector del golpe. */
  function shotVector(angleDeg, power) {
    let a = Number(angleDeg) || 0;
    a = ((a % 360) + 360) % 360;
    let p = Number(power);
    if (!(p > 0)) p = 0.05;
    if (p > 1) p = 1;
    const rad = a * (Math.PI / 180);
    const v = MAX_POWER_V * p;
    return {
      vx: Math.round(Math.cos(rad) * v * 1000) / 1000,
      vy: Math.round(Math.sin(rad) * v * 1000) / 1000
    };
  }

  return {
    W: W, H: H, R: R, CUP_R: CUP_R, MAX_POWER_V: MAX_POWER_V,
    MAX_STROKES: MAX_STROKES, HOLE_COUNT: HOLES.length,
    course: course, hole: hole, holeInfo: holeInfo, simulate: simulate, shotVector: shotVector,
    buildWalls: buildWalls, inRect: inRect
  };
});
