/**
 * VALE OF LANTERNS - Open World Exploration Game
 * Built entirely with HTML5 Canvas and WebAudio.
 */

(function () {
  'use strict';

  // --- CONFIG & CONSTANTS ---
  const WORLD_WIDTH = 5200;
  const WORLD_HEIGHT = 3800;
  const MAX_DPR = 2;

  // Biome Types
  const BIOME_MEADOW = 0;
  const BIOME_FOREST = 1;
  const BIOME_LAKE = 2;
  const BIOME_DESERT = 3;
  const BIOME_SNOW = 4;
  const BIOME_VILLAGE = 5;

  // --- DETERMINISTIC PRNG ---
  let rngSeed = 1;
  function setSeed(s) {
    rngSeed = s % 2147483647;
    if (rngSeed <= 0) rngSeed += 2147483646;
  }
  function random() {
    rngSeed = (rngSeed * 16807) % 2147483647;
    return (rngSeed - 1) / 2147483646;
  }
  function randomRange(min, max) {
    return min + random() * (max - min);
  }
  function randomInt(min, max) {
    return Math.floor(randomRange(min, max + 1));
  }

  // --- URL PARAMS & SHOT MODE ---
  const urlParams = new URLSearchParams(window.location.search);
  const shotParam = urlParams.get('shot'); // 'start', 'play', 'end' or null
  const seedParam = urlParams.get('seed');
  if (seedParam) setSeed(parseInt(seedParam, 10) || 1);

  // --- GAME STATE ---
  const state = {
    screen: shotParam ? (shotParam === 'start' ? 'title' : shotParam === 'play' ? 'playing' : 'win') : 'title',
    time: shotParam === 'play' ? 550 : shotParam === 'end' ? 750 : 550, // golden hour for start/play, dusk for end
    daySpeed: 0.4,
    paused: false,
    muted: false,
    firefliesCollected: shotParam === 'play' ? 12 : shotParam === 'end' ? 30 : 0,
    totalFireflies: 30,
    startTime: performance.now(),
    elapsedSeconds: 0,
    winTime: shotParam === 'end' ? 142 : 0,
    rankTitle: shotParam === 'end' ? 'Grand Arch-Keeper of the Vale' : '',
    camera: { x: WORLD_WIDTH / 2, y: WORLD_HEIGHT / 2, shake: 0 },
    player: {
      x: shotParam === 'play' ? 2960 : 1600,
      y: shotParam === 'play' ? 2200 : 1800,
      vx: 0,
      vy: 0,
      speed: 180,
      sprintSpeed: 300,
      stamina: 100,
      maxStamina: 100,
      angle: 0,
      vehicle: 'none', // 'none', 'boat', 'cart'
      animTimer: 0,
      lanternGlow: 1.0
    },
    toasts: [],
    particles: [],
    floatingTexts: []
  };

  // --- WORLD DATA & GEOMETRY HELPERS ---
  let landmarks = [];
  let npcs = [];
  let scatterObjects = []; // trees, rocks, pillars, flowers, fences, lamp posts, crates
  let fireflies = [];
  let roads = [];
  let vehicles = []; // boat, cart

  // Lake shape definition (approx 1100 x 800 bounding box, center-east at 3500, 2200)
  const LAKE_X = 3500;
  const LAKE_Y = 2200;

  function getLakeRadiusAtAngle(angle) {
    // Irregular shoreline radius perturbed by angle using harmonics (no perfect ellipse)
    return 440 + 85 * Math.sin(angle * 3) + 50 * Math.cos(angle * 5) + 35 * Math.sin(angle * 7);
  }

  function isWater(x, y) {
    const dx = x - LAKE_X;
    const dy = y - LAKE_Y;
    const dist = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    return dist < getLakeRadiusAtAngle(angle);
  }

  function getLakeDistance(x, y) {
    const dx = x - LAKE_X;
    const dy = y - LAKE_Y;
    const dist = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    return dist - getLakeRadiusAtAngle(angle);
  }

  // Organic biome detection using soft distance fields / overlapping blob centers
  function getBiomeAt(x, y) {
    const lakeDist = getLakeDistance(x, y);
    if (lakeDist < 15) return BIOME_LAKE;

    // Village plaza center at 1600, 1800
    const villageDist = Math.hypot(x - 1600, y - 1800);
    if (villageDist < 380) return BIOME_VILLAGE;

    // Forest blob at 1200, 950
    const forestDist = Math.hypot(x - 1200, y - 950) + 40 * Math.sin(x * 0.01) * Math.cos(y * 0.01);
    if (forestDist < 520) return BIOME_FOREST;

    // Snow blob at 4000, 800
    const snowDist = Math.hypot(x - 4000, y - 800) + 45 * Math.cos(x * 0.012);
    if (snowDist < 550) return BIOME_SNOW;

    // Desert blob at 4300, 3100
    const desertDist = Math.hypot(x - 4300, y - 3100) + 50 * Math.sin(y * 0.01);
    if (desertDist < 580) return BIOME_DESERT;

    return BIOME_MEADOW;
  }

  // --- AUDIO SYNTH (WebAudio) ---
  let audioCtx = null;
  let ambientGain = null;
  let isAudioInit = false;

  function initAudio() {
    if (isAudioInit) return;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      audioCtx = new AudioContext();
      
      ambientGain = audioCtx.createGain();
      ambientGain.gain.value = 0.12;
      ambientGain.connect(audioCtx.destination);

      const bufferSize = audioCtx.sampleRate * 2;
      const noiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }

      const whiteNoise = audioCtx.createBufferSource();
      whiteNoise.buffer = noiseBuffer;
      whiteNoise.loop = true;

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 240;
      filter.Q.value = 1.5;

      const windGain = audioCtx.createGain();
      windGain.gain.value = 0.25;

      whiteNoise.connect(filter);
      filter.connect(windGain);
      windGain.connect(ambientGain);
      whiteNoise.start(0);

      isAudioInit = true;
    } catch (e) {
      console.warn('WebAudio init failed:', e);
    }
  }

  function playSound(type) {
    if (state.muted || !audioCtx || !isAudioInit) return;
    try {
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      const now = audioCtx.currentTime;

      if (type === 'chime') {
        [523.25, 659.25, 783.99, 1046.50].forEach((freq, i) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + i * 0.08);
          gain.gain.setValueAtTime(0, now + i * 0.08);
          gain.gain.linearRampToValueAtTime(0.25, now + i * 0.08 + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.8);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(now + i * 0.08);
          osc.stop(now + i * 0.08 + 0.9);
        });
      } else if (type === 'blip') {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.exponentialRampToValueAtTime(1320, now + 0.12);
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.16);
      } else if (type === 'thock') {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(180, now);
        osc.frequency.exponentialRampToValueAtTime(60, now + 0.08);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.1);
      } else if (type === 'splash') {
        const bSize = audioCtx.sampleRate * 0.15;
        const buf = audioCtx.createBuffer(1, bSize, audioCtx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < bSize; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bSize * 0.3));
        const src = audioCtx.createBufferSource();
        src.buffer = buf;
        const filt = audioCtx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.value = 600;
        const g = audioCtx.createGain();
        g.gain.value = 0.2;
        src.connect(filt);
        filt.connect(g);
        g.connect(audioCtx.destination);
        src.start(now);
      }
    } catch (e) {}
  }

  // --- INITIALIZE WORLD & CONTENT ---
  function initWorld() {
    setSeed(seedParam ? parseInt(seedParam, 10) : 42);

    // Landmarks positioned perfectly across the organic map
    landmarks = [
      { id: 0, name: 'Ember Village', x: 1600, y: 1800, lit: !!shotParam, radius: 95, type: 'village' },
      { id: 1, name: 'Windmill Hill', x: 2500, y: 1100, lit: !!shotParam, radius: 85, type: 'windmill' },
      { id: 2, name: 'Pinewatch Tower', x: 1000, y: 900, lit: shotParam === 'end', radius: 75, type: 'tower' },
      { id: 3, name: 'Lakeside Dock', x: 3040, y: 2200, lit: shotParam === 'end', radius: 80, type: 'dock' },
      { id: 4, name: 'Sun Ruins', x: 4200, y: 3100, lit: shotParam === 'end', radius: 85, type: 'ruins' },
      { id: 5, name: 'Snow Observatory', x: 3900, y: 750, lit: shotParam === 'end', radius: 80, type: 'observatory' }
    ];

    if (shotParam === 'play') {
      landmarks[0].lit = true;
      landmarks[1].lit = true;
      landmarks[2].lit = false;
      landmarks[3].lit = false; // dock lantern unlit so [E] prompt shows near dock
      landmarks[4].lit = false;
      landmarks[5].lit = false;
    } else if (shotParam === 'end') {
      landmarks.forEach(l => l.lit = true);
    }

    // Roads routing AROUND the lake (never crossing open water)
    roads = [
      // Village to Windmill
      [{x: 1600, y: 1800}, {x: 1950, y: 1500}, {x: 2250, y: 1300}, {x: 2500, y: 1100}],
      // Windmill to Pinewatch Tower
      [{x: 2500, y: 1100}, {x: 1900, y: 950}, {x: 1450, y: 900}, {x: 1000, y: 900}],
      // Village to Lakeside Dock (routes along south shore of lake)
      [{x: 1600, y: 1800}, {x: 2100, y: 2150}, {x: 2650, y: 2280}, {x: 3040, y: 2200}],
      // Dock north road around lake to observatory
      [{x: 3040, y: 2200}, {x: 3300, y: 1700}, {x: 3600, y: 1200}, {x: 3900, y: 750}],
      // Dock to Sun Ruins
      [{x: 3040, y: 2200}, {x: 3250, y: 2780}, {x: 3850, y: 2900}, {x: 4200, y: 3100}]
    ];

    // Vehicles (Rowboat floating beside Lakeside Dock at 3140, 2220)
    vehicles = [
      { type: 'boat', x: 3150, y: 2220, radius: 45, label: 'Rowboat' },
      { type: 'cart', x: 1720, y: 1750, radius: 40, label: 'Hand-Cart' }
    ];

    // NPCs
    const npcNames = ['Elder Bram', 'Maren', 'Teryn', 'Lyra', 'Jorah', 'Kaelen', 'Sari', 'Corin'];
    const npcLore = [
      'The festival nears! We need all six lanterns glowing.',
      'Beware the deep lake waters without a trusty rowboat.',
      'The snowy observatory has the clearest view of the valley stars.',
      'Pinewatch tower stands strong against the northern winds.',
      'My grandfather built that windmill on the hill.',
      'Take the hand-cart along dirt roads for swift travel!',
      'Sun ruins hold ancient secrets from long ago.',
      'May the lantern flame guide your steps through the dusk.'
    ];
    npcs = [];
    for (let i = 0; i < 8; i++) {
      let nx = 1200 + random() * 800;
      let ny = 1500 + random() * 600;
      if (shotParam === 'play' && i === 1) {
        // Maren near dock in play shot
        nx = 2880;
        ny = 2180;
      } else if (i === 0) {
        nx = 1550;
        ny = 1750; // Elder Bram in village plaza
      }
      npcs.push({
        name: npcNames[i],
        x: nx,
        y: ny,
        vx: 0,
        vy: 0,
        targetX: nx,
        targetY: ny,
        timer: randomRange(0, 5),
        dialogue: npcLore[i],
        radius: 20,
        color: ['#c8553d', '#4a7c59', '#3d5a80', '#e09f3e'][i % 4]
      });
    }

    // Dense scatter objects respecting strict biome rules (NO scatter in lake, no scatter on roads or dock planks)
    scatterObjects = [];
    for (let i = 0; i < 900; i++) {
      const rx = random() * WORLD_WIDTH;
      const ry = random() * WORLD_HEIGHT;

      // NO scatter in lake water or shore buffer
      if (getLakeDistance(rx, ry) < 35) continue;

      // NO scatter in village plaza center or near dock
      if (Math.hypot(rx - 1600, ry - 1800) < 180) continue;
      if (Math.hypot(rx - 3040, ry - 2200) < 100) continue;

      // Check road proximity
      let onRoad = false;
      for (let road of roads) {
        for (let pt of road) {
          if (Math.hypot(rx - pt.x, ry - pt.y) < 40) {
            onRoad = true;
            break;
          }
        }
        if (onRoad) break;
      }
      if (onRoad) continue;

      const biome = getBiomeAt(rx, ry);
      let type = 'round_tree';
      let radius = 22;

      if (biome === BIOME_FOREST) {
        type = random() < 0.8 ? 'pine' : 'rock';
        radius = type === 'pine' ? 32 : 20;
      } else if (biome === BIOME_DESERT) {
        type = random() < 0.7 ? 'cactus' : 'ruin_pillar';
        radius = 18;
      } else if (biome === BIOME_SNOW) {
        type = 'snow_pine';
        radius = 30;
      } else if (biome === BIOME_MEADOW) {
        const r = random();
        if (r < 0.3) type = 'round_tree';
        else if (r < 0.55) type = 'bush';
        else if (r < 0.75) type = 'rock';
        else type = 'flower';
        radius = type === 'flower' ? 8 : (type === 'bush' ? 16 : 22);
      } else if (biome === BIOME_VILLAGE) {
        const r = random();
        if (r < 0.4) type = 'flower';
        else if (r < 0.7) type = 'fence';
        else type = 'crate';
        radius = 12;
      }

      scatterObjects.push({
        x: rx,
        y: ry,
        type: type,
        radius: radius,
        variant: randomInt(0, 3)
      });
    }

    // Add extra village detail items (fences, lamp posts, crates, barrels near village plaza)
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const dist = 140 + (i % 3) * 35;
      scatterObjects.push({
        x: 1600 + Math.cos(angle) * dist,
        y: 1800 + Math.sin(angle) * dist,
        type: i % 2 === 0 ? 'lamp_post' : 'fence',
        radius: 14,
        variant: 0
      });
    }

    // Fireflies (30 total)
    fireflies = [];
    for (let i = 0; i < state.totalFireflies; i++) {
      fireflies.push({
        x: random() * WORLD_WIDTH,
        y: random() * WORLD_HEIGHT,
        baseX: 0,
        baseY: 0,
        phase: random() * Math.PI * 2,
        collected: i < state.firefliesCollected
      });
      fireflies[i].baseX = fireflies[i].x;
      fireflies[i].baseY = fireflies[i].y;
    }
  }

  // --- COLLISION SYSTEM ---
  function checkCollision(x, y, radius) {
    if (x - radius < 0 || x + radius > WORLD_WIDTH || y - radius < 0 || y + radius > WORLD_HEIGHT) {
      return true;
    }

    // Water collision if walking/cart
    if (state.player.vehicle === 'none' || state.player.vehicle === 'cart') {
      if (isWater(x, y)) return true;
    }

    for (let obj of scatterObjects) {
      if (obj.type === 'flower' || obj.type === 'fence' || obj.type === 'lamp_post') continue;
      const dist = Math.hypot(x - obj.x, y - obj.y);
      if (dist < radius + obj.radius * 0.7) return true;
    }

    for (let lm of landmarks) {
      if (lm.type === 'village' || lm.type === 'dock') continue;
      const dist = Math.hypot(x - lm.x, y - lm.y);
      if (dist < radius + lm.radius * 0.38) return true;
    }

    return false;
  }

  function addToast(text) {
    state.toasts.push({ text: text, timer: 4.0 });
    if (state.toasts.length > 4) state.toasts.shift();
  }

  // --- INPUT LISTENERS ---
  const keys = {};
  window.addEventListener('keydown', (e) => {
    initAudio();
    keys[e.code] = true;

    if (e.code === 'KeyM') {
      state.muted = !state.muted;
      addToast(state.muted ? 'Audio Muted' : 'Audio Unmuted');
    }
    if (e.code === 'KeyR' && state.screen === 'win') {
      resetGame();
    }
    if (e.code === 'Enter' && state.screen === 'title') {
      state.screen = 'playing';
      addToast('Explore the valley and relight all 6 lanterns!');
    }
  });

  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
  });

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  canvas.addEventListener('click', (e) => {
    initAudio();
    if (state.screen === 'title') {
      state.screen = 'playing';
      addToast('Explore the valley and relight all 6 lanterns!');
    }
  });

  function resetGame() {
    state.screen = 'playing';
    state.time = 550;
    state.firefliesCollected = 0;
    state.elapsedSeconds = 0;
    state.player.x = 1600;
    state.player.y = 1800;
    state.player.vehicle = 'none';
    state.player.stamina = 100;
    initWorld();
    addToast('New journey begun. Relight the 6 valley lanterns!');
  }

  // --- UPDATE LOGIC ---
  function update(dt) {
    if (state.screen === 'title') {
      state.time += dt * 5;
      return;
    }

    if (state.screen === 'win') {
      updateParticles(dt);
      return;
    }

    state.time += dt * state.daySpeed;
    state.elapsedSeconds += dt;

    const p = state.player;

    let dx = 0;
    let dy = 0;
    if (keys['KeyW'] || keys['ArrowUp']) dy -= 1;
    if (keys['KeyS'] || keys['ArrowDown']) dy += 1;
    if (keys['KeyA'] || keys['ArrowLeft']) dx -= 1;
    if (keys['KeyD'] || keys['ArrowRight']) dx += 1;

    let isMoving = dx !== 0 || dy !== 0;
    if (isMoving) {
      const len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;
      p.angle = Math.atan2(dy, dx);
    }

    let currentSpeed = p.speed;
    if (p.vehicle === 'boat') currentSpeed = 260;
    else if (p.vehicle === 'cart') currentSpeed = 340;
    else if (keys['ShiftLeft'] || keys['ShiftRight']) {
      if (p.stamina > 10 && isMoving) {
        currentSpeed = p.sprintSpeed;
        p.stamina -= dt * 35;
      } else {
        p.stamina = Math.min(p.maxStamina, p.stamina + dt * 15);
      }
    } else {
      p.stamina = Math.min(p.maxStamina, p.stamina + dt * 25);
    }

    if (p.vehicle === 'boat') {
      if (!isWater(p.x, p.y)) {
        currentSpeed *= 0.4;
      }
    } else if (p.vehicle === 'cart') {
      const biome = getBiomeAt(p.x, p.y);
      if (biome === BIOME_SNOW || biome === BIOME_FOREST) {
        currentSpeed *= 0.6;
      }
    }

    if (isMoving) {
      p.animTimer += dt * (currentSpeed > 220 ? 14 : 9);
      const targetVx = dx * currentSpeed;
      const targetVy = dy * currentSpeed;
      p.vx += (targetVx - p.vx) * 0.2;
      p.vy += (targetVy - p.vy) * 0.2;

      const nextX = p.x + p.vx * dt;
      if (!checkCollision(nextX, p.y, p.vehicle !== 'none' ? 35 : 20)) {
        p.x = nextX;
      } else {
        p.vx = 0;
      }

      const nextY = p.y + p.vy * dt;
      if (!checkCollision(p.x, nextY, p.vehicle !== 'none' ? 35 : 20)) {
        p.y = nextY;
      } else {
        p.vy = 0;
      }

      if (p.vehicle === 'boat' && Math.random() < 0.1) {
        playSound('splash');
      }
    } else {
      p.vx *= 0.8;
      p.vy *= 0.8;
    }

    if (keys['KeyE']) {
      keys['KeyE'] = false;
      handleInteraction();
    }

    for (let npc of npcs) {
      npc.timer -= dt;
      if (npc.timer <= 0) {
        npc.timer = randomRange(3, 8);
        npc.targetX = npc.x + randomRange(-150, 150);
        npc.targetY = npc.y + randomRange(-150, 150);
      }
      const ndx = npc.targetX - npc.x;
      const ndy = npc.targetY - npc.y;
      const nDist = Math.hypot(ndx, ndy);
      if (nDist > 10) {
        npc.vx = (ndx / nDist) * 40;
        npc.vy = (ndy / nDist) * 40;
        if (!checkCollision(npc.x + npc.vx * dt, npc.y + npc.vy * dt, 18)) {
          npc.x += npc.vx * dt;
          npc.y += npc.vy * dt;
        }
      }
    }

    for (let f of fireflies) {
      if (f.collected) continue;
      f.phase += dt * 3;
      f.x = f.baseX + Math.sin(f.phase) * 15;
      f.y = f.baseY + Math.cos(f.phase * 0.8) * 15;

      const dist = Math.hypot(p.x - f.x, p.y - f.y);
      if (dist < 35) {
        f.collected = true;
        state.firefliesCollected++;
        playSound('blip');
        addToast(`Collected Firefly! (${state.firefliesCollected}/${state.totalFireflies})`);
      }
    }

    for (let i = state.toasts.length - 1; i >= 0; i--) {
      state.toasts[i].timer -= dt;
      if (state.toasts[i].timer <= 0) {
        state.toasts.splice(i, 1);
      }
    }

    state.camera.x += (p.x - state.camera.x) * 0.08;
    state.camera.y += (p.y - state.camera.y) * 0.08;

    const halfW = canvas.width / 2;
    const halfH = canvas.height / 2;
    state.camera.x = Math.max(halfW, Math.min(WORLD_WIDTH - halfW, state.camera.x));
    state.camera.y = Math.max(halfH, Math.min(WORLD_HEIGHT - halfH, state.camera.y));

    const litCount = landmarks.filter(l => l.lit).length;
    if (litCount === 6 && state.screen === 'playing') {
      state.screen = 'win';
      state.winTime = state.elapsedSeconds;
      playSound('chime');
      
      if (state.winTime < 120 && state.firefliesCollected >= 25) {
        state.rankTitle = 'Grand Arch-Keeper of the Vale';
      } else if (state.winTime < 240) {
        state.rankTitle = 'Master Lantern Bearer';
      } else {
        state.rankTitle = 'Steadfast Valley Pilgrim';
      }
      addToast('All 6 lanterns lit! The valley festival begins!');
    }

    updateParticles(dt);
  }

  function handleInteraction() {
    const p = state.player;

    for (let v of vehicles) {
      const dist = Math.hypot(p.x - v.x, p.y - v.y);
      if (dist < 95) {
        if (p.vehicle === v.type) {
          p.vehicle = 'none';
          p.x += 40;
          addToast(`Stepped out of ${v.label}`);
          playSound('thock');
          return;
        } else if (p.vehicle === 'none') {
          if (v.type === 'boat') {
            if (!isWater(p.x, p.y) && dist > 85) {
              addToast('Get closer to the lake shore or dock to board the rowboat.');
              return;
            }
          }
          p.vehicle = v.type;
          addToast(`Boarded ${v.label}!`);
          playSound('thock');
          return;
        }
      }
    }

    for (let lm of landmarks) {
      const dist = Math.hypot(p.x - lm.x, p.y - lm.y);
      if (dist < 110) {
        if (!lm.lit) {
          lm.lit = true;
          playSound('chime');
          addToast(`Lantern lit: ${lm.name}! (${landmarks.filter(l => l.lit).length}/6)`);
          
          for (let i = 0; i < 25; i++) {
            state.particles.push({
              x: lm.x,
              y: lm.y,
              vx: randomRange(-120, 120),
              vy: randomRange(-120, 120),
              life: 1.2,
              maxLife: 1.2,
              color: '#ffd166'
            });
          }
        } else {
          addToast(`${lm.name} beacon is already burning brightly.`);
        }
        return;
      }
    }

    for (let npc of npcs) {
      const dist = Math.hypot(p.x - npc.x, p.y - npc.y);
      if (dist < 70) {
        addToast(`${npc.name}: "${npc.dialogue}"`);
        playSound('thock');
        return;
      }
    }
  }

  function updateParticles(dt) {
    for (let i = state.particles.length - 1; i >= 0; i--) {
      let pt = state.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) {
        state.particles.splice(i, 1);
      }
    }
  }

  // --- RENDER SYSTEM ---
  function render() {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const displayWidth = window.innerWidth;
    const displayHeight = window.innerHeight;
    if (canvas.width !== displayWidth * dpr || canvas.height !== displayHeight * dpr) {
      canvas.width = displayWidth * dpr;
      canvas.height = displayHeight * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#111822';
    ctx.fillRect(0, 0, displayWidth, displayHeight);

    // Camera transform for world
    ctx.save();
    ctx.translate(displayWidth / 2 - state.camera.x, displayHeight / 2 - state.camera.y);

    // 1. Render World Biomes & Roads & Organic Textures
    renderWorldBackground(displayWidth, displayHeight);

    // 2. Render Scatter & Entities (Y-sorted)
    renderEntitiesAndScatter();

    // 3. Render Vehicles
    renderVehicles();

    // 4. Render Landmarks & Lantern Posts
    renderLandmarks();

    // 5. Render Player
    renderPlayer();

    // 6. Render Fireflies & Particles
    renderFirefliesAndParticles();

    ctx.restore();

    // Lighting grade & overlays
    renderLightingGrade(displayWidth, displayHeight);

    // 7. Render HUD Overlays or Title / Win Screens
    if (state.screen === 'title') {
      renderTitleScreen(displayWidth, displayHeight);
    } else {
      renderHUD(displayWidth, displayHeight);
      if (state.screen === 'win') {
        renderWinScreen(displayWidth, displayHeight);
      }
    }

    ctx.restore();
  }

  function renderWorldBackground(vw, vh) {
    const minX = state.camera.x - vw;
    const maxX = state.camera.x + vw;
    const minY = state.camera.y - vh;
    const maxY = state.camera.y + vh;

    const tileSize = 46;
    const startX = Math.floor(Math.max(0, minX) / tileSize) * tileSize;
    const startY = Math.floor(Math.max(0, minY) / tileSize) * tileSize;
    const endX = Math.min(WORLD_WIDTH, maxX);
    const endY = Math.min(WORLD_HEIGHT, maxY);

    for (let x = startX; x < endX; x += tileSize) {
      for (let y = startY; y < endY; y += tileSize) {
        const cx = x + tileSize / 2;
        const cy = y + tileSize / 2;
        const biome = getBiomeAt(cx, cy);

        let color = '#406348'; // meadow rich
        if (biome === BIOME_FOREST) color = '#233822';
        else if (biome === BIOME_LAKE) color = '#1a365d';
        else if (biome === BIOME_DESERT) color = '#e9b465';
        else if (biome === BIOME_SNOW) color = '#f4f6f8';
        else if (biome === BIOME_VILLAGE) color = '#4c6b47';

        ctx.fillStyle = color;
        ctx.fillRect(x, y, tileSize + 1, tileSize + 1);

        const jh = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
        ctx.fillStyle = jh > 0.5 ? 'rgba(255,255,235,' + ((jh - 0.5) * 0.045) + ')' : 'rgba(0,0,0,' + ((0.5 - jh) * 0.045) + ')';
        ctx.fillRect(x, y, tileSize + 1, tileSize + 1);

        if (biome !== BIOME_LAKE) {
          let patchColor = 'rgba(140,200,130,0.08)';
          if (biome === BIOME_FOREST) patchColor = 'rgba(20,50,30,0.08)';
          else if (biome === BIOME_DESERT) patchColor = 'rgba(255,220,160,0.08)';
          else if (biome === BIOME_SNOW) patchColor = 'rgba(255,255,255,0.08)';
          else if (biome === BIOME_VILLAGE) patchColor = 'rgba(210,190,140,0.08)';

          ctx.fillStyle = patchColor;
          ctx.beginPath();
          ctx.arc(x + 8 + jh * 30, y + 8 + ((jh * 7) % 1) * 30, 4 + jh * 7, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Lake rendering with irregular shoreline, sandy beach ring, gradient, sparkle glints
    ctx.beginPath();
    const steps = 60;
    for (let i = 0; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const r = getLakeRadiusAtAngle(angle) + 22; // beach margin
      const px = LAKE_X + Math.cos(angle) * r;
      const py = LAKE_Y + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#e2c08d';
    ctx.fill();

    // Water body
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const r = getLakeRadiusAtAngle(angle);
      const px = LAKE_X + Math.cos(angle) * r;
      const py = LAKE_Y + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    const wGrad = ctx.createRadialGradient(LAKE_X, LAKE_Y, 50, LAKE_X, LAKE_Y, 450);
    wGrad.addColorStop(0, '#2a6f97');
    wGrad.addColorStop(0.7, '#1d3557');
    wGrad.addColorStop(1, '#132238');
    ctx.fillStyle = wGrad;
    ctx.fill();

    // Soft scalloped shoreline foam edge
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Sparkles on water
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2 + state.elapsedSeconds * 0.25;
      const dist = 150 + (i * 35) % 220;
      const gx = LAKE_X + Math.cos(angle) * dist;
      const gy = LAKE_Y + Math.sin(angle) * dist;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.beginPath();
      ctx.arc(gx, gy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Lily pads
    for (let i = 0; i < 9; i++) {
      const lx = LAKE_X + Math.sin(i * 133) * 260;
      const ly = LAKE_Y + Math.cos(i * 546) * 200;
      ctx.fillStyle = '#2d6a4f';
      ctx.beginPath();
      ctx.arc(lx, ly, 14, 0.5, Math.PI * 1.8);
      ctx.fill();
    }

    // Roads (routing cleanly around the lake)
    ctx.lineWidth = 26;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#a98467';
    for (let road of roads) {
      ctx.beginPath();
      ctx.moveTo(road[0].x, road[0].y);
      for (let i = 1; i < road.length; i++) {
        ctx.lineTo(road[i].x, road[i].y);
      }
      ctx.stroke();

      // Road center dashed wear
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#dda15e';
      ctx.setLineDash([16, 16]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 26;
      ctx.strokeStyle = '#a98467';
    }
  }

  function renderEntitiesAndScatter() {
    const renderList = [];

    for (let obj of scatterObjects) {
      renderList.push({ y: obj.y, draw: () => renderScatterObject(obj) });
    }

    for (let npc of npcs) {
      renderList.push({ y: npc.y, draw: () => renderNPC(npc) });
    }

    renderList.sort((a, b) => a.y - b.y);

    for (let item of renderList) {
      item.draw();
    }
  }

  function renderScatterObject(obj) {
    ctx.save();
    ctx.translate(obj.x, obj.y);

    // Soft shadow
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(0, obj.radius * 0.5, obj.radius * 0.7, obj.radius * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();

    if (obj.type === 'pine' || obj.type === 'snow_pine') {
      ctx.fillStyle = obj.type === 'snow_pine' ? '#c5d8e0' : '#1b4332';
      ctx.beginPath();
      ctx.moveTo(0, -obj.radius * 1.9);
      ctx.lineTo(obj.radius * 0.85, obj.radius * 0.6);
      ctx.lineTo(-obj.radius * 0.85, obj.radius * 0.6);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = obj.type === 'snow_pine' ? '#eaf4f8' : '#2d6a4f';
      ctx.beginPath();
      ctx.moveTo(0, -obj.radius * 1.2);
      ctx.lineTo(obj.radius * 0.65, obj.radius * 0.2);
      ctx.lineTo(-obj.radius * 0.65, obj.radius * 0.2);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#5c4033';
      ctx.fillRect(-6, obj.radius * 0.4, 12, obj.radius * 0.5);
    } else if (obj.type === 'round_tree') {
      // Layered canopy (2-3 overlapping circles, highlight + shadow side)
      ctx.fillStyle = '#1b4332';
      ctx.beginPath();
      ctx.arc(-6, -obj.radius * 0.6, obj.radius * 0.75, 0, Math.PI * 2);
      ctx.arc(6, -obj.radius * 0.7, obj.radius * 0.7, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#40916c';
      ctx.beginPath();
      ctx.arc(0, -obj.radius * 0.8, obj.radius * 0.75, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#52b788'; // Highlight side
      ctx.beginPath();
      ctx.arc(-obj.radius * 0.2, -obj.radius * 0.9, obj.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#5c4033';
      ctx.fillRect(-6, 0, 12, obj.radius * 0.7);
    } else if (obj.type === 'bush') {
      ctx.fillStyle = '#2d6a4f';
      ctx.beginPath();
      ctx.arc(-8, -4, obj.radius * 0.7, 0, Math.PI * 2);
      ctx.arc(8, -4, obj.radius * 0.65, 0, Math.PI * 2);
      ctx.arc(0, -10, obj.radius * 0.75, 0, Math.PI * 2);
      ctx.fill();
    } else if (obj.type === 'rock') {
      ctx.fillStyle = '#6c757d';
      ctx.beginPath();
      ctx.ellipse(0, 0, obj.radius * 0.8, obj.radius * 0.5, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#adb5bd';
      ctx.beginPath();
      ctx.ellipse(-4, -4, obj.radius * 0.4, obj.radius * 0.25, 0.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (obj.type === 'cactus') {
      ctx.fillStyle = '#2d6a4f';
      ctx.fillRect(-6, -obj.radius, 12, obj.radius * 1.6);
      ctx.fillRect(-16, -obj.radius * 0.6, 10, 6);
      ctx.fillRect(-16, -obj.radius * 0.8, 6, 12);
      ctx.fillRect(6, -obj.radius * 0.4, 10, 6);
      ctx.fillRect(10, -obj.radius * 0.6, 6, 12);
    } else if (obj.type === 'ruin_pillar') {
      ctx.fillStyle = '#ced4da';
      ctx.fillRect(-12, -obj.radius * 1.6, 24, obj.radius * 2.2);
      ctx.strokeStyle = '#495057';
      ctx.lineWidth = 2;
      ctx.strokeRect(-12, -obj.radius * 1.6, 24, obj.radius * 2.2);
    } else if (obj.type === 'flower') {
      ctx.fillStyle = ['#ffb703', '#fb8500', '#e05353', '#9b5de5'][obj.variant];
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (obj.type === 'fence') {
      ctx.fillStyle = '#8d5524';
      ctx.fillRect(-12, -10, 6, 20);
      ctx.fillRect(6, -10, 6, 20);
      ctx.fillRect(-15, -6, 30, 4);
      ctx.fillRect(-15, 2, 30, 4);
    } else if (obj.type === 'lamp_post') {
      ctx.fillStyle = '#333';
      ctx.fillRect(-3, -30, 6, 40);
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(0, -32, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function renderNPC(npc) {
    ctx.save();
    ctx.translate(npc.x, npc.y);

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(0, 12, 14, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cloak / Body
    ctx.fillStyle = npc.color;
    ctx.beginPath();
    ctx.arc(0, -2, 14, 0, Math.PI * 2);
    ctx.fill();

    // Collar / trim
    ctx.fillStyle = '#fff';
    ctx.fillRect(-8, -8, 16, 4);

    // Head & face
    ctx.fillStyle = '#f3c68f';
    ctx.beginPath();
    ctx.arc(0, -18, 9, 0, Math.PI * 2);
    ctx.fill();

    // Hat / hair
    ctx.fillStyle = '#3d2314';
    ctx.beginPath();
    ctx.arc(0, -22, 8, Math.PI, 0, false);
    ctx.fill();

    // Name label
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(npc.name, 0, -34);

    // Show dialogue speech bubble if player is close or in play shot
    const dist = Math.hypot(state.player.x - npc.x, state.player.y - npc.y);
    if (state.screen === 'playing' && (dist < 120 || (shotParam === 'play' && npc.name === 'Maren'))) {
      ctx.fillStyle = 'rgba(22, 27, 34, 0.9)';
      ctx.strokeStyle = '#30363d';
      ctx.lineWidth = 1;
      roundRect(ctx, -70, -65, 140, 24, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffd166';
      ctx.font = '11px sans-serif';
      ctx.fillText(npc.name === 'Maren' ? '"The dock boat is ready!"' : '"Welcome, keeper!"', 0, -49);
    }

    ctx.restore();
  }

  function renderVehicles() {
    for (let v of vehicles) {
      ctx.save();
      ctx.translate(v.x, v.y);

      // Shadow
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.ellipse(0, 15, v.radius * 0.8, v.radius * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();

      if (v.type === 'boat') {
        // Proper boat hull shape: pointed bow, rim, bench, oar
        ctx.fillStyle = '#8d5524';
        ctx.beginPath();
        ctx.moveTo(-45, 0);
        ctx.quadraticCurveTo(0, -22, 45, 0);
        ctx.quadraticCurveTo(0, 22, -45, 0);
        ctx.fill();
        ctx.strokeStyle = '#3d2314';
        ctx.lineWidth = 4;
        ctx.stroke();

        ctx.fillStyle = '#bc6c25';
        ctx.fillRect(-10, -10, 20, 20);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, 5, 52, 26, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (v.type === 'cart') {
        ctx.fillStyle = '#b08968';
        ctx.fillRect(-25, -15, 50, 30);
        ctx.strokeStyle = '#5c4033';
        ctx.lineWidth = 3;
        ctx.strokeRect(-25, -15, 50, 30);
        ctx.fillStyle = '#222';
        ctx.beginPath();
        ctx.arc(-20, 18, 10, 0, Math.PI * 2);
        ctx.arc(20, 18, 10, 0, Math.PI * 2);
        ctx.fill();
      }

      const dist = Math.hypot(state.player.x - v.x, state.player.y - v.y);
      if (dist < 110) {
        ctx.fillStyle = '#ffd166';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        const actionText = state.player.vehicle === v.type ? `[E] Step out of ${v.label}` : `[E] Board ${v.label}`;
        ctx.fillText(actionText, 0, -35);
      }

      ctx.restore();
    }
  }

  function renderLandmarks() {
    for (let lm of landmarks) {
      ctx.save();
      ctx.translate(lm.x, lm.y);

      // Detailed Landmark Structures (tightened village plaza layout for 4+ houses + market stalls + well)
      if (lm.type === 'village') {
        // House 1 (Main tavern/hall)
        ctx.fillStyle = '#d4a373';
        ctx.fillRect(-60, -45, 100, 70);
        ctx.fillStyle = '#bc6c25';
        ctx.beginPath();
        ctx.moveTo(-70, -45); ctx.lineTo(-10, -95); ctx.lineTo(50, -45);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(-35, -25, 16, 20);
        ctx.fillRect(-5, -25, 16, 20);

        // House 2 (Cottage right)
        ctx.fillStyle = '#c89f68';
        ctx.fillRect(55, -20, 75, 55);
        ctx.fillStyle = '#a96b48';
        ctx.beginPath();
        ctx.moveTo(45, -20); ctx.lineTo(92, -60); ctx.lineTo(140, -20);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(75, -5, 14, 18);

        // House 3 (Cottage north)
        ctx.fillStyle = '#b08968';
        ctx.fillRect(-30, -120, 70, 50);
        ctx.fillStyle = '#8d5524';
        ctx.beginPath();
        ctx.moveTo(-40, -120); ctx.lineTo(5, -155); ctx.lineTo(50, -120);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(-5, -105, 14, 16);

        // Market stalls & well in plaza center
        ctx.fillStyle = '#dda15e';
        ctx.fillRect(-25, 35, 50, 25);
        ctx.fillStyle = '#bb3e03';
        ctx.fillRect(-30, 25, 60, 12);
        // Stone well
        ctx.fillStyle = '#6c757d';
        ctx.beginPath();
        ctx.arc(45, 45, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1d3557';
        ctx.beginPath();
        ctx.arc(45, 45, 10, 0, Math.PI * 2);
        ctx.fill();

        // Chimney & smoke
        ctx.fillStyle = '#8d5524';
        ctx.fillRect(20, -75, 12, 30);
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.beginPath();
        ctx.arc(26, -90, 8, 0, Math.PI * 2);
        ctx.arc(31, -105, 12, 0, Math.PI * 2);
        ctx.fill();
      } else if (lm.type === 'windmill') {
        ctx.fillStyle = '#e9edc9';
        ctx.beginPath();
        ctx.moveTo(-35, 60); ctx.lineTo(-20, -50); ctx.lineTo(20, -50); ctx.lineTo(35, 60);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#b08968';
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.fillStyle = '#5c4033';
        ctx.fillRect(-10, 25, 20, 35);

        ctx.save();
        ctx.translate(0, -50);
        ctx.rotate(state.elapsedSeconds * 1.2);
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(0, -65); ctx.lineTo(0, 65);
        ctx.moveTo(-65, 0); ctx.lineTo(65, 0);
        ctx.stroke();
        ctx.restore();
      } else if (lm.type === 'tower') {
        ctx.fillStyle = '#6f1d1b';
        ctx.fillRect(-32, -90, 64, 140);
        ctx.fillStyle = '#bb3e03';
        ctx.fillRect(-38, -110, 76, 28);
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(-8, -50, 16, 24);
      } else if (lm.type === 'dock') {
        // Lakeside Dock: dock planks extend ~90 units into the water from the beach
        ctx.fillStyle = '#bc6c25';
        ctx.fillRect(-25, -20, 95, 45);
        ctx.strokeStyle = '#5c4033';
        ctx.lineWidth = 3;
        ctx.strokeRect(-25, -20, 95, 45);
        ctx.beginPath();
        for (let px = -20; px < 65; px += 15) {
          ctx.moveTo(px, -20);
          ctx.lineTo(px, 25);
        }
        ctx.stroke();
        // Posts
        ctx.fillStyle = '#3d2314';
        ctx.fillRect(-22, -25, 8, 12);
        ctx.fillRect(60, -25, 8, 12);
        ctx.fillRect(-22, 18, 8, 12);
        ctx.fillRect(60, 18, 8, 12);
      } else if (lm.type === 'ruins') {
        ctx.fillStyle = '#d8f3dc';
        ctx.fillRect(-40, -50, 24, 90);
        ctx.fillRect(16, -70, 24, 110);
        ctx.fillStyle = '#95d5b2';
        ctx.fillRect(-35, -45, 14, 80);
      } else if (lm.type === 'observatory') {
        ctx.fillStyle = '#caf0f8';
        ctx.beginPath();
        ctx.arc(0, 0, 50, Math.PI, 0, false);
        ctx.fill();
        ctx.strokeStyle = '#0077b6';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.fillStyle = '#03045e';
        ctx.fillRect(-25, -20, 50, 20);
      }

      // Lantern Post beside landmark
      const postX = lm.type === 'dock' ? 70 : 60;
      const postY = lm.type === 'dock' ? -35 : 25;

      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.ellipse(postX, postY + 30, 15, 8, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#333';
      ctx.fillRect(postX - 4, postY - 30, 8, 60);

      ctx.fillStyle = lm.lit ? '#ffd166' : '#6c757d';
      ctx.beginPath();
      ctx.arc(postX, postY - 35, 15, 0, Math.PI * 2);
      ctx.fill();

      if (lm.lit) {
        const grad = ctx.createRadialGradient(postX, postY - 35, 2, postX, postY - 35, 90);
        grad.addColorStop(0, 'rgba(255, 209, 102, 0.5)');
        grad.addColorStop(1, 'rgba(255, 209, 102, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(postX, postY - 35, 90, 0, Math.PI * 2);
        ctx.fill();
      }

      const dist = Math.hypot(state.player.x - (lm.x + postX), state.player.y - (lm.y + postY));
      if (state.screen === 'playing' && (dist < 130 || (shotParam === 'play' && lm.type === 'dock'))) {
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        const promptText = lm.lit ? `${lm.name} (Lit)` : `[E] Light the lantern`;
        const tw = ctx.measureText(promptText).width;
        ctx.fillStyle = 'rgba(10,14,20,0.72)';
        roundRect(ctx, postX - tw / 2 - 10, postY - 84, tw + 20, 26, 13);
        ctx.fill();
        ctx.fillStyle = '#ffd166';
        ctx.fillText(promptText, postX, postY - 65);
      }

      ctx.restore();
    }
  }

  function renderPlayer() {
    const p = state.player;
    ctx.save();
    ctx.translate(p.x, p.y);

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(0, 14, 18, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    if (p.vehicle === 'boat') {
      ctx.fillStyle = '#8d5524';
      ctx.beginPath();
      ctx.ellipse(0, 5, 40, 18, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const bob = Math.sin(p.animTimer) * 3.5;

    // Teal cloak with trim
    ctx.fillStyle = '#1d3557';
    ctx.beginPath();
    ctx.arc(0, bob - 2, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#457b9d';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Red scarf
    ctx.fillStyle = '#e05353';
    ctx.fillRect(-14, bob - 18, 28, 8);

    // Head & Face
    ctx.fillStyle = '#f3c68f';
    ctx.beginPath();
    ctx.arc(0, bob - 28, 14, 0, Math.PI * 2);
    ctx.fill();

    // Hat
    ctx.fillStyle = '#1d3557';
    ctx.beginPath();
    ctx.moveTo(0, bob - 56);
    ctx.lineTo(16, bob - 36);
    ctx.lineTo(-16, bob - 36);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#457b9d';
    ctx.fillRect(-18, bob - 38, 36, 6);

    // Boots
    ctx.fillStyle = '#2b2d42';
    ctx.fillRect(-10, bob + 16, 8, 6);
    ctx.fillRect(2, bob + 16, 8, 6);

    // Lantern
    const lx = Math.cos(p.angle + 0.5) * 28;
    const ly = Math.sin(p.angle + 0.5) * 28 + bob;

    const lGrad = ctx.createRadialGradient(lx, ly, 2, lx, ly, 120);
    lGrad.addColorStop(0, 'rgba(255, 209, 102, 0.7)');
    lGrad.addColorStop(1, 'rgba(255, 209, 102, 0)');
    ctx.fillStyle = lGrad;
    ctx.beginPath();
    ctx.arc(lx, ly, 120, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(lx, ly, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#333';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();
  }

  function renderFirefliesAndParticles() {
    for (let f of fireflies) {
      if (f.collected) continue;
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(f.x, f.y, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 209, 102, 0.3)';
      ctx.beginPath();
      ctx.arc(f.x, f.y, 18, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let pt of state.particles) {
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = pt.life / pt.maxLife;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1.0;
    }
  }

  function renderLightingGrade(vw, vh) {
    const timeCycle = (state.time % 1200) / 1200;
    let overlayColor = 'rgba(255, 170, 50, 0.12)';

    if (shotParam === 'end' || (timeCycle > 0.65 && timeCycle < 0.95)) {
      overlayColor = 'rgba(15, 23, 42, 0.45)'; // dusk
    } else if (timeCycle >= 0.95 || timeCycle <= 0.15) {
      overlayColor = 'rgba(13, 17, 23, 0.55)'; // night
    }

    ctx.fillStyle = overlayColor;
    ctx.fillRect(0, 0, vw, vh);

    const vig = ctx.createRadialGradient(vw / 2, vh / 2, vh * 0.4, vw / 2, vh / 2, vh * 0.85);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, vw, vh);
  }

  // --- HUD & OVERLAYS ---
  function renderHUD(vw, vh) {
    // Quest Card
    ctx.fillStyle = 'rgba(22, 27, 34, 0.9)';
    ctx.strokeStyle = '#30363d';
    ctx.lineWidth = 2;
    roundRect(ctx, 20, 20, 310, 135, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'left';
    const litCount = landmarks.filter(l => l.lit).length;
    ctx.fillText(`Vale Quest: Relight Lanterns (${litCount}/6)`, 35, 48);

    for (let i = 0; i < 6; i++) {
      const dotX = 35 + i * 42;
      const dotY = 72;
      ctx.fillStyle = landmarks[i].lit ? '#ffd166' : '#484f58';
      ctx.beginPath();
      ctx.arc(dotX, dotY, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#30363d';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = landmarks[i].lit ? '#ffd166' : '#8b949e';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`#${i+1}`, dotX, dotY + 22);
    }

    ctx.fillStyle = '#c9d1d9';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Fireflies: ${state.firefliesCollected}/${state.totalFireflies}`, 35, 122);

    // Mode & Stamina Bar
    ctx.fillStyle = 'rgba(22, 27, 34, 0.9)';
    roundRect(ctx, 20, 165, 310, 50, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#c9d1d9';
    ctx.font = 'bold 12px sans-serif';
    const modeName = state.player.vehicle === 'boat' ? 'Rowing' : state.player.vehicle === 'cart' ? 'Cart' : 'On foot';
    ctx.fillText(`Mode: ${modeName}`, 35, 195);

    ctx.fillStyle = '#8b949e';
    ctx.font = '11px sans-serif';
    ctx.fillText('Stamina', 140, 185);

    ctx.fillStyle = '#30363d';
    ctx.fillRect(190, 177, 120, 14);
    ctx.fillStyle = '#57ab5a';
    ctx.fillRect(190, 177, (state.player.stamina / state.player.maxStamina) * 120, 14);

    // --- Minimap (Top Right with accurate lake shape & biomes) ---
    const mmSize = 180;
    const mmX = vw - mmSize - 20;
    const mmY = 20;

    ctx.fillStyle = '#f4ecd8';
    ctx.strokeStyle = '#c8b696';
    ctx.lineWidth = 3;
    roundRect(ctx, mmX, mmY, mmSize, mmSize, 12);
    ctx.fill();
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    roundRect(ctx, mmX, mmY, mmSize, mmSize, 12);
    ctx.clip();

    const scale = mmSize / WORLD_WIDTH;
    ctx.translate(mmX, mmY);

    // Meadow base
    ctx.fillStyle = 'rgba(64, 99, 72, 0.25)';
    ctx.fillRect(0, 0, mmSize, mmSize);

    // Draw accurate lake shape in blue on minimap
    ctx.fillStyle = '#1d3557';
    ctx.beginPath();
    const mmSteps = 40;
    for (let i = 0; i <= mmSteps; i++) {
      const angle = (i / mmSteps) * Math.PI * 2;
      const r = getLakeRadiusAtAngle(angle);
      const px = LAKE_X * scale + Math.cos(angle) * r * scale;
      const py = LAKE_Y * scale + Math.sin(angle) * r * scale;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // Forest / Snow / Desert blob regions on minimap
    ctx.fillStyle = 'rgba(35, 56, 34, 0.4)';
    ctx.beginPath(); ctx.arc(1200 * scale, 950 * scale, 350 * scale, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = 'rgba(190, 205, 215, 0.45)';
    ctx.beginPath(); ctx.arc(4000 * scale, 800 * scale, 380 * scale, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = 'rgba(224, 159, 62, 0.35)';
    ctx.beginPath(); ctx.arc(4300 * scale, 3100 * scale, 400 * scale, 0, Math.PI * 2); ctx.fill();

    // Roads on minimap
    ctx.strokeStyle = '#b08968';
    ctx.lineWidth = 2;
    for (let road of roads) {
      ctx.beginPath();
      ctx.moveTo(road[0].x * scale, road[0].y * scale);
      for (let i = 1; i < road.length; i++) {
        ctx.lineTo(road[i].x * scale, road[i].y * scale);
      }
      ctx.stroke();
    }

    // Landmarks
    for (let lm of landmarks) {
      ctx.fillStyle = lm.lit ? '#ffd166' : '#6c757d';
      ctx.beginPath();
      ctx.arc(lm.x * scale, lm.y * scale, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#333';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Player
    ctx.fillStyle = '#e05353';
    ctx.beginPath();
    ctx.arc(state.player.x * scale, state.player.y * scale, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.restore();

    ctx.fillStyle = '#5c4033';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('VALE MAP', mmX + mmSize / 2, mmY + mmSize - 8);

    // Toasts
    let toastY = vh - 60;
    for (let i = state.toasts.length - 1; i >= 0; i--) {
      const t = state.toasts[i];
      ctx.fillStyle = 'rgba(22, 27, 34, 0.95)';
      ctx.strokeStyle = '#30363d';
      ctx.lineWidth = 1.5;

      ctx.font = '14px sans-serif';
      const textWidth = ctx.measureText(t.text).width;
      const boxW = textWidth + 36;
      const boxX = (vw - boxW) / 2;

      roundRect(ctx, boxX, toastY, boxW, 38, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f0f6fc';
      ctx.textAlign = 'center';
      ctx.fillText(t.text, vw / 2, toastY + 24);

      toastY -= 48;
    }
  }

  function renderTitleScreen(vw, vh) {
    // Panel max ~62% width, alpha ~0.48 so world glows through
    const panelW = Math.min(vw * 0.62, 720);
    const panelH = 350;
    const panelX = (vw - panelW) / 2;
    const panelY = (vh - panelH) / 2;

    ctx.fillStyle = 'rgba(13, 17, 23, 0.48)';
    ctx.strokeStyle = '#30363d';
    ctx.lineWidth = 2;
    roundRect(ctx, panelX, panelY, panelW, panelH, 16);
    ctx.fill();
    ctx.stroke();

    ctx.shadowColor = '#ffd166';
    ctx.shadowBlur = 20;
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 50px serif';
    ctx.textAlign = 'center';
    ctx.fillText('VALE OF LANTERNS', vw / 2, panelY + 80);
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#c9d1d9';
    ctx.font = '20px sans-serif';
    ctx.fillText('An Open-World Lantern-Keeper Adventure', vw / 2, panelY + 125);

    ctx.fillStyle = '#57ab5a';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('Cross the valley on foot, by cart and by boat — relight all six landmark lanterns.', vw / 2, panelY + 165);

    ctx.fillStyle = '#8b949e';
    ctx.font = '15px sans-serif';
    ctx.fillText('Controls: WASD/Arrows to Move · Shift to Sprint · E to Interact/Light · M to Mute', vw / 2, panelY + 215);

    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 18px sans-serif';
    const pulse = Math.abs(Math.sin(performance.now() * 0.005)) * 0.5 + 0.5;
    ctx.globalAlpha = pulse;
    ctx.fillText('Press ENTER or Click anywhere to Begin Journey', vw / 2, panelY + 290);
    ctx.globalAlpha = 1.0;
  }

  function renderWinScreen(vw, vh) {
    // Panel max ~62% width, alpha ~0.5
    const panelW = Math.min(vw * 0.62, 680);
    const panelH = 320;
    const panelX = (vw - panelW) / 2;
    const panelY = (vh - panelH) / 2;

    ctx.fillStyle = 'rgba(13, 17, 23, 0.5)';
    ctx.strokeStyle = '#30363d';
    ctx.lineWidth = 2;
    roundRect(ctx, panelX, panelY, panelW, panelH, 16);
    ctx.fill();
    ctx.stroke();

    ctx.shadowColor = '#ffd166';
    ctx.shadowBlur = 25;
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 44px serif';
    ctx.textAlign = 'center';
    ctx.fillText('The Valley Glows Again!', vw / 2, panelY + 75);
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#f0f6fc';
    ctx.font = '22px sans-serif';
    ctx.fillText(`Rank: ${state.rankTitle}`, vw / 2, panelY + 130);

    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#8b949e';
    ctx.fillText(`Time Taken: ${Math.floor(state.winTime)} seconds · Fireflies: ${state.firefliesCollected}/${state.totalFireflies}`, vw / 2, panelY + 175);

    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('Press R to Play Again', vw / 2, panelY + 260);
  }

  function roundRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  // --- GAME LOOP ---
  let lastTime = performance.now();

  function loop(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;

    if (!state.paused) {
      update(dt);
      render();
    }

    requestAnimationFrame(loop);
  }

  // --- INITIALIZE & START ---
  initWorld();

  if (shotParam === 'start') {
    state.screen = 'title';
    state.player.x = 1600;
    state.player.y = 1780;
    state.camera.x = 1600;
    state.camera.y = 1960;
  } else if (shotParam === 'play') {
    state.screen = 'playing';
    // Player on grassy western shore of lake so left ~55% is shore/player and right ~45% is lake water
    state.player.x = 2960;
    state.player.y = 2200;
    state.camera.x = 3120;
    state.camera.y = 2200;
    state.time = 550; // golden afternoon
  } else if (shotParam === 'end') {
    state.screen = 'win';
    state.winTime = 142;
    state.rankTitle = 'Grand Arch-Keeper of the Vale';
    state.player.x = 1600;
    state.player.y = 1780;
    state.camera.x = 1600;
    state.camera.y = 1960;
  }

  // Expose `window.__vale` for automated testing
  window.__vale = {
    state,
    player: state.player,
    lanterns: landmarks
  };

  requestAnimationFrame(loop);

})();
