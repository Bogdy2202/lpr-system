'use client';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { WebRTCClient } from '@/lib/webrtc';
import { on, off, watchCamera, sendSdpAnswer, sendIceCandidate, connect } from '@/lib/socket';
import { startBridge, stopBridge, getBridgeStatus, API_URL } from '@/lib/api';
import type { Camera, PlateDetection } from '@/lib/api';

interface CameraViewProps {
  camera: Camera;
  onClose: () => void;
}

export default function CameraView({ camera, onClose }: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const webrtcRef = useRef<WebRTCClient | null>(null);
  
  const [connectionState, setConnectionState] = useState<string>('Conectare...');
  const [error, setError] = useState<string>('');
  const [recentDetections, setRecentDetections] = useState<PlateDetection[]>([]);

  const handleLprResult = useCallback((msg: any) => {
    if (msg.camera_id === camera.id) {
      const detection: PlateDetection = {
        id: Date.now(),
        plate_text: msg.plate_text,
        confidence: msg.confidence,
        image_path: msg.image_path || null,
        vehicle_image_path: msg.vehicle_image_path || null,
        detected_at: msg.detected_at,
      };
      setRecentDetections(prev => [detection, ...prev].slice(0, 10));
    }
  }, [camera.id]);

  useEffect(() => {
    // Conectăm WebSocket
    connect();

    // Inițializăm WebRTC client
    const webrtc = new WebRTCClient(camera.id, {
      onTrack: (stream) => {
        console.log('Stream primit pentru camera', camera.id);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      },
      onIceCandidate: (candidate) => {
        sendIceCandidate(camera.id, candidate);
      },
      onConnectionStateChange: (state) => {
        switch (state) {
          case 'connected':
            setConnectionState('Conectat');
            break;
          case 'connecting':
            setConnectionState('Se conectează...');
            break;
          case 'disconnected':
            setConnectionState('Deconectat');
            break;
          case 'failed':
            setConnectionState('Conexiune eșuată');
            setError('Conexiunea WebRTC a eșuat');
            break;
          default:
            setConnectionState(state);
        }
      },
      onError: (err) => {
        setError(err);
      },
    });

    webrtc.init();
    webrtcRef.current = webrtc;

    // Handlers pentru mesaje WebSocket
    const handleSdpOffer = async (msg: any) => {
      if (msg.camera_id === camera.id && webrtcRef.current) {
        try {
          const answer = await webrtcRef.current.handleOffer(msg.sdp);
          sendSdpAnswer(camera.id, answer);
        } catch (err) {
          setError('Eroare la procesarea SDP Offer');
        }
      }
    };

    const handleIceCandidate = async (msg: any) => {
      if (msg.camera_id === camera.id && webrtcRef.current) {
        await webrtcRef.current.addIceCandidate(msg.candidate);
      }
    };

    const handleCameraInfo = (msg: any) => {
      if (msg.camera?.id === camera.id) {
        setConnectionState('Se așteaptă fluxul video...');
      }
    };

    const handleWaiting = (msg: any) => {
      if (msg.camera_id === camera.id) {
        setConnectionState('Se așteaptă camera...');
      }
    };

    const handleError = (msg: any) => {
      setError(msg.error);
      setConnectionState('Eroare');
    };

    // Înregistrăm listeners
    const cleanupSdp = on('sdp_offer', handleSdpOffer);
    const cleanupIce = on('ice_candidate', handleIceCandidate);
    const cleanupCameraInfo = on('camera_info', handleCameraInfo);
    const cleanupWaiting = on('waiting_for_camera', handleWaiting);
    const cleanupError = on('error', handleError);
    const cleanupLpr = on('lpr_result', handleLprResult);

    // Pornește bridge-ul RTSP dacă camera are rtsp_url
    if (camera.rtsp_url) {
      getBridgeStatus(camera.id).then(async (res) => {
        if (res.status === 'not_found' || res.status === 'error') {
          console.log('Starting bridge for camera', camera.id);
          await startBridge(camera.id, camera.rtsp_url!);
        }
      }).catch(() => {
        console.warn('AI server not reachable for bridge');
      });
    }

    // Solicităm vizualizarea camerei
    watchCamera(camera.id);

    // Cleanup
    return () => {
      cleanupSdp();
      cleanupIce();
      cleanupCameraInfo();
      cleanupWaiting();
      cleanupError();
      cleanupLpr();
      webrtcRef.current?.close();
    };
  }, [camera.id, handleLprResult]);

  return (
    <div className="bg-black/80 backdrop-blur-md rounded-xl border border-blue-500/30 overflow-hidden shadow-[0_0_30px_rgba(59,130,246,0.2)]">
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-blue-500/20">
        <div>
          <h3 className="text-lg font-semibold text-white">{camera.name}</h3>
          <p className="text-sm text-gray-400">{camera.location}</p>
        </div>
        <div className="flex items-center gap-4">
          <span className={`text-sm px-3 py-1 rounded-full ${
            connectionState === 'Conectat' 
              ? 'bg-green-500/20 text-green-400' 
              : connectionState.includes('Eroare') || connectionState.includes('eșuat')
              ? 'bg-red-500/20 text-red-400'
              : 'bg-yellow-500/20 text-yellow-400'
          }`}>
            {connectionState}
          </span>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {/* Video area */}
      <div className="relative aspect-video bg-gray-900">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-contain"
        />
        
        {/* Overlay pentru erori */}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70">
            <div className="text-center p-4">
              <p className="text-red-400 mb-2">{error}</p>
              <button
                onClick={() => {
                  setError('');
                  setConnectionState('Conectare...');
                  // Re-init WebRTC
                  webrtcRef.current?.close();
                  const webrtc = new WebRTCClient(camera.id, {
                    onTrack: (stream) => {
                      if (videoRef.current) videoRef.current.srcObject = stream;
                    },
                    onIceCandidate: (candidate) => sendIceCandidate(camera.id, candidate),
                    onConnectionStateChange: (state) => {
                      if (state === 'connected') setConnectionState('Conectat');
                      else if (state === 'failed') { setConnectionState('Conexiune eșuată'); setError('Conexiunea WebRTC a eșuat'); }
                      else setConnectionState(state);
                    },
                    onError: (err) => setError(err),
                  });
                  webrtc.init();
                  webrtcRef.current = webrtc;
                  // Re-start bridge if needed
                  if (camera.rtsp_url) {
                    startBridge(camera.id, camera.rtsp_url).catch(() => {});
                  }
                  watchCamera(camera.id);
                }}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-lg text-white text-sm"
              >
                Reîncearcă
              </button>
            </div>
          </div>
        )}

        {/* Placeholder când nu e conectat */}
        {!error && connectionState !== 'Conectat' && (
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="text-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto mb-4"></div>
              <p className="text-gray-400">{connectionState}</p>
            </div>
          </div>
        )}
      </div>

      {/* LPR Results */}
      {recentDetections.length > 0 && (
        <div className="p-4 border-t border-blue-500/20">
          <h4 className="text-sm font-medium text-gray-400 mb-2">Detecții recente</h4>
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {recentDetections.map((detection) => {
              const conf = detection.confidence !== null ? Number(detection.confidence) : null;
              const borderLeft = conf === null ? '' : conf >= 0.8 ? 'border-l-2 border-l-green-500' : conf >= 0.5 ? 'border-l-2 border-l-orange-500' : 'border-l-2 border-l-red-500';
              const bg = conf === null ? 'bg-blue-500/10' : conf >= 0.8 ? 'bg-green-500/10' : conf >= 0.5 ? 'bg-orange-500/10' : 'bg-red-500/10';
              const dotColor = conf === null ? 'bg-gray-500' : conf >= 0.8 ? 'bg-green-500' : conf >= 0.5 ? 'bg-orange-500' : 'bg-red-500';
              const confColor = conf === null ? 'text-gray-400' : conf >= 0.8 ? 'text-green-400' : conf >= 0.5 ? 'text-orange-400' : 'text-red-400';
              const confLabel = conf === null ? '' : conf >= 0.8 ? 'Sigur' : conf >= 0.5 ? 'Parțial' : 'Nesigur';
              return (
              <div
                key={detection.id}
                className={`flex items-center gap-3 ${bg} ${borderLeft} rounded-lg px-3 py-2`}
              >
                {detection.image_path && (
                  <img
                    src={`${API_URL}/uploads/${detection.image_path}`}
                    alt={detection.plate_text}
                    className="h-10 w-auto rounded border border-blue-500/20 object-contain"
                    loading="lazy"
                  />
                )}
                <span className="font-mono text-lg text-white font-bold flex-1">
                  {detection.plate_text}
                </span>
                <div className="text-right">
                  {conf !== null && (
                    <span className={`text-xs flex items-center gap-1 justify-end ${confColor}`}>
                      <span className={`w-2 h-2 rounded-full ${dotColor}`}></span>
                      {(conf * 100).toFixed(1)}% {confLabel}
                    </span>
                  )}
                  <span className="text-xs text-gray-500">
                    {new Date(detection.detected_at).toLocaleTimeString('ro-RO')}
                  </span>
                </div>
              </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
