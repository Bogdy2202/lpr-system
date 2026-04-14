"""
routes/rtsp_bridge.py — RTSP to WebRTC bridge via signaling server.

Connects to signaling as a "camera", reads RTSP frames with OpenCV,
and streams them to browser clients via WebRTC (aiortc).
"""
import asyncio
import json
import logging
import threading
import time
from typing import Optional

import cv2
import numpy as np
from fastapi import APIRouter, HTTPException, Query
import websockets
from aiortc import RTCPeerConnection, RTCSessionDescription, VideoStreamTrack
from aiortc.contrib.media import MediaRelay
from av import VideoFrame

from ..core.config import SIGNALING_URL

logger = logging.getLogger("lpr-ai")
router = APIRouter()

# Active bridges: camera_id -> bridge info
active_bridges: dict[int, dict] = {}


class RTSPVideoTrack(VideoStreamTrack):
    """A video track that reads frames from an RTSP stream via OpenCV."""
    kind = "video"

    def __init__(self, rtsp_url: str, fps: int = 15):
        super().__init__()
        self.rtsp_url = rtsp_url
        self.fps = fps
        self._cap: Optional[cv2.VideoCapture] = None
        self._frame_lock = threading.Lock()
        self._current_frame: Optional[np.ndarray] = None
        self._running = False
        self._reader_thread: Optional[threading.Thread] = None
        self._frame_count = 0

    def start_capture(self):
        """Start the background RTSP reader thread."""
        if self._running:
            return
        self._running = True
        self._reader_thread = threading.Thread(target=self._read_loop, daemon=True)
        self._reader_thread.start()

    def _read_loop(self):
        """Background thread that continuously reads RTSP frames."""
        self._cap = cv2.VideoCapture(self.rtsp_url)
        if not self._cap.isOpened():
            logger.error(f"Cannot open RTSP: {self.rtsp_url}")
            self._running = False
            return

        logger.info(f"RTSP capture started: {self.rtsp_url}")
        interval = 1.0 / self.fps

        while self._running:
            ret, frame = self._cap.read()
            if not ret:
                logger.warning("RTSP frame read failed, retrying...")
                time.sleep(1.0)
                self._cap.release()
                self._cap = cv2.VideoCapture(self.rtsp_url)
                continue

            # Resize for bandwidth (720p)
            h, w = frame.shape[:2]
            if w > 1280:
                scale = 1280 / w
                frame = cv2.resize(frame, (1280, int(h * scale)))

            with self._frame_lock:
                self._current_frame = frame
                self._frame_count += 1

            time.sleep(interval)

        if self._cap:
            self._cap.release()
        logger.info("RTSP capture stopped")

    async def recv(self):
        """Called by aiortc to get the next video frame."""
        pts, time_base = await self.next_timestamp()

        # Wait for first frame
        while self._current_frame is None and self._running:
            await asyncio.sleep(0.05)

        with self._frame_lock:
            if self._current_frame is not None:
                frame = self._current_frame.copy()
            else:
                # Black frame fallback
                frame = np.zeros((720, 1280, 3), dtype=np.uint8)

        # Convert BGR (OpenCV) -> RGB (av)
        frame_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        video_frame = VideoFrame.from_ndarray(frame_rgb, format="rgb24")
        video_frame.pts = pts
        video_frame.time_base = time_base
        return video_frame

    def stop(self):
        """Stop the RTSP reader."""
        self._running = False
        if self._reader_thread:
            self._reader_thread.join(timeout=5)


async def _create_and_send_offer(ws, camera_id: int, video_track, bridge_info: dict) -> RTCPeerConnection:
    """Create a new RTCPeerConnection, add track, create offer, send to signaling."""
    pc = RTCPeerConnection()
    pc.addTrack(video_track)

    ice_gathering_done = asyncio.Event()

    @pc.on("icegatheringstatechange")
    async def on_ice_gathering():
        if pc.iceGatheringState == "complete":
            ice_gathering_done.set()

    offer = await pc.createOffer()
    await pc.setLocalDescription(offer)

    # Wait for ICE gathering
    await asyncio.wait_for(ice_gathering_done.wait(), timeout=10)

    msg = {
        "action": "sdp_offer",
        "camera_id": camera_id,
        "sdp": {
            "type": pc.localDescription.type,
            "sdp": pc.localDescription.sdp
        }
    }
    await ws.send(json.dumps(msg))
    logger.info(f"[bridge-{camera_id}] SDP offer sent to signaling")
    bridge_info["status"] = "offer_sent"
    bridge_info["pc"] = pc
    return pc


async def _run_bridge(camera_id: int, rtsp_url: str, signaling_ws_url: str):
    """
    Main bridge loop:
    1. Connect to signaling as camera
    2. Start RTSP capture
    3. Send SDP offer (and re-send on request_offer)
    4. Handle SDP answer / ICE candidates
    """
    bridge_info = active_bridges[camera_id]
    pc: Optional[RTCPeerConnection] = None
    video_track: Optional[RTSPVideoTrack] = None

    try:
        logger.info(f"[bridge-{camera_id}] Connecting to signaling: {signaling_ws_url}")
        async with websockets.connect(signaling_ws_url) as ws:
            bridge_info["status"] = "connected_to_signaling"
            bridge_info["ws"] = ws

            # Start RTSP capture
            video_track = RTSPVideoTrack(rtsp_url, fps=15)
            video_track.start_capture()
            bridge_info["video_track"] = video_track

            # Wait for first frame
            logger.info(f"[bridge-{camera_id}] Waiting for RTSP frames...")
            for _ in range(50):
                if video_track._current_frame is not None:
                    break
                await asyncio.sleep(0.1)

            if video_track._current_frame is None:
                raise RuntimeError(f"Cannot read RTSP stream: {rtsp_url}")

            logger.info(f"[bridge-{camera_id}] RTSP stream active, registering with signaling...")
            
            # Register as camera with signaling so it knows our WebSocket
            register_msg = {
                "action": "register_camera",
                "camera_id": camera_id
            }
            await ws.send(json.dumps(register_msg))
            bridge_info["status"] = "waiting_for_watchers"

            # Listen for messages from signaling
            async for raw in ws:
                try:
                    data = json.loads(raw)
                except json.JSONDecodeError:
                    continue

                action = data.get("action")

                if action == "request_offer":
                    # New watcher joined
                    if pc and pc.localDescription:
                        # PC exists — just resend existing offer
                        logger.info(f"[bridge-{camera_id}] Resending existing offer to new watcher")
                        msg = {
                            "action": "sdp_offer",
                            "camera_id": camera_id,
                            "sdp": {
                                "type": pc.localDescription.type,
                                "sdp": pc.localDescription.sdp
                            }
                        }
                        await ws.send(json.dumps(msg))
                    else:
                        # First watcher — create PC and offer
                        logger.info(f"[bridge-{camera_id}] First watcher, creating offer...")
                        pc = await _create_and_send_offer(ws, camera_id, video_track, bridge_info)

                elif action == "sdp_answer":
                    sdp = data.get("sdp", {})
                    answer = RTCSessionDescription(
                        sdp=sdp.get("sdp", sdp) if isinstance(sdp, dict) else sdp,
                        type=sdp.get("type", "answer") if isinstance(sdp, dict) else "answer"
                    )
                    await pc.setRemoteDescription(answer)
                    logger.info(f"[bridge-{camera_id}] SDP answer received, WebRTC connected!")
                    bridge_info["status"] = "streaming"

                elif action == "ice_candidate":
                    candidate = data.get("candidate")
                    if candidate:
                        logger.debug(f"[bridge-{camera_id}] ICE candidate received")

                elif action == "error":
                    logger.error(f"[bridge-{camera_id}] Signaling error: {data.get('error')}")

    except websockets.ConnectionClosed:
        logger.warning(f"[bridge-{camera_id}] Signaling WebSocket closed")
    except asyncio.CancelledError:
        logger.info(f"[bridge-{camera_id}] Bridge cancelled")
    except Exception as e:
        logger.error(f"[bridge-{camera_id}] Bridge error: {e}", exc_info=True)
        bridge_info["status"] = "error"
        bridge_info["error"] = str(e)
    finally:
        if video_track:
            video_track.stop()
        if pc:
            await pc.close()
        bridge_info["status"] = "stopped"
        logger.info(f"[bridge-{camera_id}] Bridge stopped")


def _get_signaling_ws_url() -> str:
    """Convert SIGNALING_URL (http) to WebSocket URL."""
    url = SIGNALING_URL.replace("http://", "ws://").replace("https://", "wss://")
    return url


# ─── Endpoints ────────────────────────────────────────────────

@router.post("/bridge/start")
async def start_bridge(
    camera_id: int = Query(..., description="ID-ul camerei din DB"),
    rtsp_url: str = Query(..., description="RTSP URL al camerei"),
):
    """Start RTSP-to-WebRTC bridge for a camera."""
    if camera_id in active_bridges and active_bridges[camera_id]["status"] in ("connecting", "connected_to_signaling", "offer_sent", "streaming"):
        return {
            "message": "Bridge deja activ",
            "camera_id": camera_id,
            "status": active_bridges[camera_id]["status"]
        }

    allowed = ('rtsp://', 'http://', 'https://')
    if not rtsp_url.startswith(allowed):
        raise HTTPException(status_code=400, detail="URL trebuie să fie rtsp://, http:// sau https://")

    signaling_ws = _get_signaling_ws_url()

    bridge_info = {
        "camera_id": camera_id,
        "rtsp_url": rtsp_url,
        "status": "connecting",
        "error": None,
        "task": None,
    }
    active_bridges[camera_id] = bridge_info

    # Start bridge in background
    loop = asyncio.get_event_loop()
    task = loop.create_task(_run_bridge(camera_id, rtsp_url, signaling_ws))
    bridge_info["task"] = task

    # Wait briefly for initial connection
    await asyncio.sleep(2)

    return {
        "camera_id": camera_id,
        "status": bridge_info["status"],
        "rtsp_url": rtsp_url,
        "signaling": signaling_ws,
    }


@router.post("/bridge/stop")
async def stop_bridge(camera_id: int = Query(..., description="ID-ul camerei")):
    """Stop RTSP-to-WebRTC bridge for a camera."""
    if camera_id not in active_bridges:
        raise HTTPException(status_code=404, detail="Bridge nu există pentru această cameră")

    bridge = active_bridges[camera_id]
    task = bridge.get("task")
    if task and not task.done():
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

    bridge["status"] = "stopped"
    return {"camera_id": camera_id, "status": "stopped"}


@router.get("/bridge/status")
async def bridge_status(camera_id: Optional[int] = Query(None)):
    """Get status of bridge(s)."""
    if camera_id is not None:
        if camera_id not in active_bridges:
            raise HTTPException(status_code=404, detail="Bridge nu există")
        b = active_bridges[camera_id]
        return {
            "camera_id": camera_id,
            "status": b["status"],
            "rtsp_url": b.get("rtsp_url"),
            "error": b.get("error"),
        }

    # All bridges
    return {
        "bridges": [
            {
                "camera_id": cid,
                "status": b["status"],
                "rtsp_url": b.get("rtsp_url"),
                "error": b.get("error"),
            }
            for cid, b in active_bridges.items()
        ]
    }
