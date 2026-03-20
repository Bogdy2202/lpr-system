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
  ip?: string;
  is_active: boolean;
}

export interface PlateDetection {
  id: number;
  plate_text: string;
  confidence: number | null;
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

export async function getAllDetections(limit = 50): Promise<PlateDetectionWithCamera[]> {
  const res = await fetchWithAuth(`/api/cameras/all/detections?limit=${limit}`);
  const data = await res.json();
  
  if (!res.ok) {
    throw new Error(data.error || 'Eroare la încărcarea detecțiilor');
  }
  
  return data.detections;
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
  webrtc_url?: string;
  ip?: string;
  is_active?: boolean;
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
}

export interface FrameDetection {
  plate_text: string;
  confidence: number;
  bbox: number[];
}

// Upload video pentru procesare AI
export async function uploadVideoForProcessing(
  file: File,
  cameraId: number,
  onProgress?: (percent: number) => void
): Promise<{ job_id: string }> {
  const token = getToken();
  const formData = new FormData();
  formData.append('file', file);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_URL}/api/ai/process/video?camera_id=${cameraId}`);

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

// Trimite un frame de webcam pentru procesare
export async function processWebcamFrame(
  blob: Blob,
  cameraId: number
): Promise<{ detections: FrameDetection[]; count: number }> {
  const token = getToken();
  const formData = new FormData();
  formData.append('file', blob, 'frame.jpg');

  const res = await fetch(`${API_URL}/api/ai/process/frame?camera_id=${cameraId}`, {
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