// src/websocket/handlers/aiResult.handler.js
import fs from 'fs';
import path from 'path';
import pool from '../../config/database.js';
import { getWatchersForCamera } from './watch.handler.js';

const MULTIMEDIA_DIR = path.join(process.cwd(), 'uploads', 'multimedia');
if (!fs.existsSync(MULTIMEDIA_DIR)) {
  fs.mkdirSync(MULTIMEDIA_DIR, { recursive: true });
}

function saveCropToMultimedia(base64Data, plateText, cameraId, prefix = '') {
  try {
    const safePlate = plateText.replace(/[^A-Za-z0-9]/g, '_');
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${prefix}${safePlate}_cam${cameraId}_${ts}.jpg`;
    const filePath = path.join(MULTIMEDIA_DIR, filename);
    const buffer = Buffer.from(base64Data, 'base64');
    fs.writeFileSync(filePath, buffer);
    return `multimedia/${filename}`;
  } catch (err) {
    console.error('Eroare salvare crop multimedia:', err);
    return null;
  }
}

export default async function aiResultHandler(msg, wss) {
  const { camera_id, plate_text, confidence, image_path, crop_image_base64, vehicle_image_base64 } = msg;

  if (!camera_id || !plate_text) {
    console.error('AI Result: camera_id și plate_text sunt necesare');
    return;
  }

  try {
    // 1. Salvăm crop-urile în multimedia (dacă există)
    let savedPath = image_path || null;
    let vehiclePath = null;
    if (crop_image_base64) {
      savedPath = saveCropToMultimedia(crop_image_base64, plate_text, camera_id, 'plate_');
    }
    if (vehicle_image_base64) {
      vehiclePath = saveCropToMultimedia(vehicle_image_base64, plate_text, camera_id, 'vehicle_');
    }

    // 2. Salvăm detecția în baza de date
    const result = await pool.query(
      `INSERT INTO plate_detections (camera_id, plate_text, confidence, image_path, vehicle_image_path)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, detected_at`,
      [camera_id, plate_text, confidence || null, savedPath, vehiclePath]
    );

    // 2. Trimitem rezultatul către toți clienții care urmăresc această cameră
    const watchers = getWatchersForCamera(camera_id);
    const resultPayload = JSON.stringify({
      action: 'lpr_result',
      camera_id,
      plate_text,
      confidence,
      image_path: savedPath,
      vehicle_image_path: vehiclePath,
      detected_at: result.rows[0].detected_at
    });

    for (const watcher of watchers) {
      if (watcher.type === 'client' && watcher.ws.readyState === 1) {
        watcher.ws.send(resultPayload);
      }
    }

    console.log(`LPR Result: ${plate_text} (camera ${camera_id}) → trimis la ${watchers.size} clienți, plate: ${savedPath || 'N/A'}, vehicle: ${vehiclePath || 'N/A'}`);

  } catch (err) {
    console.error('Eroare salvare detecție:', err);
  }
}

// Handler pentru cereri HTTP POST de la AI Server
export async function handleAiResultHttp(req, res) {
  const { camera_id, plate_text, confidence, image_path, crop_image_base64, vehicle_image_base64 } = req.body;

  if (!camera_id || !plate_text) {
    return res.status(400).json({ error: 'camera_id și plate_text sunt necesare' });
  }

  try {
    // Salvăm crop-urile în multimedia (dacă există)
    let savedPath = image_path || null;
    let vehiclePath = null;
    if (crop_image_base64) {
      savedPath = saveCropToMultimedia(crop_image_base64, plate_text, camera_id, 'plate_');
    }
    if (vehicle_image_base64) {
      vehiclePath = saveCropToMultimedia(vehicle_image_base64, plate_text, camera_id, 'vehicle_');
    }

    const result = await pool.query(
      `INSERT INTO plate_detections (camera_id, plate_text, confidence, image_path, vehicle_image_path)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, detected_at`,
      [camera_id, plate_text, confidence || null, savedPath, vehiclePath]
    );

    // Trimitem către clienți
    const watchers = getWatchersForCamera(camera_id);
    const resultPayload = JSON.stringify({
      action: 'lpr_result',
      camera_id,
      plate_text,
      confidence,
      image_path: savedPath,
      vehicle_image_path: vehiclePath,
      detected_at: result.rows[0].detected_at
    });

    let notified = 0;
    for (const watcher of watchers) {
      if (watcher.type === 'client' && watcher.ws.readyState === 1) {
        watcher.ws.send(resultPayload);
        notified++;
      }
    }

    console.log(`LPR HTTP: ${plate_text} (camera ${camera_id}), plate: ${savedPath || 'N/A'}, vehicle: ${vehiclePath || 'N/A'}`);

    res.json({ 
      success: true, 
      detection_id: result.rows[0].id,
      clients_notified: notified,
      image_path: savedPath,
      vehicle_image_path: vehiclePath
    });

  } catch (err) {
    console.error('Eroare AI result HTTP:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
}
