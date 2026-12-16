/**
 * pool-sim.js — Fisica de billar, determinista y compartida.
 *
 * El mismo archivo lo carga el servidor (require) y el navegador (<script>).
 * El servidor calcula la tirada y manda SOLO el golpe (angulo, fuerza, efecto)
 * mas el estado final. El cliente repite la simulacion con este mismo codigo y
 * los mismos numeros, asi que ve exactamente la misma tirada, y al terminar
 * encaja el estado del servidor por si hubiera alguna diferencia minima.
 *
 * Para que el resultado sea identico en cualquier navegador solo se usan
 * sumas, restas, multiplicaciones, divisiones y raices cuadradas, que la norma
 * IEEE-754 obliga a redondear igual en todas partes. Las funciones seno y
 * coseno NO estan garantizadas, por eso el angulo se convierte a un vector en
 * el servidor y por el cable viaja ya como par de numeros.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PoolSim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- medidas
  // Unidades de mesa: 2000 x 1000 (proporcion 2:1, la de una mesa de verdad).
  // Una unidad viene a ser algo mas de un milimetro.
  const W = 2000;
  const H = 1000;
  const R = 25;            // radio de bola
  const D = R * 2;
  const POCKET_R = 60;     // radio de captura de tronera
  const CUSHION_E = 0.74;  // rebote en banda
  const BALL_E = 0.955;    // rebote entre bolas
  const RAIL_FRICTION = 0.97;
  // Paso de integracion variable: fino mientras algo va rapido y mas grueso
  // segun se frenan las bolas. Un paso fijo lo bastante fino para el saque
  // malgastaria la mayor parte de la tirada, y el servidor solo dispone de
  // 10 ms de CPU por mensaje en el plan gratuito de Cloudflare.
  const STEP_UNITS = 11;   // avance maximo por paso, en unidades de mesa
  const DT_MIN = 1 / 700;
  const DT_MAX = 1 / 120;
  const DT = DT_MIN;       // referencia para quien calcule duraciones
  const MAX_STEPS = 24000;
  const FRAME_DT = 1 / 60; // un fotograma cada 1/60 s de tiempo simulado
  const MAX_T = 16;        // segundos maximos por tirada
  const STOP_V = 14;       // por debajo de esto la bola se considera parada
  const DECEL = 560;       // rozamiento del pano (unidades/s^2)
  const DECEL_Q = 0.0000025; // termino cuadratico (resistencia a alta velocidad)
  const MAX_POWER_V = 6900; // velocidad de la bola blanca a fuerza 1

  const POCKETS = [
    { x: 0, y: 0 }, { x: W / 2, y: -6 }, { x: W, y: 0 },
    { x: 0, y: H }, { x: W / 2, y: H + 6 }, { x: W, y: H }
  ];
  const PKX = POCKETS.map(p => p.x);
  const PKY = POCKETS.map(p => p.y);

  // Colocacion estandar: el 1 en el vertice, el 8 en el centro de la tercera
  // fila y en las esquinas de la ultima una lisa y una rayada.
  const RACK_ORDER = [1, 9, 2, 10, 8, 3, 11, 7, 14, 4, 5, 13, 15, 6, 12];

  const isSolid = id => id >= 1 && id <= 7;
  const isStripe = id => id >= 9 && id <= 15;
  const groupOf = id => (id === 8 ? 'eight' : isSolid(id) ? 'solids' : isStripe(id) ? 'stripes' : null);

  function newBall(id, x, y) {
    return { id: id, x: x, y: y, vx: 0, vy: 0, in: false };
  }

  /**
   * Posicion inicial: blanca en la cabecera y las 15 en triangulo.
   * El orden puede venir dado (lo baraja el servidor en cada partida); si no
   * se pasa ninguno se usa la colocacion de siempre.
   */
  function rackBalls(order) {
    const RACK = (order && order.length === 15) ? order : RACK_ORDER;
    const balls = [newBall(0, W * 0.25, H / 2)];
    const apexX = W * 0.72;
    const rowGap = 43.5;          // separacion entre filas (D * cos 30)
    let k = 0;
    for (let row = 0; row < 5; row++) {
      for (let i = 0; i <= row; i++) {
        const x = apexX + row * rowGap;
        const y = H / 2 + (i - row / 2) * (D + 0.6);
        balls.push(newBall(RACK[k++], x, y));
      }
    }
    return balls;
  }

  /** Copia profunda y barata del estado de las bolas. */
  function cloneBalls(balls) {
    const out = new Array(balls.length);
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      out[i] = { id: b.id, x: b.x, y: b.y, vx: b.vx, vy: b.vy, in: b.in };
    }
    return out;
  }

  function dist2(ax, ay, bx, by) {
    const dx = ax - bx, dy = ay - by;
    return dx * dx + dy * dy;
  }

  /** ¿Cabe una bola en (x,y) sin pisar a ninguna otra ni salirse? */
  function spotFree(balls, x, y, skipId) {
    if (x < R || x > W - R || y < R || y > H - R) return false;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b.in || b.id === skipId) continue;
      if (dist2(x, y, b.x, b.y) < (D + 1) * (D + 1)) return false;
    }
    return true;
  }

  /**
   * Busca un hueco libre cerca de (x,y) en espiral. Se usa al recolocar la
   * blanca o al devolver la 8 a la mesa.
   */
  function freeSpotNear(balls, x, y, skipId) {
    if (spotFree(balls, x, y, skipId)) return { x: x, y: y };
    for (let r = 12; r <= 900; r += 12) {
      for (let s = 0; s < 24; s++) {
        // Direcciones fijas en vez de seno/coseno, para no depender de Math
        const dirs = SPIRAL_DIRS[s];
        const nx = x + dirs[0] * r, ny = y + dirs[1] * r;
        if (spotFree(balls, nx, ny, skipId)) return { x: nx, y: ny };
      }
    }
    return { x: W * 0.25, y: H / 2 };
  }

  // 24 direcciones unitarias precalculadas (tabla fija: mismo valor siempre)
  const SPIRAL_DIRS = [
    [1, 0], [0.966, 0.259], [0.866, 0.5], [0.707, 0.707], [0.5, 0.866], [0.259, 0.966],
    [0, 1], [-0.259, 0.966], [-0.5, 0.866], [-0.707, 0.707], [-0.866, 0.5], [-0.966, 0.259],
    [-1, 0], [-0.966, -0.259], [-0.866, -0.5], [-0.707, -0.707], [-0.5, -0.866], [-0.259, -0.966],
    [0, -1], [0.259, -0.966], [0.5, -0.866], [0.707, -0.707], [0.866, -0.5], [0.966, -0.259]
  ];

  /** ¿Esta la bola dentro del radio de alguna tronera? */
  function pocketHit(x, y) {
    for (let i = 0; i < POCKETS.length; i++) {
      const p = POCKETS[i];
      if (dist2(x, y, p.x, p.y) < POCKET_R * POCKET_R) return i;
    }
    return -1;
  }

  /**
   * Simula una tirada completa.
   *
   * @param balls  estado inicial (no se modifica)
   * @param shot   { vx, vy, spin } velocidad inicial de la blanca y efecto
   *               vertical (-1 retroceso ... +1 seguimiento)
   * @param opts   { record:true } para devolver los fotogramas de la animacion
   * @returns {{balls, pocketed, firstHit, railAfterContact, cueOff, events, frames, steps}}
   */
  /**
   * Prepara una tirada. La simulacion se puede consumir por tramos con
   * stepShot(), porque en el plan gratuito de Cloudflare cada mensaje solo
   * dispone de 10 ms de CPU y un saque completo no cabe de una vez la
   * primera vez que se ejecuta (antes de que el motor JS lo optimice).
   */
  function beginShot(balls, shot, record) {
    const st = cloneBalls(balls);
    const n = st.length;
    let cueIdx = -1;
    for (let i = 0; i < n; i++) if (st[i].id === 0) cueIdx = i;

    const sim = {
      st: st, n: n, cueIdx: cueIdx,
      px: new Float64Array(n), py: new Float64Array(n),
      vx: new Float64Array(n), vy: new Float64Array(n),
      out: new Uint8Array(n), mov: new Uint8Array(n),
      spin: 0, spinPending: false, sux: 0, suy: 0, sum: 0,
      pocketed: [], events: [], frames: [], record: !!record,
      firstHit: null, railAfterContact: false,
      t: 0, steps: 0, nextFrame: 0, done: false
    };
    for (let i = 0; i < n; i++) {
      sim.px[i] = st[i].x; sim.py[i] = st[i].y;
      sim.vx[i] = st[i].vx; sim.vy[i] = st[i].vy;
      sim.out[i] = st[i].in ? 1 : 0;
    }
    if (cueIdx < 0 || sim.out[cueIdx]) { sim.done = true; return sim; }

    sim.vx[cueIdx] = shot.vx;
    sim.vy[cueIdx] = shot.vy;
    let spin = shot.spin || 0;
    if (spin > 1) spin = 1; if (spin < -1) spin = -1;
    sim.spin = spin;
    sim.spinPending = spin !== 0;
    sim.sux = shot.vx; sim.suy = shot.vy;
    sim.sum = Math.sqrt(shot.vx * shot.vx + shot.vy * shot.vy);
    if (sim.record) pushFrame(sim);
    return sim;
  }

  function pushFrame(sim) {
    const n = sim.n, f = new Array(n * 2);
    for (let i = 0; i < n; i++) { f[i * 2] = sim.px[i]; f[i * 2 + 1] = sim.py[i]; }
    sim.frames.push(f);
  }

  /**
   * Avanza como mucho maxSteps pasos. Devuelve true cuando la tirada ha
   * terminado (todas las bolas paradas o se agoto el tiempo maximo).
   */
  function stepShot(sim, maxSteps) {
    if (sim.done) return true;
    const n = sim.n, cueIdx = sim.cueIdx;
    const px = sim.px, py = sim.py, vx = sim.vx, vy = sim.vy;
    const out = sim.out, mov = sim.mov, st = sim.st;
    const stop2 = STOP_V * STOP_V;
    const d2min = D * D;
    let hechos = 0;

    while (hechos < maxSteps) {
      if (sim.steps >= MAX_STEPS || sim.t >= MAX_T) { sim.done = true; break; }

      // El paso lo marca la bola mas rapida de este instante
      let vmax2 = 0;
      for (let i = 0; i < n; i++) {
        if (out[i]) { mov[i] = 0; continue; }
        const v2 = vx[i] * vx[i] + vy[i] * vy[i];
        if (v2 < stop2) { vx[i] = 0; vy[i] = 0; mov[i] = 0; continue; }
        mov[i] = 1;
        if (v2 > vmax2) vmax2 = v2;
      }
      if (vmax2 === 0) { sim.done = true; break; }
      let dt = STEP_UNITS / Math.sqrt(vmax2);
      if (dt < DT_MIN) dt = DT_MIN;
      else if (dt > DT_MAX) dt = DT_MAX;

      // --- avanzar
      for (let i = 0; i < n; i++) {
        if (!mov[i]) continue;
        const ux = vx[i], uy = vy[i];
        const v2 = ux * ux + uy * uy;
        const v = Math.sqrt(v2);
        const nv = v - (DECEL + DECEL_Q * v2) * dt;
        const f = nv > 0 ? nv / v : 0;
        const nx = ux * f, ny = uy * f;
        vx[i] = nx; vy[i] = ny;
        px[i] += nx * dt;
        py[i] += ny * dt;
      }

      // --- troneras y bandas
      for (let i = 0; i < n; i++) {
        if (!mov[i]) continue;
        const x = px[i], y = py[i];
        let pk = -1;
        for (let k = 0; k < 6; k++) {
          const dx = x - PKX[k], dy = y - PKY[k];
          if (dx * dx + dy * dy < POCKET_R * POCKET_R) { pk = k; break; }
        }
        if (pk >= 0) {
          out[i] = 1; mov[i] = 0; vx[i] = 0; vy[i] = 0;
          sim.pocketed.push(st[i].id);
          sim.events.push({ t: sim.t, type: 'pocket', id: st[i].id, pocket: pk });
          continue;
        }
        let hitRail = false;
        if (x < R) { px[i] = R; vx[i] = -vx[i] * CUSHION_E; vy[i] *= RAIL_FRICTION; hitRail = true; }
        else if (x > W - R) { px[i] = W - R; vx[i] = -vx[i] * CUSHION_E; vy[i] *= RAIL_FRICTION; hitRail = true; }
        if (py[i] < R) { py[i] = R; vy[i] = -vy[i] * CUSHION_E; vx[i] *= RAIL_FRICTION; hitRail = true; }
        else if (py[i] > H - R) { py[i] = H - R; vy[i] = -vy[i] * CUSHION_E; vx[i] *= RAIL_FRICTION; hitRail = true; }
        if (hitRail) {
          sim.events.push({ t: sim.t, type: 'rail', id: st[i].id });
          if (sim.firstHit !== null) sim.railAfterContact = true;
        }
      }

      // --- choques entre bolas
      for (let i = 0; i < n; i++) {
        if (out[i]) continue;
        const mi = mov[i];
        let ax = px[i], ay = py[i];
        for (let j = i + 1; j < n; j++) {
          if (out[j] || (!mi && !mov[j])) continue;
          let dx = px[j] - ax, dy = py[j] - ay;
          let dd = dx * dx + dy * dy;
          if (dd >= d2min || dd === 0) continue;

          // Rebobinar al instante exacto del contacto. Sin esto, el paso de
          // integracion mete una bola dentro de la otra unos milimetros y la
          // normal del choque sale torcida: un tiro bien apuntado se iba
          // fuera. Se resuelve |d + vrel*t| = D con t negativo.
          let rvx = vx[j] - vx[i], rvy = vy[j] - vy[i];
          const A = rvx * rvx + rvy * rvy;
          if (A > 0) {
            const B = 2 * (dx * rvx + dy * rvy);
            const C = dd - d2min;
            const disc = B * B - 4 * A * C;
            if (disc > 0) {
              let tb = (-B - Math.sqrt(disc)) / (2 * A);
              if (tb > 0) tb = 0;
              if (tb < -dt) tb = -dt;
              px[i] += vx[i] * tb; py[i] += vy[i] * tb;
              px[j] += vx[j] * tb; py[j] += vy[j] * tb;
              dx = px[j] - px[i]; dy = py[j] - py[i];
              dd = dx * dx + dy * dy;
            }
          }
          const d = Math.sqrt(dd);
          const nx = dx / d, ny = dy / d;
          if (d < D) {
            const overlap = (D - d) / 2 + 0.001;
            px[i] -= nx * overlap; py[i] -= ny * overlap;
            px[j] += nx * overlap; py[j] += ny * overlap;
          }

          const vn = rvx * nx + rvy * ny;
          if (vn > 0) continue;
          const imp = -(1 + BALL_E) * vn / 2;
          vx[i] -= imp * nx; vy[i] -= imp * ny;
          vx[j] += imp * nx; vy[j] += imp * ny;
          mov[i] = 1; mov[j] = 1;
          ax = px[i]; ay = py[i];

          if (i === cueIdx || j === cueIdx) {
            const otro = i === cueIdx ? j : i;
            sim.events.push({ t: sim.t, type: 'hit', id: st[otro].id });
            if (sim.firstHit === null) {
              sim.firstHit = st[otro].id;
              if (sim.spinPending && sim.sum > 0) {
                sim.spinPending = false;
                const extra = sim.spin * 950;
                vx[cueIdx] += (sim.sux / sim.sum) * extra;
                vy[cueIdx] += (sim.suy / sim.sum) * extra;
              }
            }
          } else {
            sim.events.push({ t: sim.t, type: 'clack', id: st[i].id, other: st[j].id });
          }
        }
      }

      sim.t += dt;
      sim.steps++;
      hechos++;
      if (sim.record && sim.t >= sim.nextFrame) {
        sim.nextFrame += FRAME_DT;
        pushFrame(sim);
      }
    }
    return sim.done;
  }

  /** Cierra la tirada y devuelve el resultado. */
  function finishShot(sim) {
    const n = sim.n, st = sim.st;
    for (let i = 0; i < n; i++) {
      st[i].x = sim.px[i]; st[i].y = sim.py[i];
      st[i].vx = 0; st[i].vy = 0;
      st[i].in = !!sim.out[i];
    }
    if (sim.record) pushFrame(sim);
    return {
      balls: st,
      pocketed: sim.pocketed,
      firstHit: sim.firstHit,
      railAfterContact: sim.railAfterContact,
      cueOff: false,
      events: sim.events,
      frames: sim.frames,
      steps: sim.steps,
      duration: sim.t
    };
  }

  /** Tirada completa de una vez. Lo usan el cliente y las pruebas. */
  function simulate(balls, shot, opts) {
    const o = opts || {};
    const sim = beginShot(balls, shot, !!o.record);
    while (!stepShot(sim, 4000)) { /* sigue */ }
    return finishShot(sim);
  }

  /** Convierte angulo (en grados) y fuerza (0..1) en el vector del golpe. */
  function shotVector(angleDeg, power) {
    let a = Number(angleDeg) || 0;
    a = ((a % 360) + 360) % 360;
    let p = Number(power);
    if (!(p > 0)) p = 0.05;
    if (p > 1) p = 1;
    const rad = a * (Math.PI / 180);
    const v = MAX_POWER_V * p;
    // Se redondea a tres decimales para que el numero que viaja por el cable
    // sea corto y exactamente el mismo que usa el servidor.
    const vx = Math.round(Math.cos(rad) * v * 1000) / 1000;
    const vy = Math.round(Math.sin(rad) * v * 1000) / 1000;
    return { vx: vx, vy: vy };
  }

  return {
    W: W, H: H, R: R, D: D, POCKET_R: POCKET_R, POCKETS: POCKETS,
    MAX_POWER_V: MAX_POWER_V, DT: DT,
    rackBalls: rackBalls, cloneBalls: cloneBalls, simulate: simulate,
    beginShot: beginShot, stepShot: stepShot, finishShot: finishShot,
    shotVector: shotVector, freeSpotNear: freeSpotNear, spotFree: spotFree,
    isSolid: isSolid, isStripe: isStripe, groupOf: groupOf, RACK_ORDER: RACK_ORDER
  };
});
