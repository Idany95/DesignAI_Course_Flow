/**
 * Gaze & head-tracking module powered by MediaPipe Face Landmarker,
 * with 1-click center calibration and seamless mouse/keyboard fallback.
 */

const MEDIAPIPE_BUNDLE_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs';
const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const FACE_LANDMARKER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class GazeTracker {
  constructor({ videoEl, onStateChange, onModeChange }) {
    this.videoEl = videoEl;
    this.onStateChange = onStateChange;
    this.onModeChange = onModeChange;

    this.mode = 'idle'; // 'camera' | 'mouse' | 'loading' | 'idle'
    this.faceLandmarker = null;
    this.mediaStream = null;
    this.rafId = null;
    this.lastVideoTime = -1;

    // Gaze & focus state
    this.focusLevel = 1.0; // Smoothed 0..1
    this.focusTarget = 1.0;
    this.isFocused = true;
    this.gazeOffset = { x: 0, y: 0 }; // Normalized -1..1 relative to center
    this.faceDetected = false;
    this.isBlinking = false;

    // Calibration baseline (head + eye neutral looking at screen center)
    this.calibration = { yaw: 0, pitch: 0, eyeX: 0, eyeY: 0 };
    this.latestRaw = { yaw: 0, pitch: 0, eyeX: 0, eyeY: 0 };
    this.hasAutoCalibrated = false;
    this.firstFaceTime = 0;

    // Timers for blink & absence hysteresis
    this.blinkStartTime = 0;
    this.noFaceSince = 0;

    // Mouse / keyboard fallback state
    this.pointerNorm = { x: 0, y: 0 };
    this.spaceHeld = false;
    this.boundMouseMove = (e) => {
      if (this.mode !== 'mouse') return;
      this.pointerNorm.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.pointerNorm.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    this.boundKeyDown = (e) => {
      if (e.code === 'Space' && !e.repeat) {
        this.spaceHeld = true;
      }
    };
    this.boundKeyUp = (e) => {
      if (e.code === 'Space') {
        this.spaceHeld = false;
      }
    };
  }

  async startCameraMode() {
    this.stop();
    this.setMode('loading');

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Webcam API not available');
      }

      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 }
        },
        audio: false
      });

      this.videoEl.srcObject = this.mediaStream;
      await this.videoEl.play();

      if (!this.faceLandmarker) {
        const vision = await import(MEDIAPIPE_BUNDLE_URL);
        const { FilesetResolver, FaceLandmarker } = vision;
        const filesetResolver = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);

        try {
          this.faceLandmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
            baseOptions: {
              modelAssetPath: FACE_LANDMARKER_MODEL,
              delegate: 'GPU'
            },
            outputFaceBlendshapes: true,
            runningMode: 'VIDEO',
            numFaces: 1
          });
        } catch {
          // Fallback to CPU delegate if WebGL delegate fails
          this.faceLandmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
            baseOptions: {
              modelAssetPath: FACE_LANDMARKER_MODEL,
              delegate: 'CPU'
            },
            outputFaceBlendshapes: true,
            runningMode: 'VIDEO',
            numFaces: 1
          });
        }
      }

      this.hasAutoCalibrated = false;
      this.firstFaceTime = 0;
      this.setMode('camera');
      this.startLoop();
      return true;
    } catch (err) {
      console.warn('Camera/MediaPipe unavailable, switching to Mouse fallback:', err);
      this.startMouseMode();
      return false;
    }
  }

  startMouseMode() {
    this.stopCameraOnly();
    this.setMode('mouse');
    this.faceDetected = true;
    window.addEventListener('mousemove', this.boundMouseMove, { passive: true });
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    this.startLoop();
  }

  async toggleMode() {
    if (this.mode === 'camera') {
      this.startMouseMode();
      return 'mouse';
    }
    await this.startCameraMode();
    return this.mode;
  }

  calibrate() {
    if (this.mode === 'camera' && this.faceDetected) {
      this.calibration = { ...this.latestRaw };
      this.hasAutoCalibrated = true;
      return true;
    }
    if (this.mode === 'mouse') {
      this.pointerNorm = { x: 0, y: 0 };
      return true;
    }
    return false;
  }

  stopCameraOnly() {
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('mousemove', this.boundMouseMove);
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    this.stopCameraOnly();
  }

  setMode(mode) {
    this.mode = mode;
    if (this.onModeChange) {
      this.onModeChange(mode);
    }
  }

  startLoop() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    const tick = () => {
      const now = performance.now();
      if (this.mode === 'camera') {
        this.processCameraFrame(now);
      } else if (this.mode === 'mouse') {
        this.processMouseFrame();
      }

      // Asymmetric smoothing: lose focus quickly when looking away, recover cleanly
      const rate = this.focusTarget < this.focusLevel ? 0.19 : 0.12;
      this.focusLevel += (this.focusTarget - this.focusLevel) * rate;
      if (Math.abs(this.focusTarget - this.focusLevel) < 0.004) {
        this.focusLevel = this.focusTarget;
      }

      // Hysteresis threshold for discrete locked/distracted state
      if (this.isFocused && this.focusLevel < 0.56) {
        this.isFocused = false;
      } else if (!this.isFocused && this.focusLevel > 0.68) {
        this.isFocused = true;
      }

      if (this.onStateChange) {
        this.onStateChange({
          mode: this.mode,
          focusLevel: this.focusLevel,
          isFocused: this.isFocused,
          gazeOffset: this.gazeOffset,
          faceDetected: this.faceDetected,
          isBlinking: this.isBlinking
        });
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  processMouseFrame() {
    if (this.spaceHeld) {
      this.focusTarget = 0.0;
      this.isBlinking = true;
      this.gazeOffset = { x: 0.9, y: 0.7 };
      return;
    }
    this.isBlinking = false;
    this.gazeOffset = {
      x: clamp(this.pointerNorm.x, -1, 1),
      y: clamp(this.pointerNorm.y, -1, 1)
    };
    const dist = Math.hypot(this.gazeOffset.x, this.gazeOffset.y);
    if (dist <= 0.38) {
      this.focusTarget = 1.0;
    } else if (dist >= 0.72) {
      this.focusTarget = 0.0;
    } else {
      this.focusTarget = 1.0 - (dist - 0.38) / (0.72 - 0.38);
    }
  }

  processCameraFrame(now) {
    if (!this.faceLandmarker || !this.videoEl || this.videoEl.readyState < 2) {
      return;
    }

    if (this.videoEl.currentTime === this.lastVideoTime) {
      return;
    }
    this.lastVideoTime = this.videoEl.currentTime;

    let result;
    try {
      result = this.faceLandmarker.detectForVideo(this.videoEl, now);
    } catch {
      return;
    }

    const landmarks = result?.faceLandmarks?.[0];
    const blendshapes = result?.faceBlendshapes?.[0]?.categories;

    if (!landmarks) {
      if (!this.noFaceSince) this.noFaceSince = now;
      if (now - this.noFaceSince > 380) {
        this.faceDetected = false;
        this.isBlinking = false;
        this.focusTarget = 0.0;
        this.gazeOffset = { x: 0, y: -0.9 };
      }
      return;
    }

    this.noFaceSince = 0;
    this.faceDetected = true;

    // 1. Head orientation estimate (mirrored webcam: flip X for screen alignment)
    const nose = landmarks[1];
    const leftEdge = landmarks[234];
    const rightEdge = landmarks[454];
    const forehead = landmarks[10];
    const chin = landmarks[152];

    const faceWidth = Math.max(0.05, Math.abs(rightEdge.x - leftEdge.x));
    const faceHeight = Math.max(0.05, Math.abs(chin.y - forehead.y));
    const yaw = -((nose.x - (leftEdge.x + rightEdge.x) * 0.5) / faceWidth);
    const pitch = (nose.y - (forehead.y + chin.y) * 0.5) / faceHeight;

    // 2. Eye look & blink from blendshapes (plus iris landmark fallback)
    const bs = {};
    if (blendshapes) {
      for (const item of blendshapes) {
        bs[item.categoryName] = item.score;
      }
    }

    const blinkAvg = ((bs.eyeBlinkLeft ?? 0) + (bs.eyeBlinkRight ?? 0)) * 0.5;
    if (blinkAvg > 0.54) {
      if (!this.blinkStartTime) this.blinkStartTime = now;
    } else {
      this.blinkStartTime = 0;
    }
    // "Don't blink": sustained eye closure (>180ms) breaks focus
    this.isBlinking = this.blinkStartTime > 0 && now - this.blinkStartTime > 180;

    let eyeX = 0;
    let eyeY = 0;
    if (blendshapes && blendshapes.length) {
      const lookLeft = ((bs.eyeLookOutLeft ?? 0) + (bs.eyeLookInRight ?? 0)) * 0.5;
      const lookRight = ((bs.eyeLookInLeft ?? 0) + (bs.eyeLookOutRight ?? 0)) * 0.5;
      const lookUp = ((bs.eyeLookUpLeft ?? 0) + (bs.eyeLookUpRight ?? 0)) * 0.5;
      const lookDown = ((bs.eyeLookDownLeft ?? 0) + (bs.eyeLookDownRight ?? 0)) * 0.5;
      eyeX = lookLeft - lookRight; // Mirrored camera space -> screen X
      eyeY = lookDown - lookUp;
    } else if (landmarks.length > 473) {
      // Fallback using iris landmarks 468 & 473
      const lIris = landmarks[468];
      const lOuter = landmarks[33];
      const lInner = landmarks[133];
      const lRatio = (lIris.x - lInner.x) / Math.max(0.01, lOuter.x - lInner.x);
      eyeX = (lRatio - 0.5) * 2;
    }

    this.latestRaw = { yaw, pitch, eyeX, eyeY };

    // Auto-calibrate silently 1.2s after first face lock so projector angle adapts naturally
    if (!this.hasAutoCalibrated) {
      if (!this.firstFaceTime) this.firstFaceTime = now;
      if (now - this.firstFaceTime > 1200) {
        this.calibration = { ...this.latestRaw };
        this.hasAutoCalibrated = true;
      }
    }

    if (this.isBlinking) {
      this.focusTarget = 0.0;
      return;
    }

    const dYaw = (yaw - this.calibration.yaw) * 2.4;
    const dPitch = (pitch - this.calibration.pitch) * 2.8;
    const dEyeX = (eyeX - this.calibration.eyeX) * 1.65;
    const dEyeY = (eyeY - this.calibration.eyeY) * 1.75;

    const combinedX = clamp(dYaw * 0.65 + dEyeX * 0.55, -1.2, 1.2);
    const combinedY = clamp(dPitch * 0.65 + dEyeY * 0.55, -1.2, 1.2);
    this.gazeOffset = { x: combinedX, y: combinedY };

    // Threshold tuned so natural minor head movement stays focused,
    // while looking away to the corner/side/off-screen triggers distortion immediately.
    const deviation = Math.hypot(combinedX / 0.34, combinedY / 0.32);

    if (deviation <= 0.72) {
      this.focusTarget = 1.0;
    } else if (deviation >= 1.18) {
      this.focusTarget = 0.0;
    } else {
      this.focusTarget = clamp(1.0 - (deviation - 0.72) / (1.18 - 0.72), 0, 1);
    }
  }
}
