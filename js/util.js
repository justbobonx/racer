/*
  RaCer.js (BattleCart 3000 - WebGL 2 Vector Edition)

  Created by: @justme_3k with help from Grok.

  Date: March 12, 2025 (WebGL 2 Vector + Pluggable Track Generator refactor)

  Full Summary:
    BattleCart 3000 rendered natively through VecGL (zero-library WebGL 2 vector
    engine) with an all-vector HUD, built-in vector stroke font, retained static
    track mesh, appendable dynamic skid/scorch mesh, and pluggable track
    generators via TrackGenerators. Controls use Controllers from input.js.
*/

gt = globalThis;
PI = Math.PI;
PI2 = Math.PI * 2;
ud = undefined;
rando = Math.random;

// WebGL 2 Vector Engine
const vgl = new VecGL({ antialias: true });
vgl.defineLayers(['bg', 'walls', 'world', 'fx', 'hud']);
const canvas = vgl.canvas;

// Pluggable track generator selection & retained GPU meshes
let activeTrackGeneratorId = 'loop';
let currentTrack = null;
let trackMesh = null;
let trackMarksLayer = null;

// Pre-sampled reusable vector shapes (curves sampled once at startup)
const CLOUD_POINTS = vgl.path()
  .moveTo(0.57, -2.18)
  .quadraticCurveTo(-0.29, -3.60, -1.22, -2.11, 8)
  .quadraticCurveTo(-3.25, -2.46, -2.38, -0.44, 8)
  .quadraticCurveTo(-4.25, 1.01, -2.12, 1.50, 8)
  .quadraticCurveTo(-1.75, 3.22, -0.29, 2.40, 8)
  .quadraticCurveTo(1.21, 3.54, 1.50, 1.98, 8)
  .quadraticCurveTo(3.42, 1.67, 2.46, 0.35, 8)
  .quadraticCurveTo(3.75, -0.85, 2.07, -1.47, 8)
  .quadraticCurveTo(1.91, -2.97, 0.57, -2.18, 8)
  .closePath().points;

const BUSH_POINTS = vgl.path()
  .moveTo(-3.39, -2.05)
  .quadraticCurveTo(-7.73, -1.89, -4.43, 1.02, 8)
  .quadraticCurveTo(-6.72, 4.99, -1.80, 3.89, 8)
  .quadraticCurveTo(0.58, 7.65, 2.26, 3.80, 8)
  .quadraticCurveTo(7.27, 4.12, 4.54, 0.18, 8)
  .quadraticCurveTo(7.09, -3.19, 2.63, -2.80, 8)
  .quadraticCurveTo(2.39, -6.58, -0.47, -3.99, 8)
  .quadraticCurveTo(-4.10, -5.84, -3.39, -2.05, 8)
  .closePath().points;

const EXPLOSION_POINTS = [
  { x: -0.40, y: -3.63 },
  { x: 3.60, y: -8.87 },
  { x: 3.41, y: -2.79 },
  { x: 10.47, y: -1.12 },
  { x: 3.85, y: 1.39 },
  { x: 4.72, y: 8.48 },
  { x: 0.14, y: 3.53 },
  { x: -5.02, y: 8.04 },
  { x: -2.95, y: 1.64 },
  { x: -9.53, y: 1.86 },
  { x: -3.53, y: -1.48 },
  { x: -6.29, y: -6.65 }
];

window.addEventListener('resize', () => {
  vgl.resizeToFullscreen();
  if (typeof camera !== 'undefined' && camera && trackBoundingBox) {
    if (gameState === 'stopped') {
      camera.updateZoomLevel('title');
    }
  }
});
let bgEffects = [];
let fgEffects = [];
let bgObjects = [];
let fgObjects = [];
let shapeCenterX, shapeCenterY;

let lastTime = performance.now();
let lastUpdateTime = performance.now();
let gameElapsedTime = 0;

const targetUPS = 60;
const updateInterval = 1000 / targetUPS;

let targetFPS = 60;
let frameCount = 0;
let fps = 0;
let lastFPSUpdate = performance.now();
let lastDeltaTime = 0;

let zoomEffect = 0;
let simSpeedEffect = 0
let targetZoomEffect = 0;
let targetSimSpeedEffect = 0;
const maxZoomEffect = 3;
const minSimSpeedEffect = -0.5;
const effectTransitionRate = 1;
const effectSnapBackRate = 5;

const toMPH = 0.681818;

let gameState = 'stopped'; // 'stopped', 'running', 'paused'

let countdownStartTime = 0;
let countdownPhase = 0;
let greenFadeStart = 0;
let randomWaitDuration = 0;

const controllers = new Controllers();
let playerCarIndex = 0; // Index of the car controlled by the player

function getLocalStorage(key, defaultValue, parseFunc = v => v) {
  const value = localStorage.getItem(key);
  return value != null ? parseFunc(value) : defaultValue;
}

let guiLevel = getLocalStorage('racierGuiLevel', 'info', v => ['info', 'off', 'debug'].includes(v) ? v : 'info');
let zoomCari = getLocalStorage('zoomCari', 0, parseInt);
let simSpeedFactor = getLocalStorage('racierSimSpeed', 1, parseFloat);

const guiLevels = ['info', 'off', 'debug'];

// Per-layer vector effects: silhouettes on 'world' (trees & cars), bloom on 'fx' (sparks/bullets/explosions)
let OUTLINE_ENABLED = true;
const OUTLINE_COLOR = '#061208';
const OUTLINE_ALPHA = 0.85;
const OUTLINE_THICKNESS = 1.5;        // screen pixels (scaled by DPR)
const OUTLINE_ALPHA_THRESHOLD = 0.75; // ignores semi-transparent shadows

let GLOW_ENABLED = true;
const GLOW_STRENGTH = 0.9;
const GLOW_THRESHOLD = 0.55;
const GLOW_RADIUS = 2.5;

// Shader presets (G cycles) and pixel size ([ and ])
const vecShaders = new VecShaders(vgl);
const shaderPresetCycle = ['off', 'crt', 'crt_heavy', 'slats', 'crt_slats', 'world_slats'];
let currentShaderPreset = 'off';
let shaderPixelSize = getLocalStorage('racerShaderPixelSize', 3, v => {
  const n = parseFloat(v);
  return isFinite(n) ? Math.max(1, Math.min(8, n)) : 3;
});
let shaderNoticeTimer = 0;
let cameraNoticeTimer = 0;
let cameraNoticeText = '';

function showHudNotice(text) {
  cameraNoticeText = text;
  cameraNoticeTimer = 2.5;
}

function applyShaderPixelSize() {
  for (const e of vecShaders.getEntries()) {
    if (e.params && 'pixel_size' in e.params) vecShaders.setParam(e.id, 'pixel_size', shaderPixelSize);
  }
}

function applyWorldEffects() {
  vecShaders.remove('world_outline');
  vecShaders.remove('fx_glow');
  if (OUTLINE_ENABLED) {
    vecShaders.add('outline', {
      thickness: OUTLINE_THICKNESS,
      color: OUTLINE_COLOR,
      alpha: OUTLINE_ALPHA,
      threshold: OUTLINE_ALPHA_THRESHOLD
    }, { id: 'world_outline', target: 'world', mix: 100 });
  }
  if (GLOW_ENABLED) {
    vecShaders.add('bloom', {
      strength: GLOW_STRENGTH,
      threshold: GLOW_THRESHOLD,
      radius: GLOW_RADIUS
    }, { id: 'fx_glow', target: 'fx', mix: 100 });
  }
  // Keep preset name intact so G cycling and HUD status stay accurate
  vecShaders.presetName = currentShaderPreset;
}

function setShaderPreset(name) {
  if (!vecShaders.applyPreset(name)) return;
  currentShaderPreset = name;
  applyShaderPixelSize();
  applyWorldEffects();
  localStorage.setItem('racerShaderPreset', name);
  shaderNoticeTimer = 2.5;
}
setShaderPreset(getLocalStorage('racerShaderPreset', 'off', v => shaderPresetCycle.includes(v) ? v : 'off'));
shaderNoticeTimer = 0;
function shaderStatusText() {
  const name = currentShaderPreset || vecShaders.getPresetName() || 'custom';
  const px = vecShaders.getPixelSize();
  return `Shader: ${name}` + (px !== null ? ` px ${px}` : '');
}

const stateColors = {
  'Avoid Nr': '#ffcccc',
  'Avoid Md': '#ffff99',
  'Turning W': '#ccffcc',
  'Turning P': '#ccffcc',
  'Cruising': '#99ff99',
  'Drift In': '#66ddff',
  'Hook Up': '#cc99ff',
  'Brake Drift': '#ff9944',
  'Dead': '#aaaaaa',
  'Player': '#ff99ff' // Added for player-controlled car
};

const lastNameFirstParts = [
  "Mc", "O'", "Van", "De", "La", "Mac", "Fitz", "San", "Di", "Le",
  "St", "Ben", "Al", "Du", "Ter", "Von", "Bar", "Car", "John", "Wil",
  "Thom", "Har", "Ro", "El", "Gar", "Per", "Mor", "Jen", "Kil", "Nor"
];

const lastNameLastParts = [
  "son", "sen", "berg", "man", "ski", "ton", "ley", "ard", "ers", "ett",
  "more", "ford", "well", "kins", "nell", "hart", "wood", "land", "cox", "right",
  "stone", "field", "brook", "ridge", "smith", "port", "hill", "burn", "dale", "quist"
];

gt.addEventListener('keydown', (event) => {
  if (sound) sound.resume();
  if (event.key.toLowerCase() === 'm') {
    event.preventDefault();
    if (sound) {
      sound.mute();      
    }
  }else if (event.key === 'Tab') {
    event.preventDefault();
    const currentIndex = guiLevels.indexOf(guiLevel);
    guiLevel = guiLevels[(currentIndex + 1) % 3];
    localStorage.setItem('racierGuiLevel', guiLevel);
  } else if (event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) {
      zoomCari = (zoomCari+1) % cars.length;
      localStorage.setItem('zoomCari', zoomCari);
      camera.setFollowCar( cars[zoomCari]);
    } else {
      camera.updateZoomLevel();     
    }
  } else if (event.key.toLowerCase() === 'x' ) {
    event.preventDefault();
    camera.setCameraLock( !camera.cameraLock);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (gameState === 'stopped') {
      if (event.shiftKey){
        resizeRestart();
      }else{
        raceState.reset();
      }      
    } else if (gameState === 'running' || gameState === 'paused') {
      raceState.over();
    }    
  } else if (event.key === ' ') {
    event.preventDefault();
    pause();
  } else if (event.key === 'ArrowRight' && gameState === 'paused') {
    event.preventDefault();
    gameState = 'running';
    update(updateInterval / 1000 * simSpeedFactor);
    gameState = 'paused';
  } else if (event.key === '<' || event.key === ',') {
    event.preventDefault();
    simSpeedFactor = Math.max(0.25, simSpeedFactor - 0.25);
    localStorage.setItem('racierSimSpeed', simSpeedFactor.toString());
  } else if (event.key.toLowerCase() === 'g') {
    event.preventDefault();
    const cur = shaderPresetCycle.indexOf(vecShaders.getPresetName());
    setShaderPreset(shaderPresetCycle[(cur + 1) % shaderPresetCycle.length]);
  } else if (event.key === '[' || event.key === ']') {
    event.preventDefault();
    shaderPixelSize = Math.max(1, Math.min(8, shaderPixelSize + (event.key === ']' ? 1 : -1)));
    applyShaderPixelSize();
    localStorage.setItem('racerShaderPixelSize', String(shaderPixelSize));
    shaderNoticeTimer = 2.5;
  } else if (event.key === '>' || event.key === '.') {
    event.preventDefault();
    simSpeedFactor = Math.min(4, simSpeedFactor + 0.25);
    localStorage.setItem('racierSimSpeed', simSpeedFactor.toString());
  } else if (event.key.toLowerCase() === 'p') {
    event.preventDefault();
    if (!event.repeat) togglePlayerControl();
  } else if (event.key.toLowerCase() === 't') {
    event.preventDefault();
    if (!event.repeat && typeof camera !== 'undefined' && camera) {
      const p = camera.cyclePreset();
      showHudNotice(`Cam: ${p.name} (${p.pitchDeg} deg)`);
    }
  } else if (event.key.toLowerCase() === 'o') {
    event.preventDefault();
    if (!event.repeat) {
      OUTLINE_ENABLED = !OUTLINE_ENABLED;
      applyWorldEffects();
      showHudNotice(`Outlines: ${OUTLINE_ENABLED ? 'ON' : 'OFF'}`);
    }
  } else if (event.key.toLowerCase() === 'b') {
    event.preventDefault();
    if (!event.repeat) {
      GLOW_ENABLED = !GLOW_ENABLED;
      applyWorldEffects();
      showHudNotice(`Glow: ${GLOW_ENABLED ? 'ON' : 'OFF'}`);
    }
  }
});

{  // all funcs /////
{  // helper funcs
gt.adjustRGBA = function(hexRGBA, amount) {
  const rgb = hexRGBA.replace('#', '').match(/..?/g).map(v => {
  const clamped = clamp( Math.round(parseInt(v, 16) * amount), 0, 255);
  return clamped.toString(16).padStart(2, '0');
  });
  return `#${rgb.join('')}`;
}

gt.clamp = function(value, min, max) {
  return Math.max(min, Math.min(max, value));
}


gt.angleDiff = function(target, source) {
  let diff = target - source;
  while (diff > PI) diff -= 2 * PI;
  while (diff <= -PI) diff += 2 * PI;
  return diff;
}

gt.toCartesian = function(speed, angle) {
  return {
    x: Math.cos(angle) * speed,
    y: Math.sin(angle) * speed
  };
}

gt.toComponents = function(speed, angle, toAngle) {
  const diff = angleDiff(angle, toAngle);
  return { parax: speed * Math.cos(diff), perpy: speed * Math.sin(diff) };
}

gt.fromComponents = function(parax, perpy, fromAngle) {
  return {
    speed: Math.hypot(parax, perpy),
    angle: (fromAngle + Math.atan2(perpy, parax) + PI2) % (PI2) };
}

gt.fromCartesian = function(x, y) {
  const speed = Math.hypot(x, y);
  const angle = Math.atan2(y, x);
  return {
    speed: speed,
    angle: (angle + PI2) % (PI2)
  };
}

gt.adjustVelocity = function(baseSpeed, baseAngle, adjustSpeed, adjustAngle) {
  const baseVec = toCartesian(baseSpeed, baseAngle);
  const adjustVec = toCartesian(adjustSpeed, adjustAngle);
  
  const newX = baseVec.x + adjustVec.x;
  const newY = baseVec.y + adjustVec.y;

  return fromCartesian(newX, newY);
}
}

{ // intersect funcs
gt.lineLineIntersect = function(x1, y1, x2, y2, x3, y3, x4, y4) {
  const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (denom === 0) return null;

  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom;
  const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    const hitX = x1 + t * (x2 - x1);
    const hitY = y1 + t * (y2 - y1);
    return { x: hitX, y: hitY };
  }
  return null;
}

gt.lineRectIntersect = function(lineX1, lineY1, lineX2, lineY2, corners) {
  for (let i = 0; i < 4; i++) {
    const c1 = corners[i];
    const c2 = corners[(i + 1) % 4];
    const hit = lineLineIntersect(lineX1, lineY1, lineX2, lineY2, c1.x, c1.y, c2.x, c2.y);
    if (hit) return hit;
  }
  return null;
}

gt.circleRectIntersect = function(circleX, circleY, radius, corners) {
  if (corners.length !== 4) return null;

  let closestX = circleX;
  let closestY = circleY;

  const minX = Math.min(corners[0].x, corners[1].x, corners[2].x, corners[3].x);
  const maxX = Math.max(corners[0].x, corners[1].x, corners[2].x, corners[3].x);
  const minY = Math.min(corners[0].y, corners[1].y, corners[2].y, corners[3].y);
  const maxY = Math.max(corners[0].y, corners[1].y, corners[2].y, corners[3].y);

  closestX = Math.max(minX, Math.min(maxX, closestX));
  closestY = Math.max(minY, Math.min(maxY, closestY));

  const dx = circleX - closestX;
  const dy = circleY - closestY;
  const distanceSquared = dx * dx + dy * dy;

  if (distanceSquared <= radius * radius) {
    if (distanceSquared === 0) return { x: circleX, y: circleY };
    const distance = Math.sqrt(distanceSquared);
    const t = radius / distance;
    const hitX = circleX - dx * t;
    const hitY = circleY - dy * t;
    return { x: hitX, y: hitY };
  }
  return null;
}

gt.circleCircleIntersect = function(circleX1, circleY1, radius1, circleX2, circleY2, radius2) {
  const dx = circleX2 - circleX1;
  const dy = circleY2 - circleY1;
  const distanceSquared = dx * dx + dy * dy;
  const combinedRadius = radius1 + radius2;

  if (distanceSquared <= combinedRadius * combinedRadius) {
    if (distanceSquared === 0) return { x: circleX1, y: circleY1 };
    const distance = Math.sqrt(distanceSquared);
    const t = radius1 / distance;
    const hitX = circleX1 + dx * t;
    const hitY = circleY1 + dy * t;
    return { x: hitX, y: hitY };
  }
  return null;
}

gt.getRectCornersFromCenter = function(centerX, centerY, width, height, angle) {
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const halfW = width / 2;
  const halfH = height / 2;
  return [
    { x: centerX + (-halfW * cosA - halfH * sinA), y: centerY + (-halfW * sinA + halfH * cosA) },
    { x: centerX + (halfW * cosA - halfH * sinA), y: centerY + (halfW * sinA + halfH * cosA) },
    { x: centerX + (halfW * cosA + halfH * sinA), y: centerY + (halfW * sinA - halfH * cosA) },
    { x: centerX + (-halfW * cosA + halfH * sinA), y: centerY + (-halfW * sinA - halfH * cosA) }
  ];
}

// True when the point is inside (or on the edge of) a convex 4-corner box, either winding
gt.pointInRect = function(x, y, corners) {
  let pos = false, neg = false;
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (cross > 0) pos = true;
    else if (cross < 0) neg = true;
    if (pos && neg) return false;
  }
  return pos || neg;
}

gt.rectRectIntersect = function(rect1Corners, rect2Corners) {
  // Quick reject when the boxes' bounds don't overlap
  const r1 = rect1Corners, r2 = rect2Corners;
  if (Math.max(r1[0].x, r1[1].x, r1[2].x, r1[3].x) < Math.min(r2[0].x, r2[1].x, r2[2].x, r2[3].x) ||
      Math.max(r2[0].x, r2[1].x, r2[2].x, r2[3].x) < Math.min(r1[0].x, r1[1].x, r1[2].x, r1[3].x) ||
      Math.max(r1[0].y, r1[1].y, r1[2].y, r1[3].y) < Math.min(r2[0].y, r2[1].y, r2[2].y, r2[3].y) ||
      Math.max(r2[0].y, r2[1].y, r2[2].y, r2[3].y) < Math.min(r1[0].y, r1[1].y, r1[2].y, r1[3].y)) {
    return null;
  }

  const hits = [];

  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const hit = lineLineIntersect(
        rect1Corners[i].x, rect1Corners[i].y, rect1Corners[(i + 1) % 4].x, rect1Corners[(i + 1) % 4].y,
        rect2Corners[j].x, rect2Corners[j].y, rect2Corners[(j + 1) % 4].x, rect2Corners[(j + 1) % 4].y
      );
      if (hit) hits.push(hit);
    }
  }

  if (hits.length === 0) {
    // No crossing edges: one box may still sit fully inside the other
    const c2x = (r2[0].x + r2[2].x) / 2, c2y = (r2[0].y + r2[2].y) / 2;
    if (pointInRect(c2x, c2y, r1)) return { x: c2x, y: c2y };
    const c1x = (r1[0].x + r1[2].x) / 2, c1y = (r1[0].y + r1[2].y) / 2;
    if (pointInRect(c1x, c1y, r2)) return { x: c1x, y: c1y };
    return null;
  }

  const avgX = hits.reduce((sum, hit) => sum + hit.x, 0) / hits.length;
  const avgY = hits.reduce((sum, hit) => sum + hit.y, 0) / hits.length;
  return { x: avgX, y: avgY };
}

gt.calculateClosingSpeedAndAngle = function(car, target) {
  const carVelocityX = Math.cos(car.angle) * car.currentSpeed;
  const carVelocityY = Math.sin(car.angle) * car.currentSpeed;

  let targetX, targetY, targetVelocityX = 0, targetVelocityY = 0;

  if (target.hitX !== undefined && target.hitY !== undefined) {
    targetX = target.hitX;
    targetY = target.hitY;
  } else if (target.x !== undefined && target.y !== undefined) {
    targetX = target.x;
    targetY = target.y;
    if (target.currentSpeed !== undefined && target.angle !== undefined) {
      targetVelocityX = Math.cos(target.angle) * target.currentSpeed;
      targetVelocityY = Math.sin(target.angle) * target.currentSpeed;
    }
  }

  const angleToTarget = Math.atan2(targetY - car.y, targetX - car.x);
  const relVelocityX = carVelocityX - targetVelocityX;
  const relVelocityY = carVelocityY - targetVelocityY;
  const closingSpeed = relVelocityX * Math.cos(angleToTarget) + relVelocityY * Math.sin(angleToTarget);

  const distance = Math.hypot(targetX - car.x, targetY - car.y);

  const timeToC = closingSpeed > 0 ? distance / closingSpeed : Infinity;

  return { closingSpeed, angle: angleToTarget, distance, timeToC };
}
}

} //all funcs

