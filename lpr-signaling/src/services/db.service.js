// src/services/db.service.js
import pool from '../config/database.js';

async function getUserByCredentials(username, password) {
  const [rows] = await pool.query(
    'SELECT id, username FROM users WHERE username = ? AND password = ?',
    [username, password]
  );
  return rows[0] || null;
}

async function hasCameraPermission(user_id, camera_id) {
  const [rows] = await pool.query(
    'SELECT 1 FROM camera_permissions WHERE user_id = ? AND camera_id = ?',
    [user_id, camera_id]
  );
  return rows.length > 0;
}

export { getUserByCredentials, hasCameraPermission };