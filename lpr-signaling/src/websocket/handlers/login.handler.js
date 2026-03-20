// src/websocket/handlers/login.handler.js
import bcrypt from 'bcryptjs';
import { createToken } from '../../services/auth.service.js';
import pool from '../../config/database.js';

async function loginHandler(ws, msg, clients) {
  const { username, password } = msg;

  if (!username || !password) {
    ws.send(JSON.stringify({ action: 'error', error: 'Username și parolă necesare' }));
    return;
  }

  try {
    const res = await pool.query(
      'SELECT id, username, email, password, role FROM users WHERE username = $1',
      [username]
    );
    const user = res.rows[0];
    if (!user) {
      ws.send(JSON.stringify({ action: 'error', error: 'Credențiale greșite' }));
      return;
    }

    // Compară hash-ul cu bcrypt
    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      ws.send(JSON.stringify({ action: 'error', error: 'Credențiale greșite' }));
      return;
    }

    const token = createToken({ user_id: user.id, username: user.username, email: user.email, role: user.role });
    clients.set(ws, { user_id: user.id, username: user.username, role: user.role });
    ws.send(JSON.stringify({
      action: 'logged_in',
      token,
      user: { id: user.id, username: user.username, email: user.email, role: user.role }
    }));

    console.log(`Login reușit: ${user.username}`);
  } catch (err) {
    console.error('Eroare login:', err.message);
    ws.send(JSON.stringify({ action: 'error', error: 'Eroare server' }));
  }
}

export default loginHandler;