'use strict';
/* Pruebas del motor de minigolf y del recorrido. */
const { GolfEngine, HOLES } = require('../server/golf');
const Sim = require('../public/js/golf-sim.js');

let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };
const cur = eng => (eng.turnIndex >= 0 ? eng.players[eng.turnIndex] : null);

function nuevo(n) {
  const eng = new GolfEngine('golf', () => {});
  eng.turnMs = 1e9;
  for (let i = 0; i < n; i++) eng.addPlayer('p' + i, 'J' + i);
  return eng;
}

function golpea(eng, angle, power) {
  const p = cur(eng);
  if (!p) return { ok: false, error: 'sin turno' };
  const r = eng.act(p.id, 'shoot', { angle: angle, power: power });
  if (r.ok) eng.stepSim();
  return r;
}

/** ¿Esta el punto dentro del area jugable del hoyo? */
function dentro(hol, x, y) {
  let ok = false;
  for (const r of hol.rects) if (x >= r[0] - Sim.R && x <= r[0] + r[2] + Sim.R && y >= r[1] - Sim.R && y <= r[1] + r[3] + Sim.R) ok = true;
  for (const b of hol.blocks) if (x > b[0] + 2 && x < b[0] + b[2] - 2 && y > b[1] + 2 && y < b[1] + b[3] - 2) ok = false;
  return ok;
}

console.log('\n== El recorrido ==');
{
  chk(HOLES === 9, `El recorrido tiene nueve hoyos (${HOLES})`);
  const info = Sim.holeInfo();
  chk(info.length === HOLES && info.every(h => h.name && h.par >= 2), 'Todos los hoyos tienen nombre y par');
  for (let i = 0; i < HOLES; i++) {
    const h = Sim.hole(i);
    const okSalida = dentro(h, h.start.x, h.start.y);
    const okHoyo = dentro(h, h.cup.x, h.cup.y);
    chk(okSalida && okHoyo, `Hoyo ${i + 1} (${h.name}): salida y hoyo caen en zona jugable`);
    chk(h.walls.length >= 4, `Hoyo ${i + 1}: el contorno se cierra (${h.walls.length} muros)`);
    const d = Math.sqrt((h.cup.x - h.start.x) ** 2 + (h.cup.y - h.start.y) ** 2);
    chk(d > 300, `Hoyo ${i + 1}: hay distancia que recorrer (${Math.round(d)})`);
  }
}

console.log('\n== La bola no se escapa ==');
{
  let fuera = 0, probados = 0;
  for (let i = 0; i < HOLES; i++) {
    const h = Sim.hole(i);
    for (let a = 0; a < 360; a += 6) {
      for (const pw of [0.35, 0.7, 1]) {
        const r = Sim.simulate(h, h.start, Sim.shotVector(a, pw));
        probados++;
        if (!r.holed && !r.water && !dentro(h, r.x, r.y)) fuera++;
      }
    }
  }
  chk(probados > 1500, `Se prueban ${probados} golpes en los nueve hoyos`);
  chk(fuera === 0, `Ninguno deja la bola fuera del campo (${fuera})`);
}

console.log('\n== Todos los hoyos se pueden terminar ==');
{
  for (let i = 0; i < HOLES; i++) {
    const h = Sim.hole(i);
    let estados = [{ x: h.start.x, y: h.start.y }];
    let golpes = 0, hecho = false;
    while (golpes < Sim.MAX_STROKES && !hecho) {
      golpes++;
      const sig = [];
      for (const st of estados) {
        for (let a = 0; a < 360 && !hecho; a += 4) {
          for (const pw of [0.3, 0.45, 0.6, 0.75, 0.9, 1]) {
            const r = Sim.simulate(h, st, Sim.shotVector(a, pw));
            if (r.holed) { hecho = true; break; }
            if (!r.water) sig.push({ x: r.x, y: r.y, d: Math.hypot(r.x - h.cup.x, r.y - h.cup.y) });
          }
        }
        if (hecho) break;
      }
      if (hecho) break;
      sig.sort((a, b) => a.d - b.d);
      estados = sig.slice(0, 5);
    }
    chk(hecho && golpes <= h.par, `Hoyo ${i + 1} (${h.name}): se emboca en ${golpes}, par ${h.par}`);
  }
}

console.log('\n== La fisica ==');
{
  const h = Sim.hole(0);
  const r1 = Sim.simulate(h, h.start, Sim.shotVector(0, 0.6));
  const r2 = Sim.simulate(h, h.start, Sim.shotVector(0, 0.6));
  chk(r1.x === r2.x && r1.y === r2.y, 'Dos golpes iguales acaban en el mismo sitio');

  const flojo = Sim.simulate(h, h.start, Sim.shotVector(0, 0.1));
  const fuerte = Sim.simulate(h, h.start, Sim.shotVector(0, 0.9));
  chk(Math.abs(flojo.x - h.start.x) < Math.abs(fuerte.x - h.start.x) ||
      fuerte.events.some(e => e.type === 'wall'),
    'Con mas fuerza la bola llega mas lejos o rebota en la pared');

  // La arena frena: mismo golpe dentro y fuera de ella
  const arena = Sim.hole(4);
  const desdeArena = Sim.simulate(arena, { x: 600, y: 400 }, Sim.shotVector(0, 0.5));
  const desdeCesped = Sim.simulate(arena, { x: 300, y: 400 }, Sim.shotVector(0, 0.5));
  chk((desdeArena.x - 600) < (desdeCesped.x - 300), 'La arena frena la bola');

  // El agua devuelve agua:true
  const lago = Sim.hole(5);
  let mojado = false;
  for (let a = -60; a <= 60 && !mojado; a += 3) {
    const r = Sim.simulate(lago, lago.start, Sim.shotVector(a, 0.75));
    if (r.water) mojado = true;
  }
  chk(mojado, 'Se puede caer al agua en el hoyo del lago');

  // Pasar por encima del hoyo demasiado rapido no cuenta
  const recta = Sim.hole(0);
  const justoAntes = { x: recta.cup.x - 120, y: recta.cup.y };
  const suave = Sim.simulate(recta, justoAntes, Sim.shotVector(0, 0.2));
  const bala = Sim.simulate(recta, justoAntes, Sim.shotVector(0, 1));
  chk(suave.holed, 'Llegando suave, la bola entra');
  chk(!bala.holed, 'Pasando a toda velocidad, la bola se salta el hoyo');

  // El contorno sale de los rectangulos, no se escribe a mano
  const muros = Sim.buildWalls([[100, 100, 200, 200]], []);
  chk(muros.length === 4, `Un rectangulo da cuatro muros (${muros.length})`);
  const conHueco = Sim.buildWalls([[100, 100, 200, 200]], [[140, 140, 40, 40]]);
  chk(conHueco.length === 8, `Un rectangulo con un bloque dentro da ocho muros (${conHueco.length})`);
}

console.log('\n== Turnos y golpes ==');
{
  const e = nuevo(3);
  chk(e.startHand().ok === true, 'La partida arranca');
  chk(e.stage === 'aiming' && e.holeIndex === 0, 'Empieza en el hoyo 1');
  chk(e.players.every(p => p.x === e.hole.start.x && p.y === e.hole.start.y), 'Todos salen del mismo sitio');
  const p0 = cur(e);
  const otro = e.players.find(x => x !== p0);
  chk(e.act(otro.id, 'shoot', { angle: 0, power: 0.5 }).ok === false, 'No puede golpear quien no tiene el turno');
  chk(e.act(p0.id, 'shoot', { angle: 'x', power: 0.5 }).ok === false, 'Un angulo sin sentido se rechaza');
  chk(e.act(p0.id, 'saltar').ok === false, 'Una accion desconocida se rechaza');

  golpea(e, 180, 0.3);     // hacia atras, no emboca
  chk(p0.strokes === 1, 'El golpe se cuenta');
  chk(cur(e) !== p0, 'Y pasa el turno al siguiente');
}

console.log('\n== Embocar y limite de golpes ==');
{
  const e = nuevo(2);
  e.startHand();
  const h = e.hole;
  const p = cur(e);
  // colocado al lado del hoyo, un toque suave entra
  p.x = h.cup.x - 110; p.y = h.cup.y;
  golpea(e, 0, 0.2);
  chk(p.holed === true, 'Un toque suave junto al hoyo emboca');
  chk(p.done === true, 'Quien emboca termina el hoyo');
  chk(cur(e) !== p, 'Y el turno pasa al que queda');

  // El otro agota los golpes
  const q = cur(e);
  for (let k = 0; k < Sim.MAX_STROKES + 2 && e.handActive; k++) golpea(e, 180, 0.08);
  chk(q.strokes >= Sim.MAX_STROKES, `Se agotan los ${Sim.MAX_STROKES} golpes`);
  chk(e.stage === 'holeEnd' || e.stage === 'gameOver', 'Con todos terminados, acaba el hoyo');
  chk(q.scores[0] === Sim.MAX_STROKES + 1, 'Quien no emboca se lleva un golpe mas del limite');
  chk(p.scores[0] === p.strokes, 'Quien emboca anota sus golpes');
}

console.log('\n== El agua ==');
{
  const e = nuevo(1);
  e.startHand();
  e.holeIndex = 5;            // el hoyo del lago
  e.setupHole();
  const p = cur(e);
  const antes = { x: p.x, y: p.y };
  let cayo = false;
  for (let a = -60; a <= 60 && !cayo; a += 3) {
    p.x = antes.x; p.y = antes.y; p.strokes = 0; p.done = false; p.holed = false;
    e.stage = 'aiming'; e.turnIndex = 0;
    golpea(e, a, 0.75);
    if (p.lastAction === 'AGUA') cayo = true;
  }
  chk(cayo, 'La bola puede caer al agua');
  chk(p.strokes === 2, 'El agua cuesta el golpe mas uno de castigo');
  chk(Math.abs(p.x - antes.x) < 0.001 && Math.abs(p.y - antes.y) < 0.001, 'Y la bola vuelve a donde estaba');
}

console.log('\n== Tarjeta y final del recorrido ==');
{
  const e = nuevo(2);
  e.startHand();
  chk(e.parSoFar() === 0, 'Al empezar no hay par acumulado');
  // Se juegan los nueve hoyos metiendo todos en un golpe
  let vueltas = 0;
  while (e.holeIndex < HOLES - 1 && vueltas < 30) {
    vueltas++;
    for (const p of e.players) { p.holed = true; p.done = true; p.strokes = 2; }
    e.endHole();
    e.startHand();
  }
  for (const p of e.players) { p.holed = true; p.done = true; p.strokes = 2; }
  e.endHole();
  chk(e.stage === 'gameOver', 'Tras el noveno hoyo termina el recorrido');
  chk(e.players.every(p => p.scores.length === HOLES), 'La tarjeta tiene los nueve hoyos');
  chk(e.players.every(p => p.total === 18), 'El total suma los golpes de todos los hoyos');
  chk(!!e.winnerId, 'Hay ganador');
  chk(e.lastResults && e.lastResults.last === true, 'El resumen marca que era el ultimo hoyo');
  // Y se puede empezar otro recorrido
  e.startHand();
  chk(e.holeIndex === 0 && e.players.every(p => p.total === 0), 'Un recorrido nuevo empieza con la tarjeta a cero');
}

console.log('\n== Tiempo agotado ==');
{
  const e = nuevo(2);
  e.startHand();
  const p = cur(e);
  e.handleTimeout();
  e.stepSim();
  chk(p.strokes >= 1, 'Al agotarse el tiempo se golpea solo');
  chk(e.stage === 'aiming' || e.stage === 'holeEnd', 'Y la partida sigue');
}

console.log('\n== Estado que se envia ==');
{
  const e = nuevo(2);
  e.startHand();
  const st = e.publicState();
  chk(st.mode === 'golf' && st.holeCount === HOLES, 'El estado dice en que hoyo va');
  chk(st.players.length === 2 && st.players.every(p => typeof p.x === 'number'), 'Lleva la posicion de cada bola');
  chk(!st.field.walls, 'No manda el trazado: el cliente ya lo tiene');
  const you = e.youState(e.players[0].id);
  chk(you && typeof you.canShoot === 'boolean', 'El estado propio dice si puedes golpear');
  chk(e.youState('nadie') === null, 'Un jugador que no existe no tiene estado');
  const p = cur(e);
  e.act(p.id, 'shoot', { angle: 30, power: 0.5 });
  const st2 = e.publicState();
  chk(st2.lastShot && st2.lastShot.from && typeof st2.lastShot.vx === 'number', 'El golpe viaja como punto de salida y vector');
  chk(JSON.stringify(st2.lastShot).length < 400, 'Y ocupa muy poco');
  e.stepSim();
}

console.log('\n== Jugadores ==');
{
  const e = nuevo(5);
  chk(e.players.length === 5, 'Caben cinco jugadores');
  chk(e.addPlayer('x', 'Sexto') === null, 'El sexto no entra');
  e.startHand();
  const p = cur(e);
  e.removePlayer(p.id);
  chk(e.players.length === 4, 'Quien se va desaparece de la tarjeta');
  chk(cur(e) !== null, 'Y el turno pasa a otro');
}

console.log('\n== Recorrido completo con bots ==');
{
  let errores = 0, golpesTotales = 0;
  for (let partida = 0; partida < 3; partida++) {
    const e = nuevo(1 + partida);
    e.startHand();
    for (let hoyo = 0; hoyo < HOLES; hoyo++) {
      let guard = 0;
      while (e.handActive && guard++ < 80) {
        const p = cur(e);
        if (!p) break;
        const h = e.hole;
        const d = Math.hypot(h.cup.x - p.x, h.cup.y - p.y);
        const ang = Math.atan2(h.cup.y - p.y, h.cup.x - p.x) * 180 / Math.PI;
        const r = golpea(e, ang, Math.max(0.12, Math.min(1, d / 1500)));
        if (!r.ok) { errores++; break; }
        golpesTotales++;
        for (const q of e.players) {
          if (!dentro(e.hole, q.x, q.y)) { errores++; break; }
          if (q.strokes > Sim.MAX_STROKES + 1) { errores++; break; }
        }
      }
      if (e.holeIndex >= HOLES - 1) break;
      e.startHand();
    }
    if (e.stage !== 'gameOver') errores++;
  }
  chk(errores === 0, 'Tres recorridos completos sin un solo fallo de estado');
  chk(golpesTotales > 40, `Se juegan muchos golpes (${golpesTotales})`);
}

console.log(`\n${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
