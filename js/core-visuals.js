/**
 * Living Core ("הכדור") visual engine:
 * Renders the organic plasma aura, collision forces (additions vs deletions),
 * focus clarity nucleus, shockwaves, chromatic glitch distortion,
 * and readable / scrambled floating edit bubbles.
 */

const GLITCH_CHARS = '█▓▒░#@$%&*?!∆∑≠≈01אבגדהוזחטXYZ';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function scrambleText(str, amount) {
  if (amount <= 0.05) return str;
  let out = '';
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === ' ') {
      out += ' ';
    } else if (Math.random() < amount) {
      out += GLITCH_CHARS[Math.floor(Math.random() * GLITCH_CHARS.length)];
    } else {
      out += ch;
    }
  }
  return out;
}

function formatBytes(delta) {
  const sign = delta >= 0 ? '+' : '-';
  const abs = Math.abs(delta).toLocaleString('en-US');
  return `${sign}${abs} B`;
}

export class LivingCoreRenderer {
  constructor({ canvas, canvasStage, bubblesLayer }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.canvasStage = canvasStage;
    this.bubblesLayer = bubblesLayer;

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    // State driven by stream & gaze
    this.focusLevel = 1.0;
    this.isFocused = true;
    this.gazeOffset = { x: 0, y: 0 };
    this.volatility = 18;

    // Physical aura simulation
    this.time = 0;
    this.addEnergy = 0;
    this.delEnergy = 0;
    this.anonSpike = 0;
    this.clarityFlash = 0;
    this.missedPulse = 0;

    // Radial vertex deformation array (72 angular bins around the core)
    this.bins = 72;
    this.deform = new Float32Array(this.bins);
    this.deformVel = new Float32Array(this.bins);

    // Visual entities
    this.particles = [];
    this.shockwaves = [];
    this.bubbles = [];
    this.lastBubbleSpawn = 0;
    this.lastHighPrioritySpawn = 0;

    this.resize();
    this.seedAmbientParticles();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  seedAmbientParticles() {
    for (let i = 0; i < 110; i += 1) {
      this.particles.push({
        angle: Math.random() * Math.PI * 2,
        radius: 0.55 + Math.random() * 0.9,
        speed: (0.18 + Math.random() * 0.45) * (Math.random() > 0.5 ? 1 : -1),
        size: 1 + Math.random() * 2.2,
        type: Math.random() > 0.45 ? 'add' : 'delete',
        life: 0.4 + Math.random() * 0.6,
        alpha: 0.25 + Math.random() * 0.55,
        sharp: false
      });
    }
  }

  setGazeState({ focusLevel, isFocused, gazeOffset }) {
    this.focusLevel = focusLevel;
    this.isFocused = isFocused;
    this.gazeOffset = gazeOffset;
  }

  setVolatility(volatility) {
    this.volatility = volatility;
  }

  triggerMissedPulse() {
    this.missedPulse = Math.min(1.5, this.missedPulse + 0.45);
  }

  onEdit(edit) {
    const isAdd = edit.direction === 'add';
    const impulse = Math.min(2.2, edit.mass * 0.42);

    if (isAdd) {
      this.addEnergy = Math.min(2.5, this.addEnergy + impulse * 0.38);
    } else {
      this.delEnergy = Math.min(2.5, this.delEnergy + impulse * 0.46);
    }

    if (edit.isAnon) {
      this.anonSpike = Math.min(1.8, this.anonSpike + 0.45);
    }

    if (this.isFocused && edit.priority === 'high') {
      this.clarityFlash = Math.min(1.4, this.clarityFlash + 0.5);
    }

    // Impact angular sector on the Living Core membrane
    // Additions arrive mostly from the right hemisphere (-PI/2..PI/2), Deletions from left
    const baseAngle = isAdd
      ? (Math.random() - 0.5) * Math.PI * 1.15
      : Math.PI + (Math.random() - 0.5) * Math.PI * 1.15;
    const normAngle = ((baseAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const centerBin = Math.floor((normAngle / (Math.PI * 2)) * this.bins);

    const force = (isAdd ? 1 : -1.35) * impulse * (edit.isAnon ? 18 : 11);
    const spread = edit.isAnon ? 3 : 5;
    for (let offset = -spread; offset <= spread; offset += 1) {
      const idx = (centerBin + offset + this.bins) % this.bins;
      const falloff = Math.cos((offset / (spread + 1)) * (Math.PI * 0.5));
      this.deformVel[idx] += force * falloff;
    }

    // Shockwave ring on large deletions, anonymous strikes, or Hebrew priority edits
    if ((!isAdd && Math.abs(edit.delta) > 220) || edit.priority === 'high' || (edit.isAnon && Math.abs(edit.delta) > 90)) {
      this.shockwaves.push({
        radius: 0.35,
        maxRadius: isAdd ? 1.85 : 2.35,
        speed: isAdd ? 0.95 : 1.45,
        alpha: edit.priority === 'high' ? 0.85 : 0.58,
        type: isAdd ? 'add' : 'delete',
        isAnon: edit.isAnon,
        isHebrew: edit.isHebrew
      });
      if (this.shockwaves.length > 18) this.shockwaves.shift();
    }

    // Spawn directional energy particles
    const spawnCount = edit.priority === 'high' ? 5 : 2;
    for (let i = 0; i < spawnCount; i += 1) {
      if (this.particles.length >= 260) this.particles.shift();
      this.particles.push({
        angle: normAngle + (Math.random() - 0.5) * 0.45,
        radius: isAdd ? 1.45 + Math.random() * 0.5 : 0.72 + Math.random() * 0.25,
        speed: (0.4 + Math.random() * 0.9) * (isAdd ? 1 : -1),
        radialVel: isAdd ? -0.45 : 0.65,
        size: (edit.isAnon ? 2.4 : 1.6) + Math.random() * 2.2,
        type: edit.direction,
        life: 1.0,
        alpha: 0.85,
        sharp: edit.isAnon
      });
    }

    // Promote readable floating bubbles
    this.maybeSpawnBubble(edit);
  }

  maybeSpawnBubble(edit) {
    const now = performance.now();
    const isHigh = edit.priority === 'high';
    const isMed = edit.priority === 'medium';

    if (isHigh) {
      if (now - this.lastHighPrioritySpawn < 680) return;
      this.lastHighPrioritySpawn = now;
    } else if (isMed) {
      if (now - this.lastBubbleSpawn < 1150) return;
    } else {
      if (now - this.lastBubbleSpawn < 1750) return;
    }
    this.lastBubbleSpawn = now;

    // Cap active bubbles on screen to keep typography clean on projector
    if (this.bubbles.length >= 7) {
      const oldestNonHigh = this.bubbles.findIndex((b) => !b.edit.isHebrew);
      const removeIdx = oldestNonHigh >= 0 ? oldestNonHigh : 0;
      const [removed] = this.bubbles.splice(removeIdx, 1);
      removed.el.remove();
    }

    const angle =
      edit.direction === 'add'
        ? (Math.random() - 0.5) * Math.PI * 0.95
        : Math.PI + (Math.random() - 0.5) * Math.PI * 0.95;

    const el = document.createElement('article');
    el.className = [
      'edit-bubble',
      `edit-bubble--${edit.direction}`,
      edit.isHebrew ? 'edit-bubble--hebrew' : '',
      edit.isAnon ? 'edit-bubble--anon' : ''
    ]
      .filter(Boolean)
      .join(' ');

    const header = document.createElement('div');
    header.className = 'edit-bubble__meta';

    const wikiTag = document.createElement('span');
    wikiTag.className = 'edit-bubble__wiki';
    wikiTag.textContent = `${edit.langTag}.WIKI`;

    const deltaTag = document.createElement('span');
    deltaTag.className = 'edit-bubble__delta';
    deltaTag.textContent = formatBytes(edit.delta);

    header.append(wikiTag, deltaTag);

    const titleEl = document.createElement('div');
    titleEl.className = 'edit-bubble__title';
    titleEl.dir = 'auto';
    titleEl.textContent = edit.title;

    const userEl = document.createElement('div');
    userEl.className = 'edit-bubble__user';
    userEl.dir = 'auto';
    userEl.textContent = edit.isAnon ? `IP // ${edit.user}` : `@${edit.user}`;

    el.append(header, titleEl, userEl);
    this.bubblesLayer.appendChild(el);

    this.bubbles.push({
      edit,
      el,
      titleEl,
      userEl,
      deltaTag,
      rawTitle: edit.title,
      rawUser: edit.isAnon ? `IP // ${edit.user}` : `@${edit.user}`,
      rawDelta: formatBytes(edit.delta),
      angle,
      distFactor: isHigh ? 0.88 + Math.random() * 0.28 : 1.1 + Math.random() * 0.42,
      driftSpeed: (Math.random() - 0.5) * 0.14,
      createdAt: now,
      ttl: isHigh ? 6800 : 4800
    });
  }

  update(dt) {
    this.time += dt;
    const distraction = 1 - this.focusLevel;

    // Decay energy impulses
    this.addEnergy *= Math.exp(-dt * 2.2);
    this.delEnergy *= Math.exp(-dt * 2.0);
    this.anonSpike *= Math.exp(-dt * 3.1);
    this.clarityFlash *= Math.exp(-dt * 2.5);
    this.missedPulse *= Math.exp(-dt * 2.4);

    // Spring physics on membrane bins
    const stiffness = lerp(26, 12, distraction);
    const damping = lerp(5.2, 2.8, distraction);
    for (let i = 0; i < this.bins; i += 1) {
      const prev = this.deform[(i - 1 + this.bins) % this.bins];
      const next = this.deform[(i + 1) % this.bins];
      const neighborForce = (prev + next - 2 * this.deform[i]) * 18;
      const accel = -stiffness * this.deform[i] + neighborForce - damping * this.deformVel[i];
      this.deformVel[i] += accel * dt;
      this.deform[i] += this.deformVel[i] * dt;
      this.deform[i] = clamp(this.deform[i], -95, 110);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.angle += p.speed * dt * (1 + distraction * 2.2);
      if (p.radialVel) {
        p.radius += p.radialVel * dt;
      }
      // When looking away, particles explode outward toward screen edges
      if (distraction > 0.2) {
        p.radius += distraction * dt * 1.45;
      } else {
        p.radius = lerp(p.radius, 0.92, dt * 0.4);
      }
      p.life -= dt * 0.24;
      if (p.life <= 0 || p.radius > 3.8 || p.radius < 0.08) {
        this.particles.splice(i, 1);
      }
    }
    while (this.particles.length < 95) {
      this.particles.push({
        angle: Math.random() * Math.PI * 2,
        radius: 0.72 + Math.random() * 0.65,
        speed: (0.16 + Math.random() * 0.35) * (Math.random() > 0.5 ? 1 : -1),
        size: 1 + Math.random() * 2,
        type: Math.random() > 0.45 ? 'add' : 'delete',
        life: 0.8 + Math.random() * 0.4,
        alpha: 0.2 + Math.random() * 0.45,
        sharp: false
      });
    }

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      const s = this.shockwaves[i];
      s.radius += s.speed * dt * (1 + distraction * 0.8);
      s.alpha -= dt * 0.65;
      if (s.alpha <= 0 || s.radius >= s.maxRadius) {
        this.shockwaves.splice(i, 1);
      }
    }

    this.renderCanvas(distraction);
    this.updateDOMFilters(distraction);
    this.updateBubbles(dt, distraction);
  }

  updateDOMFilters(distraction) {
    if (!this.canvasStage) return;
    if (distraction < 0.03) {
      this.canvasStage.style.filter = 'none';
      this.canvasStage.style.transform = 'none';
    } else {
      const blurPx = (distraction * 7.5).toFixed(2);
      const contrast = (100 + distraction * 38).toFixed(0);
      const saturate = (100 + distraction * 65).toFixed(0);
      const jitterX = (Math.random() - 0.5) * distraction * 10;
      const jitterY = (Math.random() - 0.5) * distraction * 7;
      this.canvasStage.style.filter = `blur(${blurPx}px) contrast(${contrast}%) saturate(${saturate}%)`;
      this.canvasStage.style.transform = `translate3d(${jitterX.toFixed(1)}px, ${jitterY.toFixed(1)}px, 0) scale(${(1 + distraction * 0.035).toFixed(3)})`;
    }
  }

  updateBubbles(dt, distraction) {
    const now = performance.now();
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const baseR = Math.min(this.width, this.height) * 0.21;

    for (let i = this.bubbles.length - 1; i >= 0; i -= 1) {
      const b = this.bubbles[i];
      const age = now - b.createdAt;
      if (age > b.ttl) {
        b.el.remove();
        this.bubbles.splice(i, 1);
        continue;
      }

      const fadeIn = clamp(age / 380, 0, 1);
      const fadeOut = clamp((b.ttl - age) / 650, 0, 1);
      const lifeAlpha = Math.min(fadeIn, fadeOut);

      b.angle += b.driftSpeed * dt;
      // When distracted, bubbles scatter outward toward the edges and vibrate
      const pushOut = 1 + distraction * 0.95;
      const radius = baseR * b.distFactor * pushOut;
      const jitterX = distraction > 0.12 ? (Math.random() - 0.5) * distraction * 28 : 0;
      const jitterY = distraction > 0.12 ? (Math.random() - 0.5) * distraction * 24 : 0;

      const x = clamp(cx + Math.cos(b.angle) * radius + jitterX, 130, this.width - 130);
      const y = clamp(cy + Math.sin(b.angle) * radius * 0.86 + jitterY, 95, this.height - 95);

      b.el.style.left = `${x}px`;
      b.el.style.top = `${y}px`;
      b.el.style.opacity = (lifeAlpha * (1 - distraction * 0.32)).toFixed(3);

      if (distraction > 0.18) {
        const chroma = (distraction * 8).toFixed(1);
        const blur = (distraction * 3.4).toFixed(2);
        b.el.style.filter = `blur(${blur}px)`;
        b.el.style.textShadow = `${chroma}px 0 rgba(255,40,80,0.85), -${chroma}px 0 rgba(0,229,255,0.85)`;
        b.titleEl.textContent = scrambleText(b.rawTitle, distraction * 0.85);
        b.userEl.textContent = scrambleText(b.rawUser, distraction * 0.72);
        b.deltaTag.textContent = scrambleText(b.rawDelta, distraction * 0.65);
      } else {
        b.el.style.filter = 'none';
        b.el.style.textShadow = 'none';
        if (b.titleEl.textContent !== b.rawTitle) b.titleEl.textContent = b.rawTitle;
        if (b.userEl.textContent !== b.rawUser) b.userEl.textContent = b.rawUser;
        if (b.deltaTag.textContent !== b.rawDelta) b.deltaTag.textContent = b.rawDelta;
      }
    }
  }

  getAuraPoint(angle, baseRadius, layerScale, distraction, channelOffset = 0) {
    const fIdx = (((angle / (Math.PI * 2)) * this.bins) % this.bins + this.bins) % this.bins;
    const idx0 = Math.floor(fIdx);
    const idx1 = (idx0 + 1) % this.bins;
    const frac = fIdx - idx0;
    const binDeform = lerp(this.deform[idx0], this.deform[idx1], frac);

    const breathe = Math.sin(this.time * 1.4) * 6;
    const harmonic =
      Math.sin(angle * 3 + this.time * 1.6 + channelOffset) * (8 + this.addEnergy * 10) +
      Math.cos(angle * 5 - this.time * 2.1) * (6 + this.delEnergy * 12) +
      Math.sin(angle * 9 + this.time * 4.2) * (this.anonSpike * 9 + distraction * 24);

    // When distracted, the core explodes outward toward the edges
    const explosion = distraction * baseRadius * (0.65 + 0.35 * Math.sin(angle * 4 + this.time * 9));
    const r = Math.max(24, (baseRadius + breathe) * layerScale + binDeform + harmonic + explosion);
    return {
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r
    };
  }

  drawAuraPath(ctx, cx, cy, baseRadius, layerScale, distraction, offsetX = 0, offsetY = 0, channelPhase = 0) {
    const steps = 96;
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const angle = (i / steps) * Math.PI * 2;
      const pt = this.getAuraPoint(angle, baseRadius, layerScale, distraction, channelPhase);
      const px = cx + pt.x + offsetX;
      const py = cy + pt.y + offsetY;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  renderCanvas(distraction) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const baseRadius = minDim * 0.165;

    // 1. Deep dark space background with subtle trail persistence
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = distraction > 0.45 ? 'rgba(10, 3, 8, 0.32)' : 'rgba(4, 5, 10, 0.36)';
    ctx.fillRect(0, 0, w, h);

    // Subtle ambient radial vignette
    const bgGrad = ctx.createRadialGradient(cx, cy, baseRadius * 0.2, cx, cy, minDim * 0.72);
    if (this.focusLevel > 0.6) {
      bgGrad.addColorStop(0, `rgba(22, 46, 48, ${(0.18 + this.clarityFlash * 0.12).toFixed(3)})`);
      bgGrad.addColorStop(0.55, 'rgba(6, 12, 22, 0.12)');
      bgGrad.addColorStop(1, 'rgba(4, 5, 10, 0)');
    } else {
      bgGrad.addColorStop(0, `rgba(68, 8, 22, ${(0.22 * distraction).toFixed(3)})`);
      bgGrad.addColorStop(1, 'rgba(4, 5, 10, 0)');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. Subtle geometric orbital reference rings
    ctx.save();
    ctx.strokeStyle =
      this.focusLevel > 0.6
        ? `rgba(255, 224, 150, ${(0.08 + this.focusLevel * 0.08).toFixed(3)})`
        : `rgba(255, 65, 95, ${(0.14 * distraction).toFixed(3)})`;
    ctx.lineWidth = 1;
    for (let ring = 1; ring <= 3; ring += 1) {
      const rr = baseRadius * (1.25 + ring * 0.48 + distraction * ring * 0.22);
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // 3. Additive Plasma Layers
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Chromatic aberration ghost layers when distracted
    if (distraction > 0.08) {
      const split = distraction * 30 + this.missedPulse * 14;
      this.drawAuraPath(ctx, cx, cy, baseRadius, 1.06, distraction, -split, -split * 0.25, 0.8);
      ctx.strokeStyle = `rgba(255, 28, 72, ${(0.42 * distraction).toFixed(3)})`;
      ctx.lineWidth = 3 + distraction * 4;
      ctx.stroke();

      this.drawAuraPath(ctx, cx, cy, baseRadius, 1.04, distraction, split, split * 0.25, -0.8);
      ctx.strokeStyle = `rgba(0, 235, 255, ${(0.42 * distraction).toFixed(3)})`;
      ctx.lineWidth = 3 + distraction * 4;
      ctx.stroke();
    }

    // Addition Membrane (Electric Blue / Turquoise)
    this.drawAuraPath(ctx, cx, cy, baseRadius, 1.08 + this.addEnergy * 0.08, distraction, 4, 0, 0.3);
    const addGrad = ctx.createLinearGradient(cx - baseRadius, cy, cx + baseRadius * 1.4, cy);
    addGrad.addColorStop(0, 'rgba(0, 229, 255, 0.05)');
    addGrad.addColorStop(0.55, `rgba(0, 229, 255, ${(0.28 + this.addEnergy * 0.2).toFixed(3)})`);
    addGrad.addColorStop(1, `rgba(29, 233, 182, ${(0.52 + this.addEnergy * 0.25).toFixed(3)})`);
    ctx.fillStyle = 'rgba(0, 195, 255, 0.06)';
    ctx.fill();
    ctx.strokeStyle = addGrad;
    ctx.lineWidth = 2.6 + this.addEnergy * 2.2;
    ctx.stroke();

    // Deletion / Censorship Membrane (Fiery Red-Orange)
    this.drawAuraPath(ctx, cx, cy, baseRadius, 1.02 + this.delEnergy * 0.1, distraction, -4, 0, -0.4);
    const delGrad = ctx.createLinearGradient(cx - baseRadius * 1.4, cy, cx + baseRadius, cy);
    delGrad.addColorStop(0, `rgba(255, 58, 0, ${(0.62 + this.delEnergy * 0.25).toFixed(3)})`);
    delGrad.addColorStop(0.5, `rgba(255, 118, 24, ${(0.34 + this.delEnergy * 0.2).toFixed(3)})`);
    delGrad.addColorStop(1, 'rgba(255, 61, 0, 0.06)');
    ctx.fillStyle = 'rgba(255, 52, 16, 0.055)';
    ctx.fill();
    ctx.strokeStyle = delGrad;
    ctx.lineWidth = 2.6 + this.delEnergy * 2.5 + this.anonSpike * 1.5;
    ctx.stroke();

    // Focus Clarity Nucleus (White-Gold & Soft Emerald friction zone)
    const clarityStrength = clamp(this.focusLevel, 0, 1);
    if (clarityStrength > 0.15) {
      const nucleusRadius = baseRadius * (0.48 + clarityStrength * 0.24 + this.clarityFlash * 0.1);
      const coreGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, nucleusRadius * 1.5);
      coreGrad.addColorStop(0, `rgba(255, 248, 220, ${(0.88 * clarityStrength).toFixed(3)})`);
      coreGrad.addColorStop(0.38, `rgba(255, 213, 79, ${(0.42 * clarityStrength).toFixed(3)})`);
      coreGrad.addColorStop(0.72, `rgba(52, 211, 153, ${(0.28 * clarityStrength).toFixed(3)})`);
      coreGrad.addColorStop(1, 'rgba(52, 211, 153, 0)');

      this.drawAuraPath(ctx, cx, cy, nucleusRadius, 0.92, distraction * 0.35, 0, 0, 1.4);
      ctx.fillStyle = coreGrad;
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 240, 190, ${(0.55 * clarityStrength).toFixed(3)})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // 4. Shockwave Ripples
    for (const s of this.shockwaves) {
      const r = baseRadius * s.radius;
      ctx.beginPath();
      if (s.isAnon) {
        // Jagged polygonal shockwave for anonymous IP strikes
        const sides = 14;
        for (let i = 0; i <= sides; i += 1) {
          const a = (i / sides) * Math.PI * 2;
          const jag = r * (i % 2 === 0 ? 1.07 : 0.93);
          const px = cx + Math.cos(a) * jag;
          const py = cy + Math.sin(a) * jag;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
      } else {
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
      }
      if (s.isHebrew && this.isFocused) {
        ctx.strokeStyle = `rgba(255, 224, 130, ${s.alpha.toFixed(3)})`;
      } else if (s.type === 'add') {
        ctx.strokeStyle = `rgba(0, 229, 255, ${s.alpha.toFixed(3)})`;
      } else {
        ctx.strokeStyle = `rgba(255, 68, 28, ${s.alpha.toFixed(3)})`;
      }
      ctx.lineWidth = s.isHebrew ? 2.4 : 1.5;
      ctx.stroke();
    }

    // 5. Orbiting / Streaming Particles
    for (const p of this.particles) {
      const r = baseRadius * p.radius;
      const px = cx + Math.cos(p.angle) * r;
      const py = cy + Math.sin(p.angle) * r;
      const alpha = clamp(p.alpha * p.life, 0, 1);

      if (distraction > 0.35 && Math.random() < 0.35) {
        ctx.fillStyle = `rgba(255, 45, 110, ${alpha.toFixed(3)})`;
      } else if (p.type === 'add') {
        ctx.fillStyle = `rgba(0, 229, 255, ${alpha.toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(255, 92, 42, ${alpha.toFixed(3)})`;
      }

      if (p.sharp) {
        ctx.fillRect(px - p.size, py - p.size, p.size * 2, p.size * 2);
      } else {
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    // 6. Horizontal Glitch Tear Bars when distracted
    if (distraction > 0.25) {
      const sliceCount = Math.floor(distraction * 9);
      ctx.save();
      for (let i = 0; i < sliceCount; i += 1) {
        const sy = Math.random() * h;
        const sh = 2 + Math.random() * (14 * distraction);
        ctx.fillStyle =
          Math.random() > 0.5
            ? `rgba(255, 30, 85, ${(0.12 * distraction).toFixed(3)})`
            : `rgba(0, 230, 255, ${(0.12 * distraction).toFixed(3)})`;
        ctx.fillRect(0, sy, w, sh);
      }
      ctx.restore();
    }

    // 7. Discreet Gaze Reticle Feedback
    this.renderGazeReticle(ctx, cx, cy, baseRadius, distraction);
  }

  renderGazeReticle(ctx, cx, cy, baseRadius, distraction) {
    const gx = cx + this.gazeOffset.x * (baseRadius * 1.15);
    const gy = cy + this.gazeOffset.y * (baseRadius * 1.15);

    ctx.save();
    const lockedColor = 'rgba(110, 231, 183, 0.42)';
    const lostColor = `rgba(255, 72, 96, ${(0.55 + distraction * 0.35).toFixed(2)})`;
    ctx.strokeStyle = this.isFocused ? lockedColor : lostColor;
    ctx.lineWidth = 1.2;

    // Subtle iris ring following viewer's gaze
    const reticleR = this.isFocused ? 14 : 20 + distraction * 10;
    ctx.beginPath();
    ctx.arc(gx, gy, reticleR, 0, Math.PI * 2);
    ctx.stroke();

    // Small center dot
    ctx.fillStyle = this.isFocused ? 'rgba(255, 240, 190, 0.72)' : 'rgba(255, 64, 96, 0.85)';
    ctx.beginPath();
    ctx.arc(gx, gy, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
