import { WikimediaStream } from './stream.js';
import { GazeTracker } from './gaze.js';
import { LivingCoreRenderer } from './core-visuals.js';
import { SpatialSoundEngine } from './audio.js';

const MAX_DISTRACTION_SECONDS = 30.0;
const MAX_STORED_MISSED_LOG = 350;

const el = {
  canvas: document.getElementById('core-canvas'),
  canvasStage: document.getElementById('canvas-stage'),
  spotlightLayer: document.getElementById('spotlight-layer'),
  distractionBanner: document.getElementById('distraction-banner'),

  volatilityValue: document.getElementById('volatility-value'),
  volatilityBar: document.getElementById('volatility-bar'),
  volatilitySub: document.getElementById('volatility-sub'),

  gazeCard: document.getElementById('gaze-card'),
  countdownValue: document.getElementById('countdown-value'),
  countdownBar: document.getElementById('countdown-bar'),
  gazeLockInline: document.getElementById('gaze-lock-inline'),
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

  disqualifiedOverlay: document.getElementById('disqualified-overlay'),
  disqualifiedStats: document.getElementById('disqualified-stats'),
  missedListCount: document.getElementById('missed-list-count'),
  missedList: document.getElementById('missed-list'),
  retryBtn: document.getElementById('retry-btn'),

  infoOverlay: document.getElementById('info-overlay'),
  infoCloseBtn: document.getElementById('info-close-btn'),
  infoResetBtn: document.getElementById('info-reset-btn')
};

const renderer = new LivingCoreRenderer({
  canvas: el.canvas,
  canvasStage: el.canvasStage,
  spotlightContainer: el.spotlightLayer
});

const sound = new SpatialSoundEngine();

// Session state
let running = false;
let disqualified = false;
let gazeFocused = true;
let totalTrackedMs = 0;
let totalFocusedMs = 0;
let distractionRemaining = MAX_DISTRACTION_SECONDS;

let missedEditsCount = 0;
let missedInCurrentStreak = 0;
let missedAddedBytes = 0;
let missedDeletedBytes = 0;
let missedHebrewCount = 0;
let missedAnonCount = 0;
let missedEditsLog = [];

let lastFrameTime = performance.now();
let missedFlashTimer = null;

function updateCountdownUI() {
  const pct = Math.max(0, Math.min(100, (distractionRemaining / MAX_DISTRACTION_SECONDS) * 100));
  el.countdownValue.textContent = `${distractionRemaining.toFixed(1)}s`;
  el.countdownBar.style.width = `${pct.toFixed(1)}%`;
  el.gazeCard.classList.toggle('is-critical', distractionRemaining <= 8.0 && !disqualified);
}

function resetSessionMetrics() {
  disqualified = false;
  totalTrackedMs = 0;
  totalFocusedMs = 0;
  distractionRemaining = MAX_DISTRACTION_SECONDS;
  missedEditsCount = 0;
  missedInCurrentStreak = 0;
  missedAddedBytes = 0;
  missedDeletedBytes = 0;
  missedHebrewCount = 0;
  missedAnonCount = 0;
  missedEditsLog = [];

  el.missedValue.textContent = '0';
  el.gazeLockInline.textContent = '100.0% LOCK';
  updateCountdownUI();
  el.disqualifiedOverlay.classList.add('is-hidden');
  renderer.setDisqualified(false);
  renderer.clearSpotlight();
}

function flashMissedCard() {
  el.missedCard.classList.add('is-flash');
  if (missedFlashTimer) clearTimeout(missedFlashTimer);
  missedFlashTimer = setTimeout(() => {
    el.missedCard.classList.remove('is-flash');
  }, 240);
}

function recordMissedEdit(edit) {
  missedEditsCount += 1;
  missedInCurrentStreak += 1;
  if (edit.delta >= 0) missedAddedBytes += edit.delta;
  else missedDeletedBytes += Math.abs(edit.delta);
  if (edit.isHebrew) missedHebrewCount += 1;
  if (edit.isAnon) missedAnonCount += 1;

  // Store rich detailed entries up to cap, keeping Hebrew/topical edits prioritized
  if (missedEditsLog.length < MAX_STORED_MISSED_LOG) {
    missedEditsLog.push(edit);
  } else if (edit.priority === 'high') {
    const replaceIdx = missedEditsLog.findIndex((item) => item.priority !== 'high');
    if (replaceIdx >= 0) {
      missedEditsLog.splice(replaceIdx, 1);
      missedEditsLog.push(edit);
    }
  }
}

function renderDisqualificationBreakdown() {
  const gazePct = totalTrackedMs > 0 ? ((totalFocusedMs / totalTrackedMs) * 100).toFixed(1) : '0.0';
  const totalBytesKB = ((missedAddedBytes + missedDeletedBytes) / 1024).toFixed(1);

  el.disqualifiedStats.innerHTML = '';
  const stats = [
    { num: missedEditsCount.toLocaleString('en-US'), label: 'עריכות שפיספסת' },
    { num: `${totalBytesKB} KB`, label: 'בתים שהשתנו ברקע' },
    { num: missedHebrewCount.toLocaleString('en-US'), label: 'עריכות בוויקי העברית' },
    { num: `${gazePct}%`, label: 'אחוז מיקוד כולל' }
  ];

  for (const s of stats) {
    const card = document.createElement('div');
    card.className = 'disq-stat';
    const numEl = document.createElement('div');
    numEl.className = 'disq-stat__num';
    numEl.textContent = s.num;
    const lblEl = document.createElement('div');
    lblEl.className = 'disq-stat__label';
    lblEl.textContent = s.label;
    card.append(numEl, lblEl);
    el.disqualifiedStats.appendChild(card);
  }

  // Sort most impactful (Hebrew & non-bot first, newest first) for clear inspection
  const sorted = [...missedEditsLog].sort((a, b) => {
    if (a.isHebrew !== b.isHebrew) return a.isHebrew ? -1 : 1;
    if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1;
    return b.timestamp - a.timestamp;
  });

  el.missedListCount.textContent =
    missedEditsCount > sorted.length
      ? `מציג ${sorted.length} מתוך ${missedEditsCount.toLocaleString('en-US')}`
      : `${sorted.length} עריכות`;

  el.missedList.innerHTML = '';
  if (!sorted.length) {
    const empty = document.createElement('div');
    empty.className = 'missed-item';
    empty.textContent = 'לא נקלטו עריכות במהלך הסחת הדעת.';
    el.missedList.appendChild(empty);
    return;
  }

  for (const item of sorted) {
    const row = document.createElement('div');
    row.className = [
      'missed-item',
      `missed-item--${item.direction}`,
      item.isHebrew ? 'missed-item--hebrew' : ''
    ]
      .filter(Boolean)
      .join(' ');

    const top = document.createElement('div');
    top.className = 'missed-item__top';

    const leftMeta = document.createElement('span');
    leftMeta.textContent = `${item.langTag}.WIKI · ${new Date(item.timestamp).toLocaleTimeString('he-IL', {
      hour12: false
    })}${item.isAnon ? ' · ANON IP' : ''}`;

    const deltaSpan = document.createElement('span');
    const sign = item.delta >= 0 ? '+' : '-';
    deltaSpan.textContent = `${sign}${Math.abs(item.delta).toLocaleString('en-US')} B`;
    deltaSpan.style.color = item.direction === 'add' ? 'var(--add)' : 'var(--del)';
    deltaSpan.style.fontWeight = '600';

    top.append(leftMeta, deltaSpan);

    const title = document.createElement('div');
    title.className = 'missed-item__title';
    title.dir = 'auto';
    title.textContent = item.title;

    const comment = document.createElement('div');
    comment.className = 'missed-item__comment';
    comment.dir = 'auto';
    comment.textContent = item.comment || (item.direction === 'add' ? 'הוספת תוכן לערך' : 'מחיקת תוכן מהערך');

    const meta = document.createElement('div');
    meta.className = 'missed-item__meta';
    meta.dir = 'auto';
    meta.textContent = `${item.isAnon ? `IP // ${item.user}` : `@${item.user}`} · ${item.oldLen.toLocaleString(
      'en-US'
    )} → ${item.newLen.toLocaleString('en-US')} B`;

    row.append(top, title, comment, meta);
    el.missedList.appendChild(row);
  }
}

function triggerDisqualification() {
  if (disqualified) return;
  disqualified = true;
  distractionRemaining = 0;
  updateCountdownUI();
  el.distractionBanner.classList.remove('is-visible');
  el.gazeStatusPill.textContent = 'FAILED';
  el.gazeStatusPill.classList.add('status-pill--danger');
  el.gazeSub.textContent = 'DISQUALIFIED // 30s EXCEEDED';

  renderer.setDisqualified(true);
  sound.updateGaze(0.25, 0); // Soften static so user can inspect the breakdown
  renderDisqualificationBreakdown();
  el.disqualifiedOverlay.classList.remove('is-hidden');
}

const stream = new WikimediaStream({
  onEdit: (edit) => {
    renderer.onEdit(edit);
    if (!disqualified) {
      sound.playEditPing(edit);
    }

    if (running && !disqualified && !gazeFocused) {
      recordMissedEdit(edit);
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
    if (disqualified) return;

    const wasFocused = gazeFocused;
    gazeFocused = state.isFocused;

    if (!wasFocused && gazeFocused) {
      missedInCurrentStreak = 0;
    }

    renderer.setGazeState(state);
    sound.updateGaze(state.focusLevel, missedInCurrentStreak);

    if (state.isFocused) {
      el.gazeStatusPill.textContent = 'LOCKED';
      el.gazeStatusPill.classList.remove('status-pill--danger');
      el.gazeSub.textContent = 'GAZE LOCK // אל תוריד עיניים';
      el.distractionBanner.classList.remove('is-visible');
    } else {
      el.gazeStatusPill.textContent = state.isBlinking ? 'BLINKING' : !state.faceDetected ? 'NO VIEWER' : 'UNFOCUSED';
      el.gazeStatusPill.classList.add('status-pill--danger');
      el.gazeSub.textContent = 'DRAINING 30s // המבט מוסט';
      el.distractionBanner.classList.add('is-visible');
    }
  }
});

// Main 60fps render & 30s countdown + Gaze Lock % loop
function animate(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
  lastFrameTime = now;

  if (running && !disqualified) {
    totalTrackedMs += dt * 1000;
    if (gazeFocused) {
      totalFocusedMs += dt * 1000;
    } else {
      distractionRemaining = Math.max(0, distractionRemaining - dt);
      updateCountdownUI();
      if (distractionRemaining <= 0) {
        triggerDisqualification();
      }
    }
    const pct = totalTrackedMs > 0 ? (totalFocusedMs / totalTrackedMs) * 100 : 100;
    el.gazeLockInline.textContent = `${pct.toFixed(1)}% LOCK`;
  }

  renderer.update(dt);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

// Start stream immediately in background so the 3D Living Core breathes behind the curtain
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
el.retryBtn.addEventListener('click', () => resetSessionMetrics());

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
el.infoResetBtn.addEventListener('click', () => {
  resetSessionMetrics();
  el.infoOverlay.classList.add('is-hidden');
});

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
