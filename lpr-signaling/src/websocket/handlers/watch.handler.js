// src/websocket/handlers/watch.handler.js
import pool from '../../config/database.js';
import { verifyToken } from '../../services/auth.service.js';
import { cameraConnections } from './sdp.handler.js';

// Map pentru a ține evidența conexiunilor per cameră
// camera_id -> Set of { ws, user_id, type: 'client' | 'ai' }
export const cameraWatchers = new Map();

export default async function watchHandler(ws, msg, clients) {
  const { token, camera_id } = msg;

  // 1. Verificăm JWT
  if (!token) {
    ws.send(JSON.stringify({ action: 'error', error: 'Token necesar' }));
    return;
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    ws.send(JSON.stringify({ action: 'error', error: 'Token invalid sau expirat' }));
    return;
  }

  const user_id = decoded.user_id;

  // 2. Verificăm permisiunea pentru cameră
  if (!camera_id) {
    ws.send(JSON.stringify({ action: 'error', error: 'camera_id necesar' }));
    return;
  }

  try {
    // Verificăm dacă utilizatorul are permisiune pentru această cameră
    const permCheck = await pool.query(
      `SELECT cp.camera_id, c.name, c.webrtc_url, c.ip 
       FROM camera_permissions cp
       JOIN cameras c ON c.id = cp.camera_id
       WHERE cp.user_id = $1 AND cp.camera_id = $2 AND c.is_active = true`,
      [user_id, camera_id]
    );

    if (permCheck.rows.length === 0) {
      ws.send(JSON.stringify({ 
        action: 'error', 
        error: 'Nu ai permisiune pentru această cameră' 
      }));
      return;
    }

    const camera = permCheck.rows[0];

    // 3. Înregistrăm clientul ca watcher pentru această cameră
    if (!cameraWatchers.has(camera_id)) {
      cameraWatchers.set(camera_id, new Set());
    }
    cameraWatchers.get(camera_id).add({ ws, user_id, type: 'client' });

    // Salvăm camera_id în clients map pentru cleanup
    const clientInfo = clients.get(ws) || {};
    clients.set(ws, { ...clientInfo, user_id, watching_camera: camera_id });

    // 4. Trimitem informații despre cameră către client
    ws.send(JSON.stringify({
      action: 'camera_info',
      camera: {
        id: camera.camera_id,
        name: camera.name,
        webrtc_url: camera.webrtc_url,
        ip: camera.ip
      }
    }));

    // 5. Notificăm că așteptăm conexiunea
    ws.send(JSON.stringify({
      action: 'waiting_for_camera',
      camera_id: camera_id,
      message: 'Se așteaptă conexiunea cu camera...'
    }));

    // 6. Dacă bridge-ul (camera) e deja conectat, cerem re-offer
    const cameraWs = cameraConnections.get(camera_id);
    if (cameraWs && cameraWs.readyState === 1) {
      cameraWs.send(JSON.stringify({
        action: 'request_offer',
        camera_id: camera_id
      }));
      console.log(`Cerere re-offer trimisă către bridge camera ${camera_id}`);
    }

    console.log(`User ${decoded.username} a început să urmărească camera ${camera_id}`);

  } catch (err) {
    console.error('Eroare watch handler:', err);
    ws.send(JSON.stringify({ action: 'error', error: 'Eroare server' }));
  }
}

// Funcție helper pentru a obține toți watchers pentru o cameră
export function getWatchersForCamera(camera_id) {
  return cameraWatchers.get(camera_id) || new Set();
}

// Cleanup când un client se deconectează
export function removeWatcher(ws, camera_id) {
  const watchers = cameraWatchers.get(camera_id);
  if (watchers) {
    for (const watcher of watchers) {
      if (watcher.ws === ws) {
        watchers.delete(watcher);
        break;
      }
    }
  }
}
