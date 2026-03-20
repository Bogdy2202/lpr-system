// src/websocket/handlers/register.handler.js
import bcrypt from 'bcryptjs';
import pool from '../../config/database.js';

async function registerHandler(ws, msg, clients) {
  const { username, email, password } = msg;

  if (!username || !email || !password) {
    ws.send(JSON.stringify({ action: 'error', error: 'Toate câmpurile sunt obligatorii' }));
    return;
  }

  // Validări simple
  if (username.length < 3) {
    ws.send(JSON.stringify({ action: 'error', error: 'Username prea scurt' }));
    return;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    ws.send(JSON.stringify({ action: 'error', error: 'Email invalid' }));
    return;
  }

  if (password.length < 6) {
    ws.send(JSON.stringify({ action: 'error', error: 'Parola minim 6 caractere' }));
    return;
  }

  try {
    // Verificăm unicitate
    const check = await pool.query(
      'SELECT id FROM users WHERE username = $1 OR email = $2',
      [username, email]
    );

    if (check.rows.length > 0) {
      ws.send(JSON.stringify({ action: 'error', error: 'Username sau email deja folosit' }));
      return;
    }

    // Hash parola
    const password_hash = await bcrypt.hash(password, 10);

    // Creăm userul
    const result = await pool.query(
      'INSERT INTO users (username, email, password, role) VALUES ($1, $2, $3, $4) RETURNING id, username, email',
      [username, email, password_hash, 'user']
    );

    ws.send(JSON.stringify({
      action: 'register_success',
      message: 'Cont creat cu succes!',
      user: result.rows[0]
    }));

  } catch (err) {
    console.error('Eroare register:', err);
    ws.send(JSON.stringify({ action: 'error', error: 'Eroare server' }));
  }
}

export default registerHandler;