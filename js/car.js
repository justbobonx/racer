
// ---------------------------------------------------------------------------
// Poster-board cutout cars: each part is a flat cutout at its own height.
// ---------------------------------------------------------------------------
const CAR_TIRE_HEIGHT = 1;

// Exhaust flames, scaled from each drawn flame's anchor at its base.
const CAR_FLAME_LENGTH = 0.8;            // drawn length at full engine push
const CAR_FLAME_MIN_INTENSITY = 0.05;    // same threshold as exhaust smoke
const CAR_FLAME_FLICKER_MIN = 0.045;     // shortest time before switching pipes, seconds
const CAR_FLAME_FLICKER_MAX = 0.095;     // longest time before switching pipes, seconds
const CAR_FLAME_LENGTH_MIN = 0.8;        // random length flicker, lower multiplier
const CAR_FLAME_LENGTH_MAX = 1.15;       // random length flicker, upper multiplier
const CAR_FLAME_WIDTH_MIN = 0.7;         // random width multiplier
const CAR_FLAME_WIDTH_MAX = 1.25;        // random width multiplier
const CAR_FLAME_OTHER_SIDE = 0.43;       // weaker pipe vs stronger, about a 30/70 split
const CAR_FLAME_HEIGHT_MIN = 0.03;       // each flame re-rolls its length this often, seconds
const CAR_FLAME_HEIGHT_MAX = 0.06;
const CAR_FLAME_POP_TIME = 0.12;         // seconds; pop when letting off the gas
const CAR_FLAME_POP_LENGTH = 0.55;       // pop length at its beginning
const CAR_FLAME_POP_COOLDOWN = 0.25;     // seconds before another release pop
const CAR_FLAME_START_TIME = 0.45;       // seconds; burst when the race starts
const CAR_FLAME_START_LENGTH = 1.0;      // length of the starting burst

const CAR_FILL_BRIGHTNESS = 0.4;       // body fill brightness relative to the car color

// Scratch polygons (local frames), reused every frame
const _ctTire = [];
const _ctShadowCol = [0, 0, 0, SHADOW_ALPHA];
const _ctRimCol = [0, 0, 0, SHADOW_ALPHA * SHADOW_RIM_ALPHA];

// Same outline as VecGL._roundedRectPoints
function _ctRoundedRect(out, x, y, w, h, r) {
  out.length = 0;
  const rad = Math.max(0, Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5));
  if (rad < 0.25) {
    out.push({ x: x, y: y }, { x: x + w, y: y }, { x: x + w, y: y + h }, { x: x, y: y + h });
    return out;
  }
  const segs = Math.max(3, Math.min(8, Math.ceil(rad * 0.8)));
  const corners = [
    { cx: x + w - rad, cy: y + rad, start: -Math.PI / 2, end: 0 },
    { cx: x + w - rad, cy: y + h - rad, start: 0, end: Math.PI / 2 },
    { cx: x + rad, cy: y + h - rad, start: Math.PI / 2, end: Math.PI },
    { cx: x + rad, cy: y + rad, start: Math.PI, end: Math.PI * 1.5 }
  ];
  for (let c = 0; c < 4; c++) {
    const cn = corners[c];
    for (let i = 0; i <= segs; i++) {
      const a = cn.start + ((cn.end - cn.start) * i) / segs;
      out.push({ x: cn.cx + Math.cos(a) * rad, y: cn.cy + Math.sin(a) * rad });
    }
  }
  return out;
}

function _ctShadowColors(fill) {
  const c = VecGL.parseColor(fill);
  const r = c[0] * SHADOW_TINT, g = c[1] * SHADOW_TINT, b = c[2] * SHADOW_TINT;
  _ctShadowCol[0] = r; _ctShadowCol[1] = g; _ctShadowCol[2] = b; _ctShadowCol[3] = SHADOW_ALPHA;
  _ctRimCol[0] = r; _ctRimCol[1] = g; _ctRimCol[2] = b; _ctRimCol[3] = SHADOW_ALPHA * SHADOW_RIM_ALPHA;
}


// Model parts from js/car_vec.js. Points are flat [x0, y0, ...] relative to the part anchor.
// Body parts only; parts named tire_* are used for tire positions.
let _carModelSrc = null, _carModelBody = [], _carModelTires = {};
let _carModelFlames = [], _carFlameLeft = null, _carFlameRight = null;

function _carModelSplit() {
  const src = (typeof car !== 'undefined' && car && car.parts) ? car.parts : null;
  if (src === _carModelSrc) return;
  _carModelSrc = src;
  _carModelBody = [];
  _carModelTires = {};
  _carModelFlames = [];
  _carFlameLeft = null;
  _carFlameRight = null;
  if (!src) return;
  for (let i = 0; i < src.length; i++) {
    const part = src[i];
    const name = String(part.name || '');
    if (name.indexOf('tire_') === 0) _carModelTires[name.slice(5)] = part;
    else if (name.indexOf('exhaust_') === 0 || name.indexOf('flame') === 0) {
      _carModelFlames.push(part);
      if ((part.y || 0) < 0) {
        if (!_carFlameLeft) _carFlameLeft = part;
      } else if (!_carFlameRight) _carFlameRight = part;
    } else _carModelBody.push(part);
  }
}

function drawCutoutFlames(v, list) {
  const flames = carFlameParts();
  if (!flames.length) return;
  v.setHeight(flames[0].z || 0);
  for (let i = 0; i < list.length; i++) list[i].drawExhaustFlames(v);
}

function carFlameParts() {
  _carModelSplit();
  return _carModelFlames;
}

function carModelParts() {
  _carModelSplit();
  return _carModelBody;
}

// Tire center in the car's local frame. front: true/false, side: -1 = left, 1 = right.
// Uses model parts tire_fl, tire_fr, tire_bl, tire_br when present.
function carTireOffset(front, side, fallbackX, fallbackY, out) {
  _carModelSplit();
  const o = out || {};
  const t = _carModelTires[(front ? 'f' : 'b') + (side < 0 ? 'l' : 'r')];
  if (t) {
    o.x = t.x || 0;
    o.y = t.y || 0;
  } else {
    o.x = front ? fallbackX : -fallbackX;
    o.y = side * fallbackY;
  }
  return o;
}
const _carTireOff = { x: 0, y: 0 };

// Model tire part for a wheel, or null to use the built-in tire.
function carTirePart(front, side) {
  _carModelSplit();
  return _carModelTires[(front ? 'f' : 'b') + (side < 0 ? 'l' : 'r')] || null;
}

// Height of the tire level: the model tires' z when above 0, else CAR_TIRE_HEIGHT.
function carTireHeight() {
  _carModelSplit();
  for (const k in _carModelTires) {
    const z = _carModelTires[k].z || 0;
    if (z > 0) return z;
  }
  return CAR_TIRE_HEIGHT;
}

// Keep the existing car names for the shared model drawing helpers.
const carModelPoly = vecModelPoly;
const carModelColorVisible = vecModelColorVisible;
const strokeCarModelPart = vecModelStrokePart;
const drawCarModelPartShape = drawVecModelPartShape;
const drawCarModelPartAt = drawVecModelPartAt;

function carModelLevels() {
  const levels = [];
  const parts = carModelParts();
  for (let i = 0; i < parts.length; i++) {
    const z = parts[i].z || 0;
    if (levels.indexOf(z) === -1) levels.push(z);
  }
  levels.sort((a, b) => a - b);
  return levels;
}

// Stripe colors chosen against the dimmed body fill and the bright car outline.
const CAR_STRIPE_COLORS = {
  '#ff4444': '#FFFFFF', // red
  '#6666ff': '#FFE033', // blue
  '#ffff44': '#FF7A00', // yellow
  '#33ff22': '#FFFFFF', // green
  '#ff8c1a': '#FFFFFF', // orange
  '#bb33ff': '#FFE033', // purple
  '#00ffff': '#FF7A00', // cyan
  '#ff44aa': '#FFFFFF', // pink
  '#ffcc00': '#00E5FF', // gold
  '#00cc88': '#FFFFFF', // teal
  '#cc9933': '#FFFFFF', // brown
  '#cccccc': '#FF7A00'  // grey
};

function carStripeColor(color) {
  const key = typeof color === 'string' ? color.toLowerCase() : '';
  if (Object.prototype.hasOwnProperty.call(CAR_STRIPE_COLORS, key)) return CAR_STRIPE_COLORS[key];
  const c = VecGL.parseColor(color);
  const light = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return light >= 0.5 ? '#FF7A00' : '#FFE033';
}

class Car {
  constructor(name, x, y, color ) {
    this.name=name;
    this.x = x;
    this.y = y;
    this.width = 16;
    this.height = 9;
    this.currentSpeed = 0;    
    this.maxSpeed = 400;
    this.angle = PI / 2;
    this.bodyAngle = this.angle;
    this.velocityAngle = this.angle;
    
    this.driver=null;
    
    this.grip=1;
    this.wasBrakeDrifting = false;
    this.brakeRegripTimer = 0;
    
    this.steeringAngle = 0;
    this.steerRange = PI * 0.2;
    
    this.baseAcceleration = 120;
    //accel profile, 0 -> mid points -> 1
    this.phasePoints = [0  , 0.1, 0.3, 0.8, .95, 1.0];
    this.phaseMods =   [1.8, 1.4, 1.0, 0.6, 0.2, .05];
    this.accelleration = 0;
    this.maxAccleleration = this.baseAcceleration*this.phaseMods[0];
    
    this.baseBraking = 300;
    this.gas = 0;
    this.brake = 0;
    
    this.maxHealth = 6;
    this.health = this.maxHealth;
    this.safeTime = 0;
    this.lastHitTime = 0;
    
    this.color = color;
    this.bodyColor = adjustRGBA(color, CAR_FILL_BRIGHTNESS);
    this.stripeColor = carStripeColor(color);
    this.stripeFillColor = adjustRGBA(this.stripeColor, CAR_FILL_BRIGHTNESS);
    
    this.dead = false;
    this.crashReason = null;
    
    this.lapCount = -1;    
    this.segmentNum = 0;
    this.progressInSegment = 0;
    this.prevSegmentNum = -1;
    
    this.lapTimes = [];
    this.lastLapStart = null;
    this.isPlayerControlled = false;
    
    this.lastCloudSpawn = 0;
    
    this.lastSparkSpawn = 0;
    this.sparkSpawnInterval = 0.05;

    this.coastDelay = 0.4;
    this.lastGasTime = 0;
    
    this.maxAmmo = 30;
    this.ammo = this.maxAmmo;
    
    this.maxBombs = 3;
    this.bombs = this.maxBombs;
    
    this.lastBulletSpawn = 0;
    this.bulletSpawnInterval = 0.1;
    this.bulletSpeed = 400;
    this.lastBulletSide = 1;
    
    this.engineSound=null;
    this.engineBase = 60+Math.random()*8;
    this.engineFreq = this.engineBase;
    this.engineFreqMax = this.engineBase + this.maxSpeed/3 + (this.maxSpeed/3*1);
    
    this.soundPan=0;
    this.soundGain=0;
  }

  setGas(gas) {
    if (gameState !== 'running') {
      this.gas = 0;
      return;
    }
    this.gas = clamp(gas, 0, 1);
    if (this.gas > 0) {
      this.lastGasTime = gameElapsedTime;
    }
  }

  setBrake(brake) {
    if (gameState !== 'running') {
      this.brake = 0;
      return;
    }
    this.brake = clamp(brake, 0, 1);
  }

  setSteering(steering) {
    if (gameState !== 'running') {
      this.steering = 0;
      return;
    }
    this.steeringAngle = clamp(steering, -1, 1) * this.steerRange;
  }
  
  adjustHealth(amount,safeTime){    
    if (gameElapsedTime < this.lastHitTime + this.safeTime) {  return false;  }
    
    this.health = clamp( this.health+amount, 0, this.maxHealth );
    
    if (amount < 0 && safeTime!=undefined) {
      this.lastHitTime = gameElapsedTime;
      this.safeTime = safeTime;
    }
    
    return true;
  }  
  
  startEngineSound() {
    if (!sound) return;
    this.engineSound  = sound.startNote(this.name+"_engine",{
      frequency: this.engineBase,
      length: 0,
      volume: .4,
      noUpdate: true
    });
    
    this.engineSound.osc2 = sound.audioCtx.createOscillator();
    this.engineSound.osc2.type = 'sawtooth'; 
    this.engineSound.osc2.frequency.value = this.engineBase*.5;

    this.engineSound.osc2to1gain = sound.audioCtx.createGain();
    this.engineSound.osc2to1gain.gain.value = this.engineBase;    
    
    //engineSound.panner.disconnect(gainNode);
    this.engineSound.osc2.connect(this.engineSound.osc2to1gain);
    this.engineSound.osc2to1gain.connect(this.engineSound.oscillator.frequency);

    
    this.engineSound.osc2.start(); 
    sound.setNote(this.engineSound.name, this.engineBase, .8 );
    
    this.startBrakeSound();
  }
  
  updateEngine(){    
    if (!sound || !this.engineSound || !this.brakeSound) return;
    const dx = this.x - camera.x;
    const dy = this.y - camera.y;  
    const distance = Math.hypot(dx, dy);
    const referenceDistance = 200;
    this.soundPan = clamp( dx / referenceDistance, -.6, .6);
    this.soundGain = clamp( 1 - Math.abs(distance / referenceDistance)**1.5, 0, .8);
     
    const currentTime = sound.audioCtx.currentTime;
    this.engineFreq = this.engineBase + this.currentSpeed/3 + (this.currentSpeed/3*this.gas);
    
    this.engineSound.osc2.frequency.setValueAtTime(this.engineFreq*.25, currentTime);
    this.engineSound.osc2to1gain.gain.setValueAtTime(this.engineFreq*.5, currentTime);    
    this.engineSound.oscillator.frequency.setValueAtTime(this.engineFreq-Math.random()*2, currentTime);    
    
    this.engineSound.panner.pan.setValueAtTime(this.soundPan, currentTime);
    this.engineSound.volume.gain.setValueAtTime(this.soundGain, currentTime);
    
    this.brakeSound.panner.pan.setValueAtTime(this.soundPan, currentTime);
  }
  
  stopEngineSound() {   
    if (!sound) return;
    if (this.engineSound) sound.stopNote(this.engineSound.name);  
    if (this.brakeSound) sound.stopNote(this.brakeSound.name);  
    this.engineSound = null;
    this.brakeSound = null;
  }  
  
  startBrakeSound() {
    if (!sound) return;
    this.brakeSound  = sound.startNote(this.name+"_brakes",{
      frequency: 900,
      type: 'square',
      length: 0,
      volume: 0,
      noUpdate: true
    });
    
    this.brakeSound.osc2 = sound.audioCtx.createOscillator();
    this.brakeSound.osc2.type = 'sine'; 
    this.brakeSound.osc2.frequency.value = .01+rando()*.005;

    this.brakeSound.osc2to1gain = sound.audioCtx.createGain();
    this.brakeSound.osc2to1gain.gain.value = 100;    
    
    //brakeSound.panner.disconnect(gainNode);
    this.brakeSound.osc2.connect(this.brakeSound.osc2to1gain);
    this.brakeSound.osc2to1gain.connect(this.brakeSound.oscillator.frequency);
    
    this.brakeSound.osc2.start(); 
  }  
  
  getAcceleration( currentSpeed, baseacc ) {
    const speedFraction = currentSpeed / this.maxSpeed;
    
    // Find the current phase
    for (let i = 0; i < this.phasePoints.length - 1; i++) {
      const startPoint = this.phasePoints[i];
      const endPoint = this.phasePoints[i + 1];
      const startMod = this.phaseMods[i];
      const endMod = this.phaseMods[i + 1];
      
      if (speedFraction >= startPoint && speedFraction <= endPoint) {
        // Linear interpolation between startMod and endMod
        const t = (speedFraction - startPoint) / (endPoint - startPoint);
        const accel = baseacc * (startMod + (endMod - startMod) * t);
        return Math.max(0, accel); // Ensure acceleration doesn’t go negative
      }
    }
    //no accel at top speed
    return 0;
  }

  getGrip(speed, brake, steer, gas = 1) {
    let speedFactor = speed / this.maxSpeed;
    let brakeFactor = brake;
    let steerFactor = Math.abs(steer) / this.steerRange;
   
    speedFactor = (speedFactor > .7 && gas >= .5) ? speedFactor : 0;
    brakeFactor = brakeFactor > .5 ? brakeFactor : 0;

    const grip = 1 - steerFactor * (speedFactor + brakeFactor);        

    return clamp(grip, 0, 1); // Ensure grip stays between 0 and 1
  }

  update(deltaTimeSeconds) {
    if (gameState !== 'running') return;

    let lastSpeed=this.currentSpeed;   
   
    //steer
    if (this.brake > 0.5) {
      this.wasBrakeDrifting = true;
      this.brakeRegripTimer = 0;
    } else if (this.wasBrakeDrifting) {
      this.wasBrakeDrifting = false;
      this.brakeRegripTimer = 0.2;
    }

    // --- Unified turn capacity + drift ---
    // Tires can only deliver so much turn; that capacity drops with speed.
    // Asking for more than capacity while on gas (or hard brake) overflows into
    // body rotation = drift. Off gas you just get the capped turn, no drift.
    const TURN_CAP_START = 0.55; // fraction of maxSpeed where turn capacity starts dropping
    const TURN_CAP_FLOOR = 0.25; // turn capacity left at maxSpeed
    const DRIFT_START = 0.70;    // fraction of maxSpeed where drift (grip loss) begins to ease in
    const DRIFT_FULL = 0.80;     // fraction of maxSpeed where drift is fully available
    const speedFrac = clamp(this.currentSpeed / this.maxSpeed, 0, 1);
    const capT = clamp((speedFrac - TURN_CAP_START) / (1 - TURN_CAP_START), 0, 1);
    const availTurn = 1 - (1 - TURN_CAP_FLOOR) * capT;               // 0..1 tire capacity
    const askedTurn = Math.abs(this.steeringAngle) / this.steerRange; // 0..1 steering demand
    const hardBrake = this.brake > 0.5 ? this.brake : 0;
    const canDrift = this.gas >= 0.5 || hardBrake > 0;

    if (this.brakeRegripTimer > 0) {
      this.brakeRegripTimer = Math.max(0, this.brakeRegripTimer - deltaTimeSeconds);
      this.grip = 1;
    } else if (canDrift) {
      // grip fades smoothly from 1 (at capacity) to 0 (full steer past capacity)
      const driftRamp = clamp((speedFrac - DRIFT_START) / (DRIFT_FULL - DRIFT_START), 0, 1);
      const overshoot = askedTurn > availTurn ? driftRamp * (askedTurn - availTurn) / Math.max(0.0001, 1 - availTurn) : 0;
      this.grip = clamp(1 - overshoot - askedTurn * hardBrake, 0, 1);
    } else {
      this.grip = 1;
    }
    
    if (Math.abs(this.steeringAngle) > 0.01) {
      const slowTurnAdj = Math.min(1, this.currentSpeed / 100);
      const adiff = angleDiff(this.angle + this.steeringAngle, this.angle);
      const fullStep = (PI2 * 0.35) * slowTurnAdj * deltaTimeSeconds;

      // Turn rate scales with the steering asked for, up to what the tires can give.
      // Asking for full capacity (or more) gives the full available rate.
      const steerScale = Math.min(1, askedTurn / availTurn);

      // Heading (tires) turns at most at capacity, and less as grip is lost
      const turnStep = fullStep * availTurn * this.grip * steerScale;
      this.angle += Math.sign(adiff) * Math.min(Math.abs(adiff), turnStep);
      this.angle = (this.angle + PI2) % (PI2);

      // Body: blends from the capped heading rate (grip 1, no drift) to the full
      // asked rate (grip 0, full drift). Overflow past the heading = drift.
      const adiffMod = 1-Math.abs(angleDiff(this.angle, this.bodyAngle) / PI);
      const capStep = fullStep * availTurn * steerScale;
      const bodyStep = capStep + (fullStep * adiffMod - capStep) * (1 - this.grip);
      this.bodyAngle += Math.sign(adiff) * Math.min(Math.abs(adiff), bodyStep);
      this.bodyAngle = (this.bodyAngle + PI2) % (PI2);
    }
    if( this.grip>.95){
      //car regrips; lifting off gas, releasing brake, or slowing down earns full momentum redirect
      const aDiff = angleDiff(this.bodyAngle, this.angle);
      if (Math.abs(aDiff) > 0.001) {
        const earnedHookup = this.gas < 0.5 || this.brakeRegripTimer > 0 || this.currentSpeed <= 0.7 * this.maxSpeed;
        const gripRate = (earnedHookup ? 5 : 2.5) * deltaTimeSeconds;
        const step = Math.sign(aDiff) * Math.min(Math.abs(aDiff), gripRate);
        this.angle = (this.angle + step + PI2) % (PI2);
        if (earnedHookup) {
          this.velocityAngle = (this.velocityAngle + step + PI2) % (PI2);
        }
        if (Math.abs(aDiff) <= gripRate) {
          this.brakeRegripTimer = 0;
        }
      } else {
        this.brakeRegripTimer = 0;
      }
    }
 
    let { parax, perpy } = toComponents(this.currentSpeed, this.velocityAngle, this.angle);
    
    //side friction decel
    perpy *= Math.max(0, 1 - this.grip * 20 * deltaTimeSeconds);    

    // brakes decel to parax only
    if (this.brake > 0 ) {
      const decel = -this.baseBraking * this.brake * deltaTimeSeconds;
      parax = Math.max(0, parax + decel); // Decel is negative, reduce parax
    }else
    //coast decel
    if (this.gas === 0 && (gameElapsedTime - this.lastGasTime) >= this.coastDelay) {
      parax = Math.max(0, parax - 80 * deltaTimeSeconds);
    }else
    //also coast from higher than max speeds
    if ( this.currentSpeed > this.maxSpeed ) {
      parax = Math.max(this.maxSpeed, parax - 80 * deltaTimeSeconds);
    }

    //add accel to parax
    if (this.gas > 0) {
      this.accelleration = this.getAcceleration(this.currentSpeed, this.baseAcceleration * this.gas);
      this.lastGasTime = gameElapsedTime;
      parax += this.accelleration * deltaTimeSeconds;
    }else{
      this.accelleration=0;
    }

    // new speed and velocity angle
    const result = fromComponents(parax, perpy, this.angle);
    this.currentSpeed = result.speed;
    this.velocityAngle = result.speed > 0 ? result.angle : this.angle; // Preserve angle at 0 speed    
    
    this.spawnTireMark(deltaTimeSeconds);    
    this.updateExhaustFlames(deltaTimeSeconds);
    this.spawnCloud(deltaTimeSeconds);    
    this.spawnSparks(deltaTimeSeconds);

    let dx = Math.cos(this.velocityAngle) * this.currentSpeed * deltaTimeSeconds;
    let dy = Math.sin(this.velocityAngle) * this.currentSpeed * deltaTimeSeconds;
    let newX = this.x + dx;
    let newY = this.y + dy;

    // Wall collisions
    const newCorners = getRectCornersFromCenter(newX, newY, this.width, this.height, this.angle);
    const wallHit = this.checkWallCollision(newX, newY, newCorners);
    if (wallHit !== null) {          
      // Calculate reflection angle
      const deflectionAngle = angleDiff(wallHit.wallAngle, this.angle);
      const reflectionAngle = this.angle+deflectionAngle*2;        
   
      // Speed reduction based on cosine of half the deflection angle        
      const speedRetention = Math.abs(Math.cos(deflectionAngle));
      this.currentSpeed *= .8*speedRetention**2;
      this.currentSpeed = Math.max(0, this.currentSpeed); // Prevent negative speed
      
      
      const angleThreshold = PI / 6 - (PI / 6 - PI / 12) * clamp((this.currentSpeed - 100) / (this.maxSpeed - 100), 0, 1);  
  
      // Lose health if impact angle is significant and speed is high
      if (Math.abs(deflectionAngle) > angleThreshold && this.currentSpeed > 100) {
        this.adjustHealth(-2, .5);
        
        fgEffects.push(new Explosion(
          wallHit.hitX, wallHit.hitY,
          wallHit.wallAngle + PI + (Math.random() - 0.5) * PI / 2,
          0.9 + Math.random() * 0.4
        ));
      }else{
        fgEffects.push(new Explosion(
          wallHit.hitX, wallHit.hitY,
          wallHit.wallAngle + PI + (Math.random() - 0.5) * PI / 2,
          0.6 + Math.random() * 0.3,
          '#aaaaaa',
          '#cccccc'
        ));        
      }
      
      // Apply bounce angle
      this.angle = this.bodyAngle = reflectionAngle;

      dx = Math.cos(this.angle) * this.currentSpeed * deltaTimeSeconds;
      dy = Math.sin(this.angle) * this.currentSpeed * deltaTimeSeconds;
      newX = this.x + dx;
      newY = this.y + dy;       
      
      // if car still stuck, blow it up
      let adjustedCorners = getRectCornersFromCenter(newX, newY, this.width, this.height, this.angle);
      if( this.checkWallCollision(newX, newY, adjustedCorners) ){
        this.kill(wallHit.reason);
        return;
      }
    }

    // Update corners after potential wall bounce
    const thisCorners = getRectCornersFromCenter(newX, newY, this.width, this.height, this.angle);
    
    // Car-to-car collisions
    for (let other of cars) {
      if (other === this || other.dead) continue;
      const otherCorners = getRectCornersFromCenter(other.x, other.y, other.width, other.height, other.angle);
      const hit = rectRectIntersect(thisCorners, otherCorners);
      if (hit) {
        const { closingSpeed, angle: collisionAngle } = calculateClosingSpeedAndAngle(this, other);
        
        if (Math.abs(closingSpeed) > 80){
          this.adjustHealth(-1,1);
          other.adjustHealth(-1,1);

          fgEffects.push(new Explosion(
            hit.x, hit.y,
            collisionAngle + (Math.random() - 0.5) * PI / 2,
            0.8 + Math.random() * 0.4
          ));          

          if (this.health <= 0) {
            this.kill('Collision');
          }
          if (other.health <= 0) {
            other.kill('Collision');
          }
        }else{
          
          fgEffects.push(new Explosion(
            hit.x, hit.y,
            collisionAngle + (Math.random() - 0.5) * PI / 2,
            0.6 + Math.random() * 0.3,
            '#aaaaaa',
            '#cccccc'
          ));

        }        

        const pushStep = 2;
        newX -= Math.cos(collisionAngle) * pushStep;
        newY -= Math.sin(collisionAngle) * pushStep;
        other.x += Math.cos(collisionAngle) * pushStep;
        other.y += Math.sin(collisionAngle) * pushStep;

        // Speed adjustment based on closing speed with a minimum bump
        const baseSpeedAdjustment = clamp(Math.abs(closingSpeed) * 0.2, 1, 10);
        this.currentSpeed -= baseSpeedAdjustment * Math.cos(collisionAngle);
        this.currentSpeed = Math.max(0, this.currentSpeed); // Prevent negative speed
        other.currentSpeed -= baseSpeedAdjustment * Math.cos(collisionAngle + PI);
        other.currentSpeed = Math.max(0, other.currentSpeed);

        // Angle adjustment for deflection
        const angleDiffThis = angleDiff(collisionAngle + PI, this.angle);
        const angleDiffOther = angleDiff(collisionAngle, other.angle);
        this.angle += angleDiffThis/8;
        this.angle = (this.angle + 2 * PI) % (2 * PI);
        this.bodyAngle = this.angle;
        other.angle += angleDiffOther/8;
        other.angle = (other.angle + 2 * PI) % (2 * PI);
        other.bodyAngle = other.angle;
      }
    }

    this.x = newX;
    this.y = newY;
    
    // Check collisions with foreground and background objects
    for (let objList of [fgObjects, bgObjects]) {
      for (let i = objList.length - 1; i >= 0; i--) {
        const obj = objList[i];
       
        if (obj instanceof Bullet) {
          const bullet = obj;
          if (bullet.owner !== this && bullet.checkCollision(this)) {            
            this.adjustHealth(-1);
           
            const bulletVelo = Math.hypot(bullet.velocityX, bullet.velocityY); 
            ({ speed: this.currentSpeed, angle: this.velocityAngle } = adjustVelocity(
              this.currentSpeed,
              this.velocityAngle,
              bulletVelo * 0.1,
              bullet.angle
            ));
            
            fgEffects.push(new Explosion(
              bullet.x, bullet.y,
              bullet.angle + (Math.random() - 0.5) * PI / 2,
              0.5 + Math.random() * 0.3
            ));
            
            if (this.health <= 0 && !this.dead) {
              this.kill('Shot');
            }        
            // Remove bullet on hit
            fgObjects.splice(fgObjects.indexOf(bullet), 1);
            i--;
          }        
        }
        else
        if (obj instanceof Boomer) {
          const boomer = obj;
          if (boomer.owner !== this && boomer.checkCollision(this)) { 
            // Calculate knockback direction from Boomer center
            const dx = this.x - boomer.x;
            const dy = this.y - boomer.y;
            const knockbackAngle = Math.atan2(dy, dx);            

            // Apply knockback using adjustVelocity
            ({ speed: this.currentSpeed, angle: this.velocityAngle } = adjustVelocity(
              this.currentSpeed,
              this.velocityAngle,
              80*boomer.opacity,  //hurts less later in the explosion
              knockbackAngle
            ));

            // Reduce health
            this.adjustHealth(-1,1);
            
            if (this.health <= 0 && !this.dead) {
              this.kill('Boomer');
            }

            fgEffects.push(new Explosion(
              this.x, this.y,
              knockbackAngle + (Math.random() - 0.5) * PI / 2,
              0.5 + Math.random() * 0.3
            ));
          }
        } else
        if (obj instanceof PickupItem) {
          const pickup = obj;
          if (pickup.checkCollision(this)) {
            pickup.applyEffect(this);
            bgObjects.splice(i, 1);
            i--;
          }
        }
      }
    }

    //check if dead
    if (this.health <= 0 && !this.dead) {
      this.kill('health');
    }
    
    if ( !this.dead && gameState === 'running') {
      this.updateEngine();
    }
  }      

  draw(v, lineScale = 1) {
    if (this.dead) {
      // tbd
    } else {
      const lw = 1 * lineScale;
      const carShadow = {
        color: '#000000aa',
        blur: 2,
        offsetX: 2 / lineScale,
        offsetY: 2 / lineScale,
        screenSpace: true
      };

      const tireWidth = 6;
      const tireHeight = 3;
      const tireOffsetX = this.width / 2 - tireWidth / 2 - 1;
      const tireOffsetY = this.height / 2 + tireHeight / 2;
      const cornerRadius = 1;

      v.save();
      v.translate(this.x, this.y);
      v.rotate(this.bodyAngle);

      const tirePositions = [
        { front: true, side: 1, isFront: true },
        { front: true, side: -1, isFront: true },
        { front: false, side: 1, isFront: false },
        { front: false, side: -1, isFront: false }
      ];

      tirePositions.forEach(tire => {
        const off = carTireOffset(tire.front, tire.side, tireOffsetX, tireOffsetY, _carTireOff);
        v.save();
        v.translate(off.x, off.y);
        if (tire.isFront) {
          v.rotate(this.steeringAngle);
        }
        const tirePart = carTirePart(tire.front, tire.side);
        if (tirePart) {
          drawCarModelPartShape(v, tirePart, null, lineScale, false);
          v.restore();
          return;
        }
        v.fillRoundedRect(-tireWidth / 2, -tireHeight / 2, tireWidth, tireHeight, cornerRadius, '#000000', { shadow: carShadow });
        v.strokeRoundedRect(-tireWidth / 2, -tireHeight / 2, tireWidth, tireHeight, cornerRadius, '#999999', lw);
        v.restore();
      });

      v.restore();

      // Model parts, low to high. Tires stay code-built.
      const parts = carModelParts();
      this.drawExhaustFlames(v, lineScale);
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        this._ctBeginLocal(v);
        v.translate(part.x || 0, part.y || 0);
        drawCarModelPartShape(v, part, this._ctColors(part), lineScale, false);
        v.restore();
      }
    }
  }


  // Cutout geometry in the car's local frame (x forward)
  _ctDims() {
    const d = this._ctD || (this._ctD = {});
    d.tireWidth = 6;
    d.tireHeight = 3;
    d.tireOffsetX = this.width / 2 - d.tireWidth / 2 - 1;
    d.tireOffsetY = this.height / 2 + d.tireHeight / 2;
    d.cornerRadius = 1;
    return d;
  }

  _ctTirePoly() {
    if (_ctTire.length === 0) {
      const d = this._ctDims();
      _ctRoundedRect(_ctTire, -d.tireWidth / 2, -d.tireHeight / 2, d.tireWidth, d.tireHeight, d.cornerRadius);
    }
    return _ctTire;
  }

  _ctColors(part) {
    if (part && typeof part.name === 'string' && part.name.indexOf('stripe') === 0) {
      const stripe = this._ctStripeOpts || (this._ctStripeOpts = { fill: null, line: null });
      stripe.fill = this.stripeFillColor;
      stripe.line = this.stripeColor;
      return stripe;
    }
    const opts = this._ctColorOpts || (this._ctColorOpts = { fill: null, line: null });
    opts.fill = this.bodyColor;
    opts.line = this.color;
    return opts;
  }

  _ctBeginLocal(v) {
    v.save();
    v.translate(this.x, this.y);
    v.rotate(this.bodyAngle);
  }

  _ctBeginTire(v, front, side) {
    const d = this._ctDims();
    v.save();
    v.translate(this.x, this.y);
    v.rotate(this.bodyAngle);
    const off = carTireOffset(front, side, d.tireOffsetX, d.tireOffsetY, _carTireOff);
    v.translate(off.x, off.y);
    if (front) v.rotate(this.steeringAngle);
  }

  // part: 'tires', or a model part object, or a model part name.
  drawCutoutPart(v, part, lineScale = 1) {
    if (this.dead) return;
    const lw = 1 * lineScale;
    const d = this._ctDims();
    if (part === 'tires') {
      const tire = this._ctTirePoly();
      for (let f = 0; f < 2; f++) {
        for (let sd = -1; sd <= 1; sd += 2) {
          this._ctBeginTire(v, f === 0, sd);
          const tirePart = carTirePart(f === 0, sd);
          if (tirePart) drawCarModelPartShape(v, tirePart, null, lineScale, false);
          else {
            v.fillConvexPolygon(tire, '#000000');
            v.strokeRoundedRect(-d.tireWidth / 2, -d.tireHeight / 2, d.tireWidth, d.tireHeight, d.cornerRadius, '#999999', lw);
          }
          v.restore();
        }
      }
      return;
    }
    const modelPart = typeof part === 'string' ? carModelParts().find(p => p.name === part) : part;
    if (!modelPart) return;
    this._ctBeginLocal(v);
    v.translate(modelPart.x || 0, modelPart.y || 0);
    drawCarModelPartShape(v, modelPart, this._ctColors(modelPart), lineScale, false);
    v.restore();
  }

  // Writes this car's receiver shape; the caller sets the stencil mode once for the level.
  // part: 'tires', or a height number for every model part at that height.
  markCutoutReceiver(v, part, lineScale = 1) {
    if (this.dead) return;
    const lw = 1 * lineScale;
    if (part === 'tires') {
      const d = this._ctDims();
      const tire = this._ctTirePoly();
      for (let f = 0; f < 2; f++) {
        for (let sd = -1; sd <= 1; sd += 2) {
          this._ctBeginTire(v, f === 0, sd);
          const tirePart = carTirePart(f === 0, sd);
          if (tirePart) drawCarModelPartShape(v, tirePart, null, lineScale, true);
          else {
            v.fillConvexPolygon(tire, '#000000');
            v.strokeRoundedRect(-d.tireWidth / 2, -d.tireHeight / 2, d.tireWidth, d.tireHeight, d.cornerRadius, '#999999', lw);
          }
          v.restore();
        }
      }
      return;
    }
    const parts = carModelParts();
    for (let i = 0; i < parts.length; i++) {
      if ((parts[i].z || 0) !== part) continue;
      this._ctBeginLocal(v);
      v.translate(parts[i].x || 0, parts[i].y || 0);
      drawCarModelPartShape(v, parts[i], this._ctColors(parts[i]), lineScale, true);
      v.restore();
    }
  }

  // Shadow offset in world, rotated into a frame rotated by frameAngle.
  _ctShadowOffset(drop, frameAngle, out) {
    const len = drop * SHADOW_OFFSET_PER_HEIGHT;
    const wx = -Math.cos(TREE_LIGHT_ANGLE) * len;
    const wy = -Math.sin(TREE_LIGHT_ANGLE) * len;
    const c = Math.cos(frameAngle), sn = Math.sin(frameAngle);
    out.x = wx * c + wy * sn;
    out.y = -wx * sn + wy * c;
    return out;
  }

  // Draws this car's shadows onto one receiver.
  // receiver: 'ground' | 'tires' | a model part height.
  // pass: 'core' | 'rim'. The caller sets the stencil mode once for the level.
  drawCutoutShadows(v, receiver, pass) {
    if (this.dead || !SHADOWS_ENABLED) return;
    const shape = pass === 'core' ? 'core' : 'rim';
    const tireH = carTireHeight();
    const recvH = receiver === 'ground' ? 0 : (receiver === 'tires' ? tireH : receiver);
    const off = this._ctOff || (this._ctOff = { x: 0, y: 0 });

    // Tires -> ground
    if (receiver === 'ground') {
      const drop = tireH;
      const rim = Math.min(SHADOW_BLUR_MAX, drop * SHADOW_BLUR_PER_HEIGHT);
      _ctShadowColors('#000000');
      const tire = this._ctTirePoly();
      for (let f = 0; f < 2; f++) {
        for (let sd = -1; sd <= 1; sd += 2) {
          this._ctBeginTire(v, f === 0, sd);
          this._ctShadowOffset(drop, this.bodyAngle + (f === 0 ? this.steeringAngle : 0), off);
          const tirePart = carTirePart(f === 0, sd);
          v.fillShadowPolygon(tirePart ? carModelPoly(tirePart) : tire, off.x, off.y, rim, _ctShadowCol, _ctRimCol, shape);
          v.restore();
        }
      }
    }

    const parts = carModelParts();
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const z = part.z || 0;
      if (z > recvH) this._ctCasterShadow(v, part, z - recvH, off, shape);
    }
  }

  _ctCasterShadow(v, part, drop, off, shape) {
    const rim = Math.min(SHADOW_BLUR_MAX, drop * SHADOW_BLUR_PER_HEIGHT);
    _ctShadowColors(this.bodyColor);
    this._ctBeginLocal(v);
    v.translate(part.x || 0, part.y || 0);
    this._ctShadowOffset(drop, this.bodyAngle, off);
    v.fillShadowPolygon(carModelPoly(part), off.x, off.y, rim, _ctShadowCol, _ctRimCol, shape);
    v.restore();
  }

  drawVelocityLine(v) {
    if (this.dead) return;
    const endX = this.x + Math.cos(this.velocityAngle) * 20;
    const endY = this.y + Math.sin(this.velocityAngle) * 20;
    v.line(this.x, this.y, endX, endY, this.color + '99', 3);
  }
 
  checkWallCollision(newX, newY, corners) {
    for (let i = 0; i < outerPoints.length - 1; i++) {
      const hit = lineRectIntersect(
        outerPoints[i].x, outerPoints[i].y,
        outerPoints[i + 1].x, outerPoints[i + 1].y,
        corners
      );
      if (hit) {
        return { 
          hitX: hit.x, 
          hitY: hit.y, 
          reason: 'Outer Wall',
          wallAngle: outerPoints[i].angleToNext
        };
      }
    }
    for (let i = 0; i < innerPoints.length - 1; i++) {
      const hit = lineRectIntersect(
        innerPoints[i].x, innerPoints[i].y,
        innerPoints[i + 1].x, innerPoints[i + 1].y,
        corners
      );
      if (hit) {
        return { 
          hitX: hit.x, 
          hitY: hit.y, 
          reason: 'Inner Wall',
          wallAngle: innerPoints[i].angleToNext
        };
      }
    }
    return null;
  }

  exhaustEngineIntensity() {
    // Power-curve push (gas already included) relative to base acceleration.
    return this.baseAcceleration > 0 ? clamp((this.accelleration || 0) / this.baseAcceleration, 0, 1) : 0;
  }

  updateExhaustFlames(dt) {
    if (this.dead || !(dt > 0) || carFlameParts().length === 0) return;
    if (this.flameSide === undefined) {
      this.flameSide = Math.random() < 0.5 ? -1 : 1;
      this.flameFlicker = 0;
      this.flameHeightTimer = 0;
      this.flameLenL = 1;
      this.flameLenR = 1;
      this.flameWidthL = 1;
      this.flameWidthR = 1;
      this.flamePop = 0;
      this.flamePopSide = -1;
      this.flamePopCooldown = 0;
      this.flameStart = 0;
      this.flamePrevGas = 0;
    }
    this.flamePop = Math.max(0, this.flamePop - dt);
    this.flamePopCooldown = Math.max(0, this.flamePopCooldown - dt);
    if (this.flamePendingStart) {
      this.flamePendingStart = false;
      this.flameStart = CAR_FLAME_START_TIME;
    } else {
      this.flameStart = Math.max(0, this.flameStart - dt);
    }

    const gas = this.gas || 0;
    if (this.flamePrevGas >= 0.3 && gas <= 0.1 && this.flamePopCooldown <= 0) {
      this.flamePopSide = -this.flamePopSide;
      this.flamePop = CAR_FLAME_POP_TIME;
      this.flamePopCooldown = CAR_FLAME_POP_COOLDOWN;
    }
    // Keep the previous pressed state through small analog changes.
    if (gas >= 0.3 || gas <= 0.1) this.flamePrevGas = gas;

    this.flameFlicker -= dt;
    if (this.flameFlicker <= 0) {
      this.flameSide = -this.flameSide;
      this.flameFlicker = CAR_FLAME_FLICKER_MIN + Math.random() * (CAR_FLAME_FLICKER_MAX - CAR_FLAME_FLICKER_MIN);
    }
    // Both flames flicker in height and width on their own, faster than the side swap.
    this.flameHeightTimer -= dt;
    if (this.flameHeightTimer <= 0) {
      this.flameHeightTimer = CAR_FLAME_HEIGHT_MIN + Math.random() * (CAR_FLAME_HEIGHT_MAX - CAR_FLAME_HEIGHT_MIN);
      const lenSpan = CAR_FLAME_LENGTH_MAX - CAR_FLAME_LENGTH_MIN;
      const widSpan = CAR_FLAME_WIDTH_MAX - CAR_FLAME_WIDTH_MIN;
      this.flameLenL = CAR_FLAME_LENGTH_MIN + Math.random() * lenSpan;
      this.flameLenR = CAR_FLAME_LENGTH_MIN + Math.random() * lenSpan;
      this.flameWidthL = CAR_FLAME_WIDTH_MIN + Math.random() * widSpan;
      this.flameWidthR = CAR_FLAME_WIDTH_MIN + Math.random() * widSpan;
    }
  }

  startExhaustFlames() {
    _carModelSplit();
    if (!_carModelFlames.length || this.dead) return;
    this.flamePendingStart = true;
  }

  drawExhaustFlames(v, lineScale = 1) {
    if (this.dead || this.flameSide === undefined) return;
    const flames = carFlameParts();
    const intensity = this.exhaustEngineIntensity();
    const base = intensity >= CAR_FLAME_MIN_INTENSITY ? intensity * CAR_FLAME_LENGTH : 0;
    const start = this.flameStart > 0 ? CAR_FLAME_START_LENGTH * (this.flameStart / CAR_FLAME_START_TIME) : 0;
    const pop = this.flamePop > 0 ? CAR_FLAME_POP_LENGTH * (this.flamePop / CAR_FLAME_POP_TIME) : 0;
    if (base <= 0 && start <= 0 && pop <= 0) return;

    for (let i = 0; i < flames.length; i++) {
      const part = flames[i];
      const side = (part.y || 0) < 0 ? -1 : 1;
      const active = side === this.flameSide;
      const flick = side < 0 ? this.flameLenL : this.flameLenR;
      let length = Math.max(base, start) * flick * (active ? 1 : CAR_FLAME_OTHER_SIDE);
      if (side === this.flamePopSide) length = Math.max(length, pop);
      if (length <= 0.01) continue;
      const width = side < 0 ? this.flameWidthL : this.flameWidthR;
      this._ctBeginLocal(v);
      // The anchor is the base of the flame on the body; points extend from it.
      v.translate(part.x || 0, part.y || 0);
      v.scale(length, width);
      drawCarModelPartShape(v, part, null, lineScale, false);
      v.restore();
    }
  }

  spawnCloud(deltaTimeSeconds) {
    if (this.dead || !(deltaTimeSeconds > 0)) return;
    // Smoke and flames show the engine actually pushing. None at top speed or off the gas.
    const intensity = this.exhaustEngineIntensity();
    if (intensity < EXHAUST_MIN_INTENSITY) {
      this.exhaustTimer = undefined;
      return;
    }
    const rate = EXHAUST_RATE_CRUISE + (EXHAUST_RATE_ACCEL - EXHAUST_RATE_CRUISE) * intensity;

    if (this.exhaustTimer === undefined) {
      this.exhaustTimer = Math.random() / rate;
      this.exhaustPipe = Math.random() < 0.5 ? -1 : 1;
    }
    this.exhaustTimer -= deltaTimeSeconds;
    if (this.exhaustTimer > 0) return;

    // Alternate pipes; randomized intervals keep cars and pipes out of sync.
    const angle = this.bodyAngle;
    _carModelSplit();
    const pipe = this.exhaustPipe < 0 ? _carFlameLeft : _carFlameRight;
    const lx = pipe ? (pipe.x || 0) : EXHAUST_PIPE_X;
    const ly = pipe ? (pipe.y || 0) : EXHAUST_PIPE_Y * this.exhaustPipe;
    const cs = Math.cos(angle), sn = Math.sin(angle);
    const cloudX = this.x + cs * lx - sn * ly;
    const cloudY = this.y + sn * lx + cs * ly;
    bgEffects.push(new Cloud(cloudX, cloudY, angle, performance.now(), this, intensity));
    this.exhaustPipe = -this.exhaustPipe;
    this.lastCloudSpawn = gameElapsedTime;
    this.exhaustTimer = (1 / rate) * (1 + (Math.random() * 2 - 1) * EXHAUST_RATE_JITTER);
  }

  spawnTireMark(deltaTimeSeconds) {
    const frontOffset = this.width / 2;
    const rearOffset = -this.width / 2;
    const tireOffsetY = this.height / 2;
    const width = 4;

    const isDrifting = this.grip < 0.95 && this.currentSpeed > 30 && Math.abs(this.steeringAngle) > 0.05;
    const isBrakingHard = this.currentSpeed > 120 && this.brake > 0.4;

    const markLength = this.currentSpeed * deltaTimeSeconds;

    const drawTireMark = (x, y, angle, opacity) => {
      if (!trackMarksLayer) return;
      trackMarksLayer.stamp(() => {
        vgl.translate(x, y);
        vgl.rotate(angle);
        vgl.fillRect(-markLength / 2, -width / 2, markLength, width, `rgba(30, 30, 30, ${opacity})`);
      });
    };

    if (isDrifting) {
      const driftAngleDiff = Math.abs(angleDiff(this.angle, this.bodyAngle));
      const driftFactor = Math.min(1, driftAngleDiff / PI / 2);
      const markOpacity = clamp(.05+driftFactor * 0.45, 0.2, 0.5);

      const frontTireAngle = this.angle + this.steeringAngle;

      const leftFrontX = this.x + Math.cos(this.angle) * frontOffset - Math.sin(this.angle) * tireOffsetY;
      const leftFrontY = this.y + Math.sin(this.angle) * frontOffset + Math.cos(this.angle) * tireOffsetY;
      drawTireMark(leftFrontX, leftFrontY, frontTireAngle, markOpacity);

      const rightFrontX = this.x + Math.cos(this.angle) * frontOffset + Math.sin(this.angle) * tireOffsetY;
      const rightFrontY = this.y + Math.sin(this.angle) * frontOffset - Math.cos(this.angle) * tireOffsetY;
      drawTireMark(rightFrontX, rightFrontY, frontTireAngle, markOpacity);
    }

    if (isBrakingHard) {
      const markOpacity = clamp(this.brake * 0.5, 0.1, 0.5);

      const leftRearX = this.x + Math.cos(this.angle) * rearOffset - Math.sin(this.angle) * tireOffsetY;
      const leftRearY = this.y + Math.sin(this.angle) * rearOffset + Math.cos(this.angle) * tireOffsetY;
      drawTireMark(leftRearX, leftRearY, this.angle, markOpacity);

      const rightRearX = this.x + Math.cos(this.angle) * rearOffset + Math.sin(this.angle) * tireOffsetY;
      const rightRearY = this.y + Math.sin(this.angle) * rearOffset - Math.cos(this.angle) * tireOffsetY;
      drawTireMark(rightRearX, rightRearY, this.angle, markOpacity);
      
      if (sound && this.brakeSound) this.brakeSound.volume.gain.setValueAtTime(this.soundGain*markOpacity, sound.audioCtx.currentTime);
    }else{
      if (sound && this.brakeSound) this.brakeSound.volume.gain.setValueAtTime(0, sound.audioCtx.currentTime);
    }
  }
  
  spawnSparks(deltaTimeSeconds) {
    if (this.dead) return;

    const isSlipping = this.grip < 0.7 && Math.abs(this.steeringAngle) > 0.05 && this.currentSpeed > 50;
    
    if (isSlipping && gameElapsedTime - this.lastSparkSpawn >= this.sparkSpawnInterval) {
      const frontOffset = this.width / 2; // Front of the car
      const tireOffsetY = this.height / 2;

      // Calculate velocity to lead the car
      const leadFactor = .5
      const leadX = Math.cos(this.angle) * this.currentSpeed * deltaTimeSeconds * leadFactor;
      const leadY = Math.sin(this.angle) * this.currentSpeed * deltaTimeSeconds * leadFactor;

      // Determine which front corner is on the outside of the turn
      let baseSparkX, baseSparkY;
      if (this.steeringAngle < 0) {                  
        baseSparkX = this.x + Math.cos(this.angle) * frontOffset - Math.sin(this.angle) * tireOffsetY;
        baseSparkY = this.y + Math.sin(this.angle) * frontOffset + Math.cos(this.angle) * tireOffsetY;
      } else {
        baseSparkX = this.x + Math.cos(this.angle) * frontOffset + Math.sin(this.angle) * tireOffsetY;
        baseSparkY = this.y + Math.sin(this.angle) * frontOffset - Math.cos(this.angle) * tireOffsetY;
      }
      
      const sparkX = baseSparkX + leadX;
      const sparkY = baseSparkY + leadY;
               
      const gripFactor = (0.7 - this.grip) / 0.6;
      if (Math.random()<  0.1 + 0.9 * gripFactor) {
        fgEffects.push(new Spark(sparkX, sparkY, this.angle + PI, this.currentSpeed * 0.15, gameElapsedTime));            
      }
      this.lastSparkSpawn = gameElapsedTime;
    }
  }        

  fireBullet(fireAngle) {
    if (gameElapsedTime - this.lastBulletSpawn < this.bulletSpawnInterval || gameState !== 'running'){  return;  }
      
    if( this.ammo<1 ){ return; }
    
    this.ammo--;

    const frontOffset = this.width / 2 + 2;
    const sideOffset = 4;
    
    fireAngle = (fireAngle + camera.rot) % PI2;
    
    const baseX = this.x + Math.cos(fireAngle) * frontOffset;
    const baseY = this.y + Math.sin(fireAngle) * frontOffset;
    
    const perpAngle = fireAngle + PI / 2;      
    const bulletX = baseX + Math.cos(perpAngle) * sideOffset * this.lastBulletSide;
    const bulletY = baseY + Math.sin(perpAngle) * sideOffset * this.lastBulletSide;
    
    fgObjects.push(new Bullet(bulletX, bulletY, fireAngle, this.bulletSpeed, this));
    this.lastBulletSpawn = gameElapsedTime;
    
    // Toggle the side for next shot
    this.lastBulletSide *= -1;
    
    if (sound) sound.startNote('car bullet',{
      type: "triangle",
      frequency: 600+Math.random()*10+this.lastBulletSide*10,
      targetFrequency: 20+Math.random()*10+this.lastBulletSide*10,
      length: .25,
      volume: .9+Math.random()*.1,
      targetVolume: 0,
      glideTime: .3,
    });

  }

  dropBoomer() {
    bgObjects.push(new Boomer(this.x, this.y, this));
    this.bombs--;
        
    if (sound) sound.startNote('car boomer',{
      type: "square",
      frequency: 200+Math.random()*10,
      targetFrequency: 20+Math.random()*10+this.lastBulletSide*10,
      length: .3,
      volume: .9+Math.random()*.1,
      targetVolume: 0,
      glideTime: .3,
    });
  }
  
  kill(reason) {
    if (this.dead) return;
    this.dead = true;
    this.crashReason = reason;
    const index = cars.indexOf(this);
    if (index !== -1) {
      cars.splice(index, 1);
      deadCars.push(this);
      if (index === zoomCari) {
        if( cars.length > 0 ){
          zoomCari = cars.findIndex(car => !car.dead, zoomCari % cars.length) % cars.length || 0;
          camera.setFollowCar( cars[zoomCari] );
        }else{
          camera.updateZoomLevel(0);
        }          
      }
    }
    this.spawnExplosions();
    
    this.stopEngineSound();
  }

  spawnExplosions() {
    const bgFillColor = adjustRGBA(this.color, 0.0) + '99';
    const bgLineColor = adjustRGBA(this.color, 0.1) + 'cc';

    if (trackMarksLayer) {
      trackMarksLayer.stamp(() => {
        for (let i = 0; i < 6; i++) {
          const baseAngle = Math.random() * PI2;
          const angleVariation = (Math.random() - 0.5) * PI;
          const angle = baseAngle + angleVariation;
          const baseSize = 1.2 + (Math.random() - 0.5) * 0.4;
          const offset = 5 * baseSize;
          const expX = this.x + Math.cos(angle) * offset;
          const expY = this.y + Math.sin(angle) * offset;

          drawExplosion(vgl, expX, expY, angle, baseSize * 0.8, bgFillColor, bgLineColor);

          for (let j = 0; j < 4; j++) {
            const fAngle = Math.random() * PI2;
            const radius = Math.random() * 10 + 5;
            const fExpX = this.x + Math.cos(fAngle) * radius;
            const fExpY = this.y + Math.sin(fAngle) * radius;
            const fBaseSize = 1.0 + Math.random() * 0.6;
            fgEffects.push(new Explosion(fExpX, fExpY, fAngle, fBaseSize));
          }
        }
      });
    }
  }
  
}  

