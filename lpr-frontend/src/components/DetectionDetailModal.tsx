'use client';
import React from 'react';
import { API_URL } from '@/lib/api';
import type { PlateDetection } from '@/lib/api';

interface DetectionDetailModalProps {
  detection: PlateDetection & { camera_name?: string; camera_id?: number };
  onClose: () => void;
}

export default function DetectionDetailModal({ detection, onClose }: DetectionDetailModalProps) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-gray-900 border border-blue-500/30 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-blue-500/20">
          <div>
            <h2 className="text-2xl font-mono font-bold text-white tracking-wider">
              {detection.plate_text}
            </h2>
            <div className="flex gap-3 mt-1 text-sm text-gray-400">
              {detection.confidence && (
                <span>Încredere: <span className="text-blue-400">{(Number(detection.confidence) * 100).toFixed(1)}%</span></span>
              )}
              {'camera_name' in detection && detection.camera_name && (
                <span>Camera: <span className="text-blue-400">{detection.camera_name}</span></span>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-gray-500 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4">
          {/* Vehicle crop */}
          {detection.vehicle_image_path && (
            <div>
              <h3 className="text-sm font-medium text-gray-400 mb-2">Vehicul</h3>
              <div className="rounded-lg overflow-hidden border border-blue-500/20 bg-black">
                <img
                  src={`${API_URL}/uploads/${detection.vehicle_image_path}`}
                  alt="Vehicul"
                  className="w-full h-auto object-contain max-h-64"
                />
              </div>
            </div>
          )}

          {/* Plate crop */}
          {detection.image_path && (
            <div>
              <h3 className="text-sm font-medium text-gray-400 mb-2">Număr de înmatriculare</h3>
              <div className="rounded-lg overflow-hidden border border-green-500/20 bg-black flex justify-center">
                <img
                  src={`${API_URL}/uploads/${detection.image_path}`}
                  alt="Plăcuță"
                  className="h-auto object-contain max-h-32"
                />
              </div>
            </div>
          )}

          {/* No images */}
          {!detection.image_path && !detection.vehicle_image_path && (
            <p className="text-gray-500 text-center py-8">Nu există imagini pentru această detecție.</p>
          )}

          {/* Metadata */}
          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-blue-500/10">
            <div>
              <span className="text-xs text-gray-500">Data/Ora</span>
              <p className="text-sm text-white">
                {new Date(detection.detected_at).toLocaleString('ro-RO', {
                  day: '2-digit', month: '2-digit', year: 'numeric',
                  hour: '2-digit', minute: '2-digit', second: '2-digit'
                })}
              </p>
            </div>
            <div>
              <span className="text-xs text-gray-500">ID Detecție</span>
              <p className="text-sm text-white">#{detection.id}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
