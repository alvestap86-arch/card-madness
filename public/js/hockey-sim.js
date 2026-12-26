/**
 * hockey-sim.js — Air hockey: pista y fisica, compartidas.
 *
 * Este archivo lo cargan el servidor (require) y el navegador (<script>).
 *
 * A diferencia del billar y el minigolf, el air hockey es en tiempo real: no
 * hay tiradas que se puedan calcular enteras de una vez. Por eso aqui el
 * reparto de papeles es distinto:
 *
 *   - El navegador de UN jugador (el anfitrion de la partida) lleva el disco
 *     y manda su posicion unas quince veces por segundo.
 *   - Los demas mueven su propio mazo y reciben el disco ya calculado.
 *   - El SERVIDOR sigue siendo el arbitro del marcador: valida cada gol,
 *     lleva la cuenta, los saques y el final del partido.
 *
 * El motivo es el plan gratuito de Cloudflare: un bucle de fisica a 30 o 60
 * pasos por segundo dentro del Durable Object gastaria una invocacion por
 * paso, y ademas las alarmas de Cloudflare no sirven para disparar cada 30
 * milisegundos; estan pensadas para segundos. Con este reparto un partido de
 * cuatro minutos cuesta unas mil peticiones en vez de varias decenas de miles.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HockeySim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------- medidas
  const W = 1200;            // largo de la pista
  const H = 640;             // ancho de la pista
  const PUCK_R = 24;
  const MALLET_R = 38;
  const GOAL_H = 220;        // alto de la boca de porteria
  const GOAL_TOP = (H - GOAL_H) / 2;
  const GOAL_BOT = GOAL_TOP + GOAL_H;
  const GOAL_DEPTH = 46;     // lo que se mete el disco antes de cantar gol

  const WALL_E = 0.93;       // rebote en las bandas
  const PUCK_FRICTION = 0.12;  // el aire deja el disco casi suelto
  const MAX_PUCK_V = 1750;
  const MAX_MALLET_V = 1500;   // tope de velocidad util del mazo
  const MIN_PUCK_V = 2;
  const MALLET_E = 0.94;     // rebote contra el mazo
  const SUBSTEP = 1 / 240;   // paso fijo de integracion
  const CENTER_R = 90;       // circulo central

  /** Estado inicial del disco: parado en el centro. */
  function centerPuck() {
    return { x: W / 2, y: H / 2, vx: 0, vy: 0 };
  }

  /**
   * Saque: el disco sale despacio hacia el lado del equipo indicado
   * (el que acaba de encajar), o quieto si no se dice nada.
   */
  function facePuck(toTeam) {
    const p = centerPuck();
    if (toTeam === 0) p.vx = -210;
    else if (toTeam === 1) p.vx = 210;
    return p;
  }

  /** Sitio de salida del mazo segun equipo y puesto dentro del equipo. */
  function malletHome(team, slot, teamSize) {
    const n = Math.max(1, teamSize || 1);
    const k = Math.min(slot || 0, n - 1);
    const frac = (k + 1) / (n + 1);
    const x = team === 0 ? W * 0.16 : W * 0.84;
    return { x: x, y: H * frac };
  }

  /**
   * Deja el mazo dentro de su mitad y de la pista. Cada equipo solo puede
   * moverse por su campo: el 0 a la izquierda y el 1 a la derecha.
   */
  function clampMallet(x, y, team) {
    const m = MALLET_R;
    let nx = x, ny = y;
    if (ny < m) ny = m;
    else if (ny > H - m) ny = H - m;
    if (team === 0) {
      if (nx < m) nx = m;
      else if (nx > W / 2 - m) nx = W / 2 - m;
    } else {
      if (nx < W / 2 + m) nx = W / 2 + m;
      else if (nx > W - m) nx = W - m;
    }
    return { x: nx, y: ny };
  }

  function limitSpeed(p) {
    const v2 = p.vx * p.vx + p.vy * p.vy;
    if (v2 > MAX_PUCK_V * MAX_PUCK_V) {
      const f = MAX_PUCK_V / Math.sqrt(v2);
      p.vx *= f; p.vy *= f;
    }
  }

  /** ¿Esta el disco dentro de la boca de una porteria? */
  function inMouth(y) { return y > GOAL_TOP + PUCK_R * 0.25 && y < GOAL_BOT - PUCK_R * 0.25; }

  /**
   * Avanza la fisica dt segundos.
   *
   * @param puck    {x,y,vx,vy} se modifica
   * @param mallets lista de {x,y,px,py,team} (px,py = posicion anterior, para
   *                sacar la velocidad del mazo)
   * @param dt      segundos transcurridos
   * @returns {{goal:number, hits:number, walls:number}} goal: -1 ninguno,
   *          0 marca el equipo 0, 1 marca el equipo 1.
   */
  function step(puck, mallets, dt) {
    let resto = Math.min(dt, 0.1);      // una pausa larga no teletransporta nada
    let goal = -1;
    let hits = 0, walls = 0;

    // Velocidad de cada mazo en este intervalo, con tope. Sin el, un raton
    // que salta media pista de un fotograma al siguiente daria al mazo una
    // velocidad enorme y cualquier toque saldria disparado al maximo.
    const mv = [];
    for (let i = 0; i < mallets.length; i++) {
      const m = mallets[i];
      const dtt = resto > 0 ? resto : 1;
      let vx = (m.x - (m.px === undefined ? m.x : m.px)) / dtt;
      let vy = (m.y - (m.py === undefined ? m.y : m.py)) / dtt;
      const v = Math.sqrt(vx * vx + vy * vy);
      if (v > MAX_MALLET_V) { const f = MAX_MALLET_V / v; vx *= f; vy *= f; }
      mv.push({ vx: vx, vy: vy });
    }

    while (resto > 0 && goal < 0) {
      const h = resto > SUBSTEP ? SUBSTEP : resto;
      resto -= h;

      // rozamiento
      const v = Math.sqrt(puck.vx * puck.vx + puck.vy * puck.vy);
      if (v > MIN_PUCK_V) {
        const f = Math.max(0, 1 - PUCK_FRICTION * h);
        puck.vx *= f; puck.vy *= f;
      } else { puck.vx = 0; puck.vy = 0; }

      puck.x += puck.vx * h;
      puck.y += puck.vy * h;

      // bandas de arriba y abajo
      if (puck.y < PUCK_R) { puck.y = PUCK_R; puck.vy = -puck.vy * WALL_E; walls++; }
      else if (puck.y > H - PUCK_R) { puck.y = H - PUCK_R; puck.vy = -puck.vy * WALL_E; walls++; }

      // fondos: porteria en el centro, pared a los lados
      if (puck.x < PUCK_R) {
        if (inMouth(puck.y)) {
          if (puck.x < -GOAL_DEPTH) { goal = 1; break; }   // entra en la de la izquierda: marca el 1
        } else { puck.x = PUCK_R; puck.vx = -puck.vx * WALL_E; walls++; }
      } else if (puck.x > W - PUCK_R) {
        if (inMouth(puck.y)) {
          if (puck.x > W + GOAL_DEPTH) { goal = 0; break; }
        } else { puck.x = W - PUCK_R; puck.vx = -puck.vx * WALL_E; walls++; }
      }

      // mazos
      const RR = PUCK_R + MALLET_R;
      for (let i = 0; i < mallets.length; i++) {
        const m = mallets[i];
        const dx = puck.x - m.x, dy = puck.y - m.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= RR * RR) continue;
        const d = Math.sqrt(d2) || 0.001;
        const nx = dx / d, ny = dy / d;

        // saca el disco del mazo
        puck.x = m.x + nx * RR;
        puck.y = m.y + ny * RR;

        // Choque contra un mazo que pesa mucho mas: se invierte la velocidad
        // RELATIVA al mazo y se le vuelve a sumar la del mazo. De ahi sale
        // solo que un disco parado salga a casi el doble de la velocidad del
        // mazo, que es lo que pasa de verdad. Sumar ademas un empuje aparte
        // contaba dos veces la misma energia y cualquier toque disparaba el
        // disco al tope de velocidad.
        const rvx = puck.vx - mv[i].vx, rvy = puck.vy - mv[i].vy;
        const vn = rvx * nx + rvy * ny;
        if (vn < 0) {
          const j = (1 + MALLET_E) * vn;
          puck.vx = (rvx - j * nx) + mv[i].vx;
          puck.vy = (rvy - j * ny) + mv[i].vy;
          hits++;
        }
        limitSpeed(puck);
      }

      // Un mazo puede aplastar el disco contra la banda y, al separarlos,
      // empujarlo fuera de la pista. Despues de resolver los mazos se vuelve
      // a meter dentro; por el fondo solo se le deja pasar si va por la boca
      // de la porteria.
      if (puck.y < PUCK_R) { puck.y = PUCK_R; if (puck.vy < 0) puck.vy = -puck.vy * WALL_E; }
      else if (puck.y > H - PUCK_R) { puck.y = H - PUCK_R; if (puck.vy > 0) puck.vy = -puck.vy * WALL_E; }
      if (!inMouth(puck.y)) {
        if (puck.x < PUCK_R) { puck.x = PUCK_R; if (puck.vx < 0) puck.vx = -puck.vx * WALL_E; }
        else if (puck.x > W - PUCK_R) { puck.x = W - PUCK_R; if (puck.vx > 0) puck.vx = -puck.vx * WALL_E; }
      }
      limitSpeed(puck);
    }

    return { goal: goal, hits: hits, walls: walls };
  }

  return {
    W: W, H: H, PUCK_R: PUCK_R, MALLET_R: MALLET_R,
    GOAL_H: GOAL_H, GOAL_TOP: GOAL_TOP, GOAL_BOT: GOAL_BOT, GOAL_DEPTH: GOAL_DEPTH,
    CENTER_R: CENTER_R, MAX_PUCK_V: MAX_PUCK_V, MAX_MALLET_V: MAX_MALLET_V,
    centerPuck: centerPuck, facePuck: facePuck, malletHome: malletHome,
    clampMallet: clampMallet, step: step, inMouth: inMouth
  };
});
