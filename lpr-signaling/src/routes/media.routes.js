// src/routes/media.routes.js
// Serves protected media files - only accessible to authorized users
import express from 'express';
import path from 'path';
import fs from 'fs';
import pool from '../config/database.js';
import { verifyToken } from '../services/auth.service.js';

const router = express.Router();
const UPLOADS_DIR = path.join(process.cwd(), 'uploads');

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token necesar' });
  }
  const decoded = verifyToken(authHeader.split(' ')[1]);
  if (!decoded) return res.status(403).json({ error: 'Token invalid sau expirat' });
  req.user = decoded;
  next();
}

function safeResolvePath(base, relative) {
  const resolved = path.resolve(path.join(base, relative));
  if (!resolved.startsWith(path.resolve(base))) return null;
  return resolved;
}

// GET /api/media/user/:userId/* — only the owner or admin
router.get('/user/:userId/*filepath', authMiddleware, (req, res) => {
  const requestedUserId = parseInt(req.params.userId, 10);
  const isOwner = req.user.user_id === requestedUserId;
  const isAdmin = req.user.role === 'admin';

  if (!isOwner && !isAdmin) {
    return res.status(403).json({ error: 'Acces interzis' });
  }

  const base = path.join(UPLOADS_DIR, 'users', String(requestedUserId));
  const filePath = safeResolvePath(base, req.params.filepath);
  if (!filePath) return res.status(403).json({ error: 'Cale invalidă' });
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Fișier negăsit' });

  res.sendFile(filePath);
});

// GET /api/media/camera/:cameraId/* — users who have camera_permissions for that camera
router.get('/camera/:cameraId/*filepath', authMiddleware, async (req, res) => {
  const cameraId = parseInt(req.params.cameraId, 10);

  if (req.user.role !== 'admin') {
    try {
      const perm = await pool.query(
        'SELECT 1 FROM camera_permissions WHERE user_id = $1 AND camera_id = $2',
        [req.user.user_id, cameraId]
      );
      if (perm.rows.length === 0) {
        return res.status(403).json({ error: 'Acces interzis' });
      }
    } catch (err) {
      console.error('Eroare verificare permisiuni media:', err);
      return res.status(500).json({ error: 'Eroare server' });
    }
  }

  const base = path.join(UPLOADS_DIR, 'cameras', String(cameraId));
  const filePath = safeResolvePath(base, req.params.filepath);
  if (!filePath) return res.status(403).json({ error: 'Cale invalidă' });
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Fișier negăsit' });

  res.sendFile(filePath);
});

export default router;
