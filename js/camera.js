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
    
    this.titleZoom=0;
    this.raceZoom = getLocalStorage('racierZoomLevel', 3, parseInt);
    this.updateZoomLevel('title');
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
  }
}

