class PickupItem {
  constructor(x, y, roadAngle, type) {
    this.x = x;
    this.y = y;
    this.roadAngle = roadAngle;
    this.type = type;
    this.width = 36;
    this.height = 36;
    this.spawnTime = gameElapsedTime;
    this.lifetime = 60;
    this.opacity = 1.0;
    
    // Define properties based on type
    switch (type) {
      case 'health':
        this.color = '#00ff00'; // Green for health
        this.effect = (car) => car.adjustHealth(2);
        break;
      case 'ammo':
        this.color = '#ff8800'; // Orange for ammo
        this.effect = (car) => car.ammo = Math.min(car.maxAmmo, car.ammo + 10);
        break;
    }
    
    this.bodyColor = adjustRGBA( this.color, .3 );
  }

  update(deltaTimeSeconds) {
    if (gameState !== 'running') return true;
    
    this.lifetime -= deltaTimeSeconds;
    this.opacity = Math.max(0, this.lifetime / 2);
    
    return this.lifetime > 0;
  }
  
  checkCollision(target) {
    if (target.dead) return false;
    const targetCorners = getRectCornersFromCenter(target.x, target.y, target.width, target.height, target.angle);
    return circleRectIntersect(this.x, this.y, this.width / 2, targetCorners) !== null;
  }

  applyEffect(car) {
    this.effect(car);
    // Add a small visual effect on pickup
    fgEffects.push(new Explosion(
      this.x, this.y,
      Math.random() * PI2, 1.2,
      adjustRGBA( this.color, .5),
      this.color
    ));
  }

  draw(v) {
    v.save();
    v.translate(this.x, this.y);
    v.rotate(-gameElapsedTime * 1);

    const size = this.width * (0.9 + Math.sin(gameElapsedTime * 4) * 0.2);
    v.scale(size / this.width, size / this.height);

    v.fillCircle(0, 0, this.width / 2, this.bodyColor, { glow: { color: this.color, radius: 4 } });
    v.strokeCircle(0, 0, this.width / 2, this.color, 3);

    const iconSize = this.width * 0.5;
    switch (this.type) {
      case 'health':
        v.line(-iconSize / 2, 0, iconSize / 2, 0, this.color, 5);
        v.line(0, -iconSize / 2, 0, iconSize / 2, this.color, 5);
        break;

      case 'ammo': {
        const rectWidth = iconSize * 0.8;
        const rectHeight = iconSize * 0.4;
        const radius = rectHeight / 2;
        const bulletPts = v.path()
          .moveTo(-rectWidth / 2, -rectHeight / 2)
          .lineTo(rectWidth / 2 - radius, -rectHeight / 2)
          .arcTo(rectWidth / 2, -rectHeight / 2, rectWidth / 2, 0, radius, 6)
          .arcTo(rectWidth / 2, rectHeight / 2, rectWidth / 2 - radius, rectHeight / 2, radius, 6)
          .lineTo(-rectWidth / 2, rectHeight / 2)
          .closePath().points;
        v.fillPolygon(bulletPts, '#333333');
        v.strokePolyline(bulletPts, this.color, 3, { closed: true, join: 'bevel' });
        break;
      }
    }

    v.restore();

    const arrowDistance = 70;
    const arrowX = this.x - Math.cos(this.roadAngle) * arrowDistance;
    const arrowY = this.y - Math.sin(this.roadAngle) * arrowDistance;
    const arrowSize = 12;

    v.save();
    v.translate(arrowX, arrowY);
    v.rotate(this.roadAngle);

    const arrowPts = [
      { x: 0, y: 0 },
      { x: -arrowSize, y: arrowSize / 2 },
      { x: -arrowSize, y: -arrowSize / 2 }
    ];
    // Faded hint arrow
    v.fillConvexPolygon(arrowPts, this.bodyColor + '1a');
    v.strokePolyline(arrowPts, this.color + '2e', 2, {
      closed: true,
      join: 'bevel',
      glow: { color: this.color + '33', radius: 3 }
    });
    v.restore();
  }
}

class RaceState {
  constructor() {
    this.state = 'over'; // 'over', 'init', 'countdown', 'running'
    this.countdownStartTime = 0;
    this.countdownPhase = 0; // 0 blank, 1-3 red circles, 4 green
    this.greenFadeStart = 0;
    this.waitDuration = 0;
  }

  reset() {
    rememberRaceView();
    this.state = 'init';
    this.countdownStartTime = 0;
    this.countdownPhase = 0;
    this.greenFadeStart = 0;
    this.baseWaitDuration = 1;
    this.waitDuration = this.baseWaitDuration;
    
    gameState = 'running';

    bakeTrackMesh();
    
    sound = sound || new rSound();
  
    initCars();
    calculateCarPositions(placeArray, allCars);
    // Keep player control and camera follow from the last race
    restoreRaceView();
    camera.updateZoomLevel( getLocalStorage('racierZoomLevel', 3, parseInt)  );
  }
  
  over() {
    rememberRaceView();
    gameState = 'stopped';
    if (sound) sound.stopAll();
    raceState.state = 'over';
    cars=[];
    camera.updateZoomLevel('title');
  }

  update(deltaTimeSeconds, gameElapsedTime) {
    if (this.state === 'init') {
      this.state = 'countdown';
      this.countdownStartTime = gameElapsedTime;
      this.countdownPhase = 0;
      camera.updateZoomLevel('back');
      return;
    }

    if (this.state === 'countdown') {
      const countdownElapsed = gameElapsedTime - this.countdownStartTime;
      
      if ( this.countdownPhase<4 && countdownElapsed >= this.waitDuration) {
          this.countdownPhase++;      
          this.countdownStartTime = gameElapsedTime;
          
          if (sound) sound.startNote('countdown beep',{
            type: "square",
            frequency: this.countdownPhase === 4 ? 880 : 600,
            length: this.countdownPhase === 4 ? .8 : .6,
            volume: this.countdownPhase === 4 ? .8 : .6,
            targetVolume: 0,
            glideTime: this.countdownPhase === 4 ? .7 : .5,
          });
          
          if (this.countdownPhase === 3) {
            this.waitDuration = this.baseWaitDuration * (1 + Math.random() * 0.5);
          }
          
          if (this.countdownPhase === 4) {
            this.greenFadeStart = gameElapsedTime;
            this.state = 'running';
            for (let i = 0; i < cars.length; i++) cars[i].startExhaustFlames();
          }
      }
    }
    if (this.countdownPhase === 4) { // fade
      if (gameElapsedTime - this.greenFadeStart >= 0.6) {
        this.countdownPhase = 0;
      }
    }
  }

  draw(v) {
    if (!(this.state == 'countdown' || this.countdownPhase != 0)) return;

    v.save();
    const circleRadius = 100;
    const spacing = circleRadius * 2.2;
    const centerX = v.width / 2;
    const centerY = 150;

    for (let i = 0; i < 3; i++) {
      const x = centerX + (i - 1) * spacing;
      let fillCol, strokeCol;

      if (this.countdownPhase === 4) {
        const fadeProgress = (gameElapsedTime - this.greenFadeStart) / 0.5;
        const opacity = Math.max(0, 1 - fadeProgress) * 0.8;
        fillCol = `rgba(0, 255, 0, ${opacity * 0.8})`;
        strokeCol = `rgba(255, 255, 255, ${opacity})`;
      } else if (i <= this.countdownPhase - 1) {
        fillCol = '#ff000099';
        strokeCol = '#ffffffaa';
      } else {
        fillCol = '#66000033';
        strokeCol = '#ffffff88';
      }

      v.fillCircle(x, centerY, circleRadius, fillCol, { segments: 48 });
      v.strokeCircle(x, centerY, circleRadius, strokeCol, 8, { segments: 48 });
    }
    v.restore();
  }

  isRunning() {
    return this.state === 'running';
  }
}

