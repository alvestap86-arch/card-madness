/* ===========================================================================
   config.js — Configuracion del cliente.

   Si sirves el cliente desde el MISMO servidor Node (lo normal), deja esto
   vacio: se conectara solo.

   Si alojas SOLO el cliente en GitHub Pages (u otro hosting estatico) y el
   servidor Node esta en otro sitio, escribe aqui su direccion WebSocket:

       window.POKER_SERVER = "wss://mi-poker.onrender.com/ws";

   Tambien puedes probar sin tocar el archivo anadiendo a la URL:
       ?server=wss://mi-poker.onrender.com/ws
   =========================================================================== */
window.POKER_SERVER = "";
