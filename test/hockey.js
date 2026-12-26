'use strict';
/* Pruebas del motor de air hockey y de su fisica. */
const { HockeyEngine, TARGET_GOALS, COUNTDOWN_MS, FACEOFF_MS, GOAL_PAUSE_MS } = require('../server/hockey');
const Sim = require('../public/js/hockey-sim.js');

let pass = 0, fail = 0;
const chk = (c, m) => { if (c) { pass++; console.log('  ok: ' + m); } else { fail++; console.log('  FALLO: ' + m); } };

function nuevo(n) {
  const eng = new HockeyEngine('hockey', () => {});
  for (let i = 0; i < n; i++) eng.addPlayer('p' + i, 'J' + i);
  return eng;
}

/** Arranca el partido y lo deja en juego. */
function enJuego(n) {
  const eng = nuevo(n);
  eng.startHand();
  eng.handleTimeout();           // se acaba la cuenta atras
  return eng;
}

/**
 * Mete un gol del equipo indicado, con el partido ya en juego.
 * En un partido de verdad pasan casi cuatro segundos entre un gol y el
 * siguiente (celebracion mas saque); aqui van seguidos en el mismo
 * milisegundo, asi que hay que soltar el seguro contra goles repetidos.
 */
function gol(eng, team) {
  eng.lastGoalAt = 0;
  const r = eng.act(eng.hostId, 'goal', { team: team, faceoff: eng.faceoff });
  if (r.ok && eng.handActive) {
    eng.handleTimeout();         // fin de la celebracion -> saque
    eng.handleTimeout();         // fin del saque -> en juego
  }
  return r;
}

console.log('\n== La pista ==');
{
  chk(Sim.W > Sim.H, `La pista es mas larga que ancha (${Sim.W}x${Sim.H})`);
  chk(Sim.GOAL_TOP > 0 && Sim.GOAL_BOT < Sim.H, 'La porteria no ocupa toda la banda');
  chk(Sim.MALLET_R > Sim.PUCK_R, 'El mazo es mas grande que el disco');
  const c = Sim.centerPuck();
  chk(c.x === Sim.W / 2 && c.y === Sim.H / 2 && c.vx === 0, 'El disco sale parado en el centro');
  chk(Sim.facePuck(0).vx < 0 && Sim.facePuck(1).vx > 0, 'El saque manda el disco al campo que toca');

  // Los sitios de salida no se pisan entre si
  for (const n of [1, 2]) {
    for (let k = 0; k < n; k++) {
      const h = Sim.malletHome(0, k, n);
      chk(h.x < Sim.W / 2 - Sim.MALLET_R + 1, `Equipo 0, puesto ${k + 1} de ${n}: sale en su campo`);
    }
  }
  const a = Sim.malletHome(0, 0, 2), b = Sim.malletHome(0, 1, 2);
  chk(Math.hypot(a.x - b.x, a.y - b.y) > Sim.MALLET_R * 2, 'Dos companeros no salen encima');
}

console.log('\n== El mazo no pasa de su mitad ==');
{
  for (const team of [0, 1]) {
    let malo = 0;
    for (let x = -400; x <= Sim.W + 400; x += 37) {
      for (let y = -200; y <= Sim.H + 200; y += 41) {
        const c = Sim.clampMallet(x, y, team);
        if (c.y < Sim.MALLET_R - 0.001 || c.y > Sim.H - Sim.MALLET_R + 0.001) malo++;
        if (team === 0 && c.x > Sim.W / 2 - Sim.MALLET_R + 0.001) malo++;
        if (team === 1 && c.x < Sim.W / 2 + Sim.MALLET_R - 0.001) malo++;
        if (c.x < Sim.MALLET_R - 0.001 || c.x > Sim.W - Sim.MALLET_R + 0.001) malo++;
      }
    }
    chk(malo === 0, `Equipo ${team}: el mazo se queda siempre en su campo`);
  }
}

console.log('\n== La fisica ==');
{
  // El disco no se sale de la pista por mucho que rebote
  let fuera = 0, goles = 0;
  for (let caso = 0; caso < 40; caso++) {
    const p = Sim.centerPuck();
    p.vx = (caso % 7 - 3) * 500; p.vy = (caso % 5 - 2) * 520;
    for (let i = 0; i < 400; i++) {
      const r = Sim.step(p, [], 1 / 60);
      if (r.goal >= 0) { goles++; break; }
      if (p.y < -1 || p.y > Sim.H + 1 || p.x < -Sim.GOAL_DEPTH - 1 || p.x > Sim.W + Sim.GOAL_DEPTH + 1) { fuera++; break; }
    }
  }
  chk(fuera === 0, `El disco nunca se escapa de la pista (${fuera} fugas en 40 casos)`);
  chk(goles > 0, `Entra por la porteria cuando le toca (${goles} goles)`);

  // Contra el poste rebota, no entra
  const poste = { x: 60, y: Sim.GOAL_TOP - 40, vx: -1200, vy: 0 };
  let entro = false;
  for (let i = 0; i < 60 && !entro; i++) entro = Sim.step(poste, [], 1 / 60).goal >= 0;
  chk(!entro && poste.vx > 0, 'Dando en el poste rebota en vez de entrar');

  // Por el centro, entra
  const dentro = { x: 200, y: Sim.H / 2, vx: -1400, vy: 0 };
  let quien = -1;
  for (let i = 0; i < 60 && quien < 0; i++) quien = Sim.step(dentro, [], 1 / 60).goal;
  chk(quien === 1, 'Por el centro de la porteria izquierda marca el equipo derecho');

  // El mazo empuja y el disco sale mas rapido cuanto mas rapido va el mazo
  const RR = Sim.PUCK_R + Sim.MALLET_R;
  const vels = [200, 500, 900].map(v => {
    const d = Sim.centerPuck();
    Sim.step(d, [{ x: Sim.W / 2 - RR + 6, y: Sim.H / 2, px: Sim.W / 2 - RR + 6 - v / 60, py: Sim.H / 2, team: 0 }], 1 / 60);
    return Math.round(Math.hypot(d.vx, d.vy));
  });
  chk(vels[0] < vels[1] && vels[1] < vels[2], `A mas velocidad del mazo, mas fuerte sale (${vels.join(' < ')})`);
  chk(vels[0] > 300, 'Un toque suave ya mueve el disco');

  // Un mazo teletransportado no dispara el disco mas alla del tope
  const d2 = Sim.centerPuck();
  Sim.step(d2, [{ x: Sim.W / 2 - RR + 6, y: Sim.H / 2, px: -4000, py: Sim.H / 2, team: 0 }], 1 / 60);
  chk(Math.hypot(d2.vx, d2.vy) <= Sim.MAX_PUCK_V + 1, 'Saltar con el raton no supera el tope de velocidad');

  // El disco nunca se queda atrapado dentro del mazo
  const d3 = Sim.centerPuck();
  const m = [{ x: Sim.W / 2, y: Sim.H / 2, px: Sim.W / 2, py: Sim.H / 2, team: 0 }];
  let atrapado = 0;
  for (let i = 0; i < 240; i++) {
    m[0].px = m[0].x; m[0].py = m[0].y;
    m[0].x = Sim.W / 2 - 100 + Math.sin(i / 5) * 120;
    m[0].y = Sim.H / 2 + Math.cos(i / 7) * 90;
    Sim.step(d3, m, 1 / 60);
    if (Math.hypot(d3.x - m[0].x, d3.y - m[0].y) < RR - 2) atrapado++;
  }
  chk(atrapado <= 2, `El disco no se queda pegado al mazo (${atrapado} fotogramas)`);

  // Sin tocar nada, el disco se va frenando
  const d4 = { x: 300, y: 300, vx: 1200, vy: 0 };
  const v0 = Math.hypot(d4.vx, d4.vy);
  for (let i = 0; i < 600; i++) Sim.step(d4, [], 1 / 60);
  chk(Math.hypot(d4.vx, d4.vy) < v0, 'El disco pierde velocidad con el tiempo');

  // Una pausa larga no teletransporta el disco
  const d5 = Sim.centerPuck(); d5.vx = 1500;
  Sim.step(d5, [], 5);
  chk(d5.x <= Sim.W + Sim.GOAL_DEPTH, 'Un paron largo no saca el disco de la pista');
}

console.log('\n== Equipos ==');
{
  const e2 = nuevo(2);
  chk(e2.players[0].team === 0 && e2.players[1].team === 1, 'Con dos, uno contra uno');
  const e3 = nuevo(3);
  chk(e3.teamMembers(0).length === 2 && e3.teamMembers(1).length === 1, 'Con tres, dos contra uno');
  const e4 = nuevo(4);
  chk(e4.players.map(p => p.team).join('') === '0101', 'Con cuatro, dos contra dos');
  chk(e4.players.filter(p => p.team === 0).map(p => p.slot).join(',') === '0,1', 'Los companeros tienen puesto distinto');
  chk(e4.addPlayer('x', 'Quinto') === null, 'El quinto jugador no entra');
  const e1 = nuevo(1);
  chk(e1.startHand().ok === false, 'Con un solo jugador no se puede empezar');
  chk(e1.minPlayers === 2, 'Hacen falta dos jugadores');
}

console.log('\n== Anfitrion ==');
{
  const e = nuevo(3);
  chk(e.hostId === 'p0', 'El anfitrion es el primero');
  e.startHand();
  e.handleTimeout();
  const saque = e.faceoff;
  e.removePlayer('p0');
  chk(e.hostId === 'p1', 'Si se va, le toca al siguiente');
  chk(e.faceoff > saque, 'Y se repite el saque para que nadie salga perdiendo');
}

console.log('\n== Goles y marcador ==');
{
  const e = enJuego(2);
  chk(e.stage === 'playing', 'Tras la cuenta atras se juega');
  chk(e.act('p1', 'goal', { team: 0, faceoff: e.faceoff }).ok === false, 'Solo el anfitrion canta los goles');
  chk(e.act(e.hostId, 'goal', { team: 5, faceoff: e.faceoff }).ok === false, 'Un equipo que no existe se rechaza');
  chk(e.act(e.hostId, 'goal', { team: 0, faceoff: e.faceoff + 3 }).ok === false, 'Un gol de otro saque se rechaza');

  const saque = e.faceoff;
  chk(e.act(e.hostId, 'goal', { team: 0, faceoff: saque }).ok === true, 'El anfitrion mete gol');
  chk(e.scores[0] === 1, 'El marcador sube');
  chk(e.stage === 'goal', 'Se para un momento para celebrarlo');
  chk(e.act(e.hostId, 'goal', { team: 0, faceoff: saque }).ok === false, 'El mismo gol no cuenta dos veces');

  e.handleTimeout();
  chk(e.stage === 'countdown' && e.faceoff === saque + 1, 'Despues viene el saque siguiente');
  chk(e.puckTo === 1, 'El disco sale hacia quien ha encajado, no hacia quien marco');
  e.handleTimeout();
  chk(e.stage === 'playing', 'Y se vuelve a jugar');
}

console.log('\n== Final del partido ==');
{
  const e = enJuego(2);
  for (let i = 0; i < TARGET_GOALS - 1; i++) gol(e, 0);
  chk(e.scores[0] === TARGET_GOALS - 1 && e.handActive, `Con ${TARGET_GOALS - 1} goles el partido sigue`);
  gol(e, 0);
  chk(e.scores[0] === TARGET_GOALS, `Se llega a ${TARGET_GOALS}`);
  chk(e.stage === 'gameOver' && !e.handActive, 'Y el partido se acaba');
  chk(e.winnerTeam === 0, 'Gana el equipo que ha marcado');
  chk(e.lastResults && e.lastResults.rows.length === 2, 'El resumen recoge a los dos');
  chk(e.act(e.hostId, 'goal', { team: 0, faceoff: e.faceoff }).ok === false, 'Ya no se pueden meter mas goles');
}

console.log('\n== El reloj ==');
{
  const e = enJuego(2);
  gol(e, 0); gol(e, 0); gol(e, 1);
  e.matchEnd = Date.now() - 10;     // se acaba el tiempo
  e.handleTimeout();
  chk(e.stage === 'gameOver', 'Al acabarse el tiempo termina el partido');
  chk(e.winnerTeam === 0, 'Gana quien va por delante');

  // Empate al final: gol de oro
  const f = enJuego(2);
  gol(f, 0); gol(f, 1);
  f.matchEnd = Date.now() - 10;
  f.handleTimeout();
  chk(f.suddenDeath === true && f.handActive, 'Con empate se juega el gol de oro');
  chk(f.actionDeadline === 0, 'Y el gol de oro no tiene reloj');
  gol(f, 1);
  chk(f.stage === 'gameOver' && f.winnerTeam === 1, 'El siguiente gol gana');
}

console.log('\n== Si se queda alguien solo ==');
{
  const e = enJuego(2);
  e.removePlayer('p1');
  chk(!e.handActive && e.stage === 'gameOver', 'Si se va el rival, el partido termina');
}

console.log('\n== Estado que se envia ==');
{
  const e = enJuego(4);
  const st = e.publicState();
  chk(st.mode === 'hockey' && st.rink && st.rink.w === Sim.W, 'Lleva las medidas de la pista');
  chk(st.scores.length === 2 && typeof st.hostId === 'string', 'Lleva marcador y anfitrion');
  chk(st.players.length === 4 && st.players.every(p => typeof p.slot === 'number'), 'Lleva el puesto de cada jugador');
  chk(!('puck' in st), 'No lleva el disco: ese va por el canal de tiempo real');
  chk(st.matchLeft > 0 && st.matchLeft <= 5 * 60 * 1000 + COUNTDOWN_MS, 'Lleva el tiempo que queda');
  const you = e.youState('p2');
  chk(you && you.team === 0 && you.home && you.home.x < Sim.W / 2, 'El estado propio dice donde sale tu mazo');
  chk(e.youState('nadie') === null, 'Un jugador que no existe no tiene estado');
  chk(JSON.stringify(st).length < 4000, 'El estado es pequeno');
}

console.log('\n== Partido completo simulado ==');
{
  // Dos "jugadores" automaticos persiguiendo el disco, con la fisica de verdad
  let errores = 0, golesTotales = 0;
  for (let partida = 0; partida < 3; partida++) {
    const e = enJuego(2 + (partida % 3));
    let puck = Sim.centerPuck();
    const mallets = e.players.map(p => {
      const h = Sim.malletHome(p.team, p.slot, e.teamMembers(p.team).length);
      return { x: h.x, y: h.y, px: h.x, py: h.y, team: p.team };
    });
    const f0 = Sim.facePuck(e.puckTo);
    puck.vx = f0.vx; puck.vy = f0.vy;

    for (let frame = 0; frame < 9000 && e.handActive; frame++) {
      // cada mazo persigue el disco dentro de su campo
      // Porteros torpes: persiguen el disco con retraso y con un vaiven, para
      // que a veces lleguen tarde. Un bot que copiara la y del disco al
      // instante no encajaria nunca y el partido no acabaria jamas.
      for (let mi = 0; mi < mallets.length; mi++) {
        const m = mallets[mi];
        m.px = m.x; m.py = m.y;
        const objX = m.team === 0 ? Math.min(puck.x, Sim.W / 2 - Sim.MALLET_R) : Math.max(puck.x, Sim.W / 2 + Sim.MALLET_R);
        const vaiven = Math.sin((frame + mi * 37) / 26) * 150;
        const c = Sim.clampMallet(
          m.x + (objX - m.x) * 0.1,
          m.y + (puck.y + vaiven - m.y) * 0.09,
          m.team);
        m.x = c.x; m.y = c.y;
      }
      const r = Sim.step(puck, mallets, 1 / 60);
      if (!isFinite(puck.x) || !isFinite(puck.y)) { errores++; break; }
      if (puck.y < -2 || puck.y > Sim.H + 2) { errores++; break; }
      if (r.goal >= 0) {
        e.lastGoalAt = 0;      // el partido simulado corre mucho mas rapido que el reloj
        const res = e.act(e.hostId, 'goal', { team: r.goal, faceoff: e.faceoff });
        if (!res.ok) { errores++; break; }
        golesTotales++;
        if (e.handActive) { e.handleTimeout(); e.handleTimeout(); }
        puck = Sim.centerPuck();
        const f = Sim.facePuck(e.puckTo);
        puck.vx = f.vx; puck.vy = f.vy;
        for (const m of mallets) {
          const h = Sim.malletHome(m.team, 0, 1);
          m.x = h.x; m.y = h.y; m.px = h.x; m.py = h.y;
        }
      }
      if (e.stage === 'playing' && Date.now() > e.matchEnd) e.handleTimeout();
    }
    // Si tras tantos fotogramas sigue vivo, se fuerza el final por reloj:
    // lo que se comprueba aqui es que el partido cierra bien, no cuanto dura
    if (e.handActive) {
      e.matchEnd = Date.now() - 1;
      if (e.stage !== 'playing') { e.handleTimeout(); e.handleTimeout(); }
      e.handleTimeout();
      // Si iban empatados, el reloj no acaba el partido: lo decide el gol de oro
      if (e.suddenDeath && e.handActive) gol(e, 0);
    }
    if (e.handActive || e.stage !== 'gameOver') errores++;
    if (!e.lastResults) errores++;
    if (e.scores[0] < 0 || e.scores[1] < 0) errores++;
  }
  chk(errores === 0, 'Tres partidos completos terminan bien');
  chk(golesTotales >= 3, `Se marcan goles de verdad (${golesTotales})`);
}

console.log(`\n${pass} correctas, ${fail} fallos`);
process.exit(fail ? 1 : 0);
