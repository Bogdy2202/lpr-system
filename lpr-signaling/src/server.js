import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import http from 'http';
import path from 'path';
import { setupWebSocket } from './websocket/ws.server.js';
import authRoutes from './routes/auth.routes.js';
import camerasRoutes from './routes/cameras.routes.js';
import aiRoutes from './routes/ai.routes.js';
import lpsrRoutes from './routes/lpsr.routes.js';
import mediaRoutes from './routes/media.routes.js';
import pool from './config/database.js';

const app = express();
const server = http.createServer(app);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors());
app.use(express.json({ limit: '100mb' }));
app.use(express.raw({ type: 'application/octet-stream', limit: '100mb' }));

// Servește fișiere media protejate (necesită autentificare)
// /uploads nu mai e public — access doar prin /api/media cu JWT

app.use('/api/auth', authRoutes);
app.use('/api/cameras', camerasRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/lpsr', lpsrRoutes);
app.use('/api/media', mediaRoutes);

app.get('/health', (req, res) => res.json({ status: 'OK', time: new Date() }));

app.get('/health/db', async (req, res) => {
  try {
    const result = await pool.query('SELECT 1 as ok, NOW() as db_time');
    res.json({ status: 'OK', db_connected: true, db_time: result.rows[0].db_time });
  } catch (err) {
    console.error('DB health check failed:', err.message);
    res.status(500).json({ status: 'ERROR', db_connected: false, error: err.message });
  }
});

setupWebSocket(server);

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`Signaling Server modular rulează pe http://localhost:${PORT}`);
  console.log(`WebSocket: ws://localhost:${PORT}`);
});
