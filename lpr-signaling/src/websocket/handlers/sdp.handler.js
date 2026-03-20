// src/websocket/handlers/sdp.handler.js
import { verifyToken } from '../../services/auth.service.js';
import { getWatchersForCamera } from './watch.handler.js';

// Map pentru conexiunile camerelor
export const cameraConnections = new Map();

export default async function sdpHandler(ws, msg, clients) {
  const { action, token, camera_id, sdp, candidate } = msg;

  // Verificăm token-ul dacă există
  if (token) {
    const decoded = verifyToken(token);
    if (!decoded) {
      ws.send(JSON.stringify({ action: 'error', error: 'Token invalid' }));
      return;
    }
  }

  switch (action) {
    case 'sdp_offer':
      await handleSdpOffer(ws, msg);
      break;
    case 'sdp_answer':
      await handleSdpAnswer(ws, msg, clients);
      break;
    case 'ice_candidate':
      await handleIceCandidate(ws, msg, clients);
      break;
    default:
      // Nu facem nimic pentru acțiuni necunoscute
      break;
  }
}

async function handleSdpOffer(ws, msg) {
  const { camera_id, sdp } = msg;

  if (!camera_id || !sdp) {
    ws.send(JSON.stringify({ action: 'error', error: 'camera_id și sdp necesare' }));
    return;
  }

  // Salvăm conexiunea camerei
  cameraConnections.set(camera_id, ws);

  // Trimitem SDP Offer către toți clienții care urmăresc această cameră
  const watchers = getWatchersForCamera(camera_id);
  for (const watcher of watchers) {
    if (watcher.type === 'client') {
      watcher.ws.send(JSON.stringify({
        action: 'sdp_offer',
        camera_id,
        sdp
      }));
    }
  }

  console.log(`SDP Offer primit de la camera ${camera_id}, trimis la ${watchers.size} clienți`);
}

async function handleSdpAnswer(ws, msg, clients) {
  const { camera_id, sdp } = msg;

  if (!camera_id || !sdp) {
    ws.send(JSON.stringify({ action: 'error', error: 'camera_id și sdp necesare' }));
    return;
  }

  // Găsim conexiunea camerei și trimitem SDP Answer
  const cameraWs = cameraConnections.get(camera_id);
  if (cameraWs && cameraWs.readyState === 1) {
    cameraWs.send(JSON.stringify({
      action: 'sdp_answer',
      sdp,
      from_client: clients.get(ws)?.user_id
    }));
    console.log(`SDP Answer trimis către camera ${camera_id}`);
  } else {
    ws.send(JSON.stringify({ 
      action: 'error', 
      error: 'Camera nu este conectată' 
    }));
  }
}

async function handleIceCandidate(ws, msg, clients) {
  const { camera_id, candidate, target } = msg;

  if (!camera_id || !candidate) {
    return;
  }

  if (target === 'camera') {
    // De la client către cameră
    const cameraWs = cameraConnections.get(camera_id);
    if (cameraWs && cameraWs.readyState === 1) {
      cameraWs.send(JSON.stringify({
        action: 'ice_candidate',
        candidate,
        from_client: clients.get(ws)?.user_id
      }));
    }
  } else {
    // De la cameră către clienți
    const watchers = getWatchersForCamera(camera_id);
    for (const watcher of watchers) {
      if (watcher.type === 'client') {
        watcher.ws.send(JSON.stringify({
          action: 'ice_candidate',
          camera_id,
          candidate
        }));
      }
    }
  }
}
