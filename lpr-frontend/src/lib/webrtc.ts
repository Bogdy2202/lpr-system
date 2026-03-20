// src/lib/webrtc.ts
// WebRTC Client pentru conectarea la camere

export interface WebRTCConfig {
  onTrack: (stream: MediaStream) => void;
  onIceCandidate: (candidate: RTCIceCandidate) => void;
  onConnectionStateChange: (state: RTCPeerConnectionState) => void;
  onError: (error: string) => void;
}

export class WebRTCClient {
  private peerConnection: RTCPeerConnection | null = null;
  private config: WebRTCConfig;
  private cameraId: number;

  constructor(cameraId: number, config: WebRTCConfig) {
    this.cameraId = cameraId;
    this.config = config;
  }

  async init(): Promise<void> {
    const iceServers: RTCIceServer[] = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ];

    this.peerConnection = new RTCPeerConnection({ iceServers });

    // Când primim track-uri media (video/audio)
    this.peerConnection.ontrack = (event) => {
      console.log('Track primit:', event.track.kind);
      if (event.streams && event.streams[0]) {
        this.config.onTrack(event.streams[0]);
      }
    };

    // Când avem un ICE candidate
    this.peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        this.config.onIceCandidate(event.candidate);
      }
    };

    // Monitorizăm starea conexiunii
    this.peerConnection.onconnectionstatechange = () => {
      if (this.peerConnection) {
        console.log('WebRTC state:', this.peerConnection.connectionState);
        this.config.onConnectionStateChange(this.peerConnection.connectionState);
      }
    };

    this.peerConnection.oniceconnectionstatechange = () => {
      console.log('ICE state:', this.peerConnection?.iceConnectionState);
    };
  }

  // Procesează SDP Offer primit de la cameră
  async handleOffer(sdp: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit> {
    if (!this.peerConnection) {
      throw new Error('PeerConnection nu este inițializat');
    }

    try {
      await this.peerConnection.setRemoteDescription(new RTCSessionDescription(sdp));
      const answer = await this.peerConnection.createAnswer();
      await this.peerConnection.setLocalDescription(answer);
      return answer;
    } catch (err) {
      this.config.onError(`Eroare procesare SDP: ${err}`);
      throw err;
    }
  }

  // Adaugă un ICE candidate primit de la cameră
  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.peerConnection) {
      console.warn('PeerConnection nu este inițializat pentru ICE candidate');
      return;
    }

    try {
      await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.error('Eroare adăugare ICE candidate:', err);
    }
  }

  // Închide conexiunea
  close(): void {
    if (this.peerConnection) {
      this.peerConnection.close();
      this.peerConnection = null;
    }
  }

  getConnectionState(): RTCPeerConnectionState | null {
    return this.peerConnection?.connectionState || null;
  }
}
