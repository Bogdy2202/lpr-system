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

// GET /api/ai/jobs - Proxy listare job-uri de la AI Server
router.get('/jobs', authenticateToken, (req, res) => {
  const targetUrl = new URL('/jobs', AI_URL);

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

// GET /api/ai/video/:jobId - Proxy descărcare video procesat de la AI Server
// No auth required - job ID is unguessable (UUID)
router.get('/video/:jobId', (req, res) => {
  const targetUrl = new URL(`/video/${req.params.jobId}`, AI_URL);

  http.get(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: targetUrl.pathname,
    },
    (proxyRes) => {
      res.status(proxyRes.statusCode);
      // Forward content-type and content-disposition headers
      if (proxyRes.headers['content-type']) {
        res.setHeader('content-type', proxyRes.headers['content-type']);
      }
      if (proxyRes.headers['content-disposition']) {
        res.setHeader('content-disposition', proxyRes.headers['content-disposition']);
      }
      if (proxyRes.headers['content-length']) {
        res.setHeader('content-length', proxyRes.headers['content-length']);
      }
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
  const srMode = req.query.sr_mode || '';
  const qs = new URLSearchParams({ camera_id: cameraId });
  if (srMode) qs.append('sr_mode', srMode);
  const targetUrl = new URL(`/process/frame?${qs}`, AI_URL);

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

// POST /api/ai/stream/start - Start live stream processing
router.post('/stream/start', authenticateToken, (req, res) => {
  const streamUrl = req.query.stream_url;
  const cameraId = req.query.camera_id || '1';

  if (!streamUrl) {
    return res.status(400).json({ error: 'stream_url este necesar' });
  }

  const targetUrl = new URL(
    `/stream/start?stream_url=${encodeURIComponent(streamUrl)}&camera_id=${encodeURIComponent(cameraId)}`,
    AI_URL
  );

  const proxyReq = http.request(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: targetUrl.pathname + targetUrl.search,
      method: 'POST',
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

  proxyReq.end();
});

// GET /api/ai/stream/live/:jobId - Proxy MJPEG stream from AI Server
router.get('/stream/live/:jobId', (req, res) => {
  const targetUrl = new URL(`/stream/live/${req.params.jobId}`, AI_URL);

  http.get(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: targetUrl.pathname,
    },
    (proxyRes) => {
      res.status(proxyRes.statusCode);
      // Forward all headers for MJPEG streaming
      Object.entries(proxyRes.headers).forEach(([key, value]) => {
        res.setHeader(key, value);
      });
      proxyRes.pipe(res);
      // Clean up when client disconnects
      res.on('close', () => {
        proxyRes.destroy();
      });
    }
  ).on('error', (err) => {
    console.error('AI stream proxy error:', err.message);
    res.status(502).json({ error: 'AI server indisponibil' });
  });
});

// GET /api/ai/stream/status/:jobId - Proxy stream status
router.get('/stream/status/:jobId', authenticateToken, (req, res) => {
  const targetUrl = new URL(`/stream/status/${req.params.jobId}`, AI_URL);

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

// POST /api/ai/stream/stop/:jobId - Stop live stream
router.post('/stream/stop/:jobId', authenticateToken, (req, res) => {
  const targetUrl = new URL(`/stream/stop/${req.params.jobId}`, AI_URL);

  const proxyReq = http.request(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: targetUrl.pathname,
      method: 'POST',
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

  proxyReq.end();
});

export default router;
