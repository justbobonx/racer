// Perspective camera constants (ground plane stays flat at z = 0)
const CAMERA_FOV_DEG = 45;
const CAMERA_TILT_CAR_Y_OFFSET = 0.28; // NDC offset below screen center when tilted
const CAMERA_MAX_VIEW_DIST = 8000;     // cap for ground-wedge culling at steep pitch
const CAMERA_HAZE_STRENGTH = 0.0;      // 0 = off; try 0.25-0.4 for subtle horizon fade
const CAMERA_HAZE_START_MULT = 1.6;    // haze begins at cameraDist * mult
const CAMERA_HAZE_END_MULT = 6.0;      // haze reaches max at cameraDist * mult
const CAMERA_HAZE_COLOR = '#4a6b58';
const CAMERA_SKY_COLOR = '#115500';    // clear color when haze is off (matches grass)

// Camera follow tuning
const CAMERA_LOOKAHEAD_LOW = 150;         // world units of road sampled ahead when stopped or slow
const CAMERA_LOOKAHEAD_TOP = 500;         // world units of road sampled ahead at top speed
const CAMERA_ROAD_SAMPLE_STEP = 16;       // world units between centerline direction samples
const CAMERA_ROAD_SEARCH_BACK = 3;    // segments behind the last one to check
const CAMERA_ROAD_SEARCH_AHEAD = 6;   // segments ahead of the last one to check
const CAMERA_ROAD_LOST_DIST = 400;     // farther than this from the nearby segments means search everything
const CAMERA_ROAD_FAR_WEIGHT = 0.5;       // weight of the farthest road sample (nearest is 1); higher evens out esses
const CAMERA_VELOCITY_SHARE = 0.2;        // fraction of velocity direction blended into road direction
const CAMERA_VELOCITY_MAX_DEG = 5;        // maximum blended velocity correction, degrees either way
const CAMERA_STOPPED_SPEED = 8;           // below this speed use car.angle instead of velocity angle
const CAMERA_FOLLOW_TIGHTNESS = 8;        // position follow rate per second; higher is tighter
const CAMERA_TARGET_TIME = 0.8;           // seconds; smoothing on the target angle itself (calms curve snakes)
const CAMERA_TURN_TIME = 0.6;             // seconds; exponential time constant for camera rotation
const CAMERA_LEAD_TIME = 0.6;             // seconds; exponential time constant for lead offset
const CAMERA_LEAD_PIXELS = 200;           // screen pixels the camera leads at top speed
const CAMERA_FRAME_MARGIN = 0.15;         // keep car at least this fraction of width/height from each edge

const CAMERA_FOCAL = 1 / Math.tan(CAMERA_FOV_DEG * Math.PI / 360); // projection focal factor used for frame limits
const CAMERA_PRESETS = [
  { name: 'Top-Down', pitchDeg: 0,  carOffset: 0.0 },
  { name: 'Slight',   pitchDeg: 25, carOffset: CAMERA_TILT_CAR_Y_OFFSET * 0.75 },
  { name: 'Medium',   pitchDeg: 40, carOffset: CAMERA_TILT_CAR_Y_OFFSET },
  { name: 'Strong',   pitchDeg: 55, carOffset: CAMERA_TILT_CAR_Y_OFFSET * 1.15 },
  // Appended to preserve previously saved preset indexes.
  { name: 'Speed',    pitchDeg: 50, carOffset: CAMERA_TILT_CAR_Y_OFFSET * 1.15, speedBased: true }
];
const CAMERA_DEFAULT_PRESET = 4;
const CAMERA_SPEED_TILT_TIME = 0.45; // seconds; exponential smoothing time constant

class Camera {
  constructor( defaultx, defaulty ) {
    this.x = this.defaultx;
    this.y = this.defaulty;
    this.rot = 0;
    this.followCar = null;
    this.zoomLevel = 1;
    this.maxZoom = 4;
    this.offsetX = 0;
    this.offsetY = 0;
    // Every page load starts at the default camera; changes still carry between races.
    this.cameraLock = true;
    this.speedPitchDeg = 0;
    this.presetIndex = CAMERA_DEFAULT_PRESET;
    localStorage.setItem('racierCameraLock', 'true');
    localStorage.setItem('racierCameraPreset', String(CAMERA_DEFAULT_PRESET));
    localStorage.setItem('racierZoomLevel', '3');
    this._vpMat = new Float32Array(16);
    
    this.titleZoom=0;
    this.raceZoom = getLocalStorage('racierZoomLevel', 3, parseInt);
    this.updateZoomLevel('title');
  }

  getPreset() {
    return CAMERA_PRESETS[this.presetIndex] || CAMERA_PRESETS[0];
  }

  setPreset(index) {
    this.presetIndex = ((index % CAMERA_PRESETS.length) + CAMERA_PRESETS.length) % CAMERA_PRESETS.length;
    localStorage.setItem('racierCameraPreset', String(this.presetIndex));
    return this.getPreset();
  }

  cyclePreset() {
    return this.setPreset(this.presetIndex + 1);
  }

  getPitchDeg() {
    const preset = this.getPreset();
    return preset.speedBased ? this.speedPitchDeg : preset.pitchDeg;
  }

  updateSpeedTilt(deltaTimeSeconds) {
    if (!(deltaTimeSeconds > 0)) return;
    const c = this.followCar;
    let target = 0;
    if (c && c.maxSpeed > 0 && isFinite(c.currentSpeed)) {
      const ratio = Math.max(0, Math.min(1, c.currentSpeed / c.maxSpeed));
      target = CAMERA_PRESETS[CAMERA_DEFAULT_PRESET].pitchDeg * ratio;
    }
    const k = 1 - Math.exp(-deltaTimeSeconds / CAMERA_SPEED_TILT_TIME);
    this.speedPitchDeg += (target - this.speedPitchDeg) * k;
    if (Math.abs(target - this.speedPitchDeg) < 0.001) this.speedPitchDeg = target;
  }

  buildViewProjection(width, height, effectiveZoom, forceTopDown) {
    const preset = this.getPreset();
    const pitchDeg = forceTopDown ? 0 : this.getPitchDeg();
    const pitchRad = pitchDeg * PI / 180;
    const cP = Math.cos(pitchRad);
    const sP = Math.sin(pitchRad);

    const fovRad = CAMERA_FOV_DEG * PI / 180;
    const f = 1 / Math.tan(fovRad * 0.5);
    const aspect = width / Math.max(1, height);
    const zoom = Math.max(0.01, effectiveZoom || 1);
    const D = (height * 0.5 * f) / zoom;

    let carOffset = (forceTopDown || this.zoomLevel === 0 || pitchDeg === 0) ? 0 : preset.carOffset;
    if (preset.speedBased && carOffset > 0) carOffset *= pitchDeg / preset.pitchDeg;
    const shiftY = (carOffset > 0) ? (carOffset * D) / (f * cP + carOffset * sP) : 0;

    const near = Math.max(1, D * 0.05);
    const far = Math.max(D * 25, 25000);
    const A = -(far + near) / (far - near);
    const B = -(2 * far * near) / (far - near);

    const cx = (this.x || 0) + (this.offsetX || 0);
    const cy = (this.y || 0) + (this.offsetY || 0);
    const theta = -(this.rot || 0);
    const cT = Math.cos(theta);
    const sT = Math.sin(theta);

    const tx = -cT * cx + sT * cy;
    const ty = (-sT * cx - cT * cy - shiftY) * cP;
    const tz = (sT * cx + cT * cy + shiftY) * sP - D;

    const fx = f / aspect;
    const m = this._vpMat;
    // Column 0 (wx)
    m[0] = fx * cT;
    m[1] = f * sT * cP;
    m[2] = A * (-sT * sP);
    m[3] = sT * sP;
    // Column 1 (wy)
    m[4] = fx * (-sT);
    m[5] = f * cT * cP;
    m[6] = A * (-cT * sP);
    m[7] = cT * sP;
    // Column 2 (wz)
    m[8] = 0;
    m[9] = f * sP;
    m[10] = A * cP;
    m[11] = -cP;
    // Column 3 (translation)
    m[12] = fx * tx;
    m[13] = f * ty;
    m[14] = A * tz + B;
    m[15] = -tz;

    const eyeRy = shiftY - D * sP;
    const eye = {
      x: cx + eyeRy * sT,
      y: cy + eyeRy * cT,
      z: D * cP
    };

    const maxDist = Math.max(CAMERA_MAX_VIEW_DIST, D * 10);
    const haze = (CAMERA_HAZE_STRENGTH > 0 && pitchDeg > 0)
      ? {
          start: D * CAMERA_HAZE_START_MULT,
          end: D * CAMERA_HAZE_END_MULT,
          strength: CAMERA_HAZE_STRENGTH,
          color: CAMERA_HAZE_COLOR
        }
      : null;

    return { viewProj: m, eye, dist: D, maxDist, pitchDeg, preset, haze };
  }
  
  setFollowCar( car ){
    this.followCar = car;
    this.x = car.x;
    this.y = car.y;
    this.offsetX = 0;
    this.offsetY = 0;
    this.rot = 0;
    this.setCameraLock(this.cameraLock);
  }

  movementAngle(c) {
    if (Math.abs(c.currentSpeed) >= CAMERA_STOPPED_SPEED &&
        typeof c.velocityAngle === 'number' && isFinite(c.velocityAngle)) {
      return c.velocityAngle;
    }
    return c.angle;
  }

  // The camera keeps its own place on the road: the nearest center segment by plain
  // distance, searched only near the last one so it can't jump across the track
  // or depend on which way the car points (a wall bounce can turn it sideways).
  trackRoadSegment(c, pts) {
    const n = pts.length - 1;
    const distTo = (i) => {
      const a = pts[i], b = pts[i + 1];
      const sx = b.x - a.x, sy = b.y - a.y;
      const len2 = sx * sx + sy * sy;
      let t = len2 > 0 ? ((c.x - a.x) * sx + (c.y - a.y) * sy) / len2 : 0;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
      const dx = a.x + sx * t - c.x, dy = a.y + sy * t - c.y;
      return dx * dx + dy * dy;
    };
    let best = -1, bestD = Infinity;
    const known = this.roadSegCar === c && this.roadSegPts === pts &&
      typeof this.roadSeg === 'number' && this.roadSeg >= 0 && this.roadSeg < n;
    if (known) {
      for (let k = -CAMERA_ROAD_SEARCH_BACK; k <= CAMERA_ROAD_SEARCH_AHEAD; k++) {
        const i = (((this.roadSeg + k) % n) + n) % n;
        const d = distTo(i);
        if (d < bestD) { bestD = d; best = i; }
      }
      // Lost it (car moved far, like a respawn): fall back to a full search.
      if (bestD > CAMERA_ROAD_LOST_DIST * CAMERA_ROAD_LOST_DIST) {
        for (let i = 0; i < n; i++) {
          const d = distTo(i);
          if (d < bestD) { bestD = d; best = i; }
        }
      }
    } else {
      // New car or new track: start from the car's own segment if it has one, else search all.
      const start = typeof c.segmentNum === 'number' && isFinite(c.segmentNum) && c.segmentNum >= 0 ?
        Math.floor(c.segmentNum) % n : -1;
      if (start >= 0) best = start;
      else {
        for (let i = 0; i < n; i++) {
          const d = distTo(i);
          if (d < bestD) { bestD = d; best = i; }
        }
      }
    }
    this.roadSeg = best;
    this.roadSegCar = c;
    this.roadSegPts = pts;
    return best;
  }

  // Weighted direction of the centerline ahead, walking forward and wrapping at the lap seam.
  roadAngle(c) {
    const pts = typeof centerPoints !== 'undefined' ? centerPoints : null;
    if (!pts || pts.length < 3) return this.movementAngle(c);
    const n = pts.length - 1;
    let seg = this.trackRoadSegment(c, pts);
    if (seg < 0) return this.movementAngle(c);

    const ratio = c.maxSpeed > 0 ? clamp(c.currentSpeed / c.maxSpeed, 0, 1) : 0;
    const look = CAMERA_LOOKAHEAD_LOW + (CAMERA_LOOKAHEAD_TOP - CAMERA_LOOKAHEAD_LOW) * (isFinite(ratio) ? ratio : 0);
    let a = pts[seg], b = pts[seg + 1];
    if (!a || !b) return this.movementAngle(c);
    let sx = b.x - a.x, sy = b.y - a.y;
    let len = Math.sqrt(sx * sx + sy * sy);
    let tx = len > 1e-9 ? sx / len : 0;
    let ty = len > 1e-9 ? sy / len : 0;
    let along = clamp((c.x - a.x) * tx + (c.y - a.y) * ty, 0, len);
    let sumX = 0, sumY = 0;

    for (let d = 0; d <= look; d += CAMERA_ROAD_SAMPLE_STEP) {
      if (d > 0) along += CAMERA_ROAD_SAMPLE_STEP;
      let skipped = 0;
      while ((len <= 1e-9 || along >= len) && skipped <= n) {
        if (len > 1e-9) along -= len;
        seg = seg + 1 === n ? 0 : seg + 1;
        a = pts[seg]; b = pts[seg + 1];
        if (!a || !b) return this.movementAngle(c);
        sx = b.x - a.x; sy = b.y - a.y;
        len = Math.sqrt(sx * sx + sy * sy);
        tx = len > 1e-9 ? sx / len : 0;
        ty = len > 1e-9 ? sy / len : 0;
        skipped++;
      }
      if (skipped > n) break;
      const weight = 1 - (1 - CAMERA_ROAD_FAR_WEIGHT) * d / (look + CAMERA_ROAD_SAMPLE_STEP);
      sumX += tx * weight;
      sumY += ty * weight;
    }
    if (sumX * sumX + sumY * sumY < 1e-8) return this.movementAngle(c);
    return Math.atan2(sumY, sumX);
  }

  followDirection(c) {
    const road = this.roadAngle(c);
    const max = CAMERA_VELOCITY_MAX_DEG * PI / 180;
    const blend = clamp(CAMERA_VELOCITY_SHARE * angleDiff(this.movementAngle(c), road), -max, max);
    return road + blend;
  }

  setRotFromCar( car ){
    this.rot = this.followDirection(car)-PI/2;
    this.targetRot = this.rot;
    this.smoothTarget = this.rot;
  }

  setCameraLock(on){
    this.cameraLock=on;
    localStorage.setItem('racierCameraLock', this.cameraLock.toString());
    if (this.cameraLock && this.followCar) {
       this.setRotFromCar(this.followCar);
    }else{
       this.rot=0;
       this.targetRot=0;
    }
  }
  
  updateZoomLevel(z){    
    let effz;
    
    if( z=='back' ){
      effz = this.zoomLevel;
    }else
    if( z=='title' ){
      this.speedPitchDeg = 0;
      effz = this.titleZoom;
      this.x=shapeCenterX;
      this.y=shapeCenterY;
    }
    else {
      this.zoomLevel = z!=undefined ? z : (this.zoomLevel + 1) % this.maxZoom;
      
      this.zoomLevel = clamp( this.zoomLevel, 0 ,this.maxZoom );
      
      localStorage.setItem('racierZoomLevel', this.zoomLevel);
      effz = this.zoomLevel;
    }
    
    const buffer = 10;
    const availableWidth = vgl.width - 2 * buffer;
    const availableHeight = vgl.height - 2 * buffer;
    
    zoomFactor = Math.min(
      availableWidth / trackBoundingBox.width,
      availableHeight / trackBoundingBox.height
    );  
    
    const target = 2.3;
    const t = effz / (this.maxZoom - 1);
    zoomFactor = zoomFactor + (target - zoomFactor) * t**2;
    
    this.setCameraLock(this.cameraLock);
  }

  // Move the camera as little as needed to keep the car inside the screen margins.
  keepCarInFrame(c) {
    const width = Math.max(1, vgl.width || 1);
    const height = Math.max(1, vgl.height || 1);
    const zoom = Math.max(0.01, (zoomFactor + (typeof zoomEffect !== 'undefined' ? zoomEffect : 0)) || 1);
    const preset = this.getPreset();
    const pitchDeg = (typeof gameState !== 'undefined' && gameState === 'stopped') ? 0 : this.getPitchDeg();
    const pitch = pitchDeg * PI / 180;
    const cP = Math.cos(pitch), sP = Math.sin(pitch);
    const D = (height * 0.5 * CAMERA_FOCAL) / zoom;
    let carOffset = (this.zoomLevel === 0 || pitchDeg === 0) ? 0 : preset.carOffset;
    if (preset.speedBased && carOffset > 0) carOffset *= pitchDeg / preset.pitchDeg;
    const shiftY = carOffset > 0 ? (carOffset * D) / (CAMERA_FOCAL * cP + carOffset * sP) : 0;

    const cT = Math.cos(-this.rot || 0), sT = Math.sin(-this.rot || 0);
    const dx = c.x - (this.x + this.offsetX);
    const dy = c.y - (this.y + this.offsetY);
    let u = cT * dx - sT * dy;
    let v = sT * dx + cT * dy;

    const limit = 1 - 2 * CAMERA_FRAME_MARGIN;
    // At steep pitch the upper frame edge reaches the horizon, so there is no far-side limit.
    const farDen = CAMERA_FOCAL * cP - limit * sP;
    const maxV = farDen > 1e-3 ? ( limit * (D + shiftY * sP) + CAMERA_FOCAL * shiftY * cP) / farDen : Infinity;
    const minV = (-limit * (D + shiftY * sP) + CAMERA_FOCAL * shiftY * cP) / (CAMERA_FOCAL * cP + limit * sP);
    const cv = clamp(v, minV, maxV);
    const depth = D + (cv + shiftY) * sP;
    const maxU = limit * depth * width / (CAMERA_FOCAL * height);
    const cu = clamp(u, -maxU, maxU);
    const moveU = u - cu, moveV = v - cv;
    if (moveU !== 0 || moveV !== 0) {
      this.x += cT * moveU + sT * moveV;
      this.y += -sT * moveU + cT * moveV;
    }
  }

  update(deltaTimeSeconds) {
    if (this.zoomLevel > 0 && cars.length > 0 && zoomCari < cars.length) {
      const fCar = allCars[playerCarIndex].isPlayerControlled ?
        allCars[playerCarIndex] : cars[zoomCari];

      if (fCar !== this.followCar) {
        this.followCar = fCar;
        this.x = fCar.x;
        this.y = fCar.y;
        this.offsetX = 0;
        this.offsetY = 0;
        if (this.cameraLock) this.setRotFromCar(fCar);
      }

      const dt = deltaTimeSeconds > 0 ? deltaTimeSeconds : 0;
      this.updateSpeedTilt(dt);
      if (dt > 0) {
        // Lead along the camera's smoothed heading when locked, so steering wiggles don't shake it.
        const direction = this.cameraLock ? this.rot + PI / 2 : this.movementAngle(fCar);

        // Exponential follow always closes the remaining distance.
        const followK = 1 - Math.exp(-CAMERA_FOLLOW_TIGHTNESS * dt);
        this.x += (fCar.x - this.x) * followK;
        this.y += (fCar.y - this.y) * followK;

        const lead = fCar.maxSpeed > 0 ?
          CAMERA_LEAD_PIXELS / zoomFactor * Math.max(0, fCar.currentSpeed) / fCar.maxSpeed : 0;
        const targetOffsetX = Math.cos(direction) * lead;
        const targetOffsetY = Math.sin(direction) * lead;
        const leadK = 1 - Math.exp(-dt / CAMERA_LEAD_TIME);
        this.offsetX += (targetOffsetX - this.offsetX) * leadK;
        this.offsetY += (targetOffsetY - this.offsetY) * leadK;

        if (this.cameraLock) {
          if (this.smoothTarget === undefined) this.smoothTarget = this.rot;
          const rawTarget = this.followDirection(fCar) - PI / 2;
          this.smoothTarget += angleDiff(rawTarget, this.smoothTarget) * (1 - Math.exp(-dt / CAMERA_TARGET_TIME));
          this.targetRot = this.smoothTarget;
          this.rot += (this.targetRot - this.rot) * (1 - Math.exp(-dt / CAMERA_TURN_TIME));
        }
      }
      if (!this.cameraLock) {
        this.rot = 0;
        this.targetRot = 0;
      }
      this.keepCarInFrame(fCar);
    } else {
      // When no car to follow, reset to center and no rotation
      this.followCar=null;
      this.rot = 0;
      this.targetRot = 0;
      this.x=shapeCenterX;
      this.y=shapeCenterY;
      this.offsetX = 0;
      this.offsetY = 0;
      this.updateSpeedTilt(deltaTimeSeconds);
    }
  }
}
