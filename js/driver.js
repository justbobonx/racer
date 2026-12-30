// Heuristic tuning for the racer AI
const AI_DRIVE = {
  BASE_LOOKAHEAD: 18,
  LOOKAHEAD_SPEED: 0.4,
  NEAR_DISTANCE: 0.2,
  MID_DISTANCE: 1,
  FAR_DISTANCE: 2.2,          // far enough ahead to see a wall around the turn-in point
  NEAR_WIDTH: 3.5,            // multiples of car height
  MID_WIDTH: 2.5,
  FAR_WIDTH: 0.8,
  CRUISE_EASE: 0.3,           // how much cruising gas drops for a turn

  // Steering gains: the car's turn rate now scales with steering, so ask for more
  STEER_GAIN_CRUISE: 2,       // cruising and grip turns
  STEER_GAIN_AVOID: 4,        // wall avoidance and danger swerves
  STEER_GAIN_CAR: 2.5,        // passing, following and side-swipes
  STEER_GAIN_PARALLEL: 10,    // pulling away from a wall alongside (PARALLEL_STEER is small)
  STEER_RESPONSE: 2,          // how much faster steering smoothing follows the target

  SLIDE_GRIP: 0.95,           // below this the car counts as sliding
  DRIFT_SPEED: 0.78,          // fraction of maxSpeed needed to start a drift
  TURN_IN_TTC: 0.80,          // seconds to the far wall when a hard turn starts
  LET_GO_TTC: 0.48,           // seconds to contact when a working drift lets off the gas
  DRIFT_STEER: 0.85,          // hard steering; 1 is full lock
  BRAKE_DRIFT: 0.80,          // hard brake while steering (must be above 0.5)
  GRIP_BRAKE: 0.35,           // normal slowing, below the brake-drift threshold
  GRIP_SLOW_SPEED: 0.55,      // stop braking and coast once down to this speed
  PROBE_ANGLE: 0.45,          // radians left and right to look for open road
  SIDE_TIE: 15,               // distance difference treated as both sides being equal
  DEAD_AHEAD: 0.06,           // radians
  WRONG_ANGLE: 0.35,          // radians the course can differ before a drift is the wrong way
  BODY_CHECK: 0.50,           // length of the nose check, multiple of lookahead
  ALIGN_TOLERANCE: 0.10,      // nose counts as lined up with the target
  MIN_SLIP: 0.15,             // nose must be this far out before hooking up on alignment
  MAX_SLIP: 1.20,             // too much slide: let off the gas
  HOOKED_TOLERANCE: 0.08,     // nose and heading match closely enough to resume cruising
  TTC_TOLERANCE: 0.05,        // seconds; allowance for noisy time-to-contact changes
  ESCALATE_BRAKE_TTC: 0.60,   // failed drift closer than this brake-drifts unless the nose is clear
  GIVE_UP_TTC: 0.25,          // failed drift closer than this gives up and slows normally

  // Drift side probes reach out to the wall that prompted the drift
  DRIFT_PROBE_REACH: 1.3,     // probe length as a multiple of the distance to that wall
  DRIFT_PROBE_MIN: 1,         // shortest drift probe, multiple of lookahead
  DRIFT_PROBE_MAX: 2.2,       // longest drift probe, multiple of lookahead

  // Near/mid avoidance while sliding, planned or not
  SLIDE_STEER: 0.8,           // steering toward the open side while regaining grip
  SLIDE_BRAKE: 0.45,          // most brake while regaining grip (below the brake-drift threshold)
  WALL_APPROACH_MIN: 0.05,    // approach into a wall, fraction of maxSpeed, below this counts as parallel
  PARALLEL_STEER: 0.10,       // radians to steer away from a wall the car is running alongside
  PARALLEL_ANGLE: 0.35,       // radians (~20 deg): travel must be this close to the wall's direction to count as parallel

  // Shared side probes (also use PROBE_ANGLE, SIDE_TIE and DEAD_AHEAD above)
  PROBE_WIDE: 1.75,           // second probe on each side, multiple of PROBE_ANGLE
  SIDE_TIE_FRAC: 0.25,        // tie limit never exceeds this fraction of probe length (matters when slow)
  PROBE_CAR_RADIUS: 9,        // a probe counts as blocked when it passes this close to another car's center
  CAR_OFFSET: 5,              // a threat car this far off our centerline is treated as being on that side
  CAR_AWAY_ROOM: 20,          // wall clearance needed to go away from an offset threat car

  // Car-to-car avoidance
  CAR_NEAR_TTC: 0.75,         // seconds to contact that trigger near avoidance
  CAR_MID_TTC: 2.0,           // seconds to contact that trigger mid avoidance
  CAR_MIN_CLOSING: 4,         // ignore closing speeds below this, so matched cars don't jitter
  CAR_SAME_DIR: 0.52,         // radians (~30 deg): travel directions count as the same
  CAR_HEAD_ON: 2.36,          // radians (~135 deg): travel directions count as head-on
  CAR_STOPPED: 40,            // another car slower than this counts as stopped
  CAR_STOPPED_CLOSING: 60,    // ...but only matters as danger when closing at least this fast
  CAR_LANE: 2.4,              // multiples of car height; sideways offset that still blocks our path
  PASS_STEER: 0.35,           // radians of steer to pull out and pass
  PASS_GAS: 0.6,              // gas while passing with room to spare
  PASS_ROOM: 0.5,             // chosen side needs this fraction of probe length open, else follow
  PASS_WALL_TTC: 1.6,         // seconds to a wall ahead inside which a mid-range pass is skipped
  FOLLOW_GAS: 0.3,            // most gas while following
  FOLLOW_BRAKE: 0.45,         // light brake while closing in (below the brake-drift threshold)
  FOLLOW_BRAKE_TTC: 1,        // start that light brake inside this time to contact
  FOLLOW_HARD_GAP: 10,        // gap shorter than this allows a hard brake
  FOLLOW_HARD_BRAKE: 0.7,
  SIDE_STEER: 0.45,            // radians of steer for a side-swipe or crossing car
  SIDE_GAS: 0.5,              // gas kept during a side-swipe
  DANGER_MIN_SWERVE: 0.35     // fraction of a 90 degree swerve used at the lowest urgency
};

// Wall threat measured against the wall itself instead of the box hit point.
// A car driving alongside a wall is closing on a hit point ahead of it, but is
// barely moving into the wall, so this keeps parallel walls from looking like
// head-on ones.
//   closingSpeed: speed straight into the wall (negative = moving away)
//   distance:     perpendicular distance from the car to the wall line
//   timeToC:      distance / closingSpeed, Infinity when not closing
function getWallApproach(car, wall) {
  const wallAngle = wall.wallPoint.angleToNext;
  // Wall normal, flipped so it points from the wall toward the car
  let nx = -Math.sin(wallAngle);
  let ny = Math.cos(wallAngle);
  const dx = car.x - wall.hitX;
  const dy = car.y - wall.hitY;
  let side = dx * nx + dy * ny;
  if (side < 0) {
    nx = -nx;
    ny = -ny;
    side = -side;
  }
  const distance = side;
  // Speed along the car's actual travel, into the wall (opposite the normal)
  const closingSpeed = -car.currentSpeed *
    (Math.cos(car.velocityAngle) * nx + Math.sin(car.velocityAngle) * ny);
  const timeToC = closingSpeed > 0 ? distance / closingSpeed : Infinity;
  // Direction straight away from the wall, used for the small parallel steer
  const awayAngle = Math.atan2(ny, nx);
  // How far the car's travel is from running along the wall (0 = alongside, PI/2 = square on)
  const alongDiff = Math.abs(angleDiff(car.velocityAngle, wallAngle));
  const alongAngle = Math.min(alongDiff, PI - alongDiff);
  return { closingSpeed, distance, timeToC, awayAngle, alongAngle };
}

// True when the car is really running alongside the wall: travelling along
// its direction and barely closing on it. A car already moving away from the
// wall is not pointed into it, so it gets the same easy handling.
function isParallelToWall(car, approach) {
  if (approach.closingSpeed < 0) return true;
  return approach.closingSpeed < car.maxSpeed * AI_DRIVE.WALL_APPROACH_MIN &&
    approach.alongAngle <= AI_DRIVE.PARALLEL_ANGLE;
}

// Half the size of a car measured along direction (ux, uy): center to body edge
function getCarHalfExtent(car, ux, uy) {
  const c = Math.cos(car.angle);
  const s = Math.sin(car.angle);
  const along = Math.abs(ux * c + uy * s);
  const across = Math.abs(-ux * s + uy * c);
  return Math.min(
    (car.width / 2) / Math.max(along, 0.0001),
    (car.height / 2) / Math.max(across, 0.0001)
  );
}

// Car threat measured across the real gap between the bodies, using each
// car's actual travel direction.
//   gap:          center distance minus both half sizes along that line
//   closingSpeed: speed the gap is shrinking at
//   timeToC:      gap / closingSpeed, Infinity when not closing
//   kind:         'Ahead' (same direction, slower car in our path), 'Side' or 'Danger'
function getCarThreat(car, other) {
  const dx = other.x - car.x;
  const dy = other.y - car.y;
  const distance = Math.hypot(dx, dy);
  const ux = distance > 0.0001 ? dx / distance : Math.cos(car.angle);
  const uy = distance > 0.0001 ? dy / distance : Math.sin(car.angle);
  const gap = Math.max(0, distance - getCarHalfExtent(car, ux, uy) - getCarHalfExtent(other, ux, uy));

  const cx = Math.cos(car.velocityAngle);
  const cy = Math.sin(car.velocityAngle);
  const rvx = cx * car.currentSpeed - Math.cos(other.velocityAngle) * other.currentSpeed;
  const rvy = cy * car.currentSpeed - Math.sin(other.velocityAngle) * other.currentSpeed;
  const closingSpeed = rvx * ux + rvy * uy;
  const timeToC = closingSpeed > 0 ? gap / closingSpeed : Infinity;

  // Where the other car sits relative to our travel
  const ahead = dx * cx + dy * cy;
  const lateral = -dx * cy + dy * cx;
  const inLane = ahead > car.width / 2 && Math.abs(lateral) < car.height * AI_DRIVE.CAR_LANE;
  const headingDiff = Math.abs(angleDiff(other.velocityAngle, car.velocityAngle));

  let kind = 'Side';
  if (other.currentSpeed < AI_DRIVE.CAR_STOPPED) {
    // Dead cars are removed and can't be hit, so stopped cars cover the wreck case
    if (inLane) {
      kind = closingSpeed >= AI_DRIVE.CAR_STOPPED_CLOSING ? 'Danger' : 'Ahead';
    }
  } else if (headingDiff >= AI_DRIVE.CAR_HEAD_ON) {
    kind = 'Danger';
  } else if (headingDiff <= AI_DRIVE.CAR_SAME_DIR && inLane) {
    kind = 'Ahead';
  }
  return { car: other, gap, closingSpeed, timeToC, ahead, lateral, kind };
}

class Driver {
  constructor(car) {
    this.car = car;
    car.driver = this;
    this.baseLookahead = AI_DRIVE.BASE_LOOKAHEAD;
    this.lookaheadDistance = this.baseLookahead;
    this.lastDriftTTC = Infinity;
    this.sideRoom = null;       // this frame's cached side probes
    this.lastSide = 0;          // side chosen while the current threat lasts
    this.targetAngle = this.car.angle;
    this.state = 'Cruising';
    this.substate = 'Normal';
    this.minSpeedForTurn = 50;
    this.nearHits = { wall: null, cars: [], objects: null };
    this.midHits = { wall: null, cars: [], objects: null };
    this.farHits = { wall: null, cars: [], objects: null };
    this.targetPoint =  { x: 0, y: 0 };
    this.NEAR_DISTANCE_MODIFIER = AI_DRIVE.NEAR_DISTANCE;
    this.MID_DISTANCE_MODIFIER = AI_DRIVE.MID_DISTANCE;
    this.FAR_DISTANCE_MODIFIER = AI_DRIVE.FAR_DISTANCE;
    this.NEAR_WIDTH_MODIFIER = AI_DRIVE.NEAR_WIDTH;
    this.MID_WIDTH_MODIFIER = AI_DRIVE.MID_WIDTH;
    this.FAR_WIDTH_MODIFIER = AI_DRIVE.FAR_WIDTH;

    // Control values
    this.currentSteering = 0;
    this.targetSteering = 0;
    this.currentGas = 0;
    this.targetGas = 0;
    this.currentBrake = 0;
    this.targetBrake = 0;        

    // Single base transition rate with modifiers
    this.transitionRate = 8+Math.random()*1; // Base rate (units per second)
    this.nearRateModifier = 1.2;  // Fast for near-range (e.g., 2x base = 4)
    this.midRateModifier = .8;   // Medium for mid-range (e.g., 1x base = 2)
    this.farRateModifier = 0.5; // Slow for far-range and cruising (e.g., 0.5x base = 1)

    const initial = String.fromCharCode(65 + Math.floor(Math.random() * 26));
    const firstPart = lastNameFirstParts[Math.floor(Math.random() * lastNameFirstParts.length)];
    const lastPart = lastNameLastParts[Math.floor(Math.random() * lastNameLastParts.length)];
    this.name = `${initial}. ${firstPart}${lastPart}`;
  }

  // Called when control passes between the player and the AI: pick up from
  // the car's current controls and forget any half-finished maneuver
  syncControls() {
    this.currentSteering = this.targetSteering = this.car.steeringAngle / this.car.steerRange;
    this.currentGas = this.targetGas = this.car.gas;
    this.currentBrake = this.targetBrake = this.car.brake;
    this.lastSide = 0;
    this.lastDriftTTC = Infinity;
    this.sideRoom = null;
  }

  getLookaheadCorners(distance, width, angle = this.car.angle) {
    const startX = this.car.x - Math.cos(angle) * (this.car.width / 2);
    const startY = this.car.y - Math.sin(angle) * (this.car.width / 2);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const halfW = width / 2;
    const clampedDistance = Math.max(distance, this.car.width + 2);
    return [
      { x: startX - halfW * sinA, y: startY + halfW * cosA }, // Bottom-left
      { x: startX + clampedDistance * cosA - halfW * sinA, y: startY + clampedDistance * sinA + halfW * cosA }, // Top-left
      { x: startX + clampedDistance * cosA + halfW * sinA, y: startY + clampedDistance * sinA - halfW * cosA }, // Top-right
      { x: startX + halfW * sinA, y: startY - halfW * cosA } // Bottom-right
    ];
  }
 
  checkLookaheadWallCollision(distance, width, angle = this.car.angle) {
    let closestHit = null;
    let minDistance = Infinity;

    const corners = this.getLookaheadCorners(distance, width, angle);

    for (let i = 0; i < outerPoints.length - 1; i++) {
      const hit = lineRectIntersect(
        outerPoints[i].x, outerPoints[i].y,
        outerPoints[i + 1].x, outerPoints[i + 1].y,
        corners
      );
      if (hit) {
        const distanceToHit = Math.hypot(hit.x - this.car.x, hit.y - this.car.y);
        if (distanceToHit < minDistance) {
          minDistance = distanceToHit;
          closestHit = {
            angle: Math.atan2(hit.y - this.car.y, hit.x - this.car.x),
            hitX: hit.x,
            hitY: hit.y,
            pointList: outerPoints,
            segmentIdx: i,
            wallPoint: outerPoints[i]
          };
        }
      }
    }

    for (let i = 0; i < innerPoints.length - 1; i++) {
      const hit = lineRectIntersect(
        innerPoints[i].x, innerPoints[i].y,
        innerPoints[i + 1].x, innerPoints[i + 1].y,
        corners
      );
      if (hit) {
        const distanceToHit = Math.hypot(hit.x - this.car.x, hit.y - this.car.y);
        if (distanceToHit < minDistance) {
          minDistance = distanceToHit;
          closestHit = {
            angle: Math.atan2(hit.y - this.car.y, hit.x - this.car.x),
            hitX: hit.x,
            hitY: hit.y,
            pointList: innerPoints,
            segmentIdx: i,
            wallPoint: innerPoints[i]
          };
        }
      }
    }

    return closestHit;
  }

  // Direction the near and mid boxes look: along the actual slide when grip is lost
  getLookAngle() {
    return this.car.grip < AI_DRIVE.SLIDE_GRIP ? this.car.velocityAngle : this.car.angle;
  }

  checkLookaheadCarCollisions(distance, width, angle = this.car.angle) {
    const carHits = [];
    const corners = this.getLookaheadCorners(distance, width, angle);
    for (let other of cars) {
      if (other === this.car || other.dead) continue;
      const otherCorners = getRectCornersFromCenter(other.x, other.y, other.width, other.height, other.angle);
      const hit = rectRectIntersect(corners, otherCorners);
      if (hit) {
        carHits.push({ car: other, hitX: hit.x, hitY: hit.y });
      }
    }
    return carHits;
  }

  findTargetPoint() {
    // Start one segment ahead
    const startIdx = (this.car.segmentNum + 1) % (centerPoints.length - 1);
    let lastVisiblePoint = centerPoints[startIdx];
    const totalPoints = centerPoints.length - 1; // Exclude the duplicate end point
    
    for (let offset = 1; offset < totalPoints; offset++) {
      const i = (startIdx + offset) % totalPoints;
      const nextPoint = centerPoints[i];
      
      //check los with the near-box width so the target stays off the inside wall
      const wallHit  = this.checkLookaheadWallCollision(
          Math.hypot(nextPoint.x - this.car.x, nextPoint.y - this.car.y),
          this.car.height * this.NEAR_WIDTH_MODIFIER,
          Math.atan2(nextPoint.y - this.car.y, nextPoint.x - this.car.x)
       );
      
      if ( !wallHit  ) {
        lastVisiblePoint = nextPoint;
      } else {
        break; //stop when we hit something
      }
    }
    
    return lastVisiblePoint;
  }
  
  // Direction of the road from the target point to the next waypoint
  getNextWaypointAngle() {
    const total = centerPoints.length - 1;
    const index = centerPoints.indexOf(this.targetPoint);
    if (index < 0 || total < 2) return null;
    const from = centerPoints[index % total];
    const next = centerPoints[(index + 1) % total];
    if (from.x === next.x && from.y === next.y) return null;
    return Math.atan2(next.y - from.y, next.x - from.x);
  }

  // How far a probe ray gets before it meets a wall. A thin ray from the car's
  // center is used so a wall right beside the car doesn't block the open side.
  getOpenDistance(angle, distance, nearbyWalls) {
    const car = this.car;
    const ex = car.x + Math.cos(angle) * distance;
    const ey = car.y + Math.sin(angle) * distance;
    let open = distance;
    for (let i = 0; i < nearbyWalls.length; i += 2) {
      const a = nearbyWalls[i];
      const b = nearbyWalls[i + 1];
      const hit = lineLineIntersect(car.x, car.y, ex, ey, a.x, a.y, b.x, b.y);
      if (hit) open = Math.min(open, Math.hypot(hit.x - car.x, hit.y - car.y));
    }
    return open;
  }

  // Shortens a probe's open distance where another car is in the way
  getCarOpenDistance(angle, open, nearbyCars) {
    const car = this.car;
    const cx = Math.cos(angle);
    const cy = Math.sin(angle);
    const r = AI_DRIVE.PROBE_CAR_RADIUS;
    for (const other of nearbyCars) {
      const dx = other.x - car.x;
      const dy = other.y - car.y;
      const along = dx * cx + dy * cy;
      if (along <= 0) continue;
      const across = -dx * cy + dy * cx;
      if (Math.abs(across) >= r) continue;
      const reach = Math.max(0, along - Math.sqrt(r * r - across * across));
      if (reach < open) open = reach;
    }
    return open;
  }

  // Shared "which side has more room" check for every avoidance and drift decision.
  // Computed on first use in a frame and reused for the rest of that frame, so
  // cars with nothing to avoid never pay for it.
  // 'wall' or 'threat' is whatever prompted the check. 'probeLength' is only
  // passed by the drift side choice; drift checks run after near and mid have
  // passed, so one length serves the whole frame.
  // Returns { dir, room, negative, positive, clear, distance } with dir -1 or +1.
  getSideRoom(wall, threat, probeLength) {
    if (this.sideRoom) return this.sideRoom;
    const car = this.car;
    const base = this.getLookAngle();
    const distance = probeLength || this.lookaheadDistance * this.MID_DISTANCE_MODIFIER;

    // Gather what is in reach once, instead of scanning everything per probe
    const reach = distance + AI_DRIVE.PROBE_CAR_RADIUS;
    const minX = car.x - reach, maxX = car.x + reach;
    const minY = car.y - reach, maxY = car.y + reach;
    const walls = [];
    for (const list of [outerPoints, innerPoints]) {
      for (let i = 0; i < list.length - 1; i++) {
        const a = list[i];
        const b = list[i + 1];
        if ((a.x < minX && b.x < minX) || (a.x > maxX && b.x > maxX) ||
            (a.y < minY && b.y < minY) || (a.y > maxY && b.y > maxY)) continue;
        walls.push(a, b);
      }
    }
    const others = [];
    for (const other of cars) {
      if (other === car || other.dead) continue;
      if (other.x < minX || other.x > maxX || other.y < minY || other.y > maxY) continue;
      others.push(other);
    }

    const a1 = AI_DRIVE.PROBE_ANGLE;
    const a2 = AI_DRIVE.PROBE_ANGLE * AI_DRIVE.PROBE_WIDE;
    const n1 = this.getOpenDistance(base - a1, distance, walls);
    const n2 = this.getOpenDistance(base - a2, distance, walls);
    const p1 = this.getOpenDistance(base + a1, distance, walls);
    const p2 = this.getOpenDistance(base + a2, distance, walls);
    const wallNeg = (n1 + n2) / 2;
    const wallPos = (p1 + p2) / 2;
    let negative = wallNeg;
    let positive = wallPos;
    let roomNeg = negative;
    let roomPos = positive;

    const tie = Math.min(AI_DRIVE.SIDE_TIE, distance * AI_DRIVE.SIDE_TIE_FRAC);
    if (others.length > 0) {
      roomNeg = (this.getCarOpenDistance(base - a1, n1, others) + this.getCarOpenDistance(base - a2, n2, others)) / 2;
      roomPos = (this.getCarOpenDistance(base + a1, p1, others) + this.getCarOpenDistance(base + a2, p2, others)) / 2;
      // Walls come first: other cars only sway the choice when the walls
      // leave both sides about equally open, so a car alongside can't push
      // this one into a wall.
      if (Math.abs(positive - negative) <= tie) {
        negative = roomNeg;
        positive = roomPos;
      }
    }
    const clear = Math.abs(positive - negative) > tie;
    let dir;
    // A threat car sitting off to one side occupies that side, even when it is
    // too far alongside for the probes to cross it. Go the other way unless a
    // wall is close there.
    let awayDir = 0;
    if (threat && Math.abs(threat.lateral) > AI_DRIVE.CAR_OFFSET) {
      awayDir = threat.lateral > 0 ? -1 : 1;
      if ((awayDir > 0 ? wallPos : wallNeg) < AI_DRIVE.CAR_AWAY_ROOM) awayDir = 0;
    }
    if (awayDir) {
      dir = awayDir;
    } else if (clear) {
      dir = positive > negative ? 1 : -1;
    } else if (this.lastSide) {
      // Sides are about even: stick with the side already chosen for this threat
      dir = this.lastSide;
    } else {
      // First look at an even choice: lean toward the next waypoint
      const nextAngle = this.getNextWaypointAngle();
      const toNext = nextAngle === null ? 0 : angleDiff(nextAngle, base);
      const course = Math.atan2(this.targetPoint.y - car.y, this.targetPoint.x - car.x);
      const courseDir = angleDiff(course, car.angle);
      if (Math.abs(toNext) > AI_DRIVE.DEAD_AHEAD) {
        dir = Math.sign(toNext);
      } else if (Math.abs(courseDir) > AI_DRIVE.DEAD_AHEAD) {
        dir = Math.sign(courseDir);
      } else if (wall) {
        const toWall = angleDiff(wall.wallPoint.angleToNext, car.angle);
        dir = (Math.abs(toWall) < PI / 2 ? Math.sign(toWall) : -Math.sign(toWall)) || 1;
      } else {
        dir = Math.sign(angleDiff(car.bodyAngle, car.angle)) || 1;
      }
    }
    this.lastSide = dir;
    this.sideRoom = {
      dir, negative, positive, clear, distance,
      room: dir > 0 ? roomPos : roomNeg
    };
    return this.sideRoom;
  }

  // Time to contact for drift checks only.
  getDriftTTC(wall) {
    if (!wall) return Infinity;
    const car = this.car;
    if (car.grip >= AI_DRIVE.SLIDE_GRIP) {
      return getWallApproach(car, wall).timeToC;
    }
    const dx = wall.hitX - car.x;
    const dy = wall.hitY - car.y;
    const distance = Math.hypot(dx, dy);
    const closing = car.currentSpeed *
      (Math.cos(car.velocityAngle) * dx + Math.sin(car.velocityAngle) * dy) /
      Math.max(distance, 0.0001);
    return closing > 0 ? distance / closing : Infinity;
  }

  // Drift turn-in side from the shared probes, plus whether that side is usable
  getDriftSide(wall) {
    const car = this.car;
    const base = this.getLookAngle();
    // Reach a little past the wall so the probes can tell which side opens up
    const probeLength = clamp(
      Math.hypot(wall.hitX - car.x, wall.hitY - car.y) * AI_DRIVE.DRIFT_PROBE_REACH,
      this.lookaheadDistance * AI_DRIVE.DRIFT_PROBE_MIN,
      this.lookaheadDistance * AI_DRIVE.DRIFT_PROBE_MAX
    );
    const dir = this.getSideRoom(wall, null, probeLength).dir;

    const course = Math.atan2(this.targetPoint.y - car.y, this.targetPoint.x - car.x);
    const toCourse = angleDiff(course, base);
    const nextAngle = this.getNextWaypointAngle();
    const toNext = nextAngle === null ? 0 : angleDiff(nextAngle, base);
    const courseDir = angleDiff(course, car.angle);

    const courseOpposes = toCourse * dir < -AI_DRIVE.WRONG_ANGLE ||
                          courseDir * dir < -AI_DRIVE.WRONG_ANGLE;
    const nextOpposes = toNext * dir < -AI_DRIVE.WRONG_ANGLE;
    const sideHit = this.checkLookaheadWallCollision(
      this.lookaheadDistance * AI_DRIVE.BODY_CHECK,
      car.height * this.MID_WIDTH_MODIFIER,
      car.angle + dir * AI_DRIVE.PROBE_ANGLE
    );
    // Wrong way when the open side turns away from the road or is itself blocked
    const wrongAngle = !!sideHit || (courseOpposes && (nextOpposes || nextAngle === null)) ||
      (nextOpposes && Math.abs(toCourse) <= AI_DRIVE.DEAD_AHEAD);
    return { dir, wrongAngle };
  }

  // Runs only when no near or mid avoidance fired this frame
  getFarControls(deltaTimeSeconds) {
    const car = this.car;
    const sliding = car.grip < AI_DRIVE.SLIDE_GRIP;
    const speedFrac = car.currentSpeed / car.maxSpeed;
    const previousTTC = this.lastDriftTTC;
    this.lastDriftTTC = Infinity;
    const course = Math.atan2(this.targetPoint.y - car.y, this.targetPoint.x - car.x);

    const hookUp = label => ({
      state: 'Hook Up', substate: label,
      gas: 0, brake: 0, steer: 0, targetAngle: car.bodyAngle
    });
    const hardTurn = (dir, state = 'Drift In', label = 'Turn In') => ({
      state, substate: label,
      gas: 1, brake: 0, steer: dir * AI_DRIVE.DRIFT_STEER,
      targetAngle: car.angle + dir * PI / 2
    });
    const brakeDrift = (dir, label) => ({
      state: 'Brake Drift', substate: label,
      gas: 0, brake: AI_DRIVE.BRAKE_DRIFT,
      steer: dir * AI_DRIVE.DRIFT_STEER,
      targetAngle: car.angle + dir * PI / 2
    });
    const slowDown = (label, state = 'Cruising') => {
      if (car.currentSpeed < this.minSpeedForTurn) {
        return { state, substate: label, gas: Math.max(this.currentGas, 0.3),
                 brake: 0, steer: null, targetAngle: course };
      }
      return {
        state, substate: label, gas: 0,
        brake: speedFrac > AI_DRIVE.GRIP_SLOW_SPEED ? AI_DRIVE.GRIP_BRAKE : 0,
        steer: null, targetAngle: course
      };
    };

    if (car.currentSpeed < this.minSpeedForTurn) return null;

    if (!sliding) {
      // Finish a hook-up before starting anything new
      if (Math.abs(angleDiff(car.bodyAngle, car.angle)) > AI_DRIVE.HOOKED_TOLERANCE &&
          this.currentGas < 0.5) {
        return hookUp('Regrip');
      }

      const wall = this.farHits.wall;
      if (!wall) return null;
      const info = getWallApproach(car, wall);
      if (info.closingSpeed <= 0) return null;

      // Slow down for a grip turn; once slow enough, cruise toward the target as before
      const gripTurn = () => {
        if (speedFrac <= AI_DRIVE.GRIP_SLOW_SPEED || info.timeToC > AI_DRIVE.TURN_IN_TTC) {
          return null;
        }
        return slowDown('Grip Turn');
      };
      if (speedFrac < AI_DRIVE.DRIFT_SPEED) return gripTurn();

      const side = this.getDriftSide(wall);
      if (side.wrongAngle) return gripTurn();

      // Before the turn-in point, keep cruising toward the target as usual
      if (info.timeToC > AI_DRIVE.TURN_IN_TTC) return null;
      this.lastDriftTTC = info.timeToC;
      return hardTurn(side.dir);
    }

    // Sliding: follow the actual slide for these checks only
    const travel = car.velocityAngle;
    const wall = this.checkLookaheadWallCollision(
      this.lookaheadDistance * this.FAR_DISTANCE_MODIFIER,
      car.height * this.MID_WIDTH_MODIFIER, travel
    );
    const ttc = this.getDriftTTC(wall);
    if (!wall || !Number.isFinite(ttc)) {
      // Nothing ahead along the slide: finish the drift
      return hookUp('Clear');
    }
    this.lastDriftTTC = ttc;

    const side = this.getDriftSide(wall);
    const dir = side.dir;
    const slip = angleDiff(car.bodyAngle, travel);
    const bodyTowardOpen = slip * dir >= -AI_DRIVE.DEAD_AHEAD;
    // Normal driving reduces time-to-contact as time passes; allow for that
    const ttcHolding = !Number.isFinite(previousTTC) ||
      ttc >= previousTTC - deltaTimeSeconds - AI_DRIVE.TTC_TOLERANCE;
    const working = bodyTowardOpen && ttcHolding && !side.wrongAngle;

    const noseBlocked = !!this.checkLookaheadWallCollision(
      this.lookaheadDistance * AI_DRIVE.BODY_CHECK,
      car.height * this.MID_WIDTH_MODIFIER, car.bodyAngle
    );
    const toCourse = angleDiff(course, car.bodyAngle);
    const linedUp = slip * dir >= AI_DRIVE.MIN_SLIP &&
      toCourse * dir <= AI_DRIVE.ALIGN_TOLERANCE;

    if (Math.abs(slip) >= AI_DRIVE.MAX_SLIP) return hookUp('Max Angle');
    if (speedFrac < AI_DRIVE.DRIFT_SPEED) return hookUp('Slow');

    if (working) {
      if (ttc <= AI_DRIVE.LET_GO_TTC) {
        if (!noseBlocked || linedUp) return hookUp('Release');
        return brakeDrift(dir, 'No Room');
      }
      if (linedUp && !noseBlocked) return hookUp('Lined Up');
      return hardTurn(dir, 'Drift In', 'Sliding');
    }

    // Drift is not working. Choose the fallback by how bad the situation is now.
    // 1. Nose points at open road, or there is still time: let off the gas
    if (ttc > AI_DRIVE.GIVE_UP_TTC && bodyTowardOpen &&
        (!noseBlocked || ttc > AI_DRIVE.ESCALATE_BRAKE_TTC)) {
      return hookUp('Let Off');
    }
    // 3. Very close, the chosen side is wrong too, or the body is swinging the
    // other way (a brake drift would steer against the slide): give up and slow down normally
    if (ttc <= AI_DRIVE.GIVE_UP_TTC || !bodyTowardOpen ||
        (side.wrongAngle && ttc <= AI_DRIVE.ESCALATE_BRAKE_TTC)) {
      return slowDown('Give Up', 'Turning W');
    }
    // 2. Otherwise brake drift to keep gaining angle while scrubbing speed
    return brakeDrift(dir, 'Recover');
  }

  // True when the mid box sees a wall the car is heading into
  isMidWallThreat() {
    if (!this.midHits.wall) return false;
    const approach = getWallApproach(this.car, this.midHits.wall);
    return approach.closingSpeed > 0 && !isParallelToWall(this.car, approach);
  }

  // Most urgent car threat among the hits, or null
  getWorstCarThreat(hits, limit) {
    let worst = null;
    for (const hit of hits) {
      const threat = getCarThreat(this.car, hit.car);
      if (threat.closingSpeed < AI_DRIVE.CAR_MIN_CLOSING || threat.timeToC >= limit) continue;
      if (!worst || threat.timeToC < worst.timeToC) worst = threat;
    }
    return worst;
  }

  // Controls for one car threat. The kind sets how much to steer, gas and brake;
  // the shared probes pick the side.
  getCarControls(threat, near) {
    const car = this.car;
    const side = this.getSideRoom(null, threat);
    const dir = side.dir;
    const limit = near ? AI_DRIVE.CAR_NEAR_TTC : AI_DRIVE.CAR_MID_TTC;
    const ttc = threat.timeToC;
    const urgency = clamp(1 - ttc / limit, 0, 1);
    const course = Math.atan2(this.targetPoint.y - car.y, this.targetPoint.x - car.x);
    const lightBrake = ttc < AI_DRIVE.FOLLOW_BRAKE_TTC ? AI_DRIVE.FOLLOW_BRAKE : 0;
    const hardBrake = near && threat.gap < AI_DRIVE.FOLLOW_HARD_GAP;

    if (threat.kind === 'Danger') {
      const swerve = (PI / 2) * (AI_DRIVE.DANGER_MIN_SWERVE + (1 - AI_DRIVE.DANGER_MIN_SWERVE) * urgency);
      // Same braking as before: hard when near, coast at mid range
      return {
        substate: 'Danger', gas: 0,
        brake: near ? Math.min(1, 0.375 / Math.max(ttc, 0.01)) : 0,
        targetAngle: car.angle + dir * swerve
      };
    }
    if (threat.kind === 'Side') {
      return {
        substate: 'Side', gas: AI_DRIVE.SIDE_GAS, brake: 0,
        targetAngle: car.angle + dir * AI_DRIVE.SIDE_STEER
      };
    }
    // A bend coming up: don't pull out to pass, slow down behind the other car instead
    if (!near && this.farHits.wall && car.currentSpeed / car.maxSpeed > AI_DRIVE.GRIP_SLOW_SPEED &&
        getWallApproach(car, this.farHits.wall).timeToC < AI_DRIVE.PASS_WALL_TTC) {
      return { substate: 'Follow', gas: 0, brake: AI_DRIVE.GRIP_BRAKE, targetAngle: course };
    }
    const canPass = side.room >= side.distance * AI_DRIVE.PASS_ROOM && !hardBrake;
    if (canPass) {
      return {
        substate: 'Pass',
        gas: lightBrake > 0 ? 0 : AI_DRIVE.PASS_GAS * (1 - 0.5 * urgency),
        brake: lightBrake,
        targetAngle: car.angle + dir * AI_DRIVE.PASS_STEER
      };
    }
    return {
      substate: 'Follow',
      gas: lightBrake > 0 || hardBrake ? 0 : AI_DRIVE.FOLLOW_GAS * (1 - urgency),
      brake: hardBrake ? AI_DRIVE.FOLLOW_HARD_BRAKE : lightBrake,
      targetAngle: course
    };
  }

  // Sliding toward a wall, whether the slide was planned or not: let off the
  // gas and steer toward the open side so grip comes back.
  getSlideControls(wall, near, brake) {
    const car = this.car;
    const dir = this.getSideRoom(wall).dir;
    const slip = angleDiff(car.bodyAngle, car.velocityAngle);
    const targetAngle = car.velocityAngle + dir * AI_DRIVE.SLIDE_STEER;
    if (near && slip * dir > AI_DRIVE.DEAD_AHEAD) {
      // Close to the wall with the body already swinging the right way: ride it out
      return { gas: this.currentGas, brake: Math.min(this.currentBrake, AI_DRIVE.SLIDE_BRAKE),
               steer: 0, targetAngle };
    }
    return { gas: 0, brake: Math.min(brake, AI_DRIVE.SLIDE_BRAKE),
             steer: dir * AI_DRIVE.SLIDE_STEER, targetAngle };
  }

  drawTargetAngleLine(v) {
    if (guiLevel != 'debug' || this.car.dead) return;

    this.lookaheadDistance = this.baseLookahead + this.car.currentSpeed * AI_DRIVE.LOOKAHEAD_SPEED;
    const lookAngle = this.getLookAngle();
    const nearCorners = this.getLookaheadCorners(
      this.lookaheadDistance * this.NEAR_DISTANCE_MODIFIER,
      this.car.height * this.NEAR_WIDTH_MODIFIER,
      lookAngle
    );
    const midCorners = this.getLookaheadCorners(
      this.lookaheadDistance * this.MID_DISTANCE_MODIFIER,
      this.car.height * this.MID_WIDTH_MODIFIER,
      lookAngle
    );
    const farCorners = this.getLookaheadCorners(
      this.lookaheadDistance * this.FAR_DISTANCE_MODIFIER,
      this.car.height * this.FAR_WIDTH_MODIFIER
    );

    v.strokePolyline(farCorners, this.farHits.wall || this.farHits.cars.length > 0 ? '#ff000033' : '#ff990033', 2, { closed: true });
    v.strokePolyline(midCorners, this.midHits.wall || this.midHits.cars.length > 0 ? '#ee000029' : '#ee990029', 2, { closed: true });
    v.strokePolyline(nearCorners, this.nearHits.wall || this.nearHits.cars.length > 0 ? '#dd000022' : '#dd990022', 2, { closed: true });

    if (this.state != 'Player') {
      const endX = this.car.x + Math.cos(this.targetAngle) * 15;
      const endY = this.car.y + Math.sin(this.targetAngle) * 15;
      v.line(this.car.x, this.car.y, endX, endY, stateColors[this.state] || '#cccccc', 2);
      v.strokeCircle(this.targetPoint.x, this.targetPoint.y, 3 + this.car.position, this.car.color, 1);
    }
  }

  update(deltaTimeSeconds) {
    if (this.car.dead) {
      if (this.state != 'Dead') {
        this.substate = "/ " + this.state + " " + this.substate;
        this.state = 'Dead';
      }
    }
    if (this.car.dead || gameState !== 'running') return;
    if (this.isPlayerControlled) return;
    
    if( raceState.state != 'running' ){  return;  }

    const minTurnStep = 2 * PI / 180 * 60;
    const maxTurnStep = 15 * PI / 180 * 60;
    const speedFactor = Math.max(0.2, this.car.currentSpeed / this.car.maxSpeed);
    let turnStep = (minTurnStep + (maxTurnStep - minTurnStep) * (1 - speedFactor)) * deltaTimeSeconds;

    this.lookaheadDistance = this.baseLookahead + this.car.currentSpeed * AI_DRIVE.LOOKAHEAD_SPEED;
    const nearDistance = this.lookaheadDistance * this.NEAR_DISTANCE_MODIFIER;
    const midDistance = this.lookaheadDistance * this.MID_DISTANCE_MODIFIER;
    const farDistance = this.lookaheadDistance * this.FAR_DISTANCE_MODIFIER;

    // Update hit detection for all ranges independently
    const lookAngle = this.getLookAngle();
    this.nearHits = {
      wall: this.checkLookaheadWallCollision(nearDistance, this.car.height * this.NEAR_WIDTH_MODIFIER, lookAngle),
      cars: this.checkLookaheadCarCollisions(nearDistance, this.car.height * this.NEAR_WIDTH_MODIFIER, lookAngle),
      objects: null
    };
    this.midHits = {
      wall: this.checkLookaheadWallCollision(midDistance, this.car.height * this.MID_WIDTH_MODIFIER, lookAngle),
      cars: this.checkLookaheadCarCollisions(midDistance, this.car.height * this.MID_WIDTH_MODIFIER, lookAngle),
      objects: null
    };
    this.farHits = {
      wall: this.checkLookaheadWallCollision(farDistance, this.car.height * this.FAR_WIDTH_MODIFIER),
      cars: this.checkLookaheadCarCollisions(farDistance, this.car.height * this.FAR_WIDTH_MODIFIER),
      objects: null
    };

    this.targetPoint = this.findTargetPoint();
    this.sideRoom = null;

    // Decision variables
    let state = 'Cruising';
    let substate = 'Normal';
    let rateModifier = this.farRateModifier;
    let gas = 0;
    let brake = 0;
    let targetAngle = this.car.angle;
    let actionTaken = false;

    // Near threats (highest priority)
    let nearCarThreat = null;
    let midCarThreat = null;
    let parallelAway = null;    // away direction of a parallel wall that gave way to a car threat
    if (!actionTaken && this.nearHits.wall) {
      const approach = getWallApproach(this.car, this.nearHits.wall);
      const { closingSpeed, distance, timeToC, awayAngle } = approach;
      const parallel = isParallelToWall(this.car, approach);
      if (parallel) {
        // Car threats come before a wall we are only driving alongside
        nearCarThreat = this.getWorstCarThreat(this.nearHits.cars, AI_DRIVE.CAR_NEAR_TTC);
        if (!nearCarThreat && !this.isMidWallThreat()) {
          midCarThreat = this.getWorstCarThreat(this.midHits.cars, AI_DRIVE.CAR_MID_TTC);
        }
        if (nearCarThreat || midCarThreat) parallelAway = awayAngle;
      }
      if (parallelAway !== null) {
        // Handled below as a car threat
      } else if (parallel) {
        // Running alongside the wall or moving away: keep the gas, steer a little away
        state = 'Avoid Nr';
        substate = 'Parallel';
        rateModifier = this.nearRateModifier;
        const away = angleDiff(awayAngle, this.car.angle);
        const steerDirection = this.getSideRoom(this.nearHits.wall).dir;
        targetAngle = this.car.angle + steerDirection * Math.min(AI_DRIVE.PARALLEL_STEER, Math.abs(away));
        gas = 1;
        brake = 0;
        actionTaken = true;
      } else { // Heading into the wall
        state = 'Avoid Nr';
        substate = 'Wall';
        // Pointed into the wall but too slow to be closing fast
        const slowIntoWall = closingSpeed < this.car.maxSpeed * AI_DRIVE.WALL_APPROACH_MIN;
        rateModifier = this.nearRateModifier;

        // Turn toward the side with more room, as measured by the shared probes
        const steerDirection = this.getSideRoom(this.nearHits.wall).dir;

        // Scale turn angle (0 to PI/2) based on timeToC and closingSpeed
        const urgency = clamp(1 - (timeToC / 1.5), 0, 1);
        const speedFactor = clamp(Math.abs(closingSpeed) / 100, 0, 1); // Use absolute speed
        const turnMagnitude = (PI / 2) * (urgency * 0.7 + 0.3) * (0.5 + 0.5 * speedFactor); // 0 to 90 degrees
        targetAngle = this.car.angle + steerDirection * turnMagnitude;

        // Increase turnStep based on urgency
        turnStep *= (1 + urgency * 2); // Up to 3x normal turn rate

        // Gas/brake logic (slides are handled by getSlideControls below)
        if (slowIntoWall) {
          // Too slow to turn well: no brake, and give it gas so steering has speed to work with
          gas = 1;
          brake = 0;
        } else if (timeToC < 0.5 && this.car.currentSpeed>50) {
          //brake
          gas = 0;
          brake = clamp(1 - (timeToC / 0.5), 0, 1);
        } else if (timeToC < 1.0) {          
          //slow down a bit
          gas = this.currentGas*.8;
          brake = 0;
        } else {
          //continue, but don't stop
          gas = Math.max(this.currentGas, this.car.currentSpeed < 50 ? 0.2 : 0);
          brake = 0;
        }

        actionTaken = true;
      }
    }

    
    
    if (!actionTaken && this.nearHits.cars.length > 0) {
      const threat = nearCarThreat || this.getWorstCarThreat(this.nearHits.cars, AI_DRIVE.CAR_NEAR_TTC);
      if (threat) {
        const control = this.getCarControls(threat, true);
        state = 'Avoid Nr';
        substate = control.substate;
        rateModifier = this.nearRateModifier;
        targetAngle = control.targetAngle;
        gas = control.gas;
        brake = control.brake;
        actionTaken = true;
      }
    }

    // Mid threats (only if no near action taken)
    if (!actionTaken && this.midHits.wall) {
      const approach = getWallApproach(this.car, this.midHits.wall);
      const { closingSpeed, distance, timeToC, awayAngle } = approach;
      const parallel = closingSpeed > 0 && isParallelToWall(this.car, approach);
      if (parallel && !midCarThreat) {
        midCarThreat = this.getWorstCarThreat(this.midHits.cars, AI_DRIVE.CAR_MID_TTC);
        if (midCarThreat) parallelAway = awayAngle;
      }
      if (parallel && midCarThreat) {
        // Handled below as a car threat
      } else if (parallel) {
        // Running alongside the wall: keep the gas, steer a little away
        state = 'Avoid Md';
        substate = 'Parallel';
        rateModifier = this.midRateModifier;
        const away = angleDiff(awayAngle, this.car.angle);
        const steerDirection = this.getSideRoom(this.midHits.wall).dir;
        targetAngle = this.car.angle + steerDirection * Math.min(AI_DRIVE.PARALLEL_STEER, Math.abs(away));
        gas = 1;
        brake = 0;
        actionTaken = true;
      } else if (closingSpeed > 0) { // Only trigger if approaching the wall
        state = 'Avoid Md';
        substate = 'Wall';
        rateModifier = this.midRateModifier;

        // Turn toward the side with more room, as measured by the shared probes
        const steerDirection = this.getSideRoom(this.midHits.wall).dir;

        // Urgency from time-to-contact AND distance, so a slow car parked near a wall
        // still steers away (timeToC alone goes to Infinity as speed drops -> no steering)
        const isSlow = this.car.currentSpeed < this.minSpeedForTurn;
        const timeUrgency = clamp(1 - (timeToC / 3.0), 0, 1);
        const distUrgency = clamp(1 - (distance / Math.max(midDistance, 1)), 0, 1);
        const urgency = Math.max(timeUrgency, distUrgency, isSlow ? 0.6 : 0); // 0 (no rush) to 1 (imminent)
        const speedFactor = clamp(closingSpeed / 100, 0, 1); // Cap influence of speed at 100 ft/s
        const turnMagnitude = (PI / 2) * urgency * (0.5 + 0.5 * speedFactor); // 0 to 90 degrees
        targetAngle = this.car.angle + steerDirection * turnMagnitude;

        // Increase turnStep based on urgency
        turnStep *= (1 + urgency); // Up to 2x normal turn rate

        // Control gas/brake based on grip and urgency
        if (isSlow) {
          // Too slow to turn: no brake, keep creeping so steering has speed to work with
          brake = 0;
          gas = Math.max(this.currentGas, 0.3);
        } else if (this.car.grip < 0.7 && timeToC < 1.0) {
          turnStep *= (1 + (1 - timeToC) * 0.5); // Additional boost if very close
          brake = clamp(1.5 / timeToC, 0, 1); // Brake harder as collision nears
          gas = 0;
        } else {
          brake = clamp(1 / timeToC, 0, 1); // Gradual braking
          gas = 0;
        }

        actionTaken = true;
      }
    }
    
    if (!actionTaken && this.midHits.cars.length > 0) {
      const threat = midCarThreat || this.getWorstCarThreat(this.midHits.cars, AI_DRIVE.CAR_MID_TTC);
      if (threat) {
        const control = this.getCarControls(threat, false);
        state = 'Avoid Md';
        substate = control.substate;
        rateModifier = this.midRateModifier;
        targetAngle = control.targetAngle;
        gas = control.gas;
        brake = control.brake;
        actionTaken = true;
      }
    }

    // Handling a car threat beside a parallel wall: keep a little lean away from that wall
    if (actionTaken && parallelAway !== null) {
      const away = angleDiff(parallelAway, this.car.angle);
      targetAngle += Math.sign(away) * Math.min(AI_DRIVE.PARALLEL_STEER, Math.abs(away));
    }

    let driftSteer = null;
    let driftControl = false;
    if (actionTaken) {
      this.lastDriftTTC = Infinity;
      // Any slide heading into a wall, planned or accidental, is handled the same way
      if (this.car.grip < AI_DRIVE.SLIDE_GRIP && substate === 'Wall') {
        const near = state === 'Avoid Nr';
        const slide = this.getSlideControls(near ? this.nearHits.wall : this.midHits.wall, near, brake);
        gas = slide.gas;
        brake = slide.brake;
        targetAngle = slide.targetAngle;
        driftSteer = slide.steer;
        driftControl = true;
      }
    }

    // Fall back to drifting decisions or cruising if no action taken
    if (!actionTaken) {
      targetAngle = Math.atan2(this.targetPoint.y - this.car.y, this.targetPoint.x - this.car.x);
      const turnDiff = angleDiff(targetAngle, this.car.angle);
      const turnSeverity = Math.min(1, Math.abs(turnDiff) / (PI / 3));
      state = 'Cruising';
      substate = 'Normal';
      rateModifier = this.farRateModifier;
      gas = 1 - turnSeverity * AI_DRIVE.CRUISE_EASE;
      brake = 0;
      turnStep *= (0.5 + turnSeverity);

      const farControl = this.getFarControls(deltaTimeSeconds);
      if (farControl) {
        state = farControl.state;
        substate = farControl.substate;
        gas = farControl.gas;
        brake = farControl.brake;
        targetAngle = farControl.targetAngle;
        driftSteer = farControl.steer;
        if (farControl.steer !== null) {
          rateModifier = this.nearRateModifier;
          driftControl = true;
        }
      }
    }

    // No active avoidance or drift this frame: forget the remembered side
    if (!this.sideRoom || (!actionTaken && !driftControl)) this.lastSide = 0;

    // Steering logic
    const angleDiffTarget = angleDiff(targetAngle, this.car.angle);
    const angleDiffBody = angleDiff(this.car.bodyAngle, this.car.angle);
    const maxSteerAngle = PI / 2;

    const shouldSnapToBody = (
      Math.abs(angleDiffBody) < Math.abs(angleDiffTarget) &&
      this.car.grip < 0.95 &&
      Math.abs(angleDiff(this.car.bodyAngle, targetAngle)) < 0.2
    );

    const steerGain = !actionTaken ? AI_DRIVE.STEER_GAIN_CRUISE
      : (substate === 'Wall' || substate === 'Danger') ? AI_DRIVE.STEER_GAIN_AVOID
      : substate === 'Parallel' ? AI_DRIVE.STEER_GAIN_PARALLEL
      : AI_DRIVE.STEER_GAIN_CAR;
    // No extra steering under a hard brake, where it would only break grip
    const gain = brake > 0.5 ? 1 : steerGain;
    let baseSteering = shouldSnapToBody
      ? 0
      : Math.max(-1, Math.min(1, angleDiffTarget / maxSteerAngle * gain));

    if (driftSteer !== null) baseSteering = driftSteer;

    this.targetGas = gas;
    this.targetBrake = brake;
    this.targetSteering = baseSteering;

    this.state = state;
    this.substate = substate;
    this.targetAngle = targetAngle;

    // Apply smoothed controls
    const effectiveRate = this.transitionRate * rateModifier;
    // Capped at 1 so long frames can't overshoot the target
    const rawStep = effectiveRate * deltaTimeSeconds;
    const steerStep = Math.min(1, rawStep * AI_DRIVE.STEER_RESPONSE);
    this.currentSteering += (this.targetSteering - this.currentSteering) * steerStep;
    const step = Math.min(1, rawStep * 3.5);
    this.currentGas = this.targetGas === 0 ? 0 : this.currentGas + (this.targetGas - this.currentGas) * step;
    this.currentBrake = this.targetBrake === 0 ? 0 : this.currentBrake + (this.targetBrake - this.currentBrake) * step;

    // Drift controls need to arrive promptly
    if (driftControl) {
      this.currentGas = this.targetGas;
      this.currentBrake = this.targetBrake;
      if (driftSteer !== null) this.currentSteering = driftSteer;
    }

    this.car.setSteering(this.currentSteering);
    this.car.setGas(this.currentGas);
    this.car.setBrake(this.currentBrake);
  }
}

