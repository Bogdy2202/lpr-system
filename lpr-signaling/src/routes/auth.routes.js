// src/routes/auth.routes.js
import express from 'express';
import bcrypt from 'bcryptjs';
import pool from '../config/database.js';
import { createToken } from '../services/auth.service.js';

const router = express.Router();

// ==================== REGISTER ====================
router.post('/register', async (req, res) => {
  const { username, email, password } = req.body;

  // Validări obligatorii
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Toate câmpurile sunt obligatorii' });
  }
  if (username.length < 3 || username.length > 30) {
    return res.status(400).json({ error: 'Username: 3–30 caractere' });
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
    return res.status(400).json({ error: 'Username doar litere, cifre, _, -' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Email invalid' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Parola minim 6 caractere' });
  }
  try {
    // Verificăm unicitate username + email
    const check = await pool.query(
      'SELECT id FROM users WHERE username = $1 OR email = $2',
      [username, email]
    );
    if (check.rows.length > 0) {
      return res.status(409).json({ error: 'Username sau email deja folosit' });
    }
    // Hash parola
    const password_hash = await bcrypt.hash(password, 10);
    // Inserăm userul
    const result = await pool.query(
      `INSERT INTO users (username, email, password, role)
       VALUES ($1, $2, $3, 'user')
       RETURNING id, username, email`,
      [username, email, password_hash]
    );
    res.status(201).json({
      message: 'Cont creat cu succes!',
      user: result.rows[0]
    });
  } catch (err) {
    console.error('Eroare register:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// === LOGIN ===
router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username și parolă necesare' });
  }
  try {
    const result = await pool.query(
      'SELECT id, username, email, password, role FROM users WHERE username = $1',
      [username]
    );
    const user = result.rows[0];
    if (!user) {
      return res.status(401).json({ error: 'Credențiale greșite' });
    }
    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return res.status(401).json({ error: 'Credențiale greșite' });
    }
    const token = createToken({
      user_id: user.id,
      username: user.username,
      email: user.email,
      role: user.role
    });
    res.json({
      message: 'Login reușit',
      token,
      user: { id: user.id, username: user.username, email: user.email, role: user.role }
    });
  } catch (err) {
    console.error('Eroare login:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// ==================== PROFILE ====================
import { authenticateToken } from '../middleware/auth.middleware.js';

// GET /api/profile - obține profilul curent
router.get('/profile', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, username, email, role, is_active, created_at FROM users WHERE id = $1',
      [req.user.user_id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Utilizator negăsit' });
    }
    
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Eroare get profile:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// PUT /api/profile - actualizează profilul
router.put('/profile', authenticateToken, async (req, res) => {
  const { username, email } = req.body;
  const userId = req.user.user_id;
  
  try {
    // Validări
    if (username) {
      if (username.length < 3 || username.length > 30) {
        return res.status(400).json({ error: 'Username: 3–30 caractere' });
      }
      if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
        return res.status(400).json({ error: 'Username doar litere, cifre, _, -' });
      }
    }
    
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Email invalid' });
    }
    
    // Verificăm unicitate
    if (username || email) {
      const check = await pool.query(
        'SELECT id FROM users WHERE (username = $1 OR email = $2) AND id != $3',
        [username || '', email || '', userId]
      );
      if (check.rows.length > 0) {
        return res.status(409).json({ error: 'Username sau email deja folosit' });
      }
    }
    
    // Actualizăm
    const result = await pool.query(
      `UPDATE users 
       SET username = COALESCE($1, username), 
           email = COALESCE($2, email),
           updated_at = NOW()
       WHERE id = $3
       RETURNING id, username, email, role, is_active, created_at`,
      [username || null, email || null, userId]
    );
    
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Eroare update profile:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

// PUT /api/profile/password - schimbă parola
router.put('/profile/password', authenticateToken, async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const userId = req.user.user_id;
  
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Parola curentă și noua parolă sunt necesare' });
  }
  
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'Parola nouă trebuie să aibă minim 6 caractere' });
  }
  
  try {
    // Verificăm parola curentă
    const result = await pool.query('SELECT password FROM users WHERE id = $1', [userId]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Utilizator negăsit' });
    }
    
    const match = await bcrypt.compare(currentPassword, result.rows[0].password);
    if (!match) {
      return res.status(401).json({ error: 'Parola curentă este greșită' });
    }
    
    // Hash noua parolă
    const password_hash = await bcrypt.hash(newPassword, 10);
    
    await pool.query(
      'UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2',
      [password_hash, userId]
    );
    
    res.json({ message: 'Parola a fost schimbată cu succes' });
  } catch (err) {
    console.error('Eroare change password:', err);
    res.status(500).json({ error: 'Eroare server' });
  }
});

export default router;