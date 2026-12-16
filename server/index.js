'use strict';
/**
 * index.js — Servidor HTTP (estaticos) + WebSocket (juego en tiempo real).
 */

const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { RoomManager } = require('./rooms');

const PORT = process.env.PORT || 3000;
const app = express();

// CORS abierto: permite servir el cliente desde otro dominio (p. ej. GitHub Pages)
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.static(path.join(__dirname, '..', 'public'), {
  extensions: ['html'],
  maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0
}));

const manager = new RoomManager();

app.get('/health', (req, res) => {
  res.json({ ok: true, rooms: manager.rooms.size, uptime: Math.round(process.uptime()) });
});

app.get('/api/rooms', (req, res) => res.json(manager.publicList()));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 * 1024 });

const { handleOpen, handleMessage, handleClose } = require('./protocol');

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  handleOpen(manager, ws);
  ws.on('message', raw => handleMessage(manager, ws, raw));
  ws.on('close', () => handleClose(manager, ws));
  ws.on('error', () => {});
});

// Latido: cierra sockets muertos
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (_) {}
  }
}, 30000);

const sweeper = setInterval(() => manager.sweep(), 15000);

server.listen(PORT, () => {
  console.log(`\n  Card Madness escuchando en http://localhost:${PORT}\n`);
});

function shutdown() {
  clearInterval(heartbeat);
  clearInterval(sweeper);
  for (const r of manager.rooms.values()) r.clearTimer();
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { app, server, manager };
