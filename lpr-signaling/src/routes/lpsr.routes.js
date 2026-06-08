// src/routes/lpsr.routes.js
import express from 'express';
import fs from 'fs';
import path from 'path';
import pool from '../config/database.js';
import { authenticateToken } from '../middleware/auth.middleware.js';

const router = express.Router();
const UPLOADS_DIR = path.join(process.cwd(), 'uploads');

/** Salvează o imagine base64 în folderul user-ului, returnează calea relativă */
// type: 'crops' | 'sr'
function saveUserFile(base64Data, userId, type, plateText, timestamp) {
  const raw = base64Data.replace(/^data:image\/\w+;base64,/, '');
  const dir = path.join(UPLOADS_DIR, 'users', String(userId), type);
  fs.mkdirSync(dir, { recursive: true });
  const safePlate = (plateText || 'unknown').replace(/[^A-Za-z0-9]/g, '');
  const ts = timestamp != null ? `_${Number(timestamp).toFixed(1)}s` : '';
  const filename = `${safePlate}${ts}_${Date.now()}.jpg`;
  fs.writeFileSync(path.join(dir, filename), Buffer.from(raw, 'base64'));
  return `users/${userId}/${type}/${filename}`;
}

// POST /api/lpsr/detection - Salvează o detecție LPSR
router.post('/detection', authenticateToken, async (req, res) => {
  const { plate_hr, plate_sr, source_type, video_timestamp, original_filename, image_sr_base64, crop_image_base64, vehicle_image_base64 } = req.body;

  if (!plate_hr && !plate_sr) {
    return res.status(400).json({ error: 'plate_hr sau plate_sr este necesar' });
  }

  const userId = req.user.user_id;
  let crop_image_path = null;
  let sr_image_path = null;
  let vehicle_image_path = null;

  if (crop_image_base64) {
    try {
      crop_image_path = saveUserFile(crop_image_base64, userId, 'crops', plate_sr || plate_hr, video_timestamp);
    } catch (err) {
      console.error('Eroare salvare crop:', err);
    }
  }
  if (image_sr_base64) {
    try {
      sr_image_path = saveUserFile(image_sr_base64, userId, 'sr', plate_sr || plate_hr, video_timestamp);
    } catch (err) {
      console.error('Eroare salvare SR imagine:', err);
    }
  }
  if (vehicle_image_base64) {
    try {
      vehicle_image_path = saveUserFile(vehicle_image_base64, userId, 'vehicles', plate_sr || plate_hr, video_timestamp);
    } catch (err) {
      console.error('Eroare salvare vehicul:', err);
    }
  }

  try {
    const result = await pool.query(
      `INSERT INTO lpsr_detections (user_id, plate_hr, plate_sr, source_type, video_timestamp, original_filename, crop_image_path, sr_image_path, vehicle_image_path)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, created_at`,
      [userId, plate_hr || null, plate_sr || null, source_type || 'image', video_timestamp || null, original_filename || null, crop_image_path, sr_image_path, vehicle_image_path]
    );

    res.status(201).json({
      success: true,
      detection: {
        id: result.rows[0].id,
        plate_hr,
        plate_sr,
        crop_image_path,
        sr_image_path,
        created_at: result.rows[0].created_at,
      }
    });
  } catch (err) {
    console.error('Eroare salvare detecție LPSR:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// POST /api/lpsr/detections/batch - Salvează mai multe detecții LPSR
router.post('/detections/batch', authenticateToken, async (req, res) => {
  const { detections } = req.body;

  if (!Array.isArray(detections) || detections.length === 0) {
    return res.status(400).json({ error: 'Array de detecții necesar' });
  }

  const userId = req.user.user_id;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const saved = [];
    for (const det of detections) {
      let crop_image_path = null;
      let sr_image_path = null;
      let vehicle_image_path = null;

      if (det.crop_image_base64) {
        try {
          crop_image_path = saveUserFile(det.crop_image_base64, userId, 'crops', det.plate_sr || det.plate_hr, det.video_timestamp);
        } catch (err) {
          console.error('Eroare salvare crop batch:', err);
        }
      }
      if (det.image_sr_base64) {
        try {
          sr_image_path = saveUserFile(det.image_sr_base64, userId, 'sr', det.plate_sr || det.plate_hr, det.video_timestamp);
        } catch (err) {
          console.error('Eroare salvare SR batch:', err);
        }
      }
      if (det.vehicle_image_base64) {
        try {
          vehicle_image_path = saveUserFile(det.vehicle_image_base64, userId, 'vehicles', det.plate_sr || det.plate_hr, det.video_timestamp);
        } catch (err) {
          console.error('Eroare salvare vehicul batch:', err);
        }
      }

      const result = await client.query(
        `INSERT INTO lpsr_detections (user_id, plate_hr, plate_sr, source_type, video_timestamp, original_filename, crop_image_path, sr_image_path, vehicle_image_path)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, created_at`,
        [userId, det.plate_hr || null, det.plate_sr || null, det.source_type || 'video', det.video_timestamp || null, det.original_filename || null, crop_image_path, sr_image_path, vehicle_image_path]
      );
      saved.push({ id: result.rows[0].id, plate_sr: det.plate_sr, crop_image_path, sr_image_path, vehicle_image_path, created_at: result.rows[0].created_at });
    }

    await client.query('COMMIT');
    res.status(201).json({ success: true, count: saved.length, detections: saved });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Eroare salvare batch LPSR:', err);
    res.status(500).json({ error: 'Eroare server' });
  } finally {
    client.release();
  }
});

// GET /api/lpsr/detections - Listează detecțiile LPSR ale utilizatorului
router.get('/detections', authenticateToken, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 200);
  const offset = parseInt(req.query.offset) || 0;
  const search = (req.query.search || '').trim();

  try {
    const params = [req.user.user_id];
    let where = 'WHERE user_id = $1';
    let idx = 2;

    if (search) {
      where += ` AND (plate_hr ILIKE $${idx} OR plate_sr ILIKE $${idx})`;
      params.push(`%${search}%`);
      idx++;
    }

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM lpsr_detections ${where}`,
      params
    );

    params.push(limit, offset);
    const result = await pool.query(
      `SELECT id, plate_hr, plate_sr, source_type, video_timestamp, original_filename, crop_image_path, sr_image_path, vehicle_image_path, created_at
       FROM lpsr_detections
       ${where}
       ORDER BY created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      params
    );

    // Citim imaginile de pe disk și le atașăm ca base64
    const detections = result.rows.map(row => {
      const det = { ...row };
      if (row.sr_image_path) {
        try {
          const fp = path.join(UPLOADS_DIR, row.sr_image_path);
          if (fs.existsSync(fp)) det.image_sr_base64 = fs.readFileSync(fp).toString('base64');
        } catch (_) {}
      }
      if (row.vehicle_image_path) {
        try {
          const fp = path.join(UPLOADS_DIR, row.vehicle_image_path);
          if (fs.existsSync(fp)) det.vehicle_image_base64 = fs.readFileSync(fp).toString('base64');
        } catch (_) {}
      }
      return det;
    });

    res.json({
      detections,
      total: parseInt(countResult.rows[0].count),
    });
  } catch (err) {
    console.error('Eroare listare detecții LPSR:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// DELETE /api/lpsr/detections/:id - Șterge o detecție LPSR
router.delete('/detections/:id', authenticateToken, async (req, res) => {
  const detectionId = parseInt(req.params.id);

  try {
    const result = await pool.query(
      'DELETE FROM lpsr_detections WHERE id = $1 AND user_id = $2 RETURNING id',
      [detectionId, req.user.user_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Detecție negăsită' });
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Eroare ștergere detecție LPSR:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

export default router;
