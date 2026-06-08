// src/lib/api.ts
import { getToken } from './socket';

function getApiUrl(): string {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL;
  if (typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return 'http://localhost:8080';
  }
  return '';
}

export const API_URL = getApiUrl();

function getAiUrl(): string {
  if (process.env.NEXT_PUBLIC_AI_URL) return process.env.NEXT_PUBLIC_AI_URL;
  if (typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return 'http://localhost:8000';
  }
  return '';
}

export const AI_URL = getAiUrl();

// Helper pentru fetch cu autentificare
async function fetchWithAuth(endpoint: string, options: RequestInit = {}) {
  const token = getToken();
  
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...options.headers,
  };
  
  if (token) {
    (headers as Record<string, string>)['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers,
  });

  if (response.status === 401) {
    // Token expirat - redirect la login
    if (typeof window !== 'undefined') {
      localStorage.removeItem('jwt');
      window.location.href = '/login';
    }
    throw new Error('Sesiune expirată');
  }

  return response;
}

// ==================== Cameras API ====================

export interface Camera {
  id: number;
  name: string;
  location: string;
  webrtc_url: string;
  rtsp_url?: string;
  ip?: string;
  is_active: boolean;
  latitude?: number | null;
  longitude?: number | null;
}

export interface CameraMapSummary {
  id: number;
  name: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  last_detection: string | null;
  total_detections: number;
}

export interface PlateTrackPoint {
  id: number;
  plate_text: string;
  detected_at: string;
  confidence: number | null;
  camera_id: number;
  camera_name: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
}

export interface PlateDetection {
  id: number;
  plate_text: string;
  confidence: number | null;
  image_path: string | null;
  vehicle_image_path: string | null;
  detected_at: string;
}

export async function getCameras(): Promise<Camera[]> {
  const res = await fetchWithAuth('/api/cameras');
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea camerelor');
  }
  
  return data.cameras;
}

export async function getCamera(id: number): Promise<Camera> {
  const res = await fetchWithAuth(`/api/cameras/${id}`);
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea camerei');
  }
  
  return data.camera;
}

export async function getCameraDetections(cameraId: number, limit = 50): Promise<PlateDetection[]> {
  const res = await fetchWithAuth(`/api/cameras/${cameraId}/detections?limit=${limit}`);
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea detecțiilor');
  }
  
  return data.detections;
}

export interface PlateDetectionWithCamera extends PlateDetection {
  camera_name: string;
  camera_id: number;
}

export async function getAllDetections(limit = 50, offset = 0, search = '', cameraId?: number, dateFrom?: string, dateTo?: string): Promise<{ detections: PlateDetectionWithCamera[]; total: number }> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (search) params.append('search', search);
  if (cameraId) params.append('camera_id', String(cameraId));
  if (dateFrom) params.append('date_from', dateFrom);
  if (dateTo) params.append('date_to', dateTo);
  const res = await fetchWithAuth(`/api/cameras/all/detections?${params}`);
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea detecțiilor');
  }
  
  return data;
}

export interface UndetectedPlate {
  plate_text: string;
  last_seen: string;
  total_detections: number;
  image_path: string | null;
  camera_name: string;
}

export async function getUndetectedPlates(dateFrom: string, dateTo: string, search?: string, cameraId?: number): Promise<{ plates: UndetectedPlate[]; count: number }> {
  const params = new URLSearchParams({ date_from: dateFrom, date_to: dateTo });
  if (search) params.append('search', search);
  if (cameraId) params.append('camera_id', String(cameraId));
  const res = await fetchWithAuth(`/api/cameras/all/undetected?${params}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Eroare la interogare');
  return data;
}

export async function checkDbHealth(): Promise<{ status: string; db_connected: boolean; db_time?: string; error?: string }> {
  const res = await fetch(`${API_URL}/health/db`);
  return res.json();
}

// ==================== Auth API (backup pentru REST) ====================

export async function loginRest(username: string, password: string) {
  const res = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la autentificare');
  }
  
  return data;
}

export async function register(username: string, email: string, password: string) {
  const res = await fetch(`${API_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password }),
  });
  
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la înregistrare');
  }
  
  return data;
}

// ==================== Health Check ====================

export async function healthCheck(): Promise<boolean> {
  try {
    const res = await fetch(`${API_URL}/health`);
    return res.ok;
  } catch {
    return false;
  }
}

// ==================== Profile API ====================

export interface UserProfile {
  id: number;
  username: string;
  email: string;
  role: string;
  is_active: boolean;
  created_at: string;
}

export async function getProfile(): Promise<UserProfile> {
  const res = await fetchWithAuth('/api/auth/profile');
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea profilului');
  }
  
  return data;
}

export async function updateProfile(updates: { email?: string; username?: string }): Promise<UserProfile> {
  const res = await fetchWithAuth('/api/auth/profile', {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la actualizarea profilului');
  }
  
  return data;
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const res = await fetchWithAuth('/api/auth/profile/password', {
    method: 'PUT',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la schimbarea parolei');
  }
}

// ==================== Admin API ====================

export interface User {
  id: number;
  username: string;
  email: string;
  role: string;
  is_active: boolean;
  created_at: string;
}

export interface CameraPermission {
  id: number;
  username: string;
  email: string;
  role: string;
}

// Creează o cameră nouă (doar admin)
export async function createCamera(camera: {
  name: string;
  location: string;
  rtsp_url: string;
  webrtc_url?: string;
  ip?: string;
  is_active?: boolean;
  latitude?: number | null;
  longitude?: number | null;
}): Promise<Camera> {
  const res = await fetchWithAuth('/api/cameras', {
    method: 'POST',
    body: JSON.stringify(camera),
  });
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la crearea camerei');
  }

  return data.camera;
}

// Actualizează o cameră (doar admin)
export async function updateCamera(id: number, updates: Partial<Camera>): Promise<Camera> {
  const res = await fetchWithAuth(`/api/cameras/${id}`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la actualizarea camerei');
  }

  return data.camera;
}

// Șterge o cameră (doar admin)
export async function deleteCamera(id: number): Promise<void> {
  const res = await fetchWithAuth(`/api/cameras/${id}`, {
    method: 'DELETE',
  });
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la ștergerea camerei');
  }
}

// Obține toate camerele (doar admin)
export async function getAllCameras(): Promise<Camera[]> {
  const res = await fetchWithAuth('/api/cameras/admin/all');
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea camerelor');
  }

  return data.cameras;
}

// Obține toți utilizatorii (doar admin)
export async function getAllUsers(): Promise<User[]> {
  const res = await fetchWithAuth('/api/cameras/admin/users');
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea utilizatorilor');
  }

  return data.users;
}

// Obține permisiunile pentru o cameră (doar admin)
export async function getCameraPermissions(cameraId: number): Promise<CameraPermission[]> {
  const res = await fetchWithAuth(`/api/cameras/${cameraId}/permissions`);
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea permisiunilor');
  }

  return data.permissions;
}

// Adaugă permisiune (doar admin)
export async function addCameraPermission(cameraId: number, userId: number): Promise<void> {
  const res = await fetchWithAuth(`/api/cameras/${cameraId}/permissions`, {
    method: 'POST',
    body: JSON.stringify({ user_id: userId }),
  });
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la acordarea permisiunii');
  }
}

// Revocă permisiune (doar admin)
export async function removeCameraPermission(cameraId: number, userId: number): Promise<void> {
  const res = await fetchWithAuth(`/api/cameras/${cameraId}/permissions/${userId}`, {
    method: 'DELETE',
  });
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la revocarea permisiunii');
  }
}

// User își elimină propria permisiune la o cameră
export async function removeMyCamera(cameraId: number): Promise<void> {
  const res = await fetchWithAuth(`/api/cameras/me/${cameraId}`, {
    method: 'DELETE',
  });
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la eliminarea accesului');
  }
}

// ==================== Map API ====================

export async function getMapSummary(): Promise<CameraMapSummary[]> {
  const res = await fetchWithAuth('/api/cameras/map/summary');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Eroare la încărcarea hărții');
  return data.cameras;
}

export async function getPlateTrack(plate: string): Promise<{ track: PlateTrackPoint[]; plate: string }> {
  const res = await fetchWithAuth(`/api/cameras/map/plate-track?plate=${encodeURIComponent(plate)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Eroare la căutarea traseului');
  return data;
}

// Obține permisiunile unui user specific (doar admin)
export async function getUserPermissions(userId: number): Promise<Camera[]> {
  const res = await fetchWithAuth(`/api/cameras/admin/users/${userId}/permissions`);
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea permisiunilor');
  }

  return data.cameras;
}

// ==================== AI Processing API ====================

export interface JobStatus {
  status: string;
  camera_id: number;
  frame: number;
  total_frames: number;
  detections: number;
  error?: string;
  video_url?: string;
}

export interface FrameDetection {
  plate_text: string;
  confidence: number;
  bbox: number[];
  plate_bbox?: number[];
  straightened_crop_base64?: string;
  vehicle_crop_base64?: string;
}

export interface VehicleDetection {
  bbox: number[];
  confidence: number;
  class_id: number;
}

// Upload video pentru procesare AI
export async function uploadVideoForProcessing(
  file: File,
  cameraId: number,
  onProgress?: (percent: number) => void,
  frameSkip: number = 4
): Promise<{ job_id: string }> {
  const token = getToken();
  const formData = new FormData();
  formData.append('file', file);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_URL}/api/ai/process/video?camera_id=${cameraId}&frame_skip=${frameSkip}`);

    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText));
      } else {
        try {
          const data = JSON.parse(xhr.responseText);
          reject(new Error(data.error || data.detail || `Eroare ${xhr.status}`));
        } catch {
          reject(new Error(`Eroare ${xhr.status}`));
        }
      }
    };

    xhr.onerror = () => reject(new Error('Eroare de rețea'));
    xhr.send(formData);
  });
}

// Verifică statusul unui job de procesare
export async function getJobStatus(jobId: string): Promise<JobStatus> {
  const res = await fetchWithAuth(`/api/ai/job/${jobId}`);
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || data.detail || 'Eroare la verificarea statusului');
  }

  return data;
}

// URL pentru descărcarea video-ului procesat
export function getProcessedVideoUrl(jobId: string): string {
  return `${API_URL}/api/ai/video/${jobId}`;
}

// Listare toate job-urile de procesare
export async function getAllJobs(): Promise<Record<string, JobStatus>> {
  const res = await fetchWithAuth('/api/ai/jobs');
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || data.detail || 'Eroare la listarea job-urilor');
  }
  return data;
}

// Trimite un frame de webcam pentru procesare
export async function processWebcamFrame(
  blob: Blob,
  cameraId: number,
  srMode: boolean = false
): Promise<{ detections: FrameDetection[]; vehicles: VehicleDetection[]; count: number }> {
  const token = getToken();
  const formData = new FormData();
  formData.append('file', blob, 'frame.jpg');

  const params = new URLSearchParams({ camera_id: String(cameraId) });
  if (srMode) params.append('sr_mode', 'true');

  const res = await fetch(`${API_URL}/api/ai/process/frame?${params}`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || data.detail || 'Eroare procesare frame');
  }

  return data;
}

// ==================== Live Stream API ====================

export interface StreamStatus {
  job_id: string;
  status: string;
  camera_id: number;
  stream_url: string;
  frame_count: number;
  detections_count: number;
  error?: string;
}

// Pornește procesarea unui stream live
export async function startLiveStream(
  streamUrl: string,
  cameraId: number
): Promise<{ job_id: string; status: string }> {
  const res = await fetchWithAuth(
    `/api/ai/stream/start?stream_url=${encodeURIComponent(streamUrl)}&camera_id=${cameraId}`,
    { method: 'POST' }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || data.detail || 'Eroare la pornirea stream-ului');
  }
  return data;
}

// URL-ul MJPEG — direct la AI server (MJPEG streaming nu poate trece prin Node proxy fiabil)
export function getLiveStreamUrl(jobId: string): string {
  if (typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return `http://localhost:8000/stream/live/${jobId}`;
  }
  return `${API_URL}/api/ai/stream/live/${jobId}`;
}

// Verifică status stream
export async function getStreamStatus(jobId: string): Promise<StreamStatus> {
  const res = await fetchWithAuth(`/api/ai/stream/status/${jobId}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || data.detail || 'Eroare la verificarea statusului');
  }
  return data;
}

// Oprește un stream live
export async function stopLiveStream(jobId: string): Promise<void> {
  const res = await fetchWithAuth(`/api/ai/stream/stop/${jobId}`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || data.detail || 'Eroare la oprirea stream-ului');
  }
}

// ==================== LPSR (License Plate Super Resolution) API ====================

function getLpsrUrl(): string {
  if (process.env.NEXT_PUBLIC_LPSR_URL) return process.env.NEXT_PUBLIC_LPSR_URL;
  return '/api/sr';
}

export const LPSR_URL = getLpsrUrl();

export interface LpsrResult {
  plate_hr: string;
  plate_sr: string;
  image: string; // base64 encoded enhanced image
}

export async function enhancePlate(file: File): Promise<LpsrResult> {
  const formData = new FormData();
  formData.append('image', file);

  const res = await fetch(`${LPSR_URL}/enhance`, {
    method: 'POST',
    headers: {
      'accept': 'application/json',
    },
    body: formData,
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || 'Eroare la procesarea LPSR');
  }
  // Remap API response to internal format
  return {
    plate_hr: data.plate_hr || data.ocr_original || data.plate_text || '',
    plate_sr: data.plate_sr || data.ocr_improved || data.plate_text || '',
    image: data.image || data.image_base64 || '',
  };
}

export async function lpsrHealthCheck(): Promise<boolean> {
  try {
    const res = await fetch(`${LPSR_URL}/healthcheck`);
    const data = await res.json().catch(() => null);
    return res.ok && (data?.status === 'ok' || data?.status === 'ONLINE');
  } catch {
    return false;
  }
}

// ==================== LPSR Detections (Backend) ====================

export interface LpsrDetection {
  id: number;
  plate_hr: string | null;
  plate_sr: string | null;
  source_type: 'image' | 'video';
  video_timestamp: number | null;
  original_filename: string | null;
  image_sr_base64: string | null;
  vehicle_image_base64: string | null;
  created_at: string;
}

export interface SaveLpsrDetectionParams {
  plate_hr: string;
  plate_sr: string;
  source_type: 'image' | 'video';
  video_timestamp?: number;
  original_filename?: string;
  image_sr_base64?: string;
  crop_image_base64?: string;
  vehicle_image_base64?: string;
}

export async function saveLpsrDetection(params: SaveLpsrDetectionParams): Promise<{ id: number; created_at: string }> {
  const res = await fetchWithAuth('/api/lpsr/detection', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Eroare la salvarea detecției LPSR');
  return data.detection;
}

export async function saveLpsrDetectionsBatch(detections: SaveLpsrDetectionParams[]): Promise<{ count: number }> {
  const res = await fetchWithAuth('/api/lpsr/detections/batch', {
    method: 'POST',
    body: JSON.stringify({ detections }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Eroare la salvarea detecțiilor LPSR');
  return data;
}

export async function getLpsrDetections(limit = 50, offset = 0, search = ''): Promise<{ detections: LpsrDetection[]; total: number }> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (search) params.append('search', search);
  const res = await fetchWithAuth(`/api/lpsr/detections?${params}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Eroare la încărcarea detecțiilor LPSR');
  return data;
}

export async function deleteLpsrDetection(id: number): Promise<void> {
  const res = await fetchWithAuth(`/api/lpsr/detections/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Eroare la ștergerea detecției');
}

// ==================== BRIDGE (AI Server) ====================

export async function startBridge(cameraId: number, rtspUrl: string): Promise<{ status: string }> {
  const res = await fetch(
    `${AI_URL}/bridge/start?camera_id=${cameraId}&rtsp_url=${encodeURIComponent(rtspUrl)}`,
    { method: 'POST' }
  );
  return res.json();
}

export async function stopBridge(cameraId: number): Promise<{ status: string }> {
  const res = await fetch(
    `${AI_URL}/bridge/stop?camera_id=${cameraId}`,
    { method: 'POST' }
  );
  return res.json();
}

export async function getBridgeStatus(cameraId: number): Promise<{ status: string }> {
  const res = await fetch(`${AI_URL}/bridge/status?camera_id=${cameraId}`);
  return res.json();
}