'use strict';
// Simulacion masiva de manos para detectar fugas de fichas, bucles y estados invalidos
const { PokerEngine, START_CHIPS } = require('../server/engine');

function randChoice(a){ return a[Math.floor(Math.random()*a.length)]; }

function simulate(mode, nPlayers, hands) {
  const eng = new PokerEngine(mode, () => {});
  eng.turnMs = 1e9; eng.drawMs = 1e9;
  for (let i=0;i<nPlayers;i++) eng.addPlayer('p'+i, 'Jugador'+i);
  const totalStart = nPlayers * START_CHIPS;
  let played = 0;
  let rebuyTotal = 0;
  let chipsBefore = totalStart;

  for (let h=0; h<hands; h++) {
    // rebuy automatico (contabilizado)
    for (const p of eng.players) if (p.awaitingRebuy) { p.chips = START_CHIPS; p.awaitingRebuy = false; rebuyTotal += START_CHIPS; }
    if (!eng.canStartHand()) break;
    const r = eng.startHand();
    if (!r.ok) break;
    played++;

    let guard = 0;
    while (eng.handActive) {
      if (++guard > 2000) throw new Error('BUCLE INFINITO en mano ' + h + ' stage=' + eng.stage);

      if (eng.stage === 'draw') {
        const pend = eng.players.filter(p => p.inHand && !p.folded && !p.discardDone);
        if (pend.length === 0) { eng.checkDrawComplete(); continue; }
        const p = pend[0];
        const n = Math.floor(Math.random()*4);
        const idx = [];
        while (idx.length < n) { const i = Math.floor(Math.random()*p.cards.length); if (!idx.includes(i)) idx.push(i); }
        const res = eng.discard(p.id, idx);
        if (!res.ok) throw new Error('discard fallo: ' + res.error);
        continue;
      }

      if (eng.turnIndex < 0) throw new Error('Sin turno pero mano activa. stage=' + eng.stage);
      const p = eng.players[eng.turnIndex];
      const toCall = eng.currentBet - p.bet;
      const opts = ['fold','call','call','call','raise','check'];
      let a = randChoice(opts);
      if (a === 'check' && toCall > 0) a = 'call';
      let amount;
      if (a === 'raise') {
        const minT = Math.min(eng.currentBet + eng.lastRaiseSize, p.bet + p.chips);
        const maxT = p.bet + p.chips;
        amount = minT + Math.floor(Math.random() * Math.max(1, (maxT - minT) / 2));
        if (amount > maxT) amount = maxT;
      }
      const res = eng.act(p.id, a, amount);
      if (!res.ok) {
        // reintenta con accion segura
        const fallback = toCall > 0 ? 'call' : 'check';
        const r2 = eng.act(p.id, fallback);
        if (!r2.ok) throw new Error('Accion bloqueada: ' + res.error + ' / ' + r2.error + ' stage=' + eng.stage);
      }
    }

    // Verificaciones post-mano
    const totalNow = eng.players.reduce((s,p)=>s+p.chips,0);
    if (eng.pot !== eng.players.reduce((s,p)=>s+p.committed,0)) {
      throw new Error('Bote != suma aportada en mano ' + h);
    }
    if (totalNow !== totalStart + rebuyTotal) {
      throw new Error(`Fuga de fichas: esperado ${totalStart + rebuyTotal} real ${totalNow} (mano ${h})`);
    }
    for (const p of eng.players) if (p.chips < 0) throw new Error('Fichas negativas');
  }
  return { played, chips: eng.players.map(p=>p.chips) };
}

let ok = true;
for (const mode of ['holdem','draw']) {
  for (const n of [2,3,4,5]) {
    try {
      const r = simulate(mode, n, 300);
      console.log(`  ${mode} x${n}: ${r.played} manos OK  fichas=[${r.chips.join(', ')}]`);
    } catch (e) {
      ok = false;
      console.log(`  ${mode} x${n}: FALLO -> ${e.message}`);
    }
  }
}
console.log(ok ? '\nSIMULACION: TODO OK' : '\nSIMULACION: HAY FALLOS');
process.exit(ok?0:1);
