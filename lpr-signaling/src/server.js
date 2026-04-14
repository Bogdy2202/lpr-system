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

const app = express();
const server = http.createServer(app);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors());
app.use(express.json({ limit: '100mb' }));
app.use(express.raw({ type: 'application/octet-stream', limit: '100mb' }));

// Servește crop-urile salvate ca fișiere statice
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

app.use('/api/auth', authRoutes);
app.use('/api/cameras', camerasRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/lpsr', lpsrRoutes);

app.get('/health', (req, res) => res.json({ status: 'OK', time: new Date() }));

setupWebSocket(server);

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`Signaling Server modular rulează pe http://localhost:${PORT}`);
  console.log(`WebSocket: ws://localhost:${PORT}`);
});
