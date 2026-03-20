// src/routes/ai.routes.js
import express from 'express';
import http from 'http';
import { URL } from 'url';
import { handleAiResultHttp } from '../websocket/handlers/aiResult.handler.js';
import { authenticateToken } from '../middleware/auth.middleware.js';

const router = express.Router();

const AI_URL = process.env.AI_URL || 'http://ai-service:8000';

// POST /api/ai/detection - Primește rezultate LPR de la AI Server
router.post('/detection', handleAiResultHttp);

// GET /api/ai/health - Health check pentru AI Server
router.get('/health', (req, res) => {
  res.json({ status: 'OK', service: 'LPR Signaling Server' });
});

// POST /api/ai/process/video - Proxy upload video la AI Server
router.post('/process/video', authenticateToken, (req, res) => {
  const cameraId = req.query.camera_id || req.headers['x-camera-id'] || '1';
  const targetUrl = new URL(`/process/video?camera_id=${encodeURIComponent(cameraId)}`, AI_URL);

  const proxyReq = http.request(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: targetUrl.pathname + targetUrl.search,
      method: 'POST',
      headers: {
        'content-type': req.headers['content-type'],
        'content-length': req.headers['content-length'],
      },
    },
    (proxyRes) => {
      res.status(proxyRes.statusCode);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    console.error('AI proxy error:', err.message);
    res.status(502).json({ error: 'AI server indisponibil' });
  });

  req.pipe(proxyReq);
});

// GET /api/ai/job/:jobId - Proxy status job de la AI Server
router.get('/job/:jobId', authenticateToken, (req, res) => {
  const targetUrl = new URL(`/job/${req.params.jobId}`, AI_URL);

  http.get(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: targetUrl.pathname,
    },
    (proxyRes) => {
      res.status(proxyRes.statusCode);
      proxyRes.pipe(res);
    }
  ).on('error', (err) => {
    console.error('AI proxy error:', err.message);
    res.status(502).json({ error: 'AI server indisponibil' });
  });
});

// POST /api/ai/process/frame - Proxy frame webcam la AI Server
router.post('/process/frame', authenticateToken, (req, res) => {
  const cameraId = req.query.camera_id || req.headers['x-camera-id'] || '1';
  const targetUrl = new URL(`/process/frame?camera_id=${encodeURIComponent(cameraId)}`, AI_URL);

  const proxyReq = http.request(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: targetUrl.pathname + targetUrl.search,
      method: 'POST',
      headers: {
        'content-type': req.headers['content-type'],
        'content-length': req.headers['content-length'],
      },
    },
    (proxyRes) => {
      res.status(proxyRes.statusCode);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    console.error('AI proxy error:', err.message);
    res.status(502).json({ error: 'AI server indisponibil' });
  });

  req.pipe(proxyReq);
});

export default router;
