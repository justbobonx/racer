// Perspective camera constants (ground plane stays flat at z = 0)
const CAMERA_FOV_DEG = 45;
const CAMERA_TILT_CAR_Y_OFFSET = 0.28; // NDC offset below screen center when tilted
const CAMERA_MAX_VIEW_DIST = 8000;     // cap for ground-wedge culling at steep pitch
const CAMERA_HAZE_STRENGTH = 0.0;      // 0 = off; try 0.25-0.4 for subtle horizon fade
const CAMERA_HAZE_START_MULT = 1.6;    // haze begins at cameraDist * mult
const CAMERA_HAZE_END_MULT = 6.0;      // haze reaches max at cameraDist * mult
const CAMERA_HAZE_COLOR = '#4a6b58';
const CAMERA_SKY_COLOR = '#115500';    // clear color when haze is off (matches grass)

const CAMERA_PRESETS = [
  { name: 'Top-Down', pitchDeg: 0,  carOffset: 0.0 },
  { name: 'Slight',   pitchDeg: 25, carOffset: CAMERA_TILT_CAR_Y_OFFSET * 0.75 },
  { name: 'Medium',   pitchDeg: 40, carOffset: CAMERA_TILT_CAR_Y_OFFSET },
  { name: 'Strong',   pitchDeg: 55, carOffset: CAMERA_TILT_CAR_Y_OFFSET * 1.15 },
  // Appended to preserve previously saved preset indexes.
  { name: 'Speed',    pitchDeg: 60, carOffset: CAMERA_TILT_CAR_Y_OFFSET * 1.15, speedBased: true }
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
    this.cameraLock = getLocalStorage('racierCameraLock', true, v => v === 'true');
    this.speedPitchDeg = 0;
    this.presetIndex = getLocalStorage('racierCameraPreset', CAMERA_DEFAULT_PRESET, v => {
      const n = parseInt(v, 10);
      return (isFinite(n) && n >= 0 && n < CAMERA_PRESETS.length) ? n : CAMERA_DEFAULT_PRESET;
    });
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
    this.rot = 0;
    this.setCameraLock(this.cameraLock);
  }
  
  setRotFromCar( car ){
    this.rot = car.angle-PI/2;
    this.targetRot = this.rot;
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

  update(deltaTimeSeconds) {
    if (this.zoomLevel > 0 && cars.length > 0 && zoomCari < cars.length) {
      	
      let fCar = allCars[playerCarIndex].isPlayerControlled ? 
        allCars[playerCarIndex] : cars[zoomCari];
        
      if( fCar!==this.followCar ){
        this.followCar=fCar;
        this.x = this.followCar.x;
        this.y = this.followCar.y;
        this.offsetX = 0;
        this.offsetY = 0;
        if (this.cameraLock) this.setRotFromCar(this.followCar);
      }
      
      // move to car
      const dx = this.followCar.x - this.x;
      const dy = this.followCar.y - this.y; 
      const moveDistance = Math.min(this.followCar.currentSpeed * deltaTimeSeconds, Math.hypot(dx, dy));
      const angleToTarget = Math.atan2(dy, dx);
      this.x += Math.cos(angleToTarget) * moveDistance;
      this.y += Math.sin(angleToTarget) * moveDistance;      

      // update offset
      const offsetDistance = -200/zoomFactor * this.followCar.currentSpeed / this.followCar.maxSpeed;
      const targetOffsetX = - Math.cos(this.followCar.angle) * offsetDistance;
      const targetOffsetY = - Math.sin(this.followCar.angle) * offsetDistance;

      // Smoothly interpolate offset
      const offsetStep = 2*zoomFactor * deltaTimeSeconds;
      this.offsetX += (targetOffsetX - this.offsetX) * offsetStep;
      this.offsetY += (targetOffsetY - this.offsetY) * offsetStep;

      // Update rotation if locked to car (unwrapped targetRot prevents 180-degree lag flips)
      if (this.cameraLock) {
        if (this.targetRot === undefined) this.targetRot = this.rot;
        this.targetRot += angleDiff(this.followCar.angle-PI/2, this.targetRot);
        this.rot += (this.targetRot - this.rot) * 0.03;
      }
    } else {
      // When no car to follow, reset to center and no rotation
      this.followCar=null;
      this.rot = 0;
      this.targetRot = 0;
      this.x=shapeCenterX;
      this.y=shapeCenterY;
      this.offsetX = 0;
      this.offsetY = 0;
    }
    this.updateSpeedTilt(deltaTimeSeconds);
  }
}
