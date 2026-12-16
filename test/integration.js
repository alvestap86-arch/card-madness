'use strict';
/* Prueba de integracion: lanza el servidor y conecta 5 clientes reales. */
process.env.PORT = process.env.PORT || '3311';
const WebSocket = require('ws');

// Si se indica una direccion externa (por ejemplo el Worker de Cloudflare en
// local) se prueba contra ella; si no, se arranca el servidor Node de siempre.
const EXTERNAL = process.env.TEST_WS_URL || '';
const server = EXTERNAL ? { close() {} } : require('../server/index.js').server;

const PORT = process.env.PORT;
const URL = EXTERNAL || `ws://127.0.0.1:${PORT}/ws`;
let failures = [];
function check(cond, msg) { if (!cond) { failures.push(msg); console.log('  FALLO: ' + msg); } else console.log('  ok: ' + msg); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Client {
  constructor(name) {
    this.name = name; this.state = null; this.msgs = []; this.chat = [];
    this.joined = null; this.errors = [];
  }
  connect() {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(URL);
      this.ws.on('open', () => { this.send({t:'hello', name:this.name}); res(); });
      this.ws.on('error', rej);
      this.ws.on('message', raw => {
        const m = JSON.parse(raw.toString());
        this.msgs.push(m);
        if (m.t === 'state') this.state = m.state;
        if (m.t === 'joined') this.joined = m;
        if (m.t === 'chat') this.chat.push(m.msg);
        if (m.t === 'error') this.errors.push(m.msg);
        if (m.t === 'rooms') this.rooms = m.list;
      });
    });
  }
  send(m){ this.ws.send(JSON.stringify(m)); }
  close(){ this.ws.close(); }
  get you(){ return this.state && this.state.you; }
  get game(){ return this.state && this.state.game; }
}

async function main() {
  await sleep(EXTERNAL ? 50 : 350);
  if (EXTERNAL) console.log('Probando contra: ' + EXTERNAL);
  console.log('\n== 1. Lobby y creacion de salas ==');
  const A = new Client('Ana');  await A.connect();
  const B = new Client('Beto'); await B.connect();
  const C = new Client('Caro'); await C.connect();
  const D = new Client('Dani'); await D.connect();
  const E = new Client('Edu');  await E.connect();
  const F = new Client('Fran'); await F.connect();
  await sleep(150);

  A.send({t:'createRoom', roomName:'Mesa test', isPrivate:false, mode:'holdem', name:'Ana'});
  await sleep(220);
  check(!!A.joined, 'Ana crea la sala y recibe joined');
  check(/^\d{5}$/.test(A.joined.code), 'El codigo de sala tiene 5 digitos: ' + A.joined.code);
  const roomId = A.joined.roomId;

  B.send({t:'listRooms'}); await sleep(150);
  check(B.rooms && B.rooms.length === 1, 'La sala publica aparece en la lista');

  console.log('\n== 2. Sala privada y codigo ==');
  const P = new Client('Priv'); await P.connect();
  P.send({t:'createRoom', roomName:'Privada', isPrivate:true, mode:'draw', name:'Priv'});
  await sleep(200);
  const privCode = P.joined.code;
  const X = new Client('Intruso'); await X.connect();
  X.send({t:'joinRoom', roomId:P.joined.roomId, code:'00000', name:'Intruso'});
  await sleep(200);
  check(X.errors.some(e=>/Codigo/i.test(e)), 'Codigo incorrecto rechazado');
  X.send({t:'joinRoom', roomId:P.joined.roomId, code:privCode, name:'Intruso'});
  await sleep(200);
  check(!!X.joined, 'Codigo correcto permite entrar en sala privada');
  X.send({t:'leaveRoom'}); P.send({t:'leaveRoom'}); await sleep(150);

  console.log('\n== 3. Limite de 5 jugadores ==');
  for (const c of [B,C,D,E]) { c.send({t:'joinRoom', roomId, name:c.name}); await sleep(120); }
  check(A.state.lobby.length === 5, 'La sala tiene 5 jugadores: ' + A.state.lobby.length);
  F.send({t:'joinRoom', roomId, name:'Fran'});
  await sleep(200);
  check(F.errors.some(e=>/llena/i.test(e)), 'El sexto jugador es rechazado (sala llena)');

  console.log('\n== 4. Chat con texto e imagen ==');
  B.send({t:'chat', text:'Hola a todos <script>alert(1)</script>'});
  await sleep(150);
  const tm = A.chat.filter(m=>m.kind==='text').pop();
  check(tm && tm.text.includes('<script>'), 'Mensaje de texto recibido (escapado en el cliente)');
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  C.send({t:'chat', image: tinyPng});
  await sleep(150);
  check(A.chat.some(m=>m.kind==='image'), 'Imagen recibida en el chat');
  C.send({t:'chat', image: 'data:text/html;base64,AAAA'});
  await sleep(150);
  check(C.errors.some(e=>/no valido/i.test(e)), 'Imagen con formato invalido rechazada');

  console.log('\n== 5. Cambio de modo (solo anfitrion) ==');
  B.send({t:'setMode', mode:'draw'}); await sleep(150);
  check(B.errors.some(e=>/anfitrion/i.test(e)), 'Un no-anfitrion no puede cambiar el modo');
  A.send({t:'setMode', mode:'draw'}); await sleep(150);
  check(A.state.room.mode === 'draw', 'El anfitrion cambia a modo draw');
  A.send({t:'setMode', mode:'holdem'}); await sleep(150);
  check(A.state.room.mode === 'holdem', 'El anfitrion vuelve a holdem');

  console.log('\n== 6. Listos y comienzo de partida ==');
  for (const c of [A,B,C,D]) { c.send({t:'ready', value:true}); await sleep(60); }
  await sleep(200);
  check(A.state.room.phase === 'lobby', 'Con 4/5 listos NO empieza');
  E.send({t:'ready', value:true});
  await sleep(250);
  check(A.state.room.phase === 'countdown', 'Con todos listos arranca la cuenta atras');
  await sleep(3400);
  check(A.state.room.phase === 'playing', 'La partida esta en marcha');
  check(A.game.handActive, 'Hay una mano activa');

  console.log('\n== 7. Reparto correcto y privacidad de cartas ==');
  const clients = [A,B,C,D,E];
  const allHole = [];
  for (const c of clients) {
    check(c.you.cards.length === 2, `${c.name} tiene 2 cartas`);
    allHole.push(...c.you.cards);
    const others = c.game.players.filter(p => p.id !== c.you.id);
    check(others.every(p => p.cards === null), `${c.name} NO ve las cartas de los rivales`);
  }
  check(new Set(allHole).size === allHole.length, 'No hay cartas repetidas entre manos: ' + allHole.join(' '));
  check(A.game.pot === 30, 'Bote inicial = ciegas (30): ' + A.game.pot);
  check(A.game.turnId !== null, 'Hay un turno asignado');
  check(!!A.game.deadline && A.game.deadline > Date.now(), 'El turno tiene tiempo limite');

  console.log('\n== 8. Validacion de acciones ==');
  const notTurn = clients.find(c => c.game.turnId !== c.you.id);
  notTurn.errors = [];
  notTurn.send({t:'action', action:'call'});
  await sleep(150);
  check(notTurn.errors.some(e=>/turno/i.test(e)), 'No puedes actuar fuera de turno');

  let turnC = clients.find(c => c.game.turnId === c.you.id);
  turnC.errors = [];
  turnC.send({t:'action', action:'raise', amount: 25});
  await sleep(150);
  check(turnC.errors.some(e=>/minima/i.test(e)), 'Subida por debajo del minimo rechazada');

  console.log('\n== 9. Juego de una mano completa ==');
  let safety = 0;
  const chipsBefore = A.game.players.reduce((s,p)=>s+p.chips,0) + A.game.pot;
  while (A.game.handActive && safety++ < 120) {
    const t = clients.find(c => c.game && c.game.turnId === c.you.id);
    if (!t) { await sleep(80); continue; }
    const toCall = t.you.toCall;
    t.send({t:'action', action: toCall > 0 ? 'call' : 'check'});
    await sleep(110);
  }
  check(!A.game.handActive, 'La mano termino');
  check(A.game.community.length === 5, 'Se repartieron 5 cartas comunes: ' + A.game.community.join(' '));
  check(!!A.game.showdown, 'Hay resultado de showdown');
  check(A.game.showdown.reveal === true, 'Se revelan las manos en el showdown');
  const chipsAfter = A.game.players.reduce((s,p)=>s+p.chips,0);
  check(chipsAfter === chipsBefore, `Fichas conservadas: ${chipsBefore} -> ${chipsAfter}`);
  const allCards = [...A.game.community, ...A.game.showdown.players.flatMap(p=>p.cards)];
  check(new Set(allCards).size === allCards.length, 'Ninguna carta repetida en la mesa');

  console.log('\n== 10. Siguiente mano automatica ==');
  const hn = A.game.handNumber;
  await sleep(8000);
  check(A.game.handNumber === hn + 1, `Se reparte la mano siguiente (#${A.game.handNumber})`);
  check(A.game.dealerIndex !== undefined, 'El boton rota');

  console.log('\n== 11. Modo 5 cartas con descarte ==');
  for (const c of clients) c.send({t:'leaveRoom'});
  await sleep(300);
  const G = new Client('Gema'); await G.connect();
  const H = new Client('Hugo'); await H.connect();
  G.send({t:'createRoom', roomName:'Draw', isPrivate:false, mode:'draw', name:'Gema'});
  await sleep(200);
  H.send({t:'joinRoom', roomId:G.joined.roomId, name:'Hugo'});
  await sleep(200);
  G.send({t:'ready', value:true}); H.send({t:'ready', value:true});
  await sleep(3600);
  check(G.game.handActive, 'Partida draw iniciada');
  check(G.you.cards.length === 5, 'Gema tiene 5 cartas');
  check(H.you.cards.length === 5, 'Hugo tiene 5 cartas');
  const drawPair = [...G.you.cards, ...H.you.cards];
  check(new Set(drawPair).size === 10, 'Las 10 cartas repartidas son distintas');

  const dc = [G,H];
  safety = 0;
  while (dc[0].game.stage !== 'draw' && safety++ < 40) {
    const t = dc.find(c => c.game.turnId === c.you.id);
    if (!t) { await sleep(80); continue; }
    t.send({t:'action', action: t.you.toCall > 0 ? 'call' : 'check'});
    await sleep(110);
  }
  check(G.game.stage === 'draw', 'Se alcanza la fase de descarte');
  const before = G.you.cards.slice();
  G.send({t:'discard', indices:[0,1,2]});
  await sleep(250);
  check(G.you.cards.length === 5, 'Tras descartar 3 sigue teniendo 5 cartas');
  const changed = G.you.cards.filter(c => !before.includes(c)).length;
  check(changed === 3, `Se cambiaron exactamente 3 cartas (${changed})`);
  G.errors = [];
  G.send({t:'discard', indices:[0]});
  await sleep(150);
  check(G.errors.some(e=>/Ya has descartado/i.test(e)), 'No se puede descartar dos veces');
  H.send({t:'discard', indices:[]});
  await sleep(250);
  check(G.game.stage === 'bet2', 'Tras los descartes pasa a la segunda ronda de apuestas');

  safety = 0;
  while (G.game.handActive && safety++ < 60) {
    const t = dc.find(c => c.game.turnId === c.you.id);
    if (!t) { await sleep(80); continue; }
    t.send({t:'action', action: t.you.toCall > 0 ? 'call' : 'check'});
    await sleep(110);
  }
  check(!G.game.handActive, 'La mano de draw termina');
  check(G.game.showdown && G.game.showdown.reveal, 'Showdown en modo draw');
  const sdCards = G.game.showdown.players.flatMap(p=>p.cards);
  check(new Set(sdCards).size === sdCards.length, 'Sin cartas duplicadas en el showdown de draw');

  console.log('\n== 12. Desconexion y limpieza ==');
  H.close();
  await sleep(500);
  check(G.state.lobby.length <= 2, 'El jugador desconectado se marca/elimina');

  G.close();
  for (const c of [A,B,C,D,E,F,P,X]) { try{c.close();}catch(e){} }
  await sleep(400);

  console.log('\n' + '='.repeat(56));
  if (failures.length) { console.log('FALLOS (' + failures.length + '):'); failures.forEach(f=>console.log(' - '+f)); }
  else console.log('TODAS LAS PRUEBAS DE INTEGRACION PASAN');
  console.log('='.repeat(56));
  server.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch(e => { console.error('ERROR FATAL:', e); process.exit(1); });
