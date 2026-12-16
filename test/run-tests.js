'use strict';
/* Ejecuta todas las pruebas en orden. */
const { spawnSync } = require('child_process');
const path = require('path');

const suites = [
  ['Evaluador de manos y mazo', 'evaluator.js'],
  ['Simulacion de partidas (2400 manos)', 'sim.js'],
  ['Abandono a mitad de mano', 'leave.js'],
  ['Motor de blackjack', 'blackjack.js'],
  ['Guardado y recuperacion de salas', 'persist.js'],
  ['Integracion cliente-servidor', 'integration.js']
];

let failed = 0;
for (const [name, file] of suites) {
  console.log('\n' + '#'.repeat(60));
  console.log('# ' + name);
  console.log('#'.repeat(60));
  const r = spawnSync(process.execPath, [path.join(__dirname, file)], {
    stdio: 'inherit',
    env: { ...process.env, PORT: process.env.TEST_PORT || '3999' }
  });
  if (r.status !== 0) { failed++; console.log(`\n>>> "${name}" ha fallado\n`); }
}

console.log('\n' + '='.repeat(60));
console.log(failed === 0 ? 'TODAS LAS SUITES PASAN' : `${failed} suite(s) con fallos`);
console.log('='.repeat(60));
process.exit(failed ? 1 : 0);
