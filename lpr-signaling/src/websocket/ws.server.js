import { WebSocketServer } from 'ws';
import loginHandler from './handlers/login.handler.js';
import registerHandler from './handlers/register.handler.js';
import watchHandler from './handlers/watch.handler.js';
import sdpHandler from './handlers/sdp.handler.js';
import aiResultHandler from './handlers/aiResult.handler.js';

const clients = new Map(); // ws → { user_id, username }

export function setupWebSocket(server) {
  const wss = new WebSocketServer({ server });

  wss.on('connection', (ws) => {
    console.log('Client conectat via WebSocket');

    ws.on('message', async (data) => {
      let msg;
      try { msg = JSON.parse(data); } catch { 
        ws.send(JSON.stringify({ error: 'Invalid JSON' })); 
        return; 
      }

      if (msg.action === 'login') await loginHandler(ws, msg, clients);
      if (msg.action === 'register') await registerHandler(ws, msg, clients);
      if (msg.action === 'watch') await watchHandler(ws, msg, clients);
      if (msg.action === 'register_camera') {
        // Bridge registers itself as a camera
        const { cameraConnections } = await import('./handlers/sdp.handler.js');
        cameraConnections.set(msg.camera_id, ws);
        console.log(`[WS] Camera ${msg.camera_id} registered (bridge connected)`);
      }
      if (msg.action === 'sdp_offer' || msg.action === 'sdp_answer' || msg.action === 'ice_candidate') {
        console.log(`[WS] Rutare ${msg.action} camera_id=${msg.camera_id}`);
        await sdpHandler(ws, msg, clients);
      }
      if (msg.action === 'ai_result') await aiResultHandler(msg, wss);
    });

    ws.on('close', () => clients.delete(ws));
  });
}
