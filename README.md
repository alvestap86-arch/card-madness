# Card Madness

Juegos de cartas online con estética pixel-art. Salas públicas y privadas de hasta
**5 jugadores**, chat con texto e imágenes y once juegos:

| Juego | Jugadores | Descripción |
|---|---|---|
| **Texas Hold'em** | 2–5 | 2 cartas propias + 5 comunes en la mesa |
| **Cinco cartas** | 2–5 | 5 cartas en la mano y una ronda de descarte |
| **Blackjack** | 1–5 | Todos contra la banca, 21 sin pasarse |
| **Flip 7** | 2–5 | Suma cartas sin repetir número; 7 distintas valen 15 extra |
| **UNO** | 2–5 | El de siempre, con +2, +4, cambio de color y botón de UNO |
| **El Mentiroso** | 2–5 | Mientes sobre lo que juegas; si te pillan, ruleta rusa de vasos |
| **Dominó** | 2–4 | Doble seis, pozo y rondas hasta 100 puntos |
| **Billar** | 1–4 | Bola 8 por equipos, con física de verdad |
| **Minigolf** | 1–5 | Recorrido de nueve hoyos con arena, agua y topes |
| **Air hockey** | 2–4 | Dos equipos, partido a 7 goles o cinco minutos |
| **Solitario** | 1 | El Klondike clásico, sin sala ni espera |

---

## Contenido

- [Probarlo en 1 minuto](#probarlo-en-1-minuto)
- [Qué incluye](#qué-incluye)
- [Despliegue en Cloudflare (paso a paso)](#despliegue-en-cloudflare-paso-a-paso)
  - [A. Botón de un clic](#opción-a--botón-deploy-to-cloudflare-lo-más-rápido)
  - [B. Desde el panel web](#opción-b--desde-el-panel-web-conectando-un-repositorio)
  - [C. Desde la terminal](#opción-c--desde-la-terminal)
  - [Windows 11 sin instalar nada](#windows-11-sin-instalar-nada)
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

Para saber tu IP local: `ipconfig` en Windows, `ifconfig` o `ip a` en macOS y Linux.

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

**Flip 7**
- Mazo de 94 cartas: números del 0 al 12 (tantas copias como su valor), acciones y
  modificadores.
- Robas mientras quieras, pero si repites número **pierdes toda la ronda**.
- **Flip 7**: siete números distintos cierran la ronda al instante y dan **+15**.
- Acciones: **congelar** (saca a alguien de la ronda guardando sus puntos),
  **saca 3** (obliga a robar tres seguidas) y **vida extra** (anula un número repetido).
- Modificadores **+2 a +10** y **x2**; el x2 dobla solo los números, no los sumandos
  ni el bono. Gana el primero en llegar a **200**.

**UNO**
- Mazo oficial de 108 cartas, 7 en mano, descarte por color o número.
- **+2**, **cambio de sentido**, **salta turno**, **comodín** y **comodín +4**.
- El +4 solo se puede jugar si no tienes ninguna carta del color en curso.
- Botón de **UNO**: tienes 5 segundos para cantarlo o robas dos de penalización.
- Rondas hasta **500** puntos, contando las cartas que quedan en las manos rivales.

**El Mentiroso**
- 20 cartas: 6 reyes, 6 reinas, 6 ases y 2 comodines. Cada ronda se pide un tipo.
- Juegas de 1 a 3 cartas boca abajo diciendo que son del tipo pedido.
- Quien dude puede **acusarte**: se destapan y el que se equivoca bebe.
- Tres vasos por jugador, **uno envenenado al azar**: beber es jugártela.
- Los comodines valen como cualquier tipo. Gana el último en pie.

**Dominó**
- Doble seis (28 fichas), 7 por jugador, abre el doble más alto.
- Colocas a izquierda o derecha, robas del pozo si no puedes y pasas solo si está vacío.
- Ronda cerrada: gana quien tenga menos puntos en la mano. Partida a **100**.

**Billar (bola 8)**
- De 1 a 4 jugadores. Con dos o más se forman **dos equipos** y el turno alterna de equipo.
- Apuntas arrastrando por la mesa; la línea blanca marca el recorrido de la blanca, el círculo
  punteado dónde la tocaría y la línea dorada por dónde saldría la bola tocada.
- Fuerza regulable y **efecto** de retroceso o seguimiento.
- Mesa abierta hasta la primera bola legal; después, lisas contra rayadas.
- Faltas (meter la blanca, no tocar nada, tocar primero una del rival, que ninguna bola llegue
  a banda) dan **bola en mano** al rival.
- La 8 solo al final: meterla antes es perder. El duelo se gana a **3 partidas**.
- El triángulo se **baraja** en cada partida, con la 8 siempre en el centro y una lisa y una
  rayada en las esquinas de atrás.

**Minigolf**
- Recorrido de **nueve hoyos** para hasta 5 jugadores: calle recta, codo, isla, embudo,
  arenal, lago, pinball, zigzag y una final que los mezcla.
- En cada hoyo se golpea por turnos hasta embocar. Gana quien **menos golpes** sume.
- La **arena** frena, el **agua** devuelve la bola y suma un golpe de castigo, y los topes
  rojos la devuelven con fuerza.
- La bola tiene que llegar al hoyo sin exceso de velocidad: si pasa demasiado rápido, lo
  sobrevuela.
- Límite de **ocho golpes** por hoyo; quien no emboque se lleva nueve.
- El contorno de cada hoyo no está escrito a mano: se calcula a partir de los rectángulos
  jugables, así que no puede quedar un hueco por el que la bola se escape.

**Air hockey**
- De 2 a 4 jugadores en **dos equipos**: con tres sale dos contra uno.
- Cada uno mueve su mazo por su mitad arrastrando el dedo o el ratón. Cuanto más rápido
  lo muevas al tocar el disco, más fuerte sale.
- El disco entra solo si pasa entero por la boca de la portería; si da en el poste, rebota.
- Partido a **7 goles** o **cinco minutos**. Si se acaba el tiempo con empate, **gol de oro**.
- Tras cada gol el disco sale hacia quien ha encajado.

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
partidas, sin tarjeta y sin que el servicio se duerma.

La pieza que lo hace posible son los **Durable Objects**, que están en el plan gratuito
desde abril de 2025 (solo con almacenamiento SQLite, que es el que usa este proyecto).
Son objetos con estado capaces de mantener conexiones WebSocket abiertas, justo lo que
necesita una partida en tiempo real.

> **Aviso sobre el editor del navegador.** En el panel de Cloudflare puedes crear un
> Worker y escribir su código en una ventana del navegador, pero **ese camino no vale
> para este proyecto**: los Durable Objects no se pueden crear así. Cloudflare exige que
> la creación de una clase de Durable Object pase por `wrangler deploy`. No es un
> problema: las opciones A y B de abajo se hacen desde la web igualmente, porque es
> Cloudflare quien ejecuta `wrangler` por ti en sus servidores.

Elige el camino que prefieras:

| | Qué necesitas | Instalas algo |
|---|---|---|
| **A. Botón de un clic** | Una cuenta de GitHub | No |
| **B. Panel web + Git** | El código en un repositorio | No |
| **C. Terminal** | Node.js en tu ordenador | Sí |

Las opciones A y B se hacen enteramente desde el navegador, así que funcionan igual en
Windows, macOS o Linux. Si estás en Windows y quieres el camino más corto, salta al
apartado [Windows 11 sin instalar nada](#windows-11-sin-instalar-nada).

---

### Opción A — Botón "Deploy to Cloudflare" (lo más rápido)

Si subes el proyecto a un repositorio **público** de GitHub o GitLab, este enlace lo
despliega entero de un clic:

```
https://deploy.workers.cloudflare.com/?url=https://github.com/TU-USUARIO/card-madness
```

Puedes ponerlo como botón en tu propio README:

```markdown
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/TU-USUARIO/card-madness)
```

Al pulsarlo, Cloudflare clona el repositorio en tu cuenta, te deja cambiar el nombre del
Worker, crea solo el Durable Object que hace falta y lo despliega. No tocas la terminal
en ningún momento.

El repositorio de origen tiene que ser público y estar en github.com o gitlab.com.

---

### Opción B — Desde el panel web, conectando un repositorio

Es el camino normal si tu repositorio es privado o si quieres que cada cambio se
publique solo.

**1. Sube el proyecto a GitHub o GitLab**

Si nunca lo has hecho, desde la carpeta del proyecto:

```bash
git init
git add .
git commit -m "Card Madness"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/card-madness.git
git push -u origin main
```

Asegúrate de que `wrangler.toml` está en la raíz del repositorio (ya viene ahí) y de
subir el `package-lock.json` que genera `npm install`.

**2. Crea la cuenta**

Entra en [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up).
El plan **Workers Free** vale: no pide tarjeta.

**3. Conecta el repositorio**

En el panel:

1. Ve a **Workers & Pages**.
2. Pulsa **Create application**.
3. Elige **GitHub** (o **GitLab**, o **Artifacts** si prefieres alojar el código dentro
   de la propia Cloudflare).
4. Autoriza a Cloudflare en tu proveedor de Git cuando te lo pida.
5. Busca y selecciona el repositorio.
6. Revisa la configuración y pulsa **Save and Deploy**.

**4. Revisa estos tres campos antes de desplegar**

| Campo | Valor |
|---|---|
| Root directory | `/` (la raíz) |
| Build command | `npm install` |
| Deploy command | `npx wrangler deploy` |

Ese `npx wrangler deploy` es la clave: lo ejecuta Cloudflare en su máquina, así que el
Durable Object se crea correctamente sin que tú instales nada.

**5. Listo**

Cuando termine la construcción, el panel te da la dirección:
`https://card-madness.TU-SUBDOMINIO.workers.dev`. La primera vez te pedirá elegir tu
subdominio `workers.dev`; es un paso único y se hace en el propio asistente.

A partir de ahí, **cada vez que hagas push a `main` se vuelve a desplegar solo**. Los
registros de cada construcción quedan en *Settings → Builds*.

> Workers Builds en el plan gratuito incluye 3.000 minutos de construcción al mes, una
> construcción a la vez y un límite de 20 minutos por construcción. Este proyecto tarda
> menos de un minuto, así que da para unas cuantas miles de publicaciones.

**Desactiva "Enable Preview builds"** en el asistente. Las vistas previas usan
`npx wrangler preview`, que exige un bloque `previews` en `wrangler.toml` que este
proyecto no tiene, así que toda rama distinta de `main` fallaría al compilar. Y aunque
lo añadieras, Cloudflare no genera URLs de versión para Workers que implementan Durable
Objects, que es justo lo que hace este. El despliegue de producción no se ve afectado.

El resto de **Advanced settings** se deja tal cual: *Path* en `/`, el **API token** en
*Create new token* con el nombre vacío (Cloudflare lo crea y lo reutiliza solo) y
*Protect with Cloudflare Access* apagado, que si no la web pediría iniciar sesión a
todo el que entre.

---

### Opción C — Desde la terminal

Si tienes Node.js y prefieres no pasar por Git:

```bash
npm install
npx wrangler login     # abre el navegador para autorizar la cuenta
npm run cf:dev         # opcional: probarlo en local en http://localhost:8787
npm run deploy
```

En un servidor sin navegador, en vez de `wrangler login` crea un token en
*My Profile → API Tokens* con la plantilla **Edit Cloudflare Workers** y expórtalo:

```bash
# macOS / Linux
export CLOUDFLARE_API_TOKEN=tu_token_aqui
```
```powershell
# Windows (PowerShell)
$env:CLOUDFLARE_API_TOKEN="tu_token_aqui"
```

---

### Windows 11 sin instalar nada

Para subir el proyecto a GitHub no hace falta ni Git ni la consola: se puede arrastrar
la carpeta desde el Explorador.

**1. Descomprime el proyecto**

Clic derecho sobre `card-madness.zip` → **Extraer todo**. Te queda una carpeta
`card-madness` con `wrangler.toml`, `package.json` y las carpetas `public`, `server`,
`worker` y `test` dentro.

> Entra en la carpeta extraída antes de seguir. Windows a veces crea una carpeta dentro
> de otra con el mismo nombre; lo que tienes que subir es la que contiene
> directamente `wrangler.toml`, no la de fuera.

**2. Crea el repositorio en GitHub**

1. Entra en [github.com/new](https://github.com/new) (crea cuenta si no tienes).
2. Ponle un nombre, por ejemplo `card-madness`.
3. Déjalo **Public** si piensas usar el botón de un clic. Si lo pones **Private**,
   usa la opción B, que también funciona con repositorios privados.
4. **No** marques "Add a README file": el repositorio tiene que empezar vacío.
5. Pulsa **Create repository**.

**3. Arrastra los archivos**

En la página que aparece, pulsa el enlace **uploading an existing file**. Abre el
Explorador, entra en la carpeta `card-madness`, selecciona todo su contenido con
`Ctrl+A` y arrástralo a la ventana del navegador.

> Arrastra **el contenido** de la carpeta, no la carpeta en sí. Si sueltas la carpeta
> entera, `wrangler.toml` acaba dentro de un subdirectorio y Cloudflare no lo encuentra
> (tendrías que indicar ese subdirectorio en *Root directory*).

Escribe un mensaje abajo y pulsa **Commit changes**.

**4. Despliega**

Ya tienes el código en GitHub: vuelve a la [opción A](#opción-a--botón-deploy-to-cloudflare-lo-más-rápido)
(un clic) o a la [opción B](#opción-b--desde-el-panel-web-conectando-un-repositorio)
(panel de Cloudflare). A partir de aquí todo ocurre en el navegador.

Si más adelante quieres cambiar algo, puedes editar los archivos desde la propia web de
GitHub y Cloudflare volverá a desplegar solo.

### Windows 11 con terminal

Si prefieres la opción C:

1. Descarga Node.js LTS desde [nodejs.org](https://nodejs.org) y ejecuta el instalador
   `.msi` con las opciones por defecto.
2. Abre **Windows Terminal** o **PowerShell** y ve a la carpeta del proyecto:
   ```powershell
   cd $HOME\Downloads\card-madness
   ```
3. Instala y despliega:
   ```powershell
   npm install
   npx wrangler login
   npm run deploy
   ```

**Si PowerShell se queja de que no puede ejecutar scripts**, verás un error parecido a
`npm.ps1 cannot be loaded because running scripts is disabled on this system`. Es una
protección de Windows, no un problema del proyecto. Tienes dos salidas:

```powershell
# Permitir scripts solo para tu usuario (recomendado)
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

…o simplemente usar el **Símbolo del sistema** (`cmd`) en vez de PowerShell, donde esa
restricción no existe.

Para probarlo en local antes de publicar: `npm start` y abre `http://localhost:3000`.
La primera vez Windows preguntará si permites que Node acepte conexiones de red; dale a
**Permitir acceso** si quieres jugar con gente de tu misma red wifi.

### El nombre y la dirección

En `wrangler.toml`, la primera línea decide la dirección:

```toml
name = "card-madness"
```

Con ese nombre la URL será `https://card-madness.TU-SUBDOMINIO.workers.dev`.
Cámbialo si quieres otra cosa.

### Dominio propio (opcional)

Si tienes un dominio en Cloudflare, añade al final de `wrangler.toml`:

```toml
[[routes]]
pattern = "cartas.tudominio.com"
custom_domain = true
```

Y vuelve a desplegar (o haz push, si usaste la opción B).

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
npm run deploy        # publicar desde la terminal
npx wrangler tail     # ver los registros en vivo de la versión publicada
npx wrangler delete   # borrar el Worker y su estado
```

Si desplegaste con la opción A o B, estos dos últimos también están en el panel:
*Workers & Pages → tu Worker → Logs* y *Settings → Delete*.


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

Todas son opcionales: el juego funciona sin tocar ninguna.

| Variable | Por defecto | Qué hace |
|---|---|---|
| `PORT` | `3000` | Puerto de escucha (solo Node) |
| `TURN_MS` | `30000` | Milisegundos por turno |
| `DRAW_MS` | `35000` | Tiempo de la fase de descarte |
| `BET_MS` | `20000` | Tiempo para apostar en blackjack |
| `SHOWDOWN_MS` | `7000` | Pausa tras enseñar las manos |
| `QUICK_END_MS` | `3500` | Pausa cuando la mano acaba sin showdown |
| `START_DELAY_MS` | `3000` | Cuenta atrás al estar todos listos |

Cómo pasarlas según tu sistema:

```bash
# macOS / Linux
TURN_MS=15000 npm start
```
```powershell
# Windows (PowerShell)
$env:TURN_MS=15000; npm start
```
```bat
REM Windows (símbolo del sistema)
set TURN_MS=15000 && npm start
```

**En Cloudflare** no se ponen en el panel: añádelas al bloque `[vars]` de
`wrangler.toml` y haz push.

```toml
[vars]
TURN_MS = "20000"
BET_MS = "15000"
```

Llegan a `process.env` gracias a `nodejs_compat` y a la fecha de compatibilidad del
proyecto. Los campos *Variable name / Variable value* que ofrece el asistente de
Workers Builds son variables **de construcción**: existen mientras Cloudflare compila,
no mientras se juega, así que para esto no sirven. Déjalos vacíos.

Las fichas iniciales (1000) y las ciegas (10/20) están en `server/engine.js`, en
`START_CHIPS`, `SMALL_BLIND` y `BIG_BLIND`. La apuesta mínima de blackjack está en
`server/blackjack.js`, en `MIN_BET`.

---

## Pruebas

```bash
npm test
```

Trece suites:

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
5. **Flip 7** (43 comprobaciones): composición del mazo de 94 cartas, bustos por
   número repetido, vida extra, congelar, saca 3, el x2 aplicado solo a los números,
   el bono de 15 y el final a 200 puntos.
6. **UNO** (44 comprobaciones): mazo de 108 cartas conservado a lo largo de 300
   partidas, jugadas válidas por color y número, +2 y +4 acumulables, la restricción
   oficial del +4, el sentido del juego con 2 jugadores y la penalización por no
   cantar UNO.
7. **El Mentiroso** (33 comprobaciones): reparto, declaraciones, acusaciones ciertas y
   falsas, los comodines valiendo como cualquier tipo, los vasos y la eliminación.
8. **Dominó** (28 comprobaciones): apertura por doble más alto, encaje de extremos,
   robo del pozo, pases, cierres por bloqueo y el recuento a 100.
9. **Billar y física** (65 comprobaciones): colocación del triángulo, conservación de las 16
   bolas, ninguna bola fuera de la mesa ni encajada en otra, repetibilidad exacta de la
   simulación, equivalencia entre calcular la tirada de una vez o por tramos, los tiros bien
   apuntados entrando al 100 %, las cuatro faltas, el reparto de grupos, y seis partidas
   completas jugadas por bots.
10. **Minigolf y recorrido** (88 comprobaciones): los nueve hoyos con salida y hoyo en zona
    jugable y el contorno cerrado, 1.620 golpes de prueba sin que la bola se escape nunca del
    campo, todos los hoyos embocables dentro del par, la arena frenando, el agua con su
    castigo, la bola saltando el hoyo si llega demasiado rápida, y tres recorridos completos
    jugados por bots.
11. **Air hockey** (64 comprobaciones): el disco sin escaparse de la pista en 40 trayectorias
    distintas ni cuando un mazo lo aplasta contra la banda, el poste devolviéndolo, el mazo
    sin pasar de la línea central en 1.200 posiciones probadas, el reparto en equipos, que
    solo el anfitrión cante goles y solo del saque en curso, el relevo de anfitrión, el gol
    de oro y tres partidos completos simulados con la física de verdad.
12. **Guardado y recuperación** (102 comprobaciones): guarda una partida a medias en los
    los diez modos (incluida una tirada de billar a medias), la recupera en un proceso nuevo y comprueba que el estado es idéntico y
   que la partida puede continuar. Es lo que respalda la hibernación en Cloudflare.
13. **Integración**: arranca el servidor real y conecta clientes WebSocket para probar
   el lobby, los códigos privados, el límite de 5 jugadores, el chat, la privacidad de
   las cartas, las validaciones de turno y el flujo completo de cada juego.

La suite de integración también se puede lanzar contra el Worker de Cloudflare:

```bash
# macOS / Linux
npm run cf:dev                                          # en una terminal
TEST_WS_URL=ws://127.0.0.1:8787/ws npm run test:ws      # en otra
```
```powershell
# Windows (PowerShell)
npm run cf:dev                                          # en una terminal
$env:TEST_WS_URL="ws://127.0.0.1:8787/ws"; npm run test:ws   # en otra
```

Hay además una galería con las 52 cartas en `/gallery.html` para revisar el dibujo.

---

## Cómo está hecho

```
server/
  cards.js       Mazo de 52 cartas, barajado Fisher-Yates y evaluador de manos
  engine.js      Motor de poker: ciegas, rondas, descarte, botes laterales, showdown
  blackjack.js   Motor de blackjack: apuestas, turnos, crupier y pagos
  flip7.js       Motor de Flip 7: mazo de 94, acciones, modificadores y puntuación
  uno.js         Motor de UNO: 108 cartas, color en curso, +2/+4 y canto de UNO
  liar.js        Motor de El Mentiroso: faroles, acusaciones y vasos
  domino.js      Motor de dominó: fichas, extremos, pozo y cierres
  pool.js        Motor de billar: reglas de la bola 8, equipos y faltas
  golf.js        Motor de minigolf: recorrido, turnos, tarjeta y castigos
  hockey.js      Motor de air hockey: equipos, marcador, saques y reloj
  rooms.js       Salas, lobby, chat, temporizadores y guardado del estado
  protocol.js    Mensajes cliente-servidor, independiente del transporte
  index.js       Servidor Node: HTTP + WebSocket
worker/
  index.js       Entrada del Worker de Cloudflare
  hub.js         Durable Object con hibernación y alarmas
public/
  index.html     Cuatro pantallas: portada, sala, mesa y solitario
                 (la mesa tiene un área por juego)
  config.js      Dirección del servidor (solo si lo alojas aparte)
  css/style.css
  js/cards.js        Dibujo de las cartas (SVG/CSS, sin imágenes externas)
  js/evaluator.js    Evaluador en el cliente, solo para mostrarte tu mano
  js/solitaire.js    El solitario entero, en el navegador
  js/games/*.js      Un módulo de interfaz por juego nuevo (flip7, uno, liar,
                     domino, pool, golf, hockey)
  js/pool-sim.js     La física del billar. Este archivo lo cargan los dos lados:
                     el servidor con require() y el navegador con <script>
  js/golf-sim.js     Lo mismo para el minigolf: recorrido de nueve hoyos y física
  js/hockey-sim.js   Pista y física del air hockey, también compartidas
```

### La física del billar

El billar no manda posiciones por el cable. Cuando alguien golpea, el servidor envía solo el
**vector del golpe** y el efecto; el navegador repite la simulación con el mismo archivo
(`public/js/pool-sim.js`) y los mismos números, así que todos ven exactamente la misma tirada.
Al terminar, el cliente encaja el estado que calculó el servidor, que es el que manda: nadie
puede falsear una tirada desde su navegador.

Para que el resultado sea idéntico en cualquier navegador la simulación usa solo sumas,
restas, multiplicaciones, divisiones y raíces cuadradas, que la norma IEEE-754 obliga a
redondear igual en todas partes. El seno y el coseno no están garantizados, por eso el ángulo
se convierte a vector en el servidor y viaja ya como un par de números.

El servidor calcula la tirada **por tramos**: en el plan gratuito de Cloudflare cada mensaje
dispone de 10 ms de CPU, y un saque a plena potencia tarda más la primera vez, antes de que el
motor de JavaScript lo optimice. Cada tramo son 120 pasos (unos 4 ms en el peor caso medido
sobre `workerd`) y un saque completo son siete tramos encadenados. Mientras tanto el cliente ya
está animando, así que no se nota.

### El air hockey es distinto

Los otros dos juegos con física son por turnos: se calcula la tirada entera y se manda el
resultado. El air hockey es en tiempo real y eso no vale, así que el reparto es otro:

- **Tu mazo lo mueves tú** y se dibuja al instante, sin pasar por el servidor. Tu posición
  sale veinte veces por segundo por un canal aparte (`t:'rt'`), que no toca el estado de la
  sala ni queda en el registro.
- **El disco lo lleva el navegador de uno de vosotros** (el anfitrión, que sale indicado en la
  barra lateral) y manda una foto quince veces por segundo. Los demás también calculan la
  física por su cuenta para que se vea fluido y van corrigiendo hacia esas fotos.
- **El marcador es del servidor.** El anfitrión canta el gol, pero el servidor solo lo acepta
  si viene de él, con el partido en juego y referido al saque en curso. Nadie puede inventarse
  un resultado desde su navegador.

El motivo vuelve a ser el plan gratuito de Cloudflare: un bucle de física a 30 o 60 pasos por
segundo dentro del Durable Object gastaría una invocación por paso, y además las alarmas de
Cloudflare no sirven para disparar cada 30 milisegundos, están pensadas para segundos. Con
este reparto un partido de cuatro minutos cuesta unas mil peticiones en vez de varias decenas
de miles.

Si el anfitrión se desconecta, el relevo es automático y se repite el saque.

```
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
