'use strict';
/* Pruebas del motor de billar (bola 8) y de la fisica compartida. */
const { PoolEngine } = require('../server/pool');
const Sim = require('../public/js/pool-sim.js');

let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };
const cur = eng => (eng.turnIndex >= 0 ? eng.players[eng.turnIndex] : null);

function nuevo(n) {
  const eng = new PoolEngine('pool', () => {});
  eng.turnMs = 1e9;
  for (let i = 0; i < n; i++) eng.addPlayer('p' + i, 'J' + i);
  return eng;
}

/** Coloca bolas a mano: [[id,x,y], ...]. El resto se da por metidas. */
function mesa(eng, lista) {
  eng.balls = eng.balls.map(b => ({ id: b.id, x: b.x, y: b.y, vx: 0, vy: 0, in: true }));
  for (const [id, x, y] of lista) {
    const b = eng.balls.find(z => z.id === id);
    b.x = x; b.y = y; b.in = false;
  }
}

/** Golpea y deja que la simulacion termine. */
function tira(eng, angle, power, spin) {
  const p = cur(eng);
  const r = eng.act(p.id, 'shoot', { angle: angle, power: power, spin: spin || 0 });
  if (!r.ok) return r;
  let g = 0;
  while (!eng.stepSim() && g++ < 1000) { /* tramos */ }
  return r;
}

/** Angulo para enviar la bola objetivo a una tronera (bola fantasma). */
function apunta(cue, obj, pk) {
  const dx = pk.x - obj.x, dy = pk.y - obj.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const gx = obj.x - (dx / d) * Sim.D, gy = obj.y - (dy / d) * Sim.D;
  return Math.atan2(gy - cue.y, gx - cue.x) * 180 / Math.PI;
}

console.log('\n== La mesa y las bolas ==');
{
  const b = Sim.rackBalls();
  chk(b.length === 16, `16 bolas (${b.length})`);
  const ids = b.map(x => x.id).sort((a, c) => a - c);
  chk(ids.join(',') === Array.from({ length: 16 }, (_, i) => i).join(','), 'Estan la blanca y las 15 numeradas, sin repetir');
  let solapes = 0;
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
    const dx = b[i].x - b[j].x, dy = b[i].y - b[j].y;
    if (Math.sqrt(dx * dx + dy * dy) < Sim.D - 0.001) solapes++;
  }
  chk(solapes === 0, 'Ninguna bola pisa a otra al colocar');
  chk(b.every(x => x.x >= Sim.R && x.x <= Sim.W - Sim.R && x.y >= Sim.R && x.y <= Sim.H - Sim.R), 'Todas caben dentro de la mesa');
  const ocho = b.find(x => x.id === 8);
  chk(Math.abs(ocho.y - Sim.H / 2) < 1, 'La 8 va en el centro del triangulo');
  chk(b[0].id === 0 && b[0].x < Sim.W * 0.3, 'La blanca empieza en la cabecera');
  chk(Sim.isSolid(1) && Sim.isSolid(7) && !Sim.isSolid(8), 'Las lisas son de la 1 a la 7');
  chk(Sim.isStripe(9) && Sim.isStripe(15) && !Sim.isStripe(8), 'Las rayadas son de la 9 a la 15');
}

console.log('\n== La fisica ==');
{
  const b = Sim.rackBalls();
  const sv = Sim.shotVector(0, 1);
  const r = Sim.simulate(b, { vx: sv.vx, vy: sv.vy, spin: 0 });
  chk(r.steps > 50, `El saque simula muchos pasos (${r.steps})`);
  chk(r.balls.every(x => x.vx === 0 && x.vy === 0), 'Al final todas las bolas estan quietas');
  chk(r.balls.filter(x => !x.in).every(x =>
    x.x >= Sim.R - 0.5 && x.x <= Sim.W - Sim.R + 0.5 && x.y >= Sim.R - 0.5 && x.y <= Sim.H - Sim.R + 0.5),
    'Ninguna bola se sale de la mesa');
  let solapes = 0;
  const vivas = r.balls.filter(x => !x.in);
  for (let i = 0; i < vivas.length; i++) for (let j = i + 1; j < vivas.length; j++) {
    const dx = vivas[i].x - vivas[j].x, dy = vivas[i].y - vivas[j].y;
    if (Math.sqrt(dx * dx + dy * dy) < Sim.D - 1) solapes++;
  }
  chk(solapes === 0, 'No quedan bolas encajadas unas en otras');
  chk(r.firstHit !== null, 'El saque toca el triangulo');

  // misma entrada, mismo resultado
  const r2 = Sim.simulate(b, { vx: sv.vx, vy: sv.vy, spin: 0 });
  chk(r.balls.every((x, i) => x.x === r2.balls[i].x && x.y === r2.balls[i].y),
    'Dos simulaciones iguales dan exactamente lo mismo');

  // por tramos tiene que dar lo mismo que de una vez (es lo que hace el servidor)
  const s = Sim.beginShot(b, { vx: sv.vx, vy: sv.vy, spin: 0 }, false);
  let tramos = 0;
  while (!Sim.stepShot(s, 40)) tramos++;
  const r3 = Sim.finishShot(s);
  chk(tramos > 2, `La tirada se parte en varios tramos (${tramos + 1})`);
  chk(r.balls.every((x, i) => x.x === r3.balls[i].x && x.y === r3.balls[i].y && x.in === r3.balls[i].in),
    'Calcular por tramos da el mismo resultado que de una vez');

  // el efecto cambia la tirada
  const conEfecto = Sim.simulate(b, { vx: sv.vx, vy: sv.vy, spin: -1 });
  chk(conEfecto.balls[0].x !== r.balls[0].x || conEfecto.balls[0].y !== r.balls[0].y,
    'El efecto deja la blanca en otro sitio');

  // la fuerza se limita
  const flojo = Sim.shotVector(0, -5), fuerte = Sim.shotVector(0, 99);
  chk(flojo.vx > 0 && flojo.vx < fuerte.vx, 'La fuerza se recorta entre un minimo y un maximo');
  chk(Math.abs(Math.sqrt(fuerte.vx * fuerte.vx + fuerte.vy * fuerte.vy) - Sim.MAX_POWER_V) < 1,
    'A fuerza maxima la blanca sale a la velocidad tope');
}

console.log('\n== Tiros apuntados ==');
{
  // Con la bola fantasma bien calculada, un tiro con angulo razonable entra
  let ok = 0, tot = 0;
  for (const [cx, cy] of [[400, 500], [300, 250], [600, 800], [1000, 200]]) {
    for (const [ox, oy] of [[1300, 400], [1500, 700], [900, 300], [1200, 850]]) {
      for (const pk of Sim.POCKETS) {
        const cue = { id: 0, x: cx, y: cy, vx: 0, vy: 0, in: false };
        const obj = { id: 1, x: ox, y: oy, vx: 0, vy: 0, in: false };
        const a1 = Math.atan2(oy - cy, ox - cx), a2 = Math.atan2(pk.y - oy, pk.x - ox);
        const corte = Math.abs(((a2 - a1) * 180 / Math.PI + 540) % 360 - 180);
        if (corte > 55) continue;      // tiro imposible o demasiado fino
        const sv = Sim.shotVector(apunta(cue, obj, pk), 0.7);
        const r = Sim.simulate([cue, obj], { vx: sv.vx, vy: sv.vy, spin: 0 });
        tot++;
        if (r.pocketed.indexOf(1) >= 0) ok++;
      }
    }
  }
  chk(tot > 20, `Se prueban ${tot} tiros con angulo jugable`);
  chk(ok === tot, `Todos los tiros bien apuntados entran (${ok}/${tot})`);
}

console.log('\n== Jugadores y equipos ==');
{
  const e1 = nuevo(1);
  chk(e1.teamCount === 1, 'Con un jugador no hay equipos');
  const e2 = nuevo(2);
  chk(e2.teamCount === 2 && e2.players[0].team === 0 && e2.players[1].team === 1, 'Con dos, uno contra uno');
  const e3 = nuevo(3);
  chk(e3.teamMembers(0).length === 2 && e3.teamMembers(1).length === 1, 'Con tres, dos contra uno');
  const e4 = nuevo(4);
  chk(e4.players.map(p => p.team).join('') === '0101', 'Con cuatro, asientos alternos');
  chk(e4.addPlayer('p9', 'Extra') === null, 'El quinto jugador no entra');
}

console.log('\n== Arranque y colocacion ==');
{
  const e = nuevo(2);
  const r = e.startHand();
  chk(r.ok === true, 'La partida arranca');
  chk(e.stage === 'aiming' && e.ballInHand && e.behindLine, 'Se saca con bola en mano desde la cabecera');
  const p = cur(e);
  const otro = e.players.find(x => x !== p);
  chk(e.act(otro.id, 'shoot', { angle: 0, power: 0.5 }).ok === false, 'No puede tirar quien no tiene el turno');
  chk(e.act(p.id, 'place', { x: 1500, y: 500 }).ok === false, 'En el saque la blanca no puede pasar de la cabecera');
  chk(e.act(p.id, 'place', { x: 'hola', y: 2 }).ok === false, 'Una posicion sin sentido se rechaza');
  chk(e.act(p.id, 'place', { x: 400, y: 400 }).ok === true, 'La blanca se coloca en la cabecera');
  const cue = e.balls.find(b => b.id === 0);
  chk(cue.x === 400 && cue.y === 400, 'La blanca queda donde se puso');
  chk(e.act(p.id, 'shoot', { angle: 'x', power: 0.5 }).ok === false, 'Un angulo sin sentido se rechaza');
}

console.log('\n== Faltas ==');
{
  // La blanca a la tronera
  const e = nuevo(2);
  e.startHand();
  mesa(e, [[0, 300, 500], [1, 1600, 500]]);
  e.ballInHand = false; e.behindLine = false;
  const tirador = cur(e);
  tira(e, 180, 0.9);   // hacia atras: la blanca acaba en la banda o tronera
  const blanca = e.balls.find(b => b.id === 0);
  chk(!blanca.in, 'La blanca vuelve a la mesa si entra en una tronera');

  // No tocar ninguna bola es falta
  const e2 = nuevo(2);
  e2.startHand();
  mesa(e2, [[0, 1000, 500], [1, 1000, 100]]);
  e2.ballInHand = false; e2.behindLine = false;
  const t2 = cur(e2);
  const faltas0 = t2.fouls;
  tira(e2, 90, 0.35);   // hacia abajo, lejos de la 1 que esta arriba
  chk(t2.fouls === faltas0 + 1, 'No tocar ninguna bola es falta');
  chk(e2.ballInHand === true, 'La falta da bola en mano al rival');
  chk(cur(e2) !== t2, 'Y el turno cambia de jugador');

  // Tocar primero una del rival
  const e3 = nuevo(2);
  e3.startHand();
  mesa(e3, [[0, 400, 500], [1, 900, 500], [9, 1400, 500]]);
  e3.open = false; e3.groups = [null, null];
  e3.groups[cur(e3).team] = 'stripes';
  e3.groups[cur(e3).team === 0 ? 1 : 0] = 'solids';
  e3.ballInHand = false; e3.behindLine = false;
  const t3 = cur(e3);
  tira(e3, 0, 0.6);     // choca primero con la 1, que es del rival
  chk(t3.fouls === 1, 'Tocar primero una bola del rival es falta');

  // Sin entrar nada y sin llegar a banda
  const e4 = nuevo(2);
  e4.startHand();
  mesa(e4, [[0, 980, 500], [1, 1060, 500]]);
  e4.ballInHand = false; e4.behindLine = false;
  const t4 = cur(e4);
  tira(e4, 0, 0.05);    // un toque minimo: nadie llega a banda
  chk(t4.fouls === 1, 'Si no entra nada y ninguna bola llega a banda, es falta');
}

console.log('\n== Grupos y continuar tirando ==');
{
  const e = nuevo(2);
  e.startHand();
  // La 1 pegada a la tronera de abajo a la derecha
  mesa(e, [[0, 1200, 760], [1, 1870, 900], [9, 400, 200]]);
  e.ballInHand = false; e.behindLine = false;
  const t = cur(e);
  const cue = e.balls.find(b => b.id === 0), obj = e.balls.find(b => b.id === 1);
  tira(e, apunta(cue, obj, { x: Sim.W, y: Sim.H }), 0.6);
  chk(e.balls.find(b => b.id === 1).in, 'La 1 entra en la tronera');
  chk(e.open === false, 'La mesa deja de estar abierta');
  chk(e.groups[t.team] === 'solids', 'Quien mete una lisa se queda con las lisas');
  chk(e.groups[t.team === 0 ? 1 : 0] === 'stripes', 'Al rival le tocan las rayadas');
  chk(cur(e) === t, 'Quien mete una suya sigue tirando');
  chk(e.remainingOf(t.team) === 0, 'Lleva la cuenta de las que le quedan');
}

console.log('\n== La bola 8 ==');
{
  // Meterla antes de tiempo: se pierde
  const e = nuevo(2);
  e.startHand();
  mesa(e, [[0, 1200, 760], [8, 1870, 900], [1, 400, 200]]);
  e.open = false;
  const t = cur(e);
  e.groups[t.team] = 'solids';
  e.groups[t.team === 0 ? 1 : 0] = 'stripes';
  e.ballInHand = false; e.behindLine = false;
  const rival = e.players.find(x => x !== t);
  const cue = e.balls.find(b => b.id === 0), ocho = e.balls.find(b => b.id === 8);
  tira(e, apunta(cue, ocho, { x: Sim.W, y: Sim.H }), 0.6);
  chk(e.stage === 'roundEnd' || e.stage === 'gameOver', 'Meter la 8 antes de tiempo acaba la partida');
  chk(e.scores[rival.team] === 1, 'Y la partida se la lleva el rival');

  // Meterla con el grupo limpio: se gana
  const e2 = nuevo(2);
  e2.startHand();
  mesa(e2, [[0, 1200, 760], [8, 1870, 900]]);
  e2.open = false;
  const t2 = cur(e2);
  e2.groups[t2.team] = 'solids';
  e2.groups[t2.team === 0 ? 1 : 0] = 'stripes';
  e2.ballInHand = false; e2.behindLine = false;
  chk(e2.groupCleared(t2.team) === true, 'Con todas las suyas metidas, el grupo esta limpio');
  const cue2 = e2.balls.find(b => b.id === 0), ocho2 = e2.balls.find(b => b.id === 8);
  tira(e2, apunta(cue2, ocho2, { x: Sim.W, y: Sim.H }), 0.6);
  chk(e2.scores[t2.team] === 1, 'Cerrar con la 8 gana la partida');
  chk(e2.lastResults && e2.lastResults.rows.length === 2, 'El resumen recoge a los dos jugadores');
}

console.log('\n== El duelo ==');
{
  const e = nuevo(2);
  e.scores = [2, 0];
  e.startHand();
  mesa(e, [[0, 1200, 760], [8, 1870, 900]]);
  e.open = false;
  const t = cur(e);
  e.groups = [null, null];
  e.groups[t.team] = 'solids';
  e.groups[t.team === 0 ? 1 : 0] = 'stripes';
  e.ballInHand = false; e.behindLine = false;
  if (t.team !== 0) { e.scores = [0, 2]; }
  const cue = e.balls.find(b => b.id === 0), ocho = e.balls.find(b => b.id === 8);
  tira(e, apunta(cue, ocho, { x: Sim.W, y: Sim.H }), 0.6);
  chk(e.scores[t.team] === 3, 'El marcador llega a tres');
  chk(e.stage === 'gameOver', 'A la tercera partida se acaba el duelo');
}

console.log('\n== Tiempo agotado ==');
{
  const e = nuevo(2);
  e.startHand();
  const t = cur(e);
  e.handleTimeout();
  let g = 0;
  while (!e.stepSim() && g++ < 1000) { /* tramos */ }
  chk(t.shots === 1, 'Al agotarse el tiempo se tira solo');
  chk(e.ballInHand === false || e.stage === 'aiming', 'La partida sigue despues del tiro automatico');
}

console.log('\n== Estado que se envia ==');
{
  const e = nuevo(2);
  e.startHand();
  const st = e.publicState();
  chk(st.mode === 'pool' && Array.isArray(st.balls) && st.balls.length === 16, 'El estado publico lleva las 16 bolas');
  chk(st.table && st.table.w === Sim.W && st.table.h === Sim.H, 'Y las medidas de la mesa');
  chk(st.players.length === 2 && st.players.every(p => typeof p.team === 'number'), 'Y el equipo de cada jugador');
  const you = e.youState(e.players[0].id);
  chk(you && typeof you.canShoot === 'boolean', 'El estado propio dice si puedes tirar');
  chk(e.youState('nadie') === null, 'Un jugador que no existe no tiene estado');
  // el golpe que viaja por el cable es pequeno
  const p = cur(e);
  e.act(p.id, 'shoot', { angle: 10, power: 0.8, spin: 0.5 });
  const st2 = e.publicState();
  chk(st2.lastShot && typeof st2.lastShot.vx === 'number' && st2.lastShot.balls.length === 16,
    'La tirada viaja como un vector mas las posiciones de partida');
  chk(JSON.stringify(st2.lastShot).length < 2000, 'El mensaje de la tirada es pequeno');
  while (!e.stepSim()) { /* termina */ }
}

console.log('\n== Partida completa con bots ==');
{
  let errores = 0, acabadas = 0, tiradas = 0;
  for (let partida = 0; partida < 6; partida++) {
    const e = nuevo(2 + (partida % 3));
    e.startHand();
    for (let turno = 0; turno < 400 && e.handActive; turno++) {
      const p = cur(e);
      if (!p) break;
      if (e.ballInHand) {
        const sitio = Sim.freeSpotNear(e.balls, Sim.W * 0.25, Sim.H / 2, 0);
        e.act(p.id, 'place', { x: sitio.x, y: sitio.y });
      }
      // apunta a la bola legal mas cercana, hacia la tronera mas razonable
      const obj = e.nearestTarget(p);
      const cue = e.balls.find(b => b.id === 0);
      let ang = 0;
      if (obj) {
        let mejor = Sim.POCKETS[0], mejorCorte = 1e9;
        for (const pk of Sim.POCKETS) {
          const a1 = Math.atan2(obj.y - cue.y, obj.x - cue.x);
          const a2 = Math.atan2(pk.y - obj.y, pk.x - obj.x);
          const corte = Math.abs(((a2 - a1) * 180 / Math.PI + 540) % 360 - 180);
          if (corte < mejorCorte) { mejorCorte = corte; mejor = pk; }
        }
        ang = mejorCorte < 60 ? apunta(cue, obj, mejor) : Math.atan2(obj.y - cue.y, obj.x - cue.x) * 180 / Math.PI;
      }
      const r = tira(e, ang, 0.55 + (turno % 4) * 0.1);
      if (!r.ok) { errores++; break; }
      tiradas++;
      // integridad: siempre 16 bolas entre mesa y troneras
      if (e.balls.length !== 16) { errores++; break; }
      const ids = e.balls.map(b => b.id).sort((a, b) => a - b).join(',');
      if (ids !== '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15') { errores++; break; }
      const fuera = e.balls.filter(b => !b.in).some(b =>
        b.x < Sim.R - 1 || b.x > Sim.W - Sim.R + 1 || b.y < Sim.R - 1 || b.y > Sim.H - Sim.R + 1);
      if (fuera) { errores++; break; }
      // La blanca solo puede quedarse en la tronera si la partida ya acabo
      if (e.handActive && e.balls.find(b => b.id === 0).in) { errores++; break; }
    }
    if (!e.handActive) acabadas++;
  }
  chk(errores === 0, 'Seis partidas con bots sin un solo fallo de estado');
  chk(acabadas >= 4, `La mayoria de partidas llegan a su fin (${acabadas}/6)`);
  chk(tiradas > 60, `Se juegan muchas tiradas (${tiradas})`);
}

console.log(`\n${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
