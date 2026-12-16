# Card Madness

Juegos de cartas online con estética pixel-art. Salas públicas y privadas de hasta
**5 jugadores**, chat con texto e imágenes y cuatro juegos:

| Juego | Jugadores | Descripción |
|---|---|---|
| **Texas Hold'em** | 2–5 | 2 cartas propias + 5 comunes en la mesa |
| **Cinco cartas** | 2–5 | 5 cartas en la mano y una ronda de descarte |
| **Blackjack** | 1–5 | Todos contra la banca, 21 sin pasarse |
| **Solitario** | 1 | El Klondike clásico, sin sala ni espera |

---

## Contenido

- [Probarlo en 1 minuto](#probarlo-en-1-minuto)
- [Qué incluye](#qué-incluye)
- [Despliegue en Cloudflare (paso a paso)](#despliegue-en-cloudflare-paso-a-paso)
- [Otras formas de desplegarlo](#otras-formas-de-desplegarlo)
- [Configuración](#configuración)
- [Pruebas](#pruebas)
- [Cómo está hecho](#cómo-está-hecho)

---

## Probarlo en 1 minuto

Necesitas [Node.js](https://nodejs.org) 18 o superior.

```bash
npm install
npm start
```

Abre `http://localhost:3000`. Para jugar contigo mismo, abre varias pestañas
(mejor una de incógnito por pestaña) o entra desde el móvil con la IP de tu
ordenador, por ejemplo `http://192.168.1.40:3000`.

---

## Qué incluye

**Portada**
- Título animado, campo para tu nombre, creación de sala y lista de salas en tiempo real.
- Salas **públicas** (entra cualquiera) o **privadas**, con un **código de 5 dígitos**
  generado al azar.
- Botón de **Solitario** para jugar al momento, sin sala.

**Sala de espera**
- Nombres, contador `X/5`, botón de *listo* y cuenta atrás cuando lo están todos.
- Chat con **texto e imágenes** (se reescalan y comprimen en el navegador antes de enviarse).
- El anfitrión elige el juego.

**Mesa**
- Cada jugador ve **solo sus cartas**: el servidor nunca envía las de los rivales.
- 1000 fichas iniciales, ciegas 10/20, rondas infinitas.
- **30 segundos por turno** (35 en el descarte, 20 para apostar en blackjack) con barra
  de tiempo y aviso sonoro. Al agotarse se pasa, o se planta si no se puede pasar.
- Botón del repartidor, botes laterales (*side pots*) y reparto correcto en empates.
- Al quedarte sin fichas: volver a entrar con 1000 o retirarte.
- Reconexión automática: si se te cae la conexión tienes 60 segundos para recuperar tu asiento.

**Blackjack**
- Fase de apuestas simultánea y luego turnos.
- **Pedir**, **plantarse**, **doblar** y **separar** parejas (los ases separados reciben
  una sola carta, como en casino).
- El crupier pide hasta 17 y se planta en todo 17, incluido el blando.
- Blackjack natural paga **3:2**, ganar paga 1:1, el empate devuelve la apuesta.

**Solitario**
- Klondike con **roba 1** o **roba 3**, pasadas ilimitadas.
- Arrastrar y soltar (también con el dedo), clic para subir una carta a su base,
  **deshacer** ilimitado y **autocompletar** cuando ya está resuelto.
- Puntuación, tiempo y contador de movimientos.
- La partida **se guarda sola**: si cierras y vuelves, sigue donde estaba.
- Al ganar, la cascada de cartas rebotando de toda la vida.

**Animaciones**
Discretas y en el sitio justo: las letras del título flotan con fases distintas, las
cartas se reparten escalonadas, las comunitarias se voltean, la carta seleccionada
salta con un rebote elástico, las fichas vuelan al bote al subir la apuesta, los
números que cambian dan un pequeño salto y la mano ganadora respira. Todo se desactiva
solo si el sistema tiene activado *reducir movimiento*.

**Mazo**
- 52 cartas reales, sin repeticiones, barajadas con **Fisher-Yates** y aleatoriedad
  criptográfica (`crypto.randomBytes` con rechazo de módulo para evitar sesgo).
- Mazo nuevo al empezar cada mano o ronda.

---

## Despliegue en Cloudflare (paso a paso)

Cloudflare es buena elección aquí: sirve la web y **además** ejecuta el servidor de
partidas, sin tarjeta y sin que se duerma el servicio.

La pieza que lo hace posible son los **Durable Objects**, que están en el plan gratuito
desde abril de 2025 (solo con almacenamiento SQLite, que es el que usa este proyecto).
Son objetos con estado capaces de mantener conexiones WebSocket abiertas, justo lo que
necesita una partida en tiempo real.

### 1. Crea una cuenta

Entra en [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) y regístrate.
El plan **Workers Free** vale: no pide tarjeta.

### 2. Prepara el proyecto

```bash
cd card-madness
npm install
```

Esto instala también `wrangler`, la herramienta oficial de Cloudflare (ya viene como
dependencia de desarrollo).

### 3. Inicia sesión

```bash
npx wrangler login
```

Se abre el navegador para que autorices la cuenta. Si trabajas en un servidor sin
navegador, crea un token en *My Profile → API Tokens* con la plantilla
**Edit Cloudflare Workers** y expórtalo:

```bash
export CLOUDFLARE_API_TOKEN=tu_token_aqui
```

### 4. Elige el nombre (opcional)

En `wrangler.toml`, la primera línea decide la dirección:

```toml
name = "card-madness"
```

Con ese nombre la URL será `https://card-madness.TU-SUBDOMINIO.workers.dev`.
Cámbialo si quieres otra cosa.

### 5. Pruébalo en local antes de publicar

```bash
npm run cf:dev
```

Arranca el entorno real de Cloudflare en tu máquina, en `http://localhost:8787`.
Funciona todo: salas, WebSockets y Durable Objects.

### 6. Publica

```bash
npm run deploy
```

Al terminar, wrangler imprime la dirección. Ya está: ese enlace es el juego, listo
para pasárselo a quien quieras.

La primera vez Cloudflare te pedirá elegir tu subdominio `workers.dev`; es un paso
único y se hace desde el propio asistente.

### 7. Dominio propio (opcional)

Si tienes un dominio en Cloudflare, añade al final de `wrangler.toml`:

```toml
[[routes]]
pattern = "cartas.tudominio.com"
custom_domain = true
```

Y vuelve a ejecutar `npm run deploy`.

### Qué esperar del plan gratuito

| Recurso | Incluido al día |
|---|---|
| Peticiones a Durable Objects | 100.000 |
| Duración de Durable Objects | 13.000 GB-s |
| Almacenamiento SQLite | 5 GB |
| Archivos estáticos | Ilimitados y sin coste |

Dos detalles que conviene saber:

- Los mensajes WebSocket **entrantes** se facturan a razón de 20:1 (20 mensajes = 1
  petición). Los **salientes** y los pings del protocolo son gratis. Una partida de
  verdad gasta muy poco con estos números.
- Una conexión WebSocket abierta seguiría consumiendo duración todo el rato, así que el
  servidor usa la **API de hibernación**: cuando nadie juega, Cloudflare descarga el
  objeto de memoria y deja de contar. El estado se guarda en disco y los temporizadores
  son alarmas, así que al volver todo sigue exactamente igual. Esto está probado:
  `npm test` incluye una suite que guarda una partida a medias, la recupera en un
  proceso nuevo y comprueba que el estado es idéntico carta por carta.

Si superas algún límite, las operaciones de ese tipo fallan hasta las 00:00 UTC.
Para un grupo de amigos queda lejísimos.

### Comandos útiles

```bash
npm run cf:dev        # entorno de Cloudflare en local
npm run deploy        # publicar
npx wrangler tail     # ver los registros en vivo de la versión publicada
npx wrangler delete   # borrar el Worker y su estado
```

---

## Otras formas de desplegarlo

El servidor Node de `server/` sigue funcionando igual, por si prefieres otra cosa.

### Render / Railway / Fly.io

- **Render**: el repo trae `render.yaml`. Entra en [render.com](https://render.com),
  *New → Web Service*, conecta el repositorio y listo.
- **Railway**: *New Project → Deploy from GitHub repo*. Usa el `Procfile`.
- **Fly.io**: `fly launch` (detecta el `Dockerfile`) y `fly deploy`.

En los planes gratuitos de estos servicios el servicio se duerme tras unos minutos sin
uso y la primera visita tarda en despertar. Cloudflare no tiene ese problema.

### Máquina virtual propia

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs nginx
git clone TU-REPO /opt/card-madness
cd /opt/card-madness && npm install --omit=dev

sudo tee /etc/systemd/system/card-madness.service > /dev/null <<'EOF'
[Unit]
Description=Card Madness
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/card-madness
ExecStart=/usr/bin/node server/index.js
Environment=NODE_ENV=production
Environment=PORT=3000
Restart=always
User=www-data

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl enable --now card-madness
```

Nginx por delante (**el bloque `Upgrade` es imprescindible** para los WebSockets):

```nginx
server {
    listen 80;
    server_name cartas.tudominio.com;

    location / {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade $http_upgrade;
        proxy_set_header   Connection "upgrade";
        proxy_set_header   Host $host;
        proxy_read_timeout 600s;
    }
}
```

HTTPS gratis con `sudo certbot --nginx -d cartas.tudominio.com`.

### Docker

```bash
docker build -t card-madness .
docker run -d --restart unless-stopped -p 3000:3000 --name cartas card-madness
```

### Sobre GitHub Pages

GitHub Pages solo sirve archivos estáticos, así que **no puede ejecutar el servidor**
de partidas. El solitario funcionaría, pero el multijugador no.

Si aun así lo quieres ahí, puedes dejar el cliente en Pages y el servidor en otro
sitio: despliega el servidor (Cloudflare o Render), escribe su dirección en
`public/config.js`…

```js
window.POKER_SERVER = "wss://card-madness.tu-subdominio.workers.dev/ws";
```

…y sube el cambio. El flujo de `.github/workflows/deploy-pages.yml` publica `public/`
automáticamente. El servidor manda cabeceras CORS abiertas, así que funciona entre
dominios. Dicho esto, si ya tienes Cloudflare desplegado no hay motivo para separar las
dos mitades.

---

## Configuración

Variables de entorno, todas opcionales (en Cloudflare se ponen con
`npx wrangler secret put` o en la sección `[vars]` de `wrangler.toml`):

| Variable | Por defecto | Qué hace |
|---|---|---|
| `PORT` | `3000` | Puerto de escucha (solo Node) |
| `TURN_MS` | `30000` | Milisegundos por turno |
| `DRAW_MS` | `35000` | Tiempo de la fase de descarte |
| `BET_MS` | `20000` | Tiempo para apostar en blackjack |
| `SHOWDOWN_MS` | `7000` | Pausa tras enseñar las manos |
| `QUICK_END_MS` | `3500` | Pausa cuando la mano acaba sin showdown |
| `START_DELAY_MS` | `3000` | Cuenta atrás al estar todos listos |

Ejemplo de partida rápida: `TURN_MS=15000 npm start`

Las fichas iniciales (1000) y las ciegas (10/20) están en `server/engine.js`, en
`START_CHIPS`, `SMALL_BLIND` y `BIG_BLIND`. La apuesta mínima de blackjack está en
`server/blackjack.js`, en `MIN_BET`.

---

## Pruebas

```bash
npm test
```

Seis suites:

1. **Evaluador y mazo** (32 comprobaciones): todas las categorías de mano, la escalera
   A-2-3-4-5, desempates por kicker, mejor mano entre 7 cartas, integridad del mazo y
   uniformidad del barajado sobre 20.000 repartos.
2. **Simulación** (2.400 manos): partidas aleatorias de 2 a 5 jugadores en los dos
   pókeres, verificando que no se pierde ni se crea ninguna ficha, que no hay bucles
   infinitos y que ningún estado queda bloqueado.
3. **Abandono a mitad de mano**: las fichas de quien se va siguen en el bote y se
   reparten bien.
4. **Blackjack** (34 comprobaciones): valores de mano con ases, pagos 3:2, empates,
   doblar, separar, ases separados, el crupier parándose en 17 blando, y 400 partidas
   aleatorias comprobando que cada pago cuadra con su resultado.
5. **Guardado y recuperación** (32 comprobaciones): guarda una partida a medias en los
   tres modos, la recupera en un proceso nuevo y comprueba que el estado es idéntico y
   que la partida puede continuar. Es lo que respalda la hibernación en Cloudflare.
6. **Integración**: arranca el servidor real y conecta clientes WebSocket para probar
   el lobby, los códigos privados, el límite de 5 jugadores, el chat, la privacidad de
   las cartas, las validaciones de turno y el flujo completo de cada juego.

La suite de integración también se puede lanzar contra el Worker de Cloudflare:

```bash
npm run cf:dev                                          # en una terminal
TEST_WS_URL=ws://127.0.0.1:8787/ws npm run test:ws      # en otra
```

Hay además una galería con las 52 cartas en `/gallery.html` para revisar el dibujo.

---

## Cómo está hecho

```
server/
  cards.js       Mazo de 52 cartas, barajado Fisher-Yates y evaluador de manos
  engine.js      Motor de poker: ciegas, rondas, descarte, botes laterales, showdown
  blackjack.js   Motor de blackjack: apuestas, turnos, crupier y pagos
  rooms.js       Salas, lobby, chat, temporizadores y guardado del estado
  protocol.js    Mensajes cliente-servidor, independiente del transporte
  index.js       Servidor Node: HTTP + WebSocket
worker/
  index.js       Entrada del Worker de Cloudflare
  hub.js         Durable Object con hibernación y alarmas
public/
  index.html     Cuatro pantallas: portada, sala, mesa y solitario
  config.js      Dirección del servidor (solo si lo alojas aparte)
  css/style.css
  js/cards.js        Dibujo de las cartas (SVG/CSS, sin imágenes externas)
  js/evaluator.js    Evaluador en el cliente, solo para mostrarte tu mano
  js/solitaire.js    El solitario entero, en el navegador
  js/app.js          Conexión, pantallas y lógica de interfaz
```

**Decisiones que conviene conocer:**

- **El servidor manda.** Cartas, apuestas y resultados se calculan en el servidor. El
  cliente no recibe las cartas de los rivales hasta el showdown, así que no se puede
  hacer trampa mirando el tráfico ni la memoria del navegador. (El solitario es la
  excepción lógica: es un juego de uno y va entero en el navegador.)
- **Un solo código para los dos despliegues.** `protocol.js` y `rooms.js` no saben nada
  del transporte: los usan igual el servidor Node y el Durable Object. No hay dos
  versiones que puedan desincronizarse.
- **Un único Durable Object para todas las salas.** El lobby tiene que listar las salas
  de todos; repartirlas en objetos distintos obligaría a llamadas cruzadas constantes y
  gastaría mucha más cuota. Para una partida entre amigos esto es más simple y más
  barato. Si algún día quisieras escalar a cientos de mesas a la vez, ahí sí tocaría un
  objeto por sala.
- **Nada de dependencias en el navegador.** Las cartas están dibujadas con CSS y SVG
  generado al vuelo; no hay imágenes ni librerías. Solo se carga una tipografía desde
  Google Fonts, con alternativa monoespaciada si no está disponible.
- **Botes laterales correctos.** Si varios jugadores van all-in con cantidades distintas
  se construyen los botes por niveles de aportación. Si un bote lateral se queda sin
  jugadores con derecho a él, se devuelve a quien lo puso en lugar de desaparecer.
- **Límites antiabuso.** Máximo 40 mensajes por segundo y socket, 6 de chat cada 5
  segundos, una imagen cada 3 segundos y 300 KB por imagen.

---

## Licencia

MIT. Úsalo y modifícalo como quieras.
