// src/lib/socket.ts
let ws: WebSocket | null = null;
let jwt: string | null = null;
const callbacks = new Map<string, Set<(data: any) => void>>();
let pendingMessage: any = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 5;

function getWsUrl(): string {
  if (process.env.NEXT_PUBLIC_WS_URL) return process.env.NEXT_PUBLIC_WS_URL;
  if (typeof window === 'undefined') return 'ws://localhost:8080';
  // Port-forward: frontend pe 3000, signaling pe 8080 → conectăm direct la signaling
  if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
    return 'ws://localhost:8080';
  }
  // Producție: totul prin ingress
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

const WS_URL = getWsUrl();

export const connect = () => {
  if (ws?.readyState === WebSocket.OPEN || ws?.readyState === WebSocket.CONNECTING) return;

  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    console.log('WebSocket conectat!');
    reconnectAttempts = 0;
    
    // Autentificare automată dacă avem token
    const token = getToken();
    if (token) {
      send('authenticate', { token });
    }
    
    if (pendingMessage) {
      ws?.send(JSON.stringify(pendingMessage));
      pendingMessage = null;
    }
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      console.log('Primit:', msg);
      
      // Notificăm toți listenerii pentru această acțiune
      const actionCallbacks = callbacks.get(msg.action);
      if (actionCallbacks) {
        actionCallbacks.forEach(cb => cb(msg));
      }
    } catch (e) {
      console.error('Eroare parse:', e);
    }
  };

  ws.onclose = () => {
    console.log('WebSocket închis');
    ws = null;
    
    // Reconectare automată
    if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
      reconnectAttempts++;
      console.log(`Reconectare în ${reconnectAttempts * 2}s...`);
      setTimeout(connect, reconnectAttempts * 2000);
    }
  };
  
  ws.onerror = (err) => {
    console.error('WebSocket eroare:', err);
  };
};

export const disconnect = () => {
  reconnectAttempts = MAX_RECONNECT_ATTEMPTS; // Previne reconectarea
  if (ws) {
    ws.close();
    ws = null;
  }
};

export const login = (username: string, password: string) => {
  const payload = { action: 'login', username, password };

  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  } else {
    console.log('WebSocket nu e gata → pun mesajul în așteptare...');
    pendingMessage = payload;
    connect();
  }
};

export const send = (action: string, data: any = {}) => {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    console.error('WebSocket nu e conectat! Mesajul va fi trimis când se conectează.');
    pendingMessage = { action, ...data };
    connect();
    return;
  }

  const token = getToken();
  const payload = { action, ...data };
  if (token) payload.token = token;

  ws.send(JSON.stringify(payload));
  console.log('Trimis:', payload);
};

// Înregistrează un callback pentru o acțiune (suportă multiple callbacks)
export const on = (action: string, callback: (data: any) => void) => {
  if (!callbacks.has(action)) {
    callbacks.set(action, new Set());
  }
  callbacks.get(action)!.add(callback);
  
  // Returnează funcție pentru cleanup
  return () => {
    callbacks.get(action)?.delete(callback);
  };
};

// Șterge un callback specific
export const off = (action: string, callback: (data: any) => void) => {
  callbacks.get(action)?.delete(callback);
};

export const setToken = (token: string) => {
  jwt = token;
  localStorage.setItem('jwt', token);
};

export const getToken = (): string | null => {
  if (jwt) return jwt;
  if (typeof window !== 'undefined') {
    return localStorage.getItem('jwt');
  }
  return null;
};

export const clearToken = () => {
  jwt = null;
  if (typeof window !== 'undefined') {
    localStorage.removeItem('jwt');
  }
};

// ==================== Funcții specifice pentru camere ====================

// Solicită vizualizarea unei camere
export const watchCamera = (cameraId: number) => {
  send('watch', { camera_id: cameraId });
};

// Trimite SDP Answer către server (pentru cameră)
export const sendSdpAnswer = (cameraId: number, sdp: RTCSessionDescriptionInit) => {
  send('sdp_answer', { camera_id: cameraId, sdp });
};

// Trimite ICE candidate către server (pentru cameră)
export const sendIceCandidate = (cameraId: number, candidate: RTCIceCandidate) => {
  send('ice_candidate', { 
    camera_id: cameraId, 
    candidate: candidate.toJSON(),
    target: 'camera'
  });
};

export const isConnected = (): boolean => {
  return ws?.readyState === WebSocket.OPEN;
};