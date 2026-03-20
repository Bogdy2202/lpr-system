// src/websocket/handlers/aiResult.handler.js
import pool from '../../config/database.js';
import { getWatchersForCamera } from './watch.handler.js';

export default async function aiResultHandler(msg, wss) {
  const { camera_id, plate_text, confidence, image_path } = msg;

  if (!camera_id || !plate_text) {
    console.error('AI Result: camera_id și plate_text sunt necesare');
    return;
  }

  try {
    // 1. Salvăm detecția în baza de date
    const result = await pool.query(
      `INSERT INTO plate_detections (camera_id, plate_text, confidence, image_path)
       VALUES ($1, $2, $3, $4)
       RETURNING id, detected_at`,
      [camera_id, plate_text, confidence || null, image_path || null]
    );

    // 2. Trimitem rezultatul către toți clienții care urmăresc această cameră
    const watchers = getWatchersForCamera(camera_id);
    const resultPayload = JSON.stringify({
      action: 'lpr_result',
      camera_id,
      plate_text,
      confidence,
      detected_at: result.rows[0].detected_at
    });

    for (const watcher of watchers) {
      if (watcher.type === 'client' && watcher.ws.readyState === 1) {
        watcher.ws.send(resultPayload);
      }
    }

    console.log(`LPR Result: ${plate_text} (camera ${camera_id}) → trimis la ${watchers.size} clienți`);

  } catch (err) {
    console.error('Eroare salvare detecție:', err);
  }
}

// Handler pentru cereri HTTP POST de la AI Server
export async function handleAiResultHttp(req, res) {
  const { camera_id, plate_text, confidence, image_path } = req.body;

  if (!camera_id || !plate_text) {
    return res.status(400).json({ error: 'camera_id și plate_text sunt necesare' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO plate_detections (camera_id, plate_text, confidence, image_path)
       VALUES ($1, $2, $3, $4)
       RETURNING id, detected_at`,
      [camera_id, plate_text, confidence || null, image_path || null]
    );

    // Trimitem către clienți
    const watchers = getWatchersForCamera(camera_id);
    const resultPayload = JSON.stringify({
      action: 'lpr_result',
      camera_id,
      plate_text,
      confidence,
      detected_at: result.rows[0].detected_at
    });

    let notified = 0;
    for (const watcher of watchers) {
      if (watcher.type === 'client' && watcher.ws.readyState === 1) {
        watcher.ws.send(resultPayload);
        notified++;
      }
    }

    res.json({ 
      success: true, 
      detection_id: result.rows[0].id,
      clients_notified: notified
    });

  } catch (err) {
    console.error('Eroare AI result HTTP:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
}
