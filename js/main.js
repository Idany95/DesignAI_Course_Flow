import { WikimediaStream } from './stream.js';
import { GazeTracker } from './gaze.js';
import { LivingCoreRenderer } from './core-visuals.js';
import { SpatialSoundEngine } from './audio.js';

const el = {
  canvas: document.getElementById('core-canvas'),
  canvasStage: document.getElementById('canvas-stage'),
  bubblesLayer: document.getElementById('bubbles-layer'),
  distractionBanner: document.getElementById('distraction-banner'),

  volatilityValue: document.getElementById('volatility-value'),
  volatilityBar: document.getElementById('volatility-bar'),
  volatilitySub: document.getElementById('volatility-sub'),

  gazeLockValue: document.getElementById('gaze-lock-value'),
  gazeStatusPill: document.getElementById('gaze-status-pill'),
  gazeSub: document.getElementById('gaze-sub'),

  missedCard: document.getElementById('missed-card'),
  missedValue: document.getElementById('missed-value'),

  streamBadge: document.getElementById('stream-badge'),
  trackerBadge: document.getElementById('tracker-badge'),

  btnCalibrate: document.getElementById('btn-calibrate'),
  btnTracker: document.getElementById('btn-tracker'),
  btnStream: document.getElementById('btn-stream'),
  btnAudio: document.getElementById('btn-audio'),
  btnPip: document.getElementById('btn-pip'),
  btnFullscreen: document.getElementById('btn-fullscreen'),
  btnInfo: document.getElementById('btn-info'),

  camPip: document.getElementById('cam-pip'),
  video: document.getElementById('gaze-video'),

  startOverlay: document.getElementById('start-overlay'),
  startCameraBtn: document.getElementById('start-camera-btn'),
  startMouseBtn: document.getElementById('start-mouse-btn'),

  infoOverlay: document.getElementById('info-overlay'),
  infoCloseBtn: document.getElementById('info-close-btn'),
  infoResetBtn: document.getElementById('info-reset-btn')
};

const renderer = new LivingCoreRenderer({
  canvas: el.canvas,
  canvasStage: el.canvasStage,
  bubblesLayer: el.bubblesLayer
});

const sound = new SpatialSoundEngine();

// Session state
let running = false;
let gazeFocused = true;
let gazeFocusLevel = 1.0;
let totalTrackedMs = 0;
let totalFocusedMs = 0;
let missedEditsCount = 0;
let missedInCurrentStreak = 0;
let lastFrameTime = performance.now();
let missedFlashTimer = null;

function resetSessionMetrics() {
  totalTrackedMs = 0;
  totalFocusedMs = 0;
  missedEditsCount = 0;
  missedInCurrentStreak = 0;
  el.missedValue.textContent = '0';
  el.gazeLockValue.textContent = '100.0%';
}

function flashMissedCard() {
  el.missedCard.classList.add('is-flash');
  if (missedFlashTimer) clearTimeout(missedFlashTimer);
  missedFlashTimer = setTimeout(() => {
    el.missedCard.classList.remove('is-flash');
  }, 240);
}

const stream = new WikimediaStream({
  onEdit: (edit) => {
    renderer.onEdit(edit);
    sound.playEditPing(edit);

    if (running && !gazeFocused) {
      missedEditsCount += 1;
      missedInCurrentStreak += 1;
      el.missedValue.textContent = missedEditsCount.toLocaleString('en-US');
      renderer.triggerMissedPulse();
      flashMissedCard();
    }
  },
  onStatusChange: ({ mode }) => {
    el.streamBadge.classList.remove('badge--live', 'badge--backup');
    if (mode === 'live') {
      el.streamBadge.textContent = 'LIVE WIKIMEDIA';
      el.streamBadge.classList.add('badge--live');
      el.btnStream.classList.remove('is-active');
    } else if (mode === 'backup') {
      el.streamBadge.textContent = 'BACKUP JSON';
      el.streamBadge.classList.add('badge--backup');
      el.btnStream.classList.add('is-active');
    } else {
      el.streamBadge.textContent = 'CONNECTING...';
    }
  },
  onMetrics: ({ editsPerMin, deletedBytesPerMin, volatility }) => {
    renderer.setVolatility(volatility);
    el.volatilityValue.textContent = String(volatility).padStart(2, '0');
    el.volatilityBar.style.width = `${Math.max(4, volatility)}%`;
    const delKB = (deletedBytesPerMin / 1024).toFixed(1);
    el.volatilitySub.textContent = `${editsPerMin} edits/min · ${delKB} KB del`;
  }
});

const gaze = new GazeTracker({
  videoEl: el.video,
  onModeChange: (mode) => {
    if (mode === 'camera') {
      el.trackerBadge.textContent = 'TRACKER: CAMERA GAZE';
      el.btnTracker.classList.add('is-active');
    } else if (mode === 'mouse') {
      el.trackerBadge.textContent = 'TRACKER: MOUSE FALLBACK';
      el.btnTracker.classList.remove('is-active');
    } else if (mode === 'loading') {
      el.trackerBadge.textContent = 'TRACKER: LOADING MODEL...';
    }
  },
  onStateChange: (state) => {
    const wasFocused = gazeFocused;
    gazeFocused = state.isFocused;
    gazeFocusLevel = state.focusLevel;

    if (!wasFocused && gazeFocused) {
      // Returned eyes to center: clear streak static
      missedInCurrentStreak = 0;
    }

    renderer.setGazeState(state);
    sound.updateGaze(state.focusLevel, missedInCurrentStreak);

    // Update corner HUD Gaze Lock indicator
    if (state.isFocused) {
      el.gazeStatusPill.textContent = 'LOCKED';
      el.gazeStatusPill.classList.remove('status-pill--danger');
      el.gazeSub.textContent = 'GAZE LOCK // אל תמצמץ';
      el.distractionBanner.classList.remove('is-visible');
    } else {
      el.gazeStatusPill.textContent = state.isBlinking ? 'BLINKING' : !state.faceDetected ? 'NO VIEWER' : 'UNFOCUSED';
      el.gazeStatusPill.classList.add('status-pill--danger');
      el.gazeSub.textContent = 'DISTORTION // המבט מוסט';
      el.distractionBanner.classList.add('is-visible');
    }
  }
});

// Main 60fps render & Gaze Lock % accumulation loop
function animate(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
  lastFrameTime = now;

  if (running) {
    totalTrackedMs += dt * 1000;
    if (gazeFocused) {
      totalFocusedMs += dt * 1000;
    }
    const pct = totalTrackedMs > 0 ? (totalFocusedMs / totalTrackedMs) * 100 : 100;
    el.gazeLockValue.textContent = `${pct.toFixed(1)}%`;
  }

  renderer.update(dt);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

// Start Stream immediately in background so the Living Core breathes behind the curtain
stream.start();

async function enterInstallation(useCamera) {
  el.startOverlay.classList.add('is-hidden');
  running = true;
  resetSessionMetrics();
  await sound.init();

  if (useCamera) {
    await gaze.startCameraMode();
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  } else {
    gaze.startMouseMode();
  }
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

function toggleInfoModal() {
  el.infoOverlay.classList.toggle('is-hidden');
}

function handleCalibrate() {
  const ok = gaze.calibrate();
  if (ok) {
    el.btnCalibrate.textContent = 'Calibrated ✓';
    setTimeout(() => {
      el.btnCalibrate.textContent = 'Calibrate [C]';
    }, 1200);
  }
}

function handleToggleAudio() {
  const muted = sound.toggleMute();
  el.btnAudio.textContent = muted ? 'Muted [S]' : 'Sound [S]';
  el.btnAudio.classList.toggle('is-active', !muted);
}

// Button bindings
el.startCameraBtn.addEventListener('click', () => enterInstallation(true));
el.startMouseBtn.addEventListener('click', () => enterInstallation(false));

el.btnCalibrate.addEventListener('click', handleCalibrate);
el.btnTracker.addEventListener('click', () => gaze.toggleMode());
el.btnStream.addEventListener('click', () => stream.toggleMode());
el.btnAudio.addEventListener('click', handleToggleAudio);
el.btnPip.addEventListener('click', () => {
  el.camPip.classList.toggle('is-visible');
  el.btnPip.classList.toggle('is-active');
});
el.btnFullscreen.addEventListener('click', toggleFullscreen);
el.btnInfo.addEventListener('click', toggleInfoModal);
el.infoCloseBtn.addEventListener('click', toggleInfoModal);
el.infoResetBtn.addEventListener('click', resetSessionMetrics);

// Keyboard shortcuts for exhibition & projector operation
window.addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;

  switch (e.key.toLowerCase()) {
    case 'c':
      handleCalibrate();
      break;
    case 'f':
      toggleFullscreen();
      break;
    case 's':
      handleToggleAudio();
      break;
    case 'b':
      stream.toggleMode();
      break;
    case 'm':
      gaze.toggleMode();
      break;
    case 'v':
      el.camPip.classList.toggle('is-visible');
      el.btnPip.classList.toggle('is-active');
      break;
    case 'i':
      toggleInfoModal();
      break;
    case 'r':
      resetSessionMetrics();
      break;
    case 'escape':
      if (!el.infoOverlay.classList.contains('is-hidden')) {
        el.infoOverlay.classList.add('is-hidden');
      }
      break;
    default:
      break;
  }
});
