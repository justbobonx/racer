// Exhaust smoke tuning. Pipe offsets are in the car's local frame (x forward).
const EXHAUST_PIPE_X = -8.2;             // fallback pipe position when the car file has no flames
const EXHAUST_PIPE_Y = 2.8;              // fallback distance of each pipe to the left or right
const EXHAUST_START_SCALE = 0.15;        // about 2-3 units across at birth
const EXHAUST_END_SCALE = 0.50;          // about 7-10 units across at the end
const EXHAUST_START_Z = null;            // null starts at the current tire height
const EXHAUST_END_Z = 6;                 // height reached at end of life
const EXHAUST_LIFE_MIN = 0.6;            // seconds
const EXHAUST_LIFE_MAX = 0.8;            // seconds
const EXHAUST_RATE_CRUISE = 0;           // puffs per second at the lightest push (0 = rate follows the push only)
const EXHAUST_MIN_INTENSITY = 0.05;      // push below this fraction of base acceleration makes no smoke
const EXHAUST_RATE_ACCEL = 11;           // total puffs per second under hard acceleration
const EXHAUST_RATE_JITTER = 0.2;         // random variation of the interval between puffs
const EXHAUST_ACCEL_SIZE = 1.1;          // size multiplier under hard acceleration
const EXHAUST_CRUISE_ALPHA = 0.7;        // opacity multiplier while cruising
const EXHAUST_ACCEL_FILL = '#aaaaaa33';  // darker, denser fill under hard acceleration
const EXHAUST_ACCEL_LINE = '#c4c4c4ff';  // darker line under hard acceleration
const EXHAUST_BACK_DRIFT = 5;            // initial backward speed relative to the car
const EXHAUST_CAR_MOTION = 0.12;         // fraction of the car's velocity carried by a puff
const EXHAUST_DRAG = 2.0;                // per second; slows the puff's drift
const EXHAUST_SPIN = 0.8;                // maximum random spin, radians per second
const EXHAUST_LINE_WIDTH = 0.45;         // approximate outline width in world units
const EXHAUST_SHADOW_ALPHA = 0.12;       // faint neutral black ground shadow
const EXHAUST_LOW_Z = 1.5;               // low band: drawn after tires, before car bodies
const EXHAUST_MID_Z = 3.5;               // middle band: drawn among the car layers
const EXHAUST_HIGH_Z = 6;                // high band: drawn above cars and walls, below trees
const EXHAUST_LOW_LIMIT = 2.5;           // puffs below this height use the low band
const EXHAUST_HIGH_LIMIT = 4.7;          // puffs at or above this height use the high band

const _exhaustCloudNames = ['cloud1', 'cloud2', 'cloud3'];
let _exhaustCloudSource = null;
let _exhaustCloudParts = [];
const _exhaustShadowColors = [];
for (let i = 0; i <= 16; i++) _exhaustShadowColors.push([0, 0, 0, EXHAUST_SHADOW_ALPHA * i / 16]);

function exhaustCloudParts() {
  const src = (typeof clouds !== 'undefined' && clouds && clouds.parts) ? clouds.parts : null;
  if (src !== _exhaustCloudSource) {
    _exhaustCloudSource = src;
    _exhaustCloudParts = [];
    if (src) {
      for (let i = 0; i < _exhaustCloudNames.length; i++) {
        for (let j = 0; j < src.length; j++) {
          if (src[j].name === _exhaustCloudNames[i]) {
            _exhaustCloudParts.push(src[j]);
            break;
          }
        }
      }
    }
  }
  return _exhaustCloudParts;
}
const _exhaustAccelOpts = { fill: EXHAUST_ACCEL_FILL, line: EXHAUST_ACCEL_LINE };

class Cloud {
  constructor(x, y, angle, spawnTime, c, intensity) {
    this.x = x;
    this.y = y;
    this.angle = Math.random() * PI2;
    this.spin = (Math.random() * 2 - 1) * EXHAUST_SPIN;
    this.spawnTime = spawnTime;
    this.lifetime = EXHAUST_LIFE_MIN + Math.random() * (EXHAUST_LIFE_MAX - EXHAUST_LIFE_MIN);
    this.curtime = this.lifetime;
    const parts = exhaustCloudParts();
    this.part = parts.length ? parts[Math.min(parts.length - 1, Math.floor(Math.random() * parts.length))] : null;
    const hard = intensity || 0;
    this.size = 1 + (EXHAUST_ACCEL_SIZE - 1) * hard;
    this.scale = EXHAUST_START_SCALE * this.size;
    this.startZ = EXHAUST_START_Z === null ? carTireHeight() : EXHAUST_START_Z;
    this.z = this.startZ;
    this.hard = hard >= 0.5;
    this.opacity = this.hard ? 1 : EXHAUST_CRUISE_ALPHA;
    this.alpha = this.opacity;
    const move = c && (typeof c.velocityAngle === 'number') ? c.velocityAngle : angle;
    const carry = c ? Math.max(0, c.currentSpeed || 0) * EXHAUST_CAR_MOTION : 0;
    this.vx = Math.cos(move) * carry - Math.cos(angle) * EXHAUST_BACK_DRIFT;
    this.vy = Math.sin(move) * carry - Math.sin(angle) * EXHAUST_BACK_DRIFT;
  }

  update(deltaTimeSeconds) {
    this.curtime -= deltaTimeSeconds;
    if (!(this.curtime > 0)) return false;
    const p = 1 - this.curtime / this.lifetime;
    this.x += this.vx * deltaTimeSeconds;
    this.y += this.vy * deltaTimeSeconds;
    const drag = Math.exp(-EXHAUST_DRAG * deltaTimeSeconds);
    this.vx *= drag;
    this.vy *= drag;
    this.angle += this.spin * deltaTimeSeconds;
    const grow = 1 - (1 - p) * (1 - p);
    this.scale = (EXHAUST_START_SCALE + (EXHAUST_END_SCALE - EXHAUST_START_SCALE) * grow) * this.size;
    this.z = this.startZ + (EXHAUST_END_Z - this.startZ) * p;
    this.alpha = this.opacity * (1 - p);
    return true;
  }

  band() {
    return this.z < EXHAUST_LOW_LIMIT ? 0 : (this.z < EXHAUST_HIGH_LIMIT ? 1 : 2);
  }

  draw(v) {
    if (!this.part) return;
    const lw = EXHAUST_LINE_WIDTH / this.scale / (this.part.lineWidth || 1);
    drawVecModelPartAt(v, this.part, this.x, this.y, this.angle,
      this.hard ? _exhaustAccelOpts : null, lw, this.scale, this.alpha);
  }

  drawShadow(v) {
    if (!this.part) return;
    const color = _exhaustShadowColors[Math.round(clamp(this.alpha, 0, 1) * 16)];
    const len = this.z * SHADOW_OFFSET_PER_HEIGHT;
    v.save();
    v.translate(this.x - Math.cos(TREE_LIGHT_ANGLE) * len, this.y - Math.sin(TREE_LIGHT_ANGLE) * len);
    v.rotate(this.angle);
    v.scale(this.scale, this.scale);
    // Cloud outlines are concave, unlike the polygons used by the car shadow helper.
    v.fillPolygon(vecModelPoly(this.part), color);
    v.restore();
  }
}

function drawExhaustSmoke(v, band) {
  let heightSet = false;
  for (let i = 0; i < bgEffects.length; i++) {
    const e = bgEffects[i];
    if (e instanceof Cloud && e.band() === band) {
      if (!heightSet) {
        v.setHeight(band === 0 ? EXHAUST_LOW_Z : (band === 1 ? EXHAUST_MID_Z : EXHAUST_HIGH_Z));
        heightSet = true;
      }
      e.draw(v);
    }
  }
}

function drawExhaustShadows(v) {
  let heightSet = false;
  for (let i = 0; i < bgEffects.length; i++) {
    const e = bgEffects[i];
    if (e instanceof Cloud) {
      if (!heightSet) {
        v.setHeight(0);
        heightSet = true;
      }
      e.drawShadow(v);
    }
  }
}

class Spark {
  constructor(x, y, angle, speed, spawnTime) {
    this.x = x;
    this.y = y;
    this.angle = angle + (Math.random() - 0.5) * PI / 20; 
    this.speed = speed * (0.5 + Math.random()); // Vary speed slightly
    this.spawnTime = spawnTime;
    this.lifetime = 0.8; 
    this.opacity = .7;
    this.width = 8 + Math.random() * 3; 
    this.height = 1; 
  }

  update(deltaTimeSeconds) {
    this.x += Math.cos(this.angle) * this.speed * deltaTimeSeconds;
    this.y += Math.sin(this.angle) * this.speed * deltaTimeSeconds;
    this.opacity -= deltaTimeSeconds / this.lifetime;
    return this.opacity > 0.1; // Return true if still visible
  }

  draw(v) {
    v.save();
    v.translate(this.x, this.y);
    v.rotate(this.angle);
    v.fillRect(-this.width / 2, -this.height / 2, this.width, this.height, `rgba(255, 255, 200, ${this.opacity})`);
    v.restore();
  }
}

class Explosion {
  constructor(x, y, angle, baseSize, fillColor = '#ffff00', lineColor = '#ff0000') {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.baseSize = baseSize;
    this.spawnTime = gameElapsedTime;
    this.lifetime = 0.2+Math.random()*.3;
    this.currentScale = this.baseSize;
    this.opacity = .6;
    this.fillColor = fillColor;
    this.lineColor = lineColor;
  }

  update(deltaTimeSeconds) {
    const elapsed = gameElapsedTime - this.spawnTime;
    const progress = elapsed / this.lifetime;
    
    this.currentScale = this.baseSize * (1 - progress);
    
    this.opacity = Math.max(0, 1 - progress);
    
    // Convert opacity to hex (00 to ff)
    const alphaHex = Math.round(this.opacity * 255).toString(16).padStart(2, '0');
    this.fillColor = this.fillColor.slice(0, 7) + alphaHex;
    this.lineColor = this.lineColor.slice(0, 7) + alphaHex;
    
    // Return true if still active
    return this.currentScale > 0 && this.opacity > 0;
  }

  draw(v) {
    drawExplosion(v, this.x, this.y, this.angle, this.currentScale, this.fillColor, this.lineColor);
  }
}

class Bullet {
  constructor(x, y, angle, speed, owner) {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.speed = speed;
    this.spawnTime = gameElapsedTime;
    this.lifetime = 1;
    this.width = 4;
    this.height = 2;
    this.trailWidth = 12;
    this.trailHeight = 2;
    this.owner = owner; // Reference to the car that fired it
    
     // Bullet's base velocity in firing direction
    const bulletVelocityX = Math.cos(angle) * speed;
    const bulletVelocityY = Math.sin(angle) * speed;

    // Car's velocity components
    const carVelocityX = Math.cos(owner.angle) * owner.currentSpeed;
    const carVelocityY = Math.sin(owner.angle) * owner.currentSpeed;

    // Project car's velocity onto bullet's firing direction
    const dotProduct = bulletVelocityX * carVelocityX + bulletVelocityY * carVelocityY;
    const carVelocityContribution = Math.max(0, dotProduct / speed) * 0.5; // Only forward contribution, scaled

    // Final velocity: base speed + partial car velocity
    this.velocityX = bulletVelocityX + carVelocityX * 0.5; // 50% of car's velocity
    this.velocityY = bulletVelocityY + carVelocityY * 0.5;

    // Ensure minimum speed in firing direction
    const totalSpeed = Math.hypot(this.velocityX, this.velocityY);
    const minSpeed = speed; // Bullet should at least move at its base speed
    if (totalSpeed < minSpeed) {
      const scale = minSpeed / totalSpeed;
      this.velocityX *= scale;
      this.velocityY *= scale;
    }
  }
  
  update(deltaTimeSeconds) {
    this.x += this.velocityX * deltaTimeSeconds;
    this.y += this.velocityY * deltaTimeSeconds;
    this.lifetime -= deltaTimeSeconds;
    
    const done = this.lifetime <= 0;
    
    if( done ){
      fgEffects.push(new Explosion(
        this.x, this.y,
        this.angle + (Math.random() - 0.5) * PI / 2,
        0.4 + Math.random() * 0.2,
        '#aaaaaa',
        '#cccccc'
      ));
    }
            
    return !done;
  }

  draw(v) {
    v.save();
    v.translate(this.x, this.y);
    v.rotate(this.angle);
    v.fillRect(-this.trailWidth, -this.height / 2, this.trailWidth, this.trailHeight, '#ffffff44');
    v.fillRect(-this.width / 2, -this.height / 2, this.width, this.height, '#ffcc00');
    v.restore();
  }

  checkCollision(target) {
    if (target === this.owner || target.dead) return false;
    const corners = getRectCornersFromCenter(this.x, this.y, this.width+4, this.height+2, this.angle);
    const targetCorners = getRectCornersFromCenter(target.x, target.y, target.width, target.height, target.angle);
    return rectRectIntersect(corners, targetCorners) !== null;
  }
}

class Boomer {
  constructor(x, y, owner) {
    this.x = x;
    this.y = y;
    this.spawnTime = gameElapsedTime;
    this.lifetime = .3;
    this.maxRadius = 80;
    this.currentRadius = 0;
    this.opacity = 1.0;
    this.fillColor = '#999999';
    this.lineColor = '#ffaa00';
    this.owner = owner;
  }

  update(deltaTimeSeconds) {
    this.x = this.owner.x;
    this.y = this.owner.y;
    
    const elapsed = gameElapsedTime - this.spawnTime;
    const progress = elapsed / this.lifetime;

    // Expand radius from 0 to maxRadius over lifetime
    this.currentRadius = this.maxRadius * progress;
    // Fade opacity from 1 to 0
    this.opacity = Math.max(0, 1 - progress);

    // Update colors with opacity (convert to hex alpha)
    const alphaHex = Math.round(this.opacity * 255).toString(16).padStart(2, '0');
    this.fillColor = `#997744${alphaHex}`;
    this.lineColor = `#ffaa00${alphaHex}`;

    // Return true if still active
    return this.opacity > 0;
  }

  draw(v) {
    v.save();
    v.translate(this.x, this.y);
    v.fillCircle(0, 0, this.currentRadius, this.fillColor);
    v.strokeCircle(0, 0, this.currentRadius, this.lineColor, 2);
    v.restore();
  }
  
  checkCollision(target) {
    if (target.dead) return false;
    
    // Distance from Boomer center to car center
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    const distance = Math.hypot(dx, dy);
    
    // half its diagonal (width and height)
    const carDiagonal = Math.hypot(target.width / 2, target.height / 2);
    const collisionDistance = this.currentRadius + carDiagonal;
    
    return distance < collisionDistance;
  }
}

function drawExplosion(v, x, y, angle, size, fillColor, lineColor) {
  v.save();
  v.translate(x, y);
  v.scale(size, size);
  v.rotate(angle);
  v.fillPolygon(EXPLOSION_POINTS, fillColor);
  v.strokePolyline(EXPLOSION_POINTS, lineColor, 1.5, { closed: true, join: 'bevel' });
  v.restore();
}

// ---------------------------------------------------------------------------
// Trees and bushes (vector objects, baked once into the static track mesh)
// ---------------------------------------------------------------------------
// Every tree/bush is built up in three passes, like painting shadow then light:
//   1. dark blobs   - 5-7 blobs forming the full silhouette
//   2. mid blobs    - fewer, smaller, shifted toward the light
//   3. highlights   - fewer and smaller still, shifted further toward the light
// Pines use spiky star shapes instead of round blobs, one per pass.
// Shapes come from the tree's seed, so a tree looks the same every bake.
// Light comes from the upper-left (world y points down).
const TREE_LIGHT_ANGLE = -Math.PI * 0.75;

const TREE_STYLES = {
  leafy: {
    dark: '#0b3d0c', mid: '#1d6a1a', light: '#3d9428',
    blobPts: 10,
    darkCount: [5, 7], darkRing: 0.46, darkBlob: 0.54,
    midCount: [3, 5], midRing: 0.30, midBlob: 0.40, midShift: 0.14,
    lightCount: [2, 3], lightRing: 0.18, lightBlob: 0.26, lightShift: 0.28,
    lump: 0.14
  },
  pine: {
    dark: '#0a2f2a', mid: '#14493d', light: '#2a6e55',
    spikes: [8, 11], notch: 0.58, spikeJitter: 0.12,
    midScale: 0.68, midShift: 0.10,
    lightScale: 0.40, lightShift: 0.20
  },
  bush: {
    dark: '#1a5e12', mid: '#2f8419', light: '#55a82a',
    blobPts: 9,
    darkCount: [5, 7], darkRing: 0.46, darkBlob: 0.54,
    midCount: [3, 4], midRing: 0.30, midBlob: 0.40, midShift: 0.14,
    lightCount: [2, 3], lightRing: 0.18, lightBlob: 0.26, lightShift: 0.28,
    lump: 0.16
  }
};

// Small seeded random generator (mulberry32)
function treeRandom(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function treeRandInt(rng, range) {
  return range[0] + Math.floor(rng() * (range[1] - range[0] + 1));
}

// Lumpy round blob of n points, radius jittered by +/- lump
function treeBlob(cx, cy, r, n, lump, rng) {
  const pts = [];
  const a0 = rng() * PI2;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * PI2;
    const rr = r * (1 + (rng() * 2 - 1) * lump);
    pts.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
  }
  return pts;
}

// Spiky star: spikes alternate with notches
function treeStar(cx, cy, r, spikes, notch, jitter, rot, rng) {
  const pts = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = rot + (i / (spikes * 2)) * PI2;
    let rr = (i % 2 === 0) ? r * (1 + (rng() * 2 - 1) * jitter) : r * notch * (1 + (rng() * 2 - 1) * jitter);
    pts.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
  }
  return pts;
}

// Builds the blob polygons for one tree in local units, canopy radius = size.
// Returns [{ pts, color }, ...] in draw order.
function buildTreeShapes(type, size, rotation, seed) {
  const st = TREE_STYLES[type] || TREE_STYLES.bush;
  const rng = treeRandom(seed);
  const lx = Math.cos(TREE_LIGHT_ANGLE);
  const ly = Math.sin(TREE_LIGHT_ANGLE);
  const shapes = [];

  if (type === 'pine') {
    const spikes = treeRandInt(rng, st.spikes);
    const rot = rotation || 0;
    shapes.push({ pts: treeStar(0, 0, size, spikes, st.notch, st.spikeJitter, rot, rng), color: st.dark });
    shapes.push({ pts: treeStar(lx * size * st.midShift, ly * size * st.midShift, size * st.midScale, spikes, st.notch, st.spikeJitter, rot + 0.15, rng), color: st.mid });
    shapes.push({ pts: treeStar(lx * size * st.lightShift, ly * size * st.lightShift, size * st.lightScale, spikes, st.notch, st.spikeJitter, rot + 0.3, rng), color: st.light });
  } else {
  // Ring of overlapping blobs around the center
  const ring = function(count, ringR, blobR, shift, color) {
    const ox = lx * size * shift;
    const oy = ly * size * shift;
    const a0 = (rotation || 0) + rng() * PI2;
    for (let i = 0; i < count; i++) {
      const a = a0 + (i / count) * PI2 + (rng() - 0.5) * (PI2 / count) * 0.5;
      const d = ringR * size * (0.85 + rng() * 0.3);
      const br = blobR * size * (0.85 + rng() * 0.3);
      shapes.push({ pts: treeBlob(ox + Math.cos(a) * d, oy + Math.sin(a) * d, br, st.blobPts, st.lump, rng), color: color });
    }
  }

  ring(treeRandInt(rng, st.darkCount), st.darkRing, st.darkBlob, 0, st.dark);
  ring(treeRandInt(rng, st.midCount), st.midRing, st.midBlob, st.midShift, st.mid);
  ring(treeRandInt(rng, st.lightCount), st.lightRing, st.lightBlob, st.lightShift, st.light);
  }
  // Scale so the farthest vertex sits exactly at the canopy radius (size)
  let maxR = 0;
  for (const sh of shapes) {
    for (const p of sh.pts) {
      const d = Math.hypot(p.x, p.y);
      if (d > maxR) maxR = d;
    }
  }
  if (maxR > 0) {
    const k = size / maxR;
    for (const sh of shapes) {
      for (const p of sh.pts) {
        p.x *= k;
        p.y *= k;
      }
    }
  }
  return shapes;
}

class Tree {
  constructor(x, y, size, rotation, type, seed) {
    this.x = x;
    this.y = y;
    this.size = size;            // canopy radius in world units
    this.rotation = rotation !== undefined ? rotation : Math.random() * PI2;
    this.type = type || 'bush';
    this.seed = seed !== undefined ? seed : Math.floor(Math.random() * 4294967296);
    this.shapes = buildTreeShapes(this.type, this.size, this.rotation, this.seed);
  }

  draw(v) {
    v.save();
    v.translate(this.x, this.y);
    for (let i = 0; i < this.shapes.length; i++) {
      v.fillPolygon(this.shapes[i].pts, this.shapes[i].color);
    }
    v.restore();
  }
}

// Old single-shape bush, kept for compatibility
class Bush {
  constructor(x, y, size, rotation) {
    this.x = x;
    this.y = y;
    this.scale = size / 8;
    this.rotation = rotation !== undefined ? rotation : Math.random() * PI2;
  }

  draw(v) {
    v.save();
    v.translate(this.x, this.y);
    v.scale(this.scale, this.scale);
    v.rotate(this.rotation);
    v.fillPolygon(BUSH_POINTS, '#117711');
    v.strokePolyline(BUSH_POINTS, '#004400', 1 / this.scale, { closed: true, join: 'bevel' });
    v.restore();
  }
}
