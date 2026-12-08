import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

/**
 * 3D Deep-Space Living Core ("הכדור") powered by Three.js
 * + Sequential Single-Edit Spotlight Card ("אחד, אחד, עד שנעלם")
 */

const GLITCH_CHARS = '█▓▒░#@$%&*?!∆∑≠≈01אבגדהוזחטXYZ';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function scrambleText(str, amount) {
  if (amount <= 0.05 || !str) return str;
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

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('he-IL', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

export class LivingCoreRenderer {
  constructor({ canvas, canvasStage, spotlightContainer }) {
    this.canvas = canvas;
    this.canvasStage = canvasStage;
    this.spotlightContainer = spotlightContainer;

    this.width = window.innerWidth;
    this.height = window.innerHeight;

    // Gaze & volatility state
    this.focusLevel = 1.0;
    this.isFocused = true;
    this.gazeOffset = { x: 0, y: 0 };
    this.volatility = 18;
    this.disqualified = false;

    // Dynamic energy accumulators
    this.time = 0;
    this.addEnergy = 0;
    this.delEnergy = 0;
    this.anonSpike = 0;
    this.clarityFlash = 0;
    this.missedPulse = 0;

    // 3D localized impact impulses on the sphere
    this.impacts = [];
    this.shockwaves = [];

    // Sequential Spotlight Queue ("אחד, אחד, עד שנעלם")
    this.spotlightQueue = [];
    this.activeSpotlight = null;
    this.lastSpotlightEndedAt = 0;

    this.initThree();
    window.addEventListener('resize', () => this.resize());
  }

  initThree() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x03040a, 0.026);

    this.camera = new THREE.PerspectiveCamera(50, this.width / this.height, 0.1, 160);
    this.camera.position.set(0, 0, 7.2);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.setClearColor(0x03040a, 1);

    // Master rotating group for the Living Core
    this.coreGroup = new THREE.Group();
    this.scene.add(this.coreGroup);

    // 1. Deep-Space 3D Starfield
    this.initStarfield();

    // 2. Inner Truth Nucleus (White-Gold & Soft Emerald)
    const nucleusGeo = new THREE.SphereGeometry(0.68, 32, 32);
    this.nucleusMat = new THREE.MeshBasicMaterial({
      color: 0xfff0c2,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending
    });
    this.nucleusMesh = new THREE.Mesh(nucleusGeo, this.nucleusMat);
    this.coreGroup.add(this.nucleusMesh);

    const haloGeo = new THREE.SphereGeometry(1.05, 32, 32);
    this.haloMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    this.coreGroup.add(this.haloMesh);

    // 3. Displaced 3D Organic Plasma Core + Wireframe Shell
    this.plasmaGeo = new THREE.IcosahedronGeometry(1.52, 4);
    const posAttr = this.plasmaGeo.attributes.position;
    this.vertexCount = posAttr.count;
    this.basePositions = new Float32Array(posAttr.array);
    this.baseNormals = new Float32Array(posAttr.count * 3);
    const colors = new Float32Array(posAttr.count * 3);

    const v = new THREE.Vector3();
    for (let i = 0; i < this.vertexCount; i += 1) {
      v.fromArray(this.basePositions, i * 3).normalize();
      this.baseNormals[i * 3] = v.x;
      this.baseNormals[i * 3 + 1] = v.y;
      this.baseNormals[i * 3 + 2] = v.z;
      colors[i * 3] = 0.2;
      colors[i * 3 + 1] = 0.8;
      colors[i * 3 + 2] = 0.9;
    }
    this.plasmaGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    this.plasmaMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.plasmaMesh = new THREE.Mesh(this.plasmaGeo, this.plasmaMat);
    this.coreGroup.add(this.plasmaMesh);

    this.wireMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      wireframe: true,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.wireMesh = new THREE.Mesh(this.plasmaGeo, this.wireMat);
    this.wireMesh.scale.setScalar(1.018);
    this.coreGroup.add(this.wireMesh);

    // 4. 3D Chromatic Aberration Ghost Shells (Red & Cyan split on distraction)
    const ghostGeo = new THREE.IcosahedronGeometry(1.56, 3);
    this.ghostRedMat = new THREE.MeshBasicMaterial({
      color: 0xff1e4d,
      wireframe: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.ghostRed = new THREE.Mesh(ghostGeo, this.ghostRedMat);
    this.coreGroup.add(this.ghostRed);

    this.ghostCyanMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      wireframe: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.ghostCyan = new THREE.Mesh(ghostGeo, this.ghostCyanMat);
    this.coreGroup.add(this.ghostCyan);

    // 5. 3D Orbital Gyroscope Rings
    this.ringsGroup = new THREE.Group();
    this.coreGroup.add(this.ringsGroup);

    const ringDefs = [
      { radius: 2.15, tube: 0.012, color: 0x00e5ff, opacity: 0.42, rx: 0.55, ry: 0.25 },
      { radius: 2.42, tube: 0.012, color: 0xff4518, opacity: 0.38, rx: -0.75, ry: 0.65 },
      { radius: 2.72, tube: 0.009, color: 0xffe699, opacity: 0.26, rx: 1.15, ry: -0.35 }
    ];
    this.orbitalRings = ringDefs.map((def) => {
      const geo = new THREE.TorusGeometry(def.radius, def.tube, 10, 120);
      const mat = new THREE.MeshBasicMaterial({
        color: def.color,
        transparent: true,
        opacity: def.opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.set(def.rx, def.ry, 0);
      this.ringsGroup.add(mesh);
      return { mesh, mat, baseRadius: def.radius, baseOpacity: def.opacity };
    });

    // 6. 3D Edit Energy Particles orbiting the core
    this.initEditParticles();

    // 7. 3D Gaze Reticle Ring floating in foreground
    const retGeo = new THREE.RingGeometry(0.11, 0.135, 36);
    this.reticleMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthTest: false
    });
    this.reticleMesh = new THREE.Mesh(retGeo, this.reticleMat);
    this.reticleMesh.position.set(0, 0, 2.5);
    this.scene.add(this.reticleMesh);
  }

  initStarfield() {
    this.starCount = 1500;
    const starPos = new Float32Array(this.starCount * 3);
    const starCol = new Float32Array(this.starCount * 3);

    for (let i = 0; i < this.starCount; i += 1) {
      const r = 9 + Math.random() * 44;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      starPos[i * 3 + 2] = r * Math.cos(phi);

      const tint = 0.65 + Math.random() * 0.35;
      starCol[i * 3] = tint * (0.85 + Math.random() * 0.15);
      starCol[i * 3 + 1] = tint * (0.9 + Math.random() * 0.1);
      starCol[i * 3 + 2] = tint;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));

    this.starMat = new THREE.PointsMaterial({
      size: 0.085,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.starField = new THREE.Points(starGeo, this.starMat);
    this.scene.add(this.starField);
  }

  initEditParticles() {
    this.particleCount = 240;
    this.particleData = [];
    const positions = new Float32Array(this.particleCount * 3);
    const colors = new Float32Array(this.particleCount * 3);

    for (let i = 0; i < this.particleCount; i += 1) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const radius = 1.85 + Math.random() * 1.9;
      const isAdd = i % 2 === 0;
      this.particleData.push({
        theta,
        phi,
        radius,
        speed: (0.25 + Math.random() * 0.55) * (isAdd ? 1 : -1),
        radialVel: 0,
        isAdd
      });
      colors[i * 3] = isAdd ? 0.0 : 1.0;
      colors[i * 3 + 1] = isAdd ? 0.9 : 0.32;
      colors[i * 3 + 2] = isAdd ? 1.0 : 0.12;
    }

    this.particlesGeo = new THREE.BufferGeometry();
    this.particlesGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.particlesGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    this.particlesMat = new THREE.PointsMaterial({
      size: 0.065,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.particlesPoints = new THREE.Points(this.particlesGeo, this.particlesMat);
    this.coreGroup.add(this.particlesPoints);
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    if (!this.renderer || !this.camera) return;
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height, false);
  }

  setGazeState({ focusLevel, isFocused, gazeOffset }) {
    this.focusLevel = focusLevel;
    this.isFocused = isFocused;
    this.gazeOffset = gazeOffset;
  }

  setVolatility(volatility) {
    this.volatility = volatility;
  }

  setDisqualified(flag) {
    this.disqualified = flag;
    if (flag && this.activeSpotlight) {
      this.activeSpotlight.el.style.opacity = '0.25';
    }
  }

  clearSpotlight() {
    this.spotlightQueue = [];
    if (this.activeSpotlight) {
      this.activeSpotlight.el.remove();
      this.activeSpotlight = null;
    }
  }

  triggerMissedPulse() {
    this.missedPulse = Math.min(1.5, this.missedPulse + 0.45);
  }

  onEdit(edit) {
    const isAdd = edit.direction === 'add';
    const impulse = Math.min(2.2, edit.mass * 0.45);

    if (isAdd) {
      this.addEnergy = Math.min(2.5, this.addEnergy + impulse * 0.4);
    } else {
      this.delEnergy = Math.min(2.5, this.delEnergy + impulse * 0.48);
    }
    if (edit.isAnon) {
      this.anonSpike = Math.min(1.8, this.anonSpike + 0.48);
    }
    if (this.isFocused && edit.priority === 'high') {
      this.clarityFlash = Math.min(1.4, this.clarityFlash + 0.52);
    }

    // Add 3D directional impact on sphere (Additions right +X, Deletions left -X)
    const dir = new THREE.Vector3(
      isAdd ? 0.7 + Math.random() * 0.5 : -(0.7 + Math.random() * 0.5),
      (Math.random() - 0.5) * 1.1,
      (Math.random() - 0.5) * 0.9
    ).normalize();

    this.impacts.push({
      dir,
      strength: (isAdd ? 0.24 : -0.34) * impulse * (edit.isAnon ? 1.45 : 1.0),
      isAdd,
      life: 1.0
    });
    if (this.impacts.length > 14) this.impacts.shift();

    // Launch 3D shockwave ring on major edits / deletions / Hebrew edits
    if ((!isAdd && Math.abs(edit.delta) > 200) || edit.priority === 'high' || (edit.isAnon && Math.abs(edit.delta) > 85)) {
      this.spawnShockwave3D(dir, isAdd, edit.isAnon, edit.isHebrew);
    }

    // Kick a batch of 3D particles
    const burst = edit.priority === 'high' ? 8 : 3;
    for (let i = 0; i < burst; i += 1) {
      const p = this.particleData[Math.floor(Math.random() * this.particleCount)];
      p.isAdd = isAdd;
      p.radius = isAdd ? 3.2 : 1.55;
      p.radialVel = isAdd ? -1.4 : 1.9;
    }

    // Enqueue for sequential Single Spotlight Card ("אחד, אחד, עד שנעלם")
    this.enqueueSpotlight(edit);
  }

  spawnShockwave3D(dir, isAdd, isAnon, isHebrew) {
    const geo = new THREE.TorusGeometry(1.4, isAnon ? 0.028 : 0.016, 8, isAnon ? 14 : 64);
    const color = isHebrew && this.isFocused ? 0xffe699 : isAdd ? 0x00e5ff : 0xff4518;
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: isHebrew ? 0.85 : 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.lookAt(dir);
    this.coreGroup.add(mesh);

    this.shockwaves.push({
      mesh,
      geo,
      mat,
      scale: 0.9,
      speed: isAdd ? 1.35 : 1.85,
      life: 1.0
    });
    if (this.shockwaves.length > 14) {
      const oldest = this.shockwaves.shift();
      this.coreGroup.remove(oldest.mesh);
      oldest.geo.dispose();
      oldest.mat.dispose();
    }
  }

  enqueueSpotlight(edit) {
    if (this.disqualified) return;
    // Prioritize Hebrew, topical, or substantive human edits so spotlight always has rich content
    const hasSubstance = edit.priority === 'high' || edit.priority === 'medium' || Boolean(edit.comment) || Math.abs(edit.delta) >= 90;
    if (!hasSubstance) return;

    if (edit.priority === 'high') {
      // Put Hebrew/topical edit at the front of the waiting queue (capped)
      const highIdx = this.spotlightQueue.findIndex((item) => item.priority !== 'high');
      if (highIdx >= 0) {
        this.spotlightQueue.splice(highIdx, 0, edit);
      } else {
        this.spotlightQueue.push(edit);
      }
    } else if (this.spotlightQueue.length < 4) {
      this.spotlightQueue.push(edit);
    }

    if (this.spotlightQueue.length > 5) {
      this.spotlightQueue.length = 5;
    }
  }

  spawnNextSpotlight(now) {
    if (!this.spotlightContainer || this.activeSpotlight || !this.spotlightQueue.length) return;
    if (now - this.lastSpotlightEndedAt < 260) return;

    const edit = this.spotlightQueue.shift();
    const isAdd = edit.direction === 'add';
    const rawComment = edit.comment
      ? edit.comment
      : edit.type === 'new'
      ? 'יצירת ערך חדש בוויקיפדיה'
      : isAdd
      ? 'הוספת תוכן והרחבת הערך במרחב הראשי'
      : 'מחיקה / קיצור תוכן מהערך במרחב הראשי';

    const rawDelta = formatBytes(edit.delta);
    const rawRange = `${edit.oldLen.toLocaleString('en-US')} → ${edit.newLen.toLocaleString('en-US')} B`;
    const rawEditor = edit.isAnon ? `IP אנונימי // ${edit.user}` : `עורך רשום // @${edit.user}`;

    const el = document.createElement('article');
    el.className = [
      'spotlight-card',
      `spotlight-card--${edit.direction}`,
      edit.isHebrew ? 'spotlight-card--hebrew' : '',
      edit.isAnon ? 'spotlight-card--anon' : ''
    ]
      .filter(Boolean)
      .join(' ');

    el.innerHTML = `
      <div class="spotlight-card__top">
        <div class="spotlight-card__badges">
          <span class="spotlight-wiki">${edit.langTag}.WIKI</span>
          <span class="spotlight-server">${edit.serverName}</span>
          ${edit.isAnon ? '<span class="spotlight-tag spotlight-tag--anon">ANON IP</span>' : ''}
          ${edit.type === 'new' ? '<span class="spotlight-tag spotlight-tag--new">NEW</span>' : ''}
        </div>
        <span class="spotlight-time mono">${formatTime(edit.timestamp)}</span>
      </div>
      <h3 class="spotlight-card__title" dir="auto"></h3>
      <p class="spotlight-card__comment" dir="auto"></p>
      <div class="spotlight-card__footer">
        <div class="spotlight-card__editor" dir="auto"></div>
        <div class="spotlight-card__bytes">
          <span class="spotlight-delta mono"></span>
          <span class="spotlight-range mono"></span>
        </div>
      </div>
      <div class="spotlight-card__progress"><div class="spotlight-card__progress-fill"></div></div>
    `;

    const titleEl = el.querySelector('.spotlight-card__title');
    const commentEl = el.querySelector('.spotlight-card__comment');
    const editorEl = el.querySelector('.spotlight-card__editor');
    const deltaEl = el.querySelector('.spotlight-delta');
    const rangeEl = el.querySelector('.spotlight-range');
    const progressFillEl = el.querySelector('.spotlight-card__progress-fill');

    titleEl.textContent = edit.title;
    commentEl.textContent = rawComment;
    editorEl.textContent = rawEditor;
    deltaEl.textContent = rawDelta;
    rangeEl.textContent = rawRange;

    this.spotlightContainer.innerHTML = '';
    this.spotlightContainer.appendChild(el);

    const ttl = edit.priority === 'high' ? 4800 : 3800;
    this.activeSpotlight = {
      edit,
      el,
      titleEl,
      commentEl,
      editorEl,
      deltaEl,
      rangeEl,
      progressFillEl,
      rawTitle: edit.title,
      rawComment,
      rawEditor,
      rawDelta,
      rawRange,
      createdAt: now,
      ttl
    };
  }

  update(dt) {
    this.time += dt;
    const now = performance.now();
    const distraction = this.disqualified ? 1.0 : 1 - this.focusLevel;

    // Decay energy
    this.addEnergy *= Math.exp(-dt * 2.1);
    this.delEnergy *= Math.exp(-dt * 1.9);
    this.anonSpike *= Math.exp(-dt * 3.0);
    this.clarityFlash *= Math.exp(-dt * 2.4);
    this.missedPulse *= Math.exp(-dt * 2.2);

    this.update3DCore(dt, distraction);
    this.updateParticles3D(dt, distraction);
    this.updateShockwaves3D(dt, distraction);
    this.updateDOMFilters(distraction);
    this.updateSpotlight(now, distraction);

    this.renderer.render(this.scene, this.camera);
  }

  update3DCore(dt, distraction) {
    // 3D Camera parallax following viewer's gaze + space drift
    const targetCamX = this.gazeOffset.x * 0.85 + (distraction > 0.25 ? (Math.random() - 0.5) * distraction * 0.22 : 0);
    const targetCamY = -this.gazeOffset.y * 0.65 + (distraction > 0.25 ? (Math.random() - 0.5) * distraction * 0.18 : 0);
    this.camera.position.x = lerp(this.camera.position.x, targetCamX, 0.08);
    this.camera.position.y = lerp(this.camera.position.y, targetCamY, 0.08);
    this.camera.fov = lerp(this.camera.fov, 50 + distraction * 14, 0.1);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(0, 0, 0);

    // Core slow cosmic rotation
    this.coreGroup.rotation.y += dt * (0.22 + distraction * 0.95);
    this.coreGroup.rotation.x = Math.sin(this.time * 0.35) * 0.16 + this.gazeOffset.y * 0.12;

    // Starfield rotation & warp on distraction
    this.starField.rotation.y += dt * (0.018 + distraction * 0.16);
    this.starField.rotation.x += dt * (0.009 + distraction * 0.09);
    this.starMat.size = 0.085 + distraction * 0.09;

    // Update 3D impacts decay
    for (let i = this.impacts.length - 1; i >= 0; i -= 1) {
      this.impacts[i].life -= dt * 1.45;
      if (this.impacts[i].life <= 0) this.impacts.splice(i, 1);
    }

    // Displace 3D plasma vertices & paint opposing forces in vertex colors
    const posAttr = this.plasmaGeo.attributes.position;
    const colAttr = this.plasmaGeo.attributes.color;
    const posArr = posAttr.array;
    const colArr = colAttr.array;

    const addWeight = clamp(0.35 + this.addEnergy * 0.55, 0.2, 1.0);
    const delWeight = clamp(0.35 + this.delEnergy * 0.65, 0.2, 1.0);
    const clarity = clamp(this.focusLevel, 0, 1);

    for (let i = 0; i < this.vertexCount; i += 1) {
      const ix = i * 3;
      const bx = this.basePositions[ix];
      const by = this.basePositions[ix + 1];
      const bz = this.basePositions[ix + 2];

      const nx = this.baseNormals[ix];
      const ny = this.baseNormals[ix + 1];
      const nz = this.baseNormals[ix + 2];

      // Organic 3D wave turbulence
      const wave1 = Math.sin(nx * 3.4 + this.time * 1.8) * Math.cos(ny * 3.1 - this.time * 1.4);
      const wave2 = Math.sin(nz * 5.2 + this.time * 2.9) * (0.08 + this.delEnergy * 0.09 + this.anonSpike * 0.08);
      let disp = wave1 * (0.11 + this.addEnergy * 0.07) + wave2;

      // Apply localized 3D edit impacts
      let impactColorBias = 0; // >0 = add, <0 = delete
      for (let j = 0; j < this.impacts.length; j += 1) {
        const imp = this.impacts[j];
        const dot = nx * imp.dir.x + ny * imp.dir.y + nz * imp.dir.z;
        if (dot > 0.35) {
          const falloff = Math.pow((dot - 0.35) / 0.65, 1.6) * imp.life;
          disp += imp.strength * falloff;
          impactColorBias += (imp.isAdd ? 1 : -1) * falloff;
        }
      }

      // Distraction outward explosion / spiky tearing in 3D space
      if (distraction > 0.05) {
        const spike = Math.sin(nx * 11 + this.time * 12) * Math.cos(ny * 11 - this.time * 9);
        disp += distraction * (0.48 + spike * 0.52);
      }

      const scale = 1 + disp * 0.42;
      posArr[ix] = bx * scale;
      posArr[ix + 1] = by * scale;
      posArr[ix + 2] = bz * scale;

      // Color blend: Right hemisphere = Electric Blue/Turquoise, Left = Fiery Red-Orange, Center = White-Gold/Emerald
      const hemi = clamp(nx * 0.65 + impactColorBias * 0.8, -1, 1);
      let r = 0;
      let g = 0;
      let b = 0;
      if (hemi >= 0) {
        // Electric blue -> Turquoise
        r = lerp(0.15, 0.0, hemi) * addWeight;
        g = lerp(0.85, 0.92, hemi) * addWeight;
        b = lerp(0.75, 1.0, hemi) * addWeight;
      } else {
        // Fiery red-orange
        const d = -hemi;
        r = lerp(0.95, 1.0, d) * delWeight;
        g = lerp(0.55, 0.24, d) * delWeight;
        b = lerp(0.18, 0.04, d) * delWeight;
      }

      // Truth/Clarity warmth at core when focused
      if (clarity > 0.2) {
        const eqZone = (1 - Math.abs(hemi)) * clarity * 0.55;
        r = lerp(r, 1.0, eqZone);
        g = lerp(g, 0.92, eqZone);
        b = lerp(b, 0.68, eqZone);
      }

      // Harsh magenta/crimson shift on distraction
      if (distraction > 0.25) {
        r = lerp(r, 1.0, distraction * 0.55);
        g = lerp(g, 0.14, distraction * 0.5);
        b = lerp(b, 0.42, distraction * 0.45);
      }

      colArr[ix] = clamp(r, 0, 1);
      colArr[ix + 1] = clamp(g, 0, 1);
      colArr[ix + 2] = clamp(b, 0, 1);
    }

    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;

    // Nucleus pulse & focus opacity
    const pulse = 1 + Math.sin(this.time * 2.1) * 0.06 + this.clarityFlash * 0.15;
    this.nucleusMesh.scale.setScalar(pulse * (0.65 + clarity * 0.4));
    this.nucleusMat.opacity = 0.12 + clarity * 0.72;
    this.haloMesh.scale.setScalar(pulse * (0.85 + clarity * 0.35 + distraction * 0.4));
    this.haloMat.opacity = 0.06 + clarity * 0.24;

    // 3D Chromatic ghost separation
    if (distraction > 0.06) {
      const split = distraction * 0.52 + this.missedPulse * 0.16;
      this.ghostRed.position.set(-split, split * 0.18, 0.15);
      this.ghostCyan.position.set(split, -split * 0.18, -0.15);
      this.ghostRed.rotation.y = this.plasmaMesh.rotation.y + distraction * 0.3;
      this.ghostCyan.rotation.y = this.plasmaMesh.rotation.y - distraction * 0.3;
      this.ghostRedMat.opacity = clamp(distraction * 0.58, 0, 0.65);
      this.ghostCyanMat.opacity = clamp(distraction * 0.58, 0, 0.65);
    } else {
      this.ghostRedMat.opacity = 0;
      this.ghostCyanMat.opacity = 0;
    }

    // 3D Orbital Gyroscope Rings
    this.orbitalRings.forEach((ring, idx) => {
      const speed = (idx % 2 === 0 ? 1 : -1) * (0.28 + idx * 0.12 + distraction * 1.1);
      ring.mesh.rotation.z += dt * speed;
      ring.mesh.rotation.x += dt * speed * 0.45;
      ring.mesh.scale.setScalar(1 + distraction * (0.38 + idx * 0.15));
      ring.mat.opacity = ring.baseOpacity * (1 - distraction * 0.25);
    });

    // Foreground 3D Gaze Reticle
    this.reticleMesh.position.x = lerp(this.reticleMesh.position.x, this.gazeOffset.x * 1.9, 0.18);
    this.reticleMesh.position.y = lerp(this.reticleMesh.position.y, -this.gazeOffset.y * 1.35, 0.18);
    this.reticleMesh.scale.setScalar(this.isFocused ? 1.0 : 1.45 + distraction * 0.7);
    this.reticleMat.color.setHex(this.isFocused ? 0x34d399 : 0xff3358);
  }

  updateParticles3D(dt, distraction) {
    const posAttr = this.particlesGeo.attributes.position;
    const colAttr = this.particlesGeo.attributes.color;
    const pos = posAttr.array;
    const col = colAttr.array;

    for (let i = 0; i < this.particleCount; i += 1) {
      const p = this.particleData[i];
      p.theta += p.speed * dt * (1 + distraction * 2.4);
      p.radius += p.radialVel * dt;
      p.radialVel *= Math.exp(-dt * 2.2);

      if (distraction > 0.18) {
        p.radius += distraction * dt * 2.2;
      } else {
        const targetR = 1.95 + (i % 7) * 0.22;
        p.radius = lerp(p.radius, targetR, dt * 0.9);
      }

      if (p.radius > 7.5 || p.radius < 1.15) {
        p.radius = 2.0 + Math.random() * 1.4;
        p.radialVel = 0;
      }

      const ix = i * 3;
      pos[ix] = p.radius * Math.sin(p.phi) * Math.cos(p.theta);
      pos[ix + 1] = p.radius * Math.cos(p.phi);
      pos[ix + 2] = p.radius * Math.sin(p.phi) * Math.sin(p.theta);

      if (distraction > 0.38 && i % 3 === 0) {
        col[ix] = 1.0;
        col[ix + 1] = 0.18;
        col[ix + 2] = 0.45;
      } else if (p.isAdd) {
        col[ix] = 0.0;
        col[ix + 1] = 0.9;
        col[ix + 2] = 1.0;
      } else {
        col[ix] = 1.0;
        col[ix + 1] = 0.34;
        col[ix + 2] = 0.1;
      }
    }

    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  updateShockwaves3D(dt, distraction) {
    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      const s = this.shockwaves[i];
      s.scale += s.speed * dt * (1 + distraction * 0.9);
      s.life -= dt * 0.85;
      s.mesh.scale.setScalar(s.scale);
      s.mat.opacity = Math.max(0, s.life * 0.72);
      if (s.life <= 0) {
        this.coreGroup.remove(s.mesh);
        s.geo.dispose();
        s.mat.dispose();
        this.shockwaves.splice(i, 1);
      }
    }
  }

  updateDOMFilters(distraction) {
    if (!this.canvasStage) return;
    if (distraction < 0.04) {
      this.canvasStage.style.filter = 'none';
    } else {
      const blurPx = (distraction * 5.8).toFixed(2);
      const contrast = (100 + distraction * 32).toFixed(0);
      const saturate = (100 + distraction * 55).toFixed(0);
      this.canvasStage.style.filter = `blur(${blurPx}px) contrast(${contrast}%) saturate(${saturate}%)`;
    }
  }

  updateSpotlight(now, distraction) {
    if (!this.activeSpotlight) {
      this.spawnNextSpotlight(now);
      return;
    }

    const s = this.activeSpotlight;
    const age = now - s.createdAt;
    if (age >= s.ttl) {
      s.el.remove();
      this.activeSpotlight = null;
      this.lastSpotlightEndedAt = now;
      return;
    }

    const fadeIn = clamp(age / 320, 0, 1);
    const fadeOut = clamp((s.ttl - age) / 480, 0, 1);
    const opacity = Math.min(fadeIn, fadeOut) * (1 - distraction * 0.25);
    const pctLeft = clamp(1 - age / s.ttl, 0, 1) * 100;

    s.el.style.opacity = opacity.toFixed(3);
    s.progressFillEl.style.width = `${pctLeft.toFixed(1)}%`;

    if (distraction > 0.16) {
      const chroma = (distraction * 7).toFixed(1);
      const blur = (distraction * 3.2).toFixed(2);
      const jitterX = (Math.random() - 0.5) * distraction * 18;
      const jitterY = (Math.random() - 0.5) * distraction * 12;
      s.el.style.transform = `translate(-50%, 0) translate3d(${jitterX.toFixed(1)}px, ${jitterY.toFixed(1)}px, 0)`;
      s.el.style.filter = `blur(${blur}px)`;
      s.el.style.textShadow = `${chroma}px 0 rgba(255,40,80,0.85), -${chroma}px 0 rgba(0,229,255,0.85)`;
      s.titleEl.textContent = scrambleText(s.rawTitle, distraction * 0.85);
      s.commentEl.textContent = scrambleText(s.rawComment, distraction * 0.82);
      s.editorEl.textContent = scrambleText(s.rawEditor, distraction * 0.7);
      s.deltaEl.textContent = scrambleText(s.rawDelta, distraction * 0.65);
    } else {
      s.el.style.transform = 'translate(-50%, 0)';
      s.el.style.filter = 'none';
      s.el.style.textShadow = 'none';
      if (s.titleEl.textContent !== s.rawTitle) s.titleEl.textContent = s.rawTitle;
      if (s.commentEl.textContent !== s.rawComment) s.commentEl.textContent = s.rawComment;
      if (s.editorEl.textContent !== s.rawEditor) s.editorEl.textContent = s.rawEditor;
      if (s.deltaEl.textContent !== s.rawDelta) s.deltaEl.textContent = s.rawDelta;
    }
  }
}
