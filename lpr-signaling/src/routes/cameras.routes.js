// src/routes/cameras.routes.js
import express from 'express';
import pool from '../config/database.js';
import { verifyToken } from '../services/auth.service.js';

const router = express.Router();

// Middleware pentru verificare JWT
const authMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token necesar' });
  }

  const token = authHeader.split(' ')[1];
  const decoded = verifyToken(token);
  
  if (!decoded) {
    return res.status(401).json({ error: 'Token invalid sau expirat' });
  }

  req.user = decoded;
  next();
};

// GET /api/cameras/map/summary - Camere cu coordonate GPS + statistici detecții (pentru hartă)
// IMPORTANT: trebuie ÎNAINTE de /:id
router.get('/map/summary', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT c.id, c.name, c.location, c.latitude, c.longitude,
              MAX(pd.detected_at) as last_detection,
              COUNT(pd.id)::int as total_detections
       FROM cameras c
       JOIN camera_permissions cp ON cp.camera_id = c.id
       LEFT JOIN plate_detections pd ON pd.camera_id = c.id
       WHERE cp.user_id = $1 AND c.is_active = true
       GROUP BY c.id
       ORDER BY c.name`,
      [req.user.user_id]
    );
    res.json({ cameras: result.rows });
  } catch (err) {
    console.error('Eroare map summary:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras/map/plate-track?plate=AB12CDE - Traseu plăcuță pe hartă
// IMPORTANT: trebuie ÎNAINTE de /:id
router.get('/map/plate-track', authMiddleware, async (req, res) => {
  const plate = (req.query.plate || '').trim().toUpperCase();
  if (!plate) return res.status(400).json({ error: 'Parametrul plate este obligatoriu' });

  try {
    const result = await pool.query(
      `SELECT pd.id, pd.plate_text, pd.detected_at, pd.confidence,
              c.id as camera_id, c.name as camera_name, c.location,
              c.latitude, c.longitude
       FROM plate_detections pd
       JOIN cameras c ON pd.camera_id = c.id
       JOIN camera_permissions cp ON cp.camera_id = c.id
       WHERE cp.user_id = $1 AND pd.plate_text ILIKE $2
       ORDER BY pd.detected_at ASC
       LIMIT 200`,
      [req.user.user_id, plate]
    );
    res.json({ track: result.rows, plate });
  } catch (err) {
    console.error('Eroare plate track:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras - Listează camerele la care are acces utilizatorul
router.get('/', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT c.id, c.name, c.location, c.webrtc_url, c.rtsp_url, c.is_active
       FROM cameras c
       JOIN camera_permissions cp ON cp.camera_id = c.id
       WHERE cp.user_id = $1 AND c.is_active = true
       ORDER BY c.name`,
      [req.user.user_id]
    );

    res.json({ cameras: result.rows });
  } catch (err) {
    console.error('Eroare listare camere:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras/all/undetected - Plăcuțe nevăzute într-o perioadă dată
// IMPORTANT: Trebuie să fie ÎNAINTE de /:id
router.get('/all/undetected', authMiddleware, async (req, res) => {
  const dateFrom = req.query.date_from;
  const dateTo = req.query.date_to;
  const search = (req.query.search || '').trim();
  const cameraId = req.query.camera_id ? parseInt(req.query.camera_id) : null;

  if (!dateFrom || !dateTo) {
    return res.status(400).json({ error: 'date_from și date_to sunt obligatorii' });
  }

  try {
    const params = [req.user.user_id, dateFrom, dateTo];
    let idx = 4;

    let cameraClause = '';
    if (cameraId) {
      cameraClause = `AND c.id = $${idx}`;
      params.push(cameraId);
      idx++;
    }

    let searchClause = '';
    if (search) {
      searchClause = `AND pd.plate_text ILIKE $${idx}`;
      params.push(`%${search}%`);
      idx++;
    }

    // Subquery uses same $1 (userId), $2 (dateFrom), $3 (dateTo), optionally $4 (cameraId)
    const subqueryCameraClause = cameraId ? 'AND c2.id = $4' : '';

    const result = await pool.query(
      `SELECT pd.plate_text,
              MAX(pd.detected_at) as last_seen,
              COUNT(*)::int as total_detections,
              MAX(pd.image_path) as image_path,
              MAX(c.name) as camera_name
       FROM plate_detections pd
       JOIN cameras c ON pd.camera_id = c.id
       JOIN camera_permissions cp ON cp.camera_id = c.id
       WHERE cp.user_id = $1
         ${cameraClause}
         ${searchClause}
         AND pd.plate_text NOT IN (
           SELECT DISTINCT pd2.plate_text
           FROM plate_detections pd2
           JOIN cameras c2 ON pd2.camera_id = c2.id
           JOIN camera_permissions cp2 ON cp2.camera_id = c2.id
           WHERE cp2.user_id = $1
             AND pd2.detected_at >= $2
             AND pd2.detected_at <= $3
             ${subqueryCameraClause}
         )
       GROUP BY pd.plate_text
       ORDER BY last_seen DESC
       LIMIT 200`,
      params
    );

    res.json({ plates: result.rows, count: result.rows.length });
  } catch (err) {
    console.error('Eroare undetected:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras/all/detections - Toate detecțiile pentru camerele utilizatorului
// IMPORTANT: Această rută trebuie să fie ÎNAINTE de /:id pentru a nu fi interceptată
router.get('/all/detections', authMiddleware, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 200);
  const offset = parseInt(req.query.offset) || 0;
  const search = (req.query.search || '').trim();
  const cameraId = req.query.camera_id ? parseInt(req.query.camera_id) : null;
  const dateFrom = req.query.date_from || null;
  const dateTo = req.query.date_to || null;
  
  try {
    const params = [req.user.user_id];
    let where = 'WHERE cp.user_id = $1';
    let idx = 2;

    if (search) {
      where += ` AND pd.plate_text ILIKE $${idx}`;
      params.push(`%${search}%`);
      idx++;
    }
    if (cameraId) {
      where += ` AND c.id = $${idx}`;
      params.push(cameraId);
      idx++;
    }
    if (dateFrom) {
      where += ` AND pd.detected_at >= $${idx}`;
      params.push(dateFrom);
      idx++;
    }
    if (dateTo) {
      where += ` AND pd.detected_at <= $${idx}`;
      params.push(dateTo);
      idx++;
    }

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM plate_detections pd
       JOIN cameras c ON pd.camera_id = c.id
       JOIN camera_permissions cp ON cp.camera_id = c.id
       ${where}`,
      params
    );

    params.push(limit, offset);
    const result = await pool.query(
      `SELECT pd.id, pd.plate_text, pd.confidence, pd.image_path, pd.vehicle_image_path, pd.detected_at, c.name as camera_name, c.id as camera_id
       FROM plate_detections pd
       JOIN cameras c ON pd.camera_id = c.id
       JOIN camera_permissions cp ON cp.camera_id = c.id
       ${where}
       ORDER BY pd.detected_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      params
    );

    res.json({ detections: result.rows, total: parseInt(countResult.rows[0].count) });
  } catch (err) {
    console.error('Eroare toate detecțiile:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras/:id - Detalii cameră
router.get('/:id', authMiddleware, async (req, res) => {
  const cameraId = parseInt(req.params.id);
  
  try {
    const result = await pool.query(
      `SELECT c.id, c.name, c.location, c.webrtc_url, c.rtsp_url, c.ip, c.is_active
       FROM cameras c
       JOIN camera_permissions cp ON cp.camera_id = c.id
       WHERE cp.user_id = $1 AND c.id = $2 AND c.is_active = true`,
      [req.user.user_id, cameraId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Cameră negăsită sau fără permisiune' });
    }

    res.json({ camera: result.rows[0] });
  } catch (err) {
    console.error('Eroare detalii cameră:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras/:id/detections - Istoric detecții pentru o cameră
router.get('/:id/detections', authMiddleware, async (req, res) => {
  const cameraId = parseInt(req.params.id);
  const limit = parseInt(req.query.limit) || 50;
  
  try {
    // Verificăm permisiunea
    const permCheck = await pool.query(
      'SELECT 1 FROM camera_permissions WHERE user_id = $1 AND camera_id = $2',
      [req.user.user_id, cameraId]
    );

    if (permCheck.rows.length === 0) {
      return res.status(403).json({ error: 'Fără permisiune pentru această cameră' });
    }

    const result = await pool.query(
      `SELECT id, plate_text, confidence, image_path, vehicle_image_path, detected_at
       FROM plate_detections
       WHERE camera_id = $1
       ORDER BY detected_at DESC
       LIMIT $2`,
      [cameraId, limit]
    );

    res.json({ detections: result.rows });
  } catch (err) {
    console.error('Eroare istoric detecții:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// ==================== ADMIN ROUTES ====================

// Middleware pentru admin
const adminMiddleware = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Acces interzis - doar admin' });
  }
  next();
};

// POST /api/cameras - Creează o cameră nouă (doar admin)
router.post('/', authMiddleware, adminMiddleware, async (req, res) => {
  const { name, location, webrtc_url, rtsp_url, ip, is_active = true, latitude, longitude } = req.body;

  if (!name || !location) {
    return res.status(400).json({ error: 'Numele și locația sunt obligatorii' });
  }

  // Validare IP (coloana e de tip INET în PostgreSQL)
  const cleanIp = ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip.trim()) ? ip.trim() : null;
  const cleanLat = latitude != null && !isNaN(parseFloat(latitude)) ? parseFloat(latitude) : null;
  const cleanLng = longitude != null && !isNaN(parseFloat(longitude)) ? parseFloat(longitude) : null;

  try {
    const result = await pool.query(
      `INSERT INTO cameras (name, location, webrtc_url, rtsp_url, ip, is_active, latitude, longitude)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, name, location, webrtc_url, rtsp_url, ip, is_active, latitude, longitude`,
      [name, location, webrtc_url || null, rtsp_url || null, cleanIp, is_active, cleanLat, cleanLng]
    );

    res.status(201).json({ 
      message: 'Cameră creată cu succes',
      camera: result.rows[0] 
    });
  } catch (err) {
    console.error('Eroare creare cameră:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// PUT /api/cameras/:id - Actualizează o cameră (doar admin)
router.put('/:id', authMiddleware, adminMiddleware, async (req, res) => {
  const cameraId = parseInt(req.params.id);
  const { name, location, webrtc_url, rtsp_url, ip, is_active, latitude, longitude } = req.body;

  const cleanLat = latitude != null && !isNaN(parseFloat(latitude)) ? parseFloat(latitude) : undefined;
  const cleanLng = longitude != null && !isNaN(parseFloat(longitude)) ? parseFloat(longitude) : undefined;

  try {
    const result = await pool.query(
      `UPDATE cameras 
       SET name = COALESCE($1, name),
           location = COALESCE($2, location),
           webrtc_url = COALESCE($3, webrtc_url),
           rtsp_url = COALESCE($4, rtsp_url),
           ip = COALESCE($5, ip),
           is_active = COALESCE($6, is_active),
           latitude = COALESCE($7, latitude),
           longitude = COALESCE($8, longitude)
       WHERE id = $9
       RETURNING id, name, location, webrtc_url, rtsp_url, ip, is_active, latitude, longitude`,
      [name, location, webrtc_url, rtsp_url, ip, is_active, cleanLat ?? null, cleanLng ?? null, cameraId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Cameră negăsită' });
    }

    res.json({ 
      message: 'Cameră actualizată',
      camera: result.rows[0] 
    });
  } catch (err) {
    console.error('Eroare actualizare cameră:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// DELETE /api/cameras/:id - Șterge o cameră (doar admin)
router.delete('/:id', authMiddleware, adminMiddleware, async (req, res) => {
  const cameraId = parseInt(req.params.id);

  try {
    const result = await pool.query(
      'DELETE FROM cameras WHERE id = $1 RETURNING id, name',
      [cameraId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Cameră negăsită' });
    }

    res.json({ message: 'Cameră ștearsă', camera: result.rows[0] });
  } catch (err) {
    console.error('Eroare ștergere cameră:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras/:id/permissions - Lista permisiuni pentru o cameră (doar admin)
router.get('/:id/permissions', authMiddleware, adminMiddleware, async (req, res) => {
  const cameraId = parseInt(req.params.id);

  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.email, u.role
       FROM camera_permissions cp
       JOIN users u ON u.id = cp.user_id
       WHERE cp.camera_id = $1
       ORDER BY u.username`,
      [cameraId]
    );

    res.json({ permissions: result.rows });
  } catch (err) {
    console.error('Eroare listare permisiuni:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// POST /api/cameras/:id/permissions - Adaugă permisiune (doar admin)
router.post('/:id/permissions', authMiddleware, adminMiddleware, async (req, res) => {
  const cameraId = parseInt(req.params.id);
  const { user_id } = req.body;

  if (!user_id) {
    return res.status(400).json({ error: 'user_id este obligatoriu' });
  }

  try {
    await pool.query(
      `INSERT INTO camera_permissions (user_id, camera_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, camera_id) DO NOTHING`,
      [user_id, cameraId]
    );

    res.status(201).json({ message: 'Permisiune acordată' });
  } catch (err) {
    console.error('Eroare acordare permisiune:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// DELETE /api/cameras/:id/permissions/:userId - Revocă permisiune (doar admin)
router.delete('/:id/permissions/:userId', authMiddleware, adminMiddleware, async (req, res) => {
  const cameraId = parseInt(req.params.id);
  const userId = parseInt(req.params.userId);

  try {
    await pool.query(
      'DELETE FROM camera_permissions WHERE camera_id = $1 AND user_id = $2',
      [cameraId, userId]
    );

    res.json({ message: 'Permisiune revocată' });
  } catch (err) {
    console.error('Eroare revocare permisiune:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras/admin/all - Toate camerele (doar admin)
router.get('/admin/all', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, location, webrtc_url, ip, is_active, created_at
       FROM cameras
       ORDER BY name`
    );

    res.json({ cameras: result.rows });
  } catch (err) {
    console.error('Eroare listare toate camerele:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras/admin/users - Toți utilizatorii (doar admin)
router.get('/admin/users', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, username, email, role, is_active, created_at
       FROM users
       ORDER BY username`
    );

    res.json({ users: result.rows });
  } catch (err) {
    console.error('Eroare listare utilizatori:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// GET /api/cameras/admin/users/:userId/permissions - Permisiunile unui user (doar admin)
router.get('/admin/users/:userId/permissions', authMiddleware, adminMiddleware, async (req, res) => {
  const userId = parseInt(req.params.userId);

  try {
    const result = await pool.query(
      `SELECT c.id, c.name, c.location, c.is_active
       FROM camera_permissions cp
       JOIN cameras c ON c.id = cp.camera_id
       WHERE cp.user_id = $1
       ORDER BY c.name`,
      [userId]
    );

    res.json({ cameras: result.rows });
  } catch (err) {
    console.error('Eroare listare permisiuni user:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// DELETE /api/cameras/me/:cameraId - User își elimină propria permisiune la o cameră
router.delete('/me/:cameraId', authMiddleware, async (req, res) => {
  const cameraId = parseInt(req.params.cameraId);
  const userId = req.user.user_id;

  try {
    const result = await pool.query(
      'DELETE FROM camera_permissions WHERE camera_id = $1 AND user_id = $2 RETURNING camera_id',
      [cameraId, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Permisiune negăsită' });
    }

    res.json({ message: 'Acces la cameră eliminat' });
  } catch (err) {
    console.error('Eroare eliminare acces cameră:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

export default router;
