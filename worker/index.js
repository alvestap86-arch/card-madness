/**
 * index.js — Punto de entrada del Worker.
 *
 * Reparte el trafico:
 *   /ws, /health y /api/*  -> el Durable Object que lleva las partidas
 *   cualquier otra cosa    -> los archivos estaticos de public/
 */

export { Hub } from './hub.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/ws' || url.pathname === '/health' || url.pathname.startsWith('/api/')) {
      // Una unica instancia compartida: todas las salas viven en el mismo sitio
      const id = env.HUB.idFromName('global');
      return env.HUB.get(id).fetch(request);
    }

    return env.ASSETS.fetch(request);
  }
};
