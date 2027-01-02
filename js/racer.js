// track creation (pluggable via TrackGenerators)

let outerPoints, innerPoints, centerPoints, cars, allCars, drivers, deadCars;

let preAngleCenterPoints, preRoundCenterPoints,
  preAngleInnerPoints, preRoundInnerPoints,
  preAngleOuterPoints, preRoundOuterPoints,
  trackBoundingBox=null;
  
  trackPadding = 200;
  trackZoom = 3;
  
  let bushes = [];

function calculateCarPositions(placeArray, carArray) {
  if (cars.length === 0) {
    placeArray.length = 0;
    return placeArray;
  }

  const centerLength = centerPoints.length - 1;
  const totalSegments = centerLength;
  // Perpendicular test ray must reach the centerline from anywhere on the road,
  // so size it from the track's actual widest road (works for any track size).
  const maxRoadWidth = getTrackMaxRoadWidth();
  const testLength = Math.max(280, maxRoadWidth * 2.5);

  const positions = cars.map(car => {
    const perpAngle = car.angle + PI / 2;
    const testX1 = car.x + Math.cos(perpAngle) * (testLength / 2);
    const testY1 = car.y + Math.sin(perpAngle) * (testLength / 2);
    const testX2 = car.x - Math.cos(perpAngle) * (testLength / 2);
    const testY2 = car.y - Math.sin(perpAngle) * (testLength / 2);

    let intersections = [];
    for (let i = 0; i < centerLength; i++) {
      const nextIdx = (i + 1) % centerLength;
      const hit = lineLineIntersect(
        testX1, testY1, testX2, testY2,
        centerPoints[i].x, centerPoints[i].y,
        centerPoints[nextIdx].x, centerPoints[nextIdx].y
      );
      if (hit) {
        const distance = Math.hypot(hit.x - car.x, hit.y - car.y);
        intersections.push({ startIdx: i, endIdx: nextIdx, hitX: hit.x, hitY: hit.y, distance });
      }
    }

    let segmentNum, progressInSegment;
    if (intersections.length > 0) {
      intersections.sort((a, b) => a.distance - b.distance);
      const closest = intersections[0];
      segmentNum = closest.startIdx;
      const segmentStartX = centerPoints[closest.startIdx].x;
      const segmentStartY = centerPoints[closest.startIdx].y;
      const segmentEndX = centerPoints[closest.endIdx].x;
      const segmentEndY = centerPoints[closest.endIdx].y;
      const segmentLength = Math.hypot(segmentEndX - segmentStartX, segmentEndY - segmentStartY);
      const distToEnd = Math.hypot(car.x - segmentEndX, car.y - segmentEndY);
      progressInSegment = segmentLength > 0 ? 1 - (distToEnd / segmentLength) : 0;
    } else {
      segmentNum = car.segmentNum;
      progressInSegment = 0;
    }

    if (car.prevSegmentNum !== -1 && gameState === 'running') {
      if (car.prevSegmentNum === centerLength - 1 && segmentNum === 0) {
        if (car.lastLapStart !== null) {
          car.lapTimes.push((lastTime - car.lastLapStart) / 1000);
        }
        car.lastLapStart = lastTime;
        car.lapCount++;
      } else if (car.prevSegmentNum === 0 && segmentNum === centerLength - 1) {
        car.lapCount--;
      }
    }
    car.prevSegmentNum = segmentNum;

    car.segmentNum = segmentNum;
    car.progressInSegment = progressInSegment;

    const progressScore = car.lapCount + (segmentNum + progressInSegment) / totalSegments;
    return { car, progressScore };
  });

  positions.sort((a, b) => b.progressScore - a.progressScore);

  placeArray.length = 0;
  positions.forEach((pos, index) => {
    pos.car.position = index + 1;
    placeArray.push(pos.car);
  });
  return placeArray;
}

// Widest road width of the current track. Uses the generator's reported
// maxRoadWidth when present, otherwise measures outer-to-inner wall distance.
function getTrackMaxRoadWidth() {
  if (currentTrack && isFinite(currentTrack.maxRoadWidth) && currentTrack.maxRoadWidth > 0) {
    return currentTrack.maxRoadWidth;
  }
  return computeMaxRoadWidth();
}

function pointToPolylineDist(px, py, points) {
  let best = Infinity;
  if (!points) return best;
  for (let i = 0; i < points.length - 1; i++) {
    const ax = points[i].x, ay = points[i].y;
    const bx = points[i + 1].x, by = points[i + 1].y;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (d < best) best = d;
  }
  return best;
}

function computeMaxRoadWidth() {
  if (!centerPoints || !outerPoints || !innerPoints) return 0;
  let maxW = 0;
  for (let i = 0; i < centerPoints.length - 1; i++) {
    const c = centerPoints[i];
    const w = pointToPolylineDist(c.x, c.y, outerPoints) + pointToPolylineDist(c.x, c.y, innerPoints);
    if (isFinite(w) && w > maxW) maxW = w;
  }
  if (maxW === 0 && outerPoints.length && innerPoints.length) {
    // Last resort: straight-line distance between wall points sharing an index
    const n = Math.min(outerPoints.length, innerPoints.length);
    for (let i = 0; i < n; i++) {
      const w = Math.hypot(outerPoints[i].x - innerPoints[i].x, outerPoints[i].y - innerPoints[i].y);
      if (w > maxW) maxW = w;
    }
  }
  return maxW;
}

function resetTrack(generatorId, options) {
  if (generatorId) {
    activeTrackGeneratorId = generatorId;
  }

  currentTrack = TrackGenerators.generate(activeTrackGeneratorId, options || {});
  centerPoints = currentTrack.centerPoints;
  outerPoints = currentTrack.outerPoints;
  innerPoints = currentTrack.innerPoints;
  trackBoundingBox = currentTrack.bounds;
  shapeCenterX = currentTrack.bounds.centerX;
  shapeCenterY = currentTrack.bounds.centerY;

  const dbg = currentTrack.debug || {};
  preAngleCenterPoints = dbg.preAngleCenterPoints || [];
  preRoundCenterPoints = dbg.preRoundCenterPoints || [];
  preAngleOuterPoints = dbg.preAngleOuterPoints || [];
  preRoundOuterPoints = dbg.preRoundOuterPoints || [];
  preAngleInnerPoints = dbg.preAngleInnerPoints || [];
  preRoundInnerPoints = dbg.preRoundInnerPoints || [];

  bushes = (currentTrack.bushes || []).map(b => Object.assign(new Tree(b.x, b.y, b.size, b.rotation, b.type, b.seed), { centerIdx: b.centerIdx }));

  bakeTrackMesh();
  gameState = 'stopped';
}

function bakeGrassPatches(v, minX, minY, width, height) {
  // Base grass field; the splotches come from the 'grass' bake program
  v.fillRect(minX, minY, width, height, GRASS_COLOR);
}

// ---------------------------------------------------------------------------
// Road lane lines (baked once into the raster background)
// ---------------------------------------------------------------------------
// Two dashed mid lines, one halfway between the center line and each wall.
// Each side turns on by itself where that side of the road is wide enough.
// The yellow center line turns solid wherever either mid line is on.
const LANE_ON_HALF = 130;     // side half-width (center to that wall) that turns a mid line on
const LANE_OFF_HALF = 120;    // side half-width below which it turns off again
const LANE_MIN_RUN = 150;     // drop on-runs shorter than this, fill off-gaps shorter than this
const LANE_DASH = [20, 15];   // same dash pattern as the center line
const LANE_MID_COLOR = '#ffffff33';
const LANE_CENTER_COLOR = '#ffff0044';
const LANE_LINE_WIDTH = 2;

// Closest point on a wall polyline to (px, py), plus its distance.
function closestPointOnPolyline(px, py, points) {
  let best = { x: px, y: py, dist: Infinity };
  if (!points) return best;
  for (let i = 0; i < points.length - 1; i++) {
    const ax = points[i].x, ay = points[i].y;
    const dx = points[i + 1].x - ax, dy = points[i + 1].y - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const x = ax + t * dx, y = ay + t * dy;
    const d = Math.hypot(px - x, py - y);
    if (d < best.dist) best = { x, y, dist: d };
  }
  return best;
}

// Per center point: distance along the road, and for each side the measured
// half-width and the mid-line point halfway to that side's actual wall.
function buildLaneSamples(center, outer, inner, isLoop) {
  let n = center.length;
  if (isLoop && n > 1 &&
      Math.hypot(center[0].x - center[n - 1].x, center[0].y - center[n - 1].y) < 1e-6) {
    n--; // a closed ring repeats its first point at the end
  }
  const s = [], outerHalf = [], innerHalf = [], outerMid = [], innerMid = [], centerPts = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const c = center[i];
    if (i > 0) acc += Math.hypot(c.x - center[i - 1].x, c.y - center[i - 1].y);
    s.push(acc);
    centerPts.push({ x: c.x, y: c.y });
    const wo = closestPointOnPolyline(c.x, c.y, outer);
    const wi = closestPointOnPolyline(c.x, c.y, inner);
    outerHalf.push(wo.dist);
    innerHalf.push(wi.dist);
    outerMid.push({ x: (c.x + wo.x) / 2, y: (c.y + wo.y) / 2 });
    innerMid.push({ x: (c.x + wi.x) / 2, y: (c.y + wi.y) / 2 });
  }
  let total = acc;
  if (isLoop && n > 1) total += Math.hypot(center[0].x - center[n - 1].x, center[0].y - center[n - 1].y);
  return { n, s, total, isLoop: !!isLoop && n > 1, center: centerPts, outerHalf, innerHalf, outerMid, innerMid };
}

// Distance from point i to point j along the road (j is i's neighbor).
function laneSegDist(samples, i, j) {
  const { s, n, total } = samples;
  if (j === i + 1) return s[j] - s[i];
  if (i === j + 1) return s[i] - s[j];
  return total - s[n - 1]; // closing segment of a loop
}

// Split point states into runs [{ on, start, end }] (inclusive point indexes).
// On a loop, a run crossing the seam has end < start.
function laneRuns(state, isLoop) {
  const n = state.length;
  const runs = [];
  let start = 0;
  for (let i = 1; i <= n; i++) {
    if (i === n || state[i] !== state[start]) {
      runs.push({ on: state[start], start, end: i - 1 });
      start = i;
    }
  }
  if (isLoop && runs.length > 1 && runs[0].on === runs[runs.length - 1].on) {
    const last = runs.pop();
    runs[0].start = last.start;
  }
  return runs;
}

// Road distance range [a, b] a run covers. Boundaries sit halfway into the
// neighboring segments, so a one-point run still has a length. b > total when
// a loop run crosses the seam; a < 0 when a loop run starts at point 0.
function laneRunRange(run, samples) {
  const { s, n, total, isLoop } = samples;
  if (run.start === 0 && run.end === n - 1) return { a: 0, b: total };
  const before = run.start > 0 ? run.start - 1 : (isLoop ? n - 1 : -1);
  const after = run.end < n - 1 ? run.end + 1 : (isLoop ? 0 : -1);
  let a = s[run.start] - (before >= 0 ? laneSegDist(samples, before, run.start) / 2 : 0);
  let b = s[run.end] + (after >= 0 ? laneSegDist(samples, run.end, after) / 2 : 0);
  if (run.end < run.start) b += total;
  if (!isLoop) {
    a = Math.max(0, a);
    b = Math.min(total, b);
  }
  return { a, b };
}

// On/off per point with hysteresis, then short-run cleanup by distance.
function laneSideStates(half, samples) {
  const n = samples.n;
  const state = new Array(n).fill(false);
  let on = false;
  // Loops walk the ring twice: the second lap starts from the state the first
  // lap ended with, so a run crossing the seam is judged correctly.
  const passes = samples.isLoop ? 2 : 1;
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < n; i++) {
      if (!on && half[i] >= LANE_ON_HALF) on = true;
      else if (on && half[i] < LANE_OFF_HALF) on = false;
      state[i] = on;
    }
  }
  if (n >= 2) {
    // Drop short on-runs, then fill short off-gaps.
    for (const wantOn of [true, false]) {
      const runs = laneRuns(state, samples.isLoop);
      if (runs.length <= 1) continue;
      for (const run of runs) {
        if (run.on !== wantOn) continue;
        const r = laneRunRange(run, samples);
        if (r.b - r.a >= LANE_MIN_RUN) continue;
        let i = run.start;
        for (;;) {
          state[i] = !wantOn;
          if (i === run.end) break;
          i = (i + 1) % n;
        }
      }
    }
  }
  return state;
}

// Point on a sampled line (indexed like the center points) at road distance d.
function lanePointAt(line, samples, d) {
  const { s, n, total, isLoop } = samples;
  if (isLoop) {
    d = d % total;
    if (d < 0) d += total;
  } else {
    d = Math.max(0, Math.min(total, d));
  }
  let i = 0;
  while (i < n - 1 && s[i + 1] <= d) i++;
  const p0 = line[i];
  let s1, p1;
  if (i === n - 1) {
    s1 = total;
    p1 = isLoop ? line[0] : line[n - 1];
  } else {
    s1 = s[i + 1];
    p1 = line[i + 1];
  }
  const t = s1 > s[i] ? (d - s[i]) / (s1 - s[i]) : 0;
  return { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
}

// Polyline of a sampled line between road distances a and b (may pass the seam).
function laneSlice(line, samples, a, b) {
  const { s, n, total, isLoop } = samples;
  const pts = [lanePointAt(line, samples, a)];
  const eps = 1e-6;
  const laps = isLoop ? [-1, 0, 1, 2] : [0];
  const marks = [];
  for (const lap of laps) {
    for (let i = 0; i < n; i++) marks.push(s[i] + lap * total);
  }
  marks.sort((p, q) => p - q);
  for (const d of marks) {
    if (d > a + eps && d < b - eps) pts.push(lanePointAt(line, samples, d));
  }
  pts.push(lanePointAt(line, samples, b));
  return pts;
}

// Snap a dashed range inward to the dash cycle, so it begins at the start of a
// dash and ends at the end of a gap: whole dashes only, in step with distance 0.
function snapDashRange(a, b, cycle) {
  const eps = 1e-6;
  return {
    a: Math.ceil(a / cycle - eps) * cycle,
    b: Math.floor(b / cycle + eps) * cycle
  };
}

// Ranges of [0, total] not covered by the given ranges (which may pass the seam).
function complementRanges(ranges, total, isLoop) {
  const cuts = [];
  for (const r of ranges) {
    let a = r.a, b = r.b;
    if (isLoop) {
      while (a >= total) { a -= total; b -= total; }
      while (a < 0) { a += total; b += total; }
      if (b > total) {
        cuts.push([a, total], [0, b - total]);
        continue;
      }
    }
    cuts.push([Math.max(0, a), Math.min(total, b)]);
  }
  cuts.sort((p, q) => p[0] - q[0]);
  const out = [];
  let cursor = 0;
  for (const [a, b] of cuts) {
    if (a > cursor + 1e-6) out.push({ a: cursor, b: a });
    cursor = Math.max(cursor, b);
  }
  if (cursor < total - 1e-6) out.push({ a: cursor, b: total });
  if (isLoop && out.length > 1 && out[0].a <= 1e-6 && out[out.length - 1].b >= total - 1e-6) {
    const first = out.shift();
    const last = out.pop();
    out.push({ a: last.a, b: first.b + total });
  }
  return out;
}

// Lane info kept from the last road build, indexed like centerPoints.
// Each side (center line to a wall) is one lane, or two where its mid line is on.
let trackLanes = null;

function storeTrackLanes(samples, sides) {
  const n = samples.n;
  const count = new Array(n);
  const outerDir = new Array(n), innerDir = new Array(n);
  for (let i = 0; i < n; i++) {
    count[i] = 2 + (sides[0][i] ? 1 : 0) + (sides[1][i] ? 1 : 0);
    const c = samples.center[i];
    const o = samples.outerMid[i], q = samples.innerMid[i];
    const ol = Math.hypot(o.x - c.x, o.y - c.y) || 1;
    const il = Math.hypot(q.x - c.x, q.y - c.y) || 1;
    outerDir[i] = { x: (o.x - c.x) / ol, y: (o.y - c.y) / ol };
    innerDir[i] = { x: (q.x - c.x) / il, y: (q.y - c.y) / il };
  }
  trackLanes = {
    n, isLoop: samples.isLoop, count, center: samples.center,
    outerHalf: samples.outerHalf, innerHalf: samples.innerHalf,
    outerSplit: sides[0], innerSplit: sides[1], outerDir, innerDir
  };
}

function laneIndex(i) {
  if (!trackLanes) return -1;
  const n = trackLanes.n;
  if (trackLanes.isLoop) return ((i % n) + n) % n;
  return Math.max(0, Math.min(n - 1, i));
}

// 2, 3 or 4 lanes at center point i (2 when lanes are unknown).
function laneCountAt(i) {
  const k = laneIndex(i);
  return k < 0 ? 2 : trackLanes.count[k];
}

// Lane centers across the road at center point i, outer wall side first.
// Each is { x, y, side } with side 'outer' or 'inner'.
function laneCentersAt(i) {
  const k = laneIndex(i);
  if (k < 0) return [];
  const L = trackLanes, c = L.center[k];
  const out = [];
  const addSide = (half, split, dir, side, list) => {
    const fracs = split ? [0.25, 0.75] : [0.5];
    for (const f of fracs) list.push({ x: c.x + dir.x * half * f, y: c.y + dir.y * half * f, side });
  };
  const outer = [], inner = [];
  addSide(L.outerHalf[k], L.outerSplit[k], L.outerDir[k], 'outer', outer);
  addSide(L.innerHalf[k], L.innerSplit[k], L.innerDir[k], 'inner', inner);
  return outer.reverse().concat(inner);
}

function drawLaneLines() {
  const dashStyle = { closed: false, dash: LANE_DASH, cap: 'round', join: 'bevel' };
  const solidStyle = { closed: false, cap: 'round', join: 'bevel' };
  trackLanes = null;
  if (!centerPoints || !outerPoints || !innerPoints || centerPoints.length < 2) {
    if (centerPoints) vgl.strokePolyline(centerPoints, LANE_CENTER_COLOR, LANE_LINE_WIDTH, dashStyle);
    return null;
  }
  const isLoop = !!(currentTrack && currentTrack.isLoop);
  const samples = buildLaneSamples(centerPoints, outerPoints, innerPoints, isLoop);
  const cycle = LANE_DASH[0] + LANE_DASH[1];

  const sides = [
    laneSideStates(samples.outerHalf, samples),
    laneSideStates(samples.innerHalf, samples)
  ];
  storeTrackLanes(samples, sides);
  const sideLines = [samples.outerMid, samples.innerMid];
  const info = { samples, sides, midRuns: [[], []], solidRanges: [], dashedRanges: [] };

  // Mid lines: each on-run drawn dashed, snapped inward to the dash cycle.
  for (let side = 0; side < 2; side++) {
    for (const run of laneRuns(sides[side], samples.isLoop)) {
      if (!run.on) continue;
      const r = laneRunRange(run, samples);
      const whole = r.a <= 1e-6 && r.b >= samples.total - 1e-6;
      const snapped = whole ? r : snapDashRange(r.a, r.b, cycle);
      if (snapped.b - snapped.a < LANE_DASH[0] - 1e-6) continue;
      info.midRuns[side].push({ a: snapped.a, b: snapped.b, onLength: r.b - r.a });
      vgl.strokePolyline(laneSlice(sideLines[side], samples, snapped.a, snapped.b),
        LANE_MID_COLOR, LANE_LINE_WIDTH, dashStyle);
    }
  }

  // Center line: solid where either mid line is on, dashed elsewhere.
  const solidState = sides[0].map((v, i) => v || sides[1][i]);
  const solidRuns = laneRuns(solidState, samples.isLoop).filter(run => run.on);
  if (solidRuns.length === 0) {
    // No mid lines anywhere: the center line exactly as before
    vgl.strokePolyline(centerPoints, LANE_CENTER_COLOR, LANE_LINE_WIDTH, dashStyle);
    return info;
  }
  const solidRanges = solidRuns.map(run => laneRunRange(run, samples));

  // Dashed center ranges are the gaps between solid ranges, snapped inward to
  // the dash cycle; the solid ranges take up whatever the snapping frees.
  const dashedRanges = [];
  for (const gap of complementRanges(solidRanges, samples.total, samples.isLoop)) {
    const whole = gap.a <= 1e-6 && gap.b >= samples.total - 1e-6;
    const snapped = whole ? { a: gap.a, b: gap.b } : snapDashRange(gap.a, gap.b, cycle);
    // Open road ends are not dash boundaries: keep them where they are.
    if (!samples.isLoop && gap.a <= 1e-6) snapped.a = gap.a;
    if (!samples.isLoop && gap.b >= samples.total - 1e-6) snapped.b = gap.b;
    if (snapped.b - snapped.a < LANE_DASH[0] - 1e-6) continue;
    dashedRanges.push(snapped);
  }
  const solidDraw = complementRanges(dashedRanges, samples.total, samples.isLoop);

  for (const d of dashedRanges) {
    vgl.strokePolyline(laneSlice(samples.center, samples, d.a, d.b),
      LANE_CENTER_COLOR, LANE_LINE_WIDTH, dashStyle);
  }
  for (const d of solidDraw) {
    vgl.strokePolyline(laneSlice(samples.center, samples, d.a, d.b),
      LANE_CENTER_COLOR, LANE_LINE_WIDTH, solidStyle);
  }
  info.solidRanges = solidDraw;
  info.dashedRanges = dashedRanges;
  return info;
}

// ---------------------------------------------------------------------------
// Raster background and road noise (baked once into trackMarksLayer)
// ---------------------------------------------------------------------------
// Each road pixel gets its own bell-curve offset in HSL lightness and
// saturation around ROAD_COLOR. Hue never changes. Spreads are one standard
// deviation on the 0..1 HSL scale, so most pixels stay close to the base.
const ROAD_COLOR = '#3c404b';
const ROAD_NOISE_L_SPREAD = 0.01;  // lightness spread
const ROAD_NOISE_S_SPREAD = 0.01;  // saturation spread
const ROAD_NOISE_CLAMP = 5;        // limit offsets to this many spreads
const BG_ANTIALIAS = true;         // smooth road and lane line edges while baking

// ---------------------------------------------------------------------------
// Grass splotches (baked once into trackMarksLayer by the 'grass' program)
// ---------------------------------------------------------------------------
// Two layers of random round blobs on the base grass. Layer A uses a coarse
// grid with bigger blobs, layer B a finer grid with smaller ones. Each grid
// cell has a chance (fill) to hold one blob, placed at a random spot inside
// the cell, with a random diameter between min and max. Each blob gets its
// own bell-curve offset in lightness and saturation, plus a random hue shift
// toward yellow-green up to hueSpread (0 keeps blobs pure green). Where blobs
// overlap, the blob whose center is nearest wins. A per-pixel bell-curve
// grain goes on top, like the road. Spreads are on the 0..1 HSL scale, and
// the clamp limits every offset to that many spreads. Sizes are world units.
const GRASS_COLOR = '#115500';
// Layer A: bigger blobs
const GRASS_CELL_A = 10;            // grid cell size
const GRASS_FILL_A = 0.7;           // chance a cell holds a blob
const GRASS_BLOB_MIN_A = 2;         // smallest blob diameter
const GRASS_BLOB_MAX_A = 10;        // biggest blob diameter
const GRASS_BLOB_L_SPREAD_A = 0.03; // lightness spread
const GRASS_BLOB_S_SPREAD_A = 0.03; // saturation spread
const GRASS_BLOB_HUE_SPREAD_A = 0.015; // max hue shift toward yellow-green
// Layer B: smaller blobs
const GRASS_CELL_B = 4;
const GRASS_FILL_B = 0.7;
const GRASS_BLOB_MIN_B = 1;
const GRASS_BLOB_MAX_B = 4;
const GRASS_BLOB_L_SPREAD_B = 0.03;
const GRASS_BLOB_S_SPREAD_B = 0.03;
const GRASS_BLOB_HUE_SPREAD_B = 0.015;
// Grain on top
const GRASS_GRAIN_L_SPREAD = 0.01;
const GRASS_GRAIN_S_SPREAD = 0.01;
const GRASS_CLAMP = 5;              // limit offsets to this many spreads
const GRASS_EDGE = 1;               // blob edge softness, in world units (about 1 pixel)


// ---------------------------------------------------------------------------
// Cutout world: solid walls, raised trees/bushes, ground shadows, chunked meshes
// ---------------------------------------------------------------------------
const WALL_THICKNESS = 8;         // wall cutout thickness, away from the road
const WALL_HEIGHT = 4;             // wall cutout height
const WALL_OUTLINE_COLOR = '#aa9977';
const WALL_FILL_SHADE = 0.62;      // fill brightness vs outline color
const WALL_LINE_WIDTH = 2;         // outline width on the two long sides
const WALL_MITER_LIMIT = 3;        // max miter length, multiples of thickness
const TREE_HEIGHT = 8;
const BUSH_HEIGHT = 2.5;
const CHUNK_LENGTH = 500;          // target chunk length along the centerline, world units

let worldChunks = [];

function _cwShadowColors(fill, core, rim) {
  const c = VecGL.parseColor(fill);
  core[0] = c[0] * SHADOW_TINT; core[1] = c[1] * SHADOW_TINT; core[2] = c[2] * SHADOW_TINT; core[3] = SHADOW_ALPHA;
  rim[0] = core[0]; rim[1] = core[1]; rim[2] = core[2]; rim[3] = SHADOW_ALPHA * SHADOW_RIM_ALPHA;
}
const _cwCore = [0, 0, 0, 1], _cwRim = [0, 0, 0, 1];

// Ring without duplicated closing point
function _cwRing(points) {
  const n = points.length;
  const closed = n > 2 && Math.hypot(points[0].x - points[n - 1].x, points[0].y - points[n - 1].y) < 1e-6;
  return { pts: closed ? points.slice(0, n - 1) : points.slice(), closed };
}

// Offset polyline by dist on the side given by sideSign (+1 = left normal).
// Miter joins, clamped. Returns array of {x, y}.
function _cwOffset(pts, closed, dist, sideSign) {
  const n = pts.length;
  const out = new Array(n);
  const segN = (i) => {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b.x - a.x, dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    return { x: sideSign * -dy / l, y: sideSign * dx / l };
  };
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < n; i++) {
    let n0, n1;
    if (closed) {
      n0 = segN((i - 1 + n) % n);
      n1 = segN(i);
    } else {
      n1 = segN(Math.min(i, segCount - 1));
      n0 = i === 0 ? n1 : segN(i - 1);
    }
    let mx = n0.x + n1.x, my = n0.y + n1.y;
    const ml = Math.hypot(mx, my);
    let ox, oy;
    if (ml < 1e-6) { ox = n1.x * dist; oy = n1.y * dist; }
    else {
      mx /= ml; my /= ml;
      const dot = Math.max(1 / WALL_MITER_LIMIT, mx * n1.x + my * n1.y);
      ox = mx * dist / dot; oy = my * dist / dot;
    }
    out[i] = { x: pts[i].x + ox, y: pts[i].y + oy };
  }
  return out;
}

function _cwArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

// Convex hull (monotone chain), returns CCW-ish polygon
function _cwHull(pts) {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

function _cwBoundsAdd(b, x, y) {
  if (x < b.minX) b.minX = x;
  if (y < b.minY) b.minY = y;
  if (x > b.maxX) b.maxX = x;
  if (y > b.maxY) b.maxY = y;
}

function disposeWorldChunks() {
  for (const c of worldChunks) {
    for (const k of ['wallShadowCore', 'wallShadowRim', 'wall', 'lowShadowCore', 'lowShadowRim', 'low', 'treeShadowCore', 'treeShadowRim', 'tree']) {
      if (c[k]) { c[k].dispose(); c[k] = null; }
    }
  }
  worldChunks = [];
}

// Builds chunked static meshes for walls, trees and bushes. Call after bakeTrackMesh.
function buildWorldChunks() {
  disposeWorldChunks();
  if (!centerPoints || centerPoints.length < 3) return;
  const isLoop = !!(currentTrack && currentTrack.isLoop);
  const cn = centerPoints.length - 1;
  const cum = new Float64Array(cn + 1);
  for (let i = 0; i < cn; i++) cum[i + 1] = cum[i] + Math.hypot(centerPoints[i + 1].x - centerPoints[i].x, centerPoints[i + 1].y - centerPoints[i].y);
  const total = cum[cn];
  const chunkCount = Math.max(1, Math.round(total / CHUNK_LENGTH));
  const chunkLen = total / chunkCount;
  const chunkOfCenter = (ci) => {
    if (ci === undefined || ci < 0) ci = 0;
    if (ci >= cn) ci = cn - 1;
    return Math.min(chunkCount - 1, Math.floor(cum[ci] / chunkLen));
  };
  for (let i = 0; i < chunkCount; i++) {
    worldChunks.push({
      minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity,
      walls: [], lows: [], trees: []
    });
  }

  // Walls: road-side edge stays on the wall line, thickness extends away from the road
  const fill = adjustRGBA(WALL_OUTLINE_COLOR, WALL_FILL_SHADE);
  const sides = [
    { pts: outerPoints, outer: true },
    { pts: innerPoints, outer: false }
  ];
  for (const side of sides) {
    if (!side.pts || side.pts.length < 3) continue;
    const ring = _cwRing(side.pts);
    const pts = ring.pts;
    const closed = ring.closed || isLoop;
    const ccw = _cwArea(pts) >= 0;
    // left normal is inside for CCW. Outer wall: away from road = outside. Inner wall: away = inside.
    const wantInside = !side.outer;
    const leftIsInside = ccw;
    const sideSign = (wantInside === leftIsInside) ? 1 : -1;
    const off = _cwOffset(pts, closed, WALL_THICKNESS, sideSign);
    const n = pts.length;
    const segCount = closed ? n : n - 1;
    // group segments by chunk of their start point
    let runStart = 0;
    for (let sIdx = 0; sIdx < segCount; sIdx++) {
      const ch = chunkOfCenter(pts[sIdx].centerIdx);
      const nextCh = sIdx + 1 < segCount ? chunkOfCenter(pts[sIdx + 1].centerIdx) : -1;
      if (nextCh !== ch) {
        worldChunks[ch].walls.push({ pts, off, a: runStart, b: sIdx + 1, fill });
        runStart = sIdx + 1;
      }
    }
  }

  // Trees and bushes
  for (const t of bushes) {
    const ch = chunkOfCenter(t.centerIdx);
    if (t.type === 'bush') worldChunks[ch].lows.push(t);
    else worldChunks[ch].trees.push(t);
  }

  const shadowShift = (h) => h * SHADOW_OFFSET_PER_HEIGHT;
  const shadowRim = (h) => Math.min(SHADOW_BLUR_MAX, h * SHADOW_BLUR_PER_HEIGHT);
  const sx = -Math.cos(TREE_LIGHT_ANGLE), sy = -Math.sin(TREE_LIGHT_ANGLE);

  for (const c of worldChunks) {
    const B = c;
    // --- walls ---
    if (c.walls.length) {
      const drop = WALL_HEIGHT;
      const ox = sx * shadowShift(drop), oy = sy * shadowShift(drop);
      const rim = shadowRim(drop);
      _cwShadowColors(fill, _cwCore, _cwRim);
      for (const pass of ['core', 'rim']) {
        vgl.beginStatic();
        for (const run of c.walls) _cwWallStrip(vgl, run, ox, oy, rim, pass, true);
        const mesh = vgl.endStatic();
        if (pass === 'core') c.wallShadowCore = mesh; else c.wallShadowRim = mesh;
      }
      vgl.beginStatic();
      for (const run of c.walls) _cwWallStrip(vgl, run, 0, 0, 0, 'wall', false);
      c.wall = vgl.endStatic();
      for (const run of c.walls) {
        for (let i = run.a; i <= run.b; i++) {
          const k = i % run.pts.length;
          _cwBoundsAdd(B, run.pts[k].x, run.pts[k].y);
          _cwBoundsAdd(B, run.off[k].x, run.off[k].y);
          _cwBoundsAdd(B, run.pts[k].x + ox, run.pts[k].y + oy);
          _cwBoundsAdd(B, run.off[k].x + ox, run.off[k].y + oy);
        }
      }
    }
    // --- bushes (low) and trees ---
    for (const group of ['lows', 'trees']) {
      const list = c[group];
      if (!list.length) continue;
      const h = group === 'lows' ? BUSH_HEIGHT : TREE_HEIGHT;
      const ox = sx * shadowShift(h), oy = sy * shadowShift(h);
      const rim = shadowRim(h);
      const hulls = list.map(t => {
        const all = [];
        for (const sh of t.shapes) for (const p of sh.pts) all.push({ x: p.x + t.x, y: p.y + t.y });
        return { hull: _cwHull(all), color: t.shapes.length ? t.shapes[0].color : '#0b3d0c' };
      });
      for (const pass of ['core', 'rim']) {
        vgl.beginStatic();
        for (const hh of hulls) {
          _cwShadowColors(hh.color, _cwCore, _cwRim);
          vgl.fillShadowPolygon(hh.hull, ox, oy, rim, _cwCore, _cwRim, pass);
        }
        const mesh = vgl.endStatic();
        if (group === 'lows') { if (pass === 'core') c.lowShadowCore = mesh; else c.lowShadowRim = mesh; }
        else { if (pass === 'core') c.treeShadowCore = mesh; else c.treeShadowRim = mesh; }
      }
      vgl.beginStatic();
      for (const t of list) t.draw(vgl);
      const mesh = vgl.endStatic();
      if (group === 'lows') c.low = mesh; else c.tree = mesh;
      for (const hh of hulls) {
        for (const p of hh.hull) {
          _cwBoundsAdd(B, p.x, p.y);
          _cwBoundsAdd(B, p.x + ox, p.y + oy);
        }
      }
    }
    const pad = WALL_THICKNESS + SHADOW_BLUR_MAX + TREE_HEIGHT * 4;
    B.minX -= pad; B.minY -= pad; B.maxX += pad; B.maxY += pad;
  }
}

// Draws a wall run. mode 'wall' draws fill + long-side outlines.
// Shadow passes draw the strip shifted by (ox, oy); rim pass draws faded rims on long sides.
function _cwWallStrip(v, run, ox, oy, rim, pass, shadow) {
  const pts = run.pts, off = run.off, n = pts.length;
  if (!shadow) {
    for (let i = run.a; i < run.b; i++) {
      const j = (i + 1) % n;
      v.fillConvexPolygon([pts[i], pts[j], off[j], off[i]], run.fill);
    }
    const a = [], b = [];
    for (let i = run.a; i <= run.b; i++) {
      const k = i % n;
      a.push(pts[k]); b.push(off[k]);
    }
    v.strokePolyline(a, WALL_OUTLINE_COLOR, WALL_LINE_WIDTH, { closed: false, join: 'miter' });
    v.strokePolyline(b, WALL_OUTLINE_COLOR, WALL_LINE_WIDTH, { closed: false, join: 'miter' });
    return;
  }
  if (pass === 'core') {
    for (let i = run.a; i < run.b; i++) {
      const j = (i + 1) % n;
      v.fillConvexPolygon([
        { x: pts[i].x + ox, y: pts[i].y + oy }, { x: pts[j].x + ox, y: pts[j].y + oy },
        { x: off[j].x + ox, y: off[j].y + oy }, { x: off[i].x + ox, y: off[i].y + oy }
      ], _cwCore);
    }
    return;
  }
  if (!(rim > 0)) return;
  // Rim on each long side: band from the shifted edge outward by rim, fading to 0
  for (const line of [pts, off]) {
    const other = line === pts ? off : pts;
    for (let i = run.a; i < run.b; i++) {
      const j = (i + 1) % n;
      const ax = line[i].x + ox, ay = line[i].y + oy;
      const bx = line[j].x + ox, by = line[j].y + oy;
      // outward direction: away from the other edge
      let nx = ax - (other[i].x + ox), ny = ay - (other[i].y + oy);
      const l = Math.hypot(nx, ny) || 1;
      nx /= l; ny /= l;
      v.fillFadedBand(
        ax, ay, bx, by, bx + nx * rim, by + ny * rim, ax + nx * rim, ay + ny * rim,
        _cwRim
      );
    }
  }
}

const _visibleChunks = [];
function visibleWorldChunks(v) {
  const b = v.getVisibleGroundBounds();
  _visibleChunks.length = 0;
  for (const c of worldChunks) {
    if (!b || (c.maxX >= b.minX && c.minX <= b.maxX && c.maxY >= b.minY && c.minY <= b.maxY)) _visibleChunks.push(c);
  }
  return _visibleChunks;
}

function drawWorldMeshes(v, key, height) {
  v.setHeight(height);
  for (const c of _visibleChunks) if (c[key]) v.drawMesh(c[key]);
}

// Builds the track's graphics: grass, road and lane lines are baked into the
// raster tile layer (marks later stamp on top), bushes stay a vector mesh.
function bakeTrackMesh() {
  if (trackMesh) {
    trackMesh.dispose();
    trackMesh = null;
  }
  if (trackMarksLayer) {
    trackMarksLayer.dispose();
    trackMarksLayer = null;
  }

  const pad = trackPadding;
  const minX = trackBoundingBox.minX - pad;
  const minY = trackBoundingBox.minY - pad;
  const w = trackBoundingBox.width + pad * 2;
  const h = trackBoundingBox.height + pad * 2;

  // Background + ground marks (tire skids & explosion scorches) share one tiled layer
  trackMarksLayer = vgl.createTileLayer({ pxPerUnit: 1, tileSize: 1024 });
  trackMarksLayer.bake([
    // 1. Grass background + splotches (its rect sets which tiles get created)
    {
      program: 'grass',
      params: {
        seed: Math.floor(Math.random() * 4294967296),
        a: {
          cell: GRASS_CELL_A, fill: GRASS_FILL_A, minD: GRASS_BLOB_MIN_A, maxD: GRASS_BLOB_MAX_A,
          lSpread: GRASS_BLOB_L_SPREAD_A, sSpread: GRASS_BLOB_S_SPREAD_A, hueSpread: GRASS_BLOB_HUE_SPREAD_A
        },
        b: {
          cell: GRASS_CELL_B, fill: GRASS_FILL_B, minD: GRASS_BLOB_MIN_B, maxD: GRASS_BLOB_MAX_B,
          lSpread: GRASS_BLOB_L_SPREAD_B, sSpread: GRASS_BLOB_S_SPREAD_B, hueSpread: GRASS_BLOB_HUE_SPREAD_B
        },
        grainLSpread: GRASS_GRAIN_L_SPREAD,
        grainSSpread: GRASS_GRAIN_S_SPREAD,
        clamp: GRASS_CLAMP,
        edge: GRASS_EDGE
      },
      draw: () => bakeGrassPatches(vgl, minX, minY, w, h)
    },

    // 2. Road surface (closed ring with hole, or open ribbon for endless generators)
    {
      program: 'noise',
      params: { lSpread: ROAD_NOISE_L_SPREAD, sSpread: ROAD_NOISE_S_SPREAD, clamp: ROAD_NOISE_CLAMP },
      draw: () => {
        if (currentTrack && currentTrack.isLoop) {
          vgl.fillPolygonWithHoles(outerPoints, [innerPoints], ROAD_COLOR);
        } else {
          const ribbon = outerPoints.concat(innerPoints.slice().reverse());
          vgl.fillPolygon(ribbon, ROAD_COLOR);
        }
      }
    },

    // 3. Center line (dashed, solid where a mid line is on) + dashed mid lines
    { draw: () => drawLaneLines() }
  ], { antialias: BG_ANTIALIAS });

  // Trees/bushes are built as chunked cutout meshes by buildWorldChunks()
  buildWorldChunks();
}

function initCars() {
  const numCars = 12;
  const carColors = ["#FF4444", "#6666FF", "#FFFF44", "#33FF22", "#FF8C1A", "#bb33FF", "#00FFFF", "#FF44aa", "#FFCC00", "#00cc88", "#cc9933", "#cccccc"];
  const grid = currentTrack.getStartGrid(numCars);

  cars = [];
  allCars = [];
  deadCars = [];
  drivers = [];
  bgEffects = [];
  fgEffects = [];
  bgObjects = [];
  fgObjects = [];

  // Marks are not cleared here: the layer also holds the background, and
  // raceState.reset() rebakes it with bakeTrackMesh() just before this.

  dummyCarIndex = numCars - 2;
  playerCarIndex = numCars - 1;

  const trackLength = currentTrack && currentTrack.getTotalLength ? currentTrack.getTotalLength() : 0;
  const pickupCount = Math.max(10, Math.round(trackLength / 650));
  for (let i = 0; i < pickupCount; i++) {
    spawnPickup();
  }

  for (let i = 0; i < numCars; i++) {
    const slot = grid[i];
    const newCar = new Car("Car" + i, slot.x, slot.y, carColors[i % carColors.length], cars);
    newCar.index = i;
    newCar.segmentNum = slot.segmentNum;
    newCar.prevSegmentNum = slot.prevSegmentNum;
    newCar.angle = slot.angle;
    newCar.bodyAngle = slot.angle;
    newCar.velocityAngle = slot.angle;

    newCar.maxSpeed += -20 + Math.random() * 40;
    newCar.startEngineSound();
    if (i === playerCarIndex) {
      newCar.maxSpeed = 415;
    }

    cars.push(newCar);
    allCars = cars.slice(0);
    const newDriver = new Driver(newCar, cars);
    if (i === playerCarIndex) {
      newDriver.state = "Player";
      newDriver.name = "Player";
    }
    if (i === dummyCarIndex) {
      newDriver.state = "Player";
      newDriver.name = "Dummy";
    }

    drivers.push(newDriver);
  }
}

function resizeRestart() {
  vgl.resizeToFullscreen();
  if (gameState != 'stopped') {
    raceState.over();
  }
  resetTrack();
}

function pause(t){  
  if (gameState === 'stopped') {
    if (t !== true) raceState.reset();
    return;
  }
  const paused = t!=ud ? t===true : gameState === 'running';
  
  if(paused){
    gameState = 'paused';
    if (sound) sound.quiet(.2);
  }else{    
    gameState = 'running';
    if (sound) {
      sound.resume();
      sound.quiet(1);
    }
  }
}

// Give the player live control of their car (and park the dummy car).
// Top-level so both raceState.reset() and updateControllerInput() can call it.
function setPlayerControlled(playerCar) {
  if (!playerCar) return;
  playerCar.isPlayerControlled = true;
  if (playerCar.driver) {
    playerCar.driver.state = "Player";
    playerCar.driver.syncControls();
  }

  const dummyCar = allCars[dummyCarIndex];
  if (dummyCar && dummyCar !== playerCar) {
    dummyCar.isPlayerControlled = true;
    dummyCar.setGas(0);
    dummyCar.setBrake(0);
    dummyCar.setSteering(0);
    if (dummyCar.driver) {
      dummyCar.driver.state = "Player";
      dummyCar.driver.syncControls();
    }
  }
}

// Give the player's car and the dummy car to their AI drivers, leaving the camera alone
function handOverToAI() {
  const playerCar = allCars[playerCarIndex];
  if (!playerCar) return;
  playerCar.isPlayerControlled = false;
  if (playerCar.driver) {
    playerCar.driver.state = 'Cruising';
    playerCar.driver.syncControls();
  }

  // Un-park the dummy car so it races with the AI again
  const dummyCar = allCars[dummyCarIndex];
  if (dummyCar && dummyCar !== playerCar) {
    dummyCar.isPlayerControlled = false;
    if (dummyCar.driver) {
      if (dummyCar.driver.state === 'Player') dummyCar.driver.state = 'Cruising';
      dummyCar.driver.syncControls();
    }
  }
}

// Hand the player's car back to its AI driver and jump the camera to the current lead car.
function releasePlayerControl() {
  const playerCar = allCars[playerCarIndex];
  if (!playerCar) return;
  handOverToAI();

  calculateCarPositions(placeArray, allCars);
  let leadCar = placeArray.find(car => car && !car.dead && cars.includes(car));
  if (!leadCar) leadCar = cars.find(car => !car.dead) || cars[0];
  if (leadCar) {
    const idx = cars.indexOf(leadCar);
    if (idx >= 0) zoomCari = idx;
    camera.setFollowCar(leadCar);
  }
}

// Player control and camera choice carried from one race to the next.
// Indexes are into allCars; driveIndex -1 means the AI has every car.
let keptRaceView = null;
const START_FOLLOW_CAR = 4;  // first race: AI drives every car and the camera follows cars[START_FOLLOW_CAR]

function rememberRaceView() {
  if (!allCars || allCars.length === 0 || raceState.state === 'over') return;
  const playerCar = allCars[playerCarIndex];
  const driving = !!(playerCar && playerCar.isPlayerControlled);
  // Same car camera.update() follows; camera.followCar is empty when zoomed out
  const followed = driving ? playerCar : (cars[zoomCari] || camera.followCar);
  keptRaceView = {
    driveIndex: driving ? allCars.indexOf(playerCar) : -1,
    followIndex: followed ? allCars.indexOf(followed) : -1
  };
}

// Apply the remembered choice to the new race's cars, or the default on the first race
function restoreRaceView() {
  const kept = keptRaceView;
  const keptDriver = kept && kept.driveIndex >= 0 ? allCars[kept.driveIndex] : null;
  // First race starts spectating (all AI); later races keep the last choice
  const spectating = !kept || kept.driveIndex < 0;
  let followCar = null;

  if (spectating && allCars[playerCarIndex]) {
    handOverToAI();
    const followIndex = kept ? kept.followIndex : START_FOLLOW_CAR;
    followCar = (followIndex >= 0 && allCars[followIndex]) || cars[0];
    if (followCar) zoomCari = cars.indexOf(followCar);
  } else {
    if (keptDriver && kept.driveIndex !== dummyCarIndex) playerCarIndex = kept.driveIndex;
    const playerCar = allCars[playerCarIndex];
    if (playerCar) {
      // Start with the player driving (P / gamepad X hands it back to AI)
      setPlayerControlled(playerCar);
      followCar = playerCar;
    } else {
      followCar = cars[zoomCari] || cars[0];
    }
  }
  if (followCar) {
    camera.setFollowCar(followCar);
    if (camera.cameraLock) camera.setRotFromCar(followCar);
  }
}

// P key: toggle between driving the player car and spectating the lead car.
function togglePlayerControl() {
  if (gameState !== 'running' || raceState.state === 'over') return;
  const playerCar = allCars[playerCarIndex];
  if (!playerCar || playerCar.dead) return;
  if (playerCar.isPlayerControlled) {
    releasePlayerControl();
  } else {
    setPlayerControlled(playerCar);
    camera.setFollowCar(playerCar);
  }
}

function updateControllerInput() {
  controllers.update();
  const controller = controllers.getController(0);
  const kbState = controllers.getKeyboard();
  kbState.postUpdate();  

  if (controller.iBtnSl) {    
    const waitForResize = () => new Promise((resolve) => {
      let timeoutId = null;
      const handler = () => {        
        clearTimeout(timeoutId);
        resolve();
      };
      window.addEventListener('fullscreenchange', handler, { once: true });
      timeoutId = setTimeout(resolve, 500);
    });

    if (document.fullscreenElement) {
      document.exitFullscreen().then(waitForResize).then(() => {
        console.log(`Canvas dimensions after resize: width=${canvas.width}, height=${canvas.height}`);
        resizeRestart();
        
      }).catch((err) => console.error('Fullscreen exit failed:', err));
    } else {
      document.documentElement.requestFullscreen().then(waitForResize).then(() => {
        console.log(`Canvas dimensions after resize: width=${canvas.width}, height=${canvas.height}`);
        resizeRestart();
      }).catch((err) => console.error('Fullscreen enter failed:', err));
    }
  }else
  if( controller.iDpUpP ){
    camera.updateZoomLevel( camera.zoomLevel+1);
  }else
  if( controller.iDpDownP ){
      camera.updateZoomLevel( camera.zoomLevel-1);
  }else
  if ( gameState == 'stopped' && controller.iBtnA ) {
    raceState.reset(); // restores player control or spectating from the last race
  }
  if(controller.iBtnSt) {
    pause();
  }else
  if (allCars[playerCarIndex]){
    const playerCar = allCars[playerCarIndex];
    const driver = playerCar.driver;

    if( playerCar.isPlayerControlled && !playerCar.dead && gameState == 'running' && raceState.state=='running' ){
      // Steering with left joystick horizontal axis
      playerCar.setSteering(-controller.ljH);

      // Gas with right trigger (iBtnR) or 'A' button
      playerCar.setGas( controller.iBtnRsh + (controller.iBtnAd ? 1 : 0) );

      // Brake with left trigger (iBtnL)
      playerCar.setBrake( controller.iBtnLsh + (controller.iBtnBd ? 1 : 0) );
      
      // Firing with right stick (aiming and firing when moved significantly)
      const rightStickMagnitude = Math.hypot(controller.rjH, controller.rjV);
      if (rightStickMagnitude > 0.2) {
        const aimAngle = Math.atan2(-controller.rjV, controller.rjH);
        playerCar.fireBullet(aimAngle);        
        playerCar.firing=true;
      }else{
        playerCar.firing=false;        
      }
      
      if (controller.iBtnB && playerCar.bombs > 0) {
        playerCar.dropBoomer();        
      }
  
    } else
    if ( playerCar.dead ){
      if( controller.iBtnA ) {
        gameState = 'stopped';
        raceState.reset();
      }else if( controller.iBtnB ) {
        playerCar.dead=false;
        playerCar.health=playerCar.maxHealth;
        playerCar.startEngineSound();
        cars.push(playerCar);
        if (driver) {
          if (!playerCar.isPlayerControlled) driver.state = 'Cruising';
          driver.syncControls();
        }
      }
    }	else     
    if ( !playerCar.isPlayerControlled && controller.iBtnA ) {
      setPlayerControlled(playerCar);
    }	else
    if ( playerCar.isPlayerControlled && controller.iBtnX ) {          
      releasePlayerControl();
    }
  }
}

let placeArray = [];

function drawPlaces(v) {
  // Places are worked out in update(); only clear them here once the race is over
  if (cars.length === 0) placeArray.length = 0;

  const totalRows = placeArray.length + deadCars.length;
  if (totalRows === 0) return;

  const boxWidth = 210;
  const boxHeight = totalRows * 20 + 6;
  const boxX = v.width - boxWidth - 10;
  const boxY = 10;

  v.fillRoundedRect(boxX, boxY, boxWidth, boxHeight, 8, 'rgba(0, 0, 0, 0.6)');

  const posWidth = 26;
  const nameWidth = 92;
  const lapWidth = 14;
  const progWidth = 38;

  placeArray.forEach((car, index) => {
    const position = (index + 1).toString().padStart(2, ' ');
    const carIndex = allCars.findIndex(c => c.x === car.x && c.y === car.y && c.color === car.color);
    const driverName = drivers[carIndex].name;
    const lap = car.lapCount < 0 ? "-" : car.lapCount.toString();
    const trackPercent = ((car.segmentNum + car.progressInSegment) / (centerPoints.length - 1) * 100).toFixed(0) + '%';
    const lastLapTime = car.lapTimes.length > 0 ? car.lapTimes[car.lapTimes.length - 1].toFixed(1) + 's' : '--';
    const isFollowed = cars.indexOf(car) === zoomCari ? "<" : "";

    const yPos = boxY + 17 + index * 20;
    const textOpts = { size: 11, color: car.color, align: 'left', lineWidth: 1.4 };
    v.drawText(position + isFollowed, boxX + 6, yPos, textOpts);
    v.drawText(driverName, boxX + 6 + posWidth, yPos, textOpts);
    v.drawText(lap, boxX + 6 + posWidth + nameWidth, yPos, textOpts);
    v.drawText(trackPercent, boxX + 6 + posWidth + nameWidth + lapWidth, yPos, textOpts);
    v.drawText(lastLapTime, boxX + 6 + posWidth + nameWidth + lapWidth + progWidth, yPos, { size: 9, color: car.color, align: 'left', lineWidth: 1.2 });
  });

  deadCars.forEach((car, index) => {
    const origIndex = allCars.findIndex(c => c.x === car.x && c.y === car.y && c.color === car.color);
    const driverName = drivers[origIndex].name;

    const yPos = boxY + 17 + (placeArray.length + index) * 20;
    const textOpts = { size: 11, color: car.color, align: 'left', lineWidth: 1.4 };
    v.drawText("D", boxX + 6, yPos, textOpts);
    v.drawText(driverName, boxX + 6 + posWidth, yPos, textOpts);
    v.drawText("-", boxX + 6 + posWidth + nameWidth, yPos, textOpts);
    v.drawText("--", boxX + 6 + posWidth + nameWidth + lapWidth, yPos, textOpts);
    v.drawText("--", boxX + 6 + posWidth + nameWidth + lapWidth + progWidth, yPos, { size: 9, color: car.color, align: 'left', lineWidth: 1.2 });
  });
}

function update(deltaTimeSeconds) {      
  vecShaders.update(lastDeltaTime || 0);
  if (shaderNoticeTimer > 0) shaderNoticeTimer -= lastDeltaTime || 0;
  if (gameState === 'paused' || gameState === 'stopped') {
    deltaTimeSeconds = 0;
  }
  
  gameElapsedTime += deltaTimeSeconds;

  updateControllerInput();
  
  if( gameState === 'running' && raceState.isRunning() && Math.random() < 1/300){
    spawnPickup();    
  }
  
  if( gameState === 'running' ){
    if (sound) sound.update(deltaTimeSeconds);
  }

  raceState.update(deltaTimeSeconds, gameElapsedTime);
  
  drivers.forEach(driver => {
    if (!driver.car.isPlayerControlled) {
      driver.update(deltaTimeSeconds);
    }
  });

  cars.forEach(car => car.update(deltaTimeSeconds));

  // Track positions feed the AI, so refresh them here rather than while drawing
  calculateCarPositions(placeArray, allCars);
  
  camera.update(deltaTimeSeconds);
    
  // Update and remove expired ones  
  bgObjects = bgObjects.filter(obj => obj.update(deltaTimeSeconds));
  fgObjects = fgObjects.filter(obj => obj.update(deltaTimeSeconds));  
  bgEffects = bgEffects.filter(eff => eff.update(deltaTimeSeconds));
  fgEffects = fgEffects.filter(eff => eff.update(deltaTimeSeconds));
  
  //actionCam(deltaTimeSeconds);
}

// Pickups sit dead center in a random lane, away from tight curves.
const PICKUP_SPACING = 300;        // min distance between pickups
const PICKUP_MAX_TURN = 0.35;      // radians of road turn across nearby points that counts as too tight

function pickupSpotClear(x, y) {
  for (const obj of bgObjects) {
    if (obj instanceof PickupItem && Math.hypot(obj.x - x, obj.y - y) < PICKUP_SPACING) return false;
  }
  return true;
}

function spawnPickup() {
  if (trackLanes && centerPoints && centerPoints.length > 4) {
    const n = trackLanes.n;
    // Same 5 tries as the old spawner: on a crowded track most fail the spacing
    // check, which is what keeps the mid-race respawns from piling up.
    for (let tries = 5; tries > 0; tries--) {
      const i = Math.floor(Math.random() * n);
      const a = centerPoints[laneIndex(i - 2)], b = centerPoints[laneIndex(i + 2)];
      if (!a || !b) continue;
      const turn = Math.abs(angleDiff(b.angleToNext || 0, a.angleToNext || 0));
      if (turn > PICKUP_MAX_TURN) continue;
      const lanes = laneCentersAt(i);
      if (!lanes.length) continue;
      const lane = lanes[Math.floor(Math.random() * lanes.length)];
      if (!pickupSpotClear(lane.x, lane.y)) continue;
      const type = Math.random() < 0.6 ? 'health' : 'ammo';
      bgObjects.push(new PickupItem(lane.x, lane.y, centerPoints[laneIndex(i)].angleToNext, type));
      return;
    }
    return;
  }
  spawnPickupNearEdge();
}

// Old placement near a wall, used only when lane info is missing.
function spawnPickupNearEdge() {
  for( var tries=5; tries>0; tries-- )
  {
    // Choose inner or outer edge randomly
    const useOuter = Math.random() < 0.5;
    const points = useOuter ? outerPoints : innerPoints;
    const idx = Math.floor(Math.random() * (points.length - 1));
    const point = points[idx];
    const nextPoint = points[idx + 1];
    
    // Calculate segment length
    const dx = nextPoint.x - point.x;
    const dy = nextPoint.y - point.y;
    const segmentLength = Math.hypot(dx, dy); 
    
    // Only spawn if segment long enough
    if (segmentLength < 80) continue;
    
    // Spawn near the end of the segment (80-90% along)
    const t = 0.8 + Math.random() * 0.1; // 80-90%
    const baseX = point.x + (nextPoint.x - point.x) * t;
    const baseY = point.y + (nextPoint.y - point.y) * t;
    
    // Offset from track edge (toward track center)
    const angle = point.angleToNext + (useOuter ? PI / 2 : -PI / 2);
    const offsetDistance = 20 + Math.random() * 20; // 20-40 units toward center
    const x = baseX + Math.cos(angle) * offsetDistance;
    const y = baseY + Math.sin(angle) * offsetDistance;
    
    // Check if any existing pickup is too close
    let clear=true;
    for (let obj of bgObjects) {
      if (obj instanceof PickupItem) {
        const distance = Math.hypot(obj.x - x, obj.y - y);
        if (distance < 300) {
          clear=false;
          break;
        }
      }
    }
    if(!clear){  continue;  }
    
    // Randomly choose type (health or ammo for now)
    const type = Math.random() < 0.6 ? 'health' : 'ammo';
    
    bgObjects.push(new PickupItem(x, y, point.angleToNext, type));
    return;
  }
}

function actionCam(deltaTimeSeconds){
  // Dynamic zoom and slow-mo effects for player
  let actionIntensity=0;
  const playerCar = allCars[playerCarIndex];
  if ( playerCar && playerCar.isPlayerControlled && !playerCar.dead) {
    
    if (playerCar.grip < 0.95 && playerCar.currentSpeed > 50) {
      actionIntensity = Math.abs(angleDiff(playerCar.bodyAngle, playerCar.angle)) / PI;
    }
    
    if (playerCar.firing ) {
      actionIntensity = Math.max(.8, 1);
    }    

    // Calculate target effects based on action intensity
    targetZoomEffect = maxZoomEffect * actionIntensity;
    targetSimSpeedEffect = minSimSpeedEffect * actionIntensity;
  } else {
    targetZoomEffect = 0;
    targetSimSpeedEffect = 0;
  }
  
  // Smoothly interpolate effects toward targets
  const effectStep = ( actionIntensity < 0.1 ? effectSnapBackRate : effectTransitionRate ) * deltaTimeSeconds;
  zoomEffect += (targetZoomEffect - zoomEffect) * effectStep;
  simSpeedEffect += (targetSimSpeedEffect - simSpeedEffect) * effectStep;

  // Apply simSpeedEffect to deltaTimeSeconds for this frame
  const effectiveSimSpeed = Math.max(0.1, simSpeedFactor + simSpeedEffect); // Prevent stopping completely
  const adjustedDeltaTime = deltaTimeSeconds * effectiveSimSpeed;
}

function drawPoints(v, points, lineColor, fillColor, lineWidth) {
  if (!points || points.length < 2) return;
  v.strokePolyline(points, lineColor, lineWidth, { closed: false, join: 'bevel' });
}

function drawStartLine(v) {
  const p1 = outerPoints[0];
  const p2 = innerPoints[0];
  const lineLength = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const dashLength = lineLength / 10;
  const gapLength = dashLength * 0.8;

  v.line(p1.x, p1.y, p2.x, p2.y, '#00000044', 8);
  v.strokePolyline([p1, p2], '#ffffcc88', 8, { dash: [dashLength, gapLength] });
  v.fillCircle(p1.x, p1.y, 4.5, '#ffffcc');
  v.fillCircle(p2.x, p2.y, 4.5, '#ffffcc');
}

// Reusable title cars for all-vector title screen
const titleRedCar = new Car("", 0, 0, '#FF4444', []);
titleRedCar.angle = PI / 6;
titleRedCar.bodyAngle = titleRedCar.angle;

const titleBlueCar = new Car("", 0, 0, '#6666FF', []);
titleBlueCar.angle = -PI / 6;
titleBlueCar.bodyAngle = titleBlueCar.angle;

function drawTitleScreen(v) {
  const w = v.width;
  const h = v.height;

  // Translucent dark backdrop
  v.fillRect(0, 0, w, h, '#00000044');

  // Scale title layout cleanly to any window height
  const titleScale = Math.min(1, w / 1100, h / 780);
  const cx = w / 2;
  const cy = h / 2;

  v.save();
  v.translate(cx, cy);
  v.scale(titleScale, titleScale);

  // Decorative giant vector cars
  const cscale = 12;
  v.save();
  v.translate(250, 210);
  v.scale(cscale, cscale);
  titleBlueCar.draw(v, 3 / cscale);
  v.restore();

  v.save();
  v.translate(-250, 210);
  v.scale(cscale, cscale);
  titleRedCar.draw(v, 3 / cscale);
  v.restore();

  // Red & Blue racing stripes
  const stripeW = w / titleScale;
  const stripeShadow = { color: '#00000099', blur: 2, offsetX: 0, offsetY: 5, screenSpace: true };
  v.fillRect(-stripeW / 2, -135, stripeW, 20, '#FF4444', { shadow: stripeShadow });
  v.fillRect(-stripeW / 2, 15, stripeW, 20, '#6666FF', { shadow: stripeShadow });

  // All-vector arcade title text
  v.drawText('BattleCart', 0, -90, {
    size: 108,
    color: '#222244',
    lineWidth: 11,
    outlineColor: '#ff6666',
    outlineWidth: 18,
    align: 'center',
    letterSpacing: 0.10,
    shadow: { color: '#000000aa', blur: 3, offsetX: 8, offsetY: 8 }
  });

  v.drawText('3000', 0, 58, {
    size: 108,
    color: '#222244',
    lineWidth: 11,
    outlineColor: '#ff6666',
    outlineWidth: 18,
    align: 'center',
    letterSpacing: 0.14,
    shadow: { color: '#000000aa', blur: 3, offsetX: 8, offsetY: 8 }
  });

  v.restore();
}

let zoomFactor = 1;


// Draws dead + live cars as flat cutouts at per-part heights with cutout shadows.
const _cutoutCars = [];
function drawCutoutCars(v) {
  const list = _cutoutCars;
  list.length = 0;
  for (let i = 0; i < deadCars.length; i++) if (!deadCars[i].dead) list.push(deadCars[i]);
  for (let i = 0; i < cars.length; i++) if (!cars[i].dead) list.push(cars[i]);
  const shadows = SHADOWS_ENABLED;
  const stencil = v.hasStencil();
  visibleWorldChunks(v);

  if (shadows && stencil) v.clearStencil();

  // --- Ground shadows: walls, bushes, trees, cars share stencil level 0 ---
  if (shadows) {
    v.setHeight(0);
    v.setStencilMode('shadow', 0);
    drawWorldMeshes(v, 'wallShadowCore', 0);
    drawWorldMeshes(v, 'lowShadowCore', 0);
    drawWorldMeshes(v, 'treeShadowCore', 0);
    for (let i = 0; i < list.length; i++) list[i].drawCutoutShadows(v, 'ground', 'core');
    v.flush();
    drawWorldMeshes(v, 'wallShadowRim', 0);
    drawWorldMeshes(v, 'lowShadowRim', 0);
    drawWorldMeshes(v, 'treeShadowRim', 0);
    for (let i = 0; i < list.length; i++) list[i].drawCutoutShadows(v, 'ground', 'rim');
    v.setStencilMode('off');
  }

  if (shadows) drawExhaustShadows(v);

  // --- Cutouts, low to high ---
  // tires
  v.setHeight(carTireHeight());
  for (let i = 0; i < list.length; i++) list[i].drawCutoutPart(v, 'tires');
  if (shadows && stencil) {
    v.setStencilMode('receiver', 1);
    for (let i = 0; i < list.length; i++) list[i].markCutoutReceiver(v, 'tires');
    v.setStencilMode('shadow', 1);
    for (let i = 0; i < list.length; i++) list[i].drawCutoutShadows(v, 'tires', 'core');
    v.flush();
    for (let i = 0; i < list.length; i++) list[i].drawCutoutShadows(v, 'tires', 'rim');
    v.setStencilMode('off');
  }

  // bushes
  drawWorldMeshes(v, 'low', BUSH_HEIGHT);

  drawExhaustSmoke(v, 0);

  // walls, then model parts (wall height sits between tires and bodies)
  drawWorldMeshes(v, 'wall', WALL_HEIGHT);
  // Flames have their own colors and cast no shadows; car bodies cover their bases.
  drawCutoutFlames(v, list);
  const levels = carModelLevels();
  const parts = carModelParts();
  let midSmokeDrawn = false;
  for (let li = 0; li < levels.length; li++) {
    const z = levels[li];
    if (!midSmokeDrawn && z >= EXHAUST_MID_Z) {
      drawExhaustSmoke(v, 1);
      midSmokeDrawn = true;
    }
    v.setHeight(z);
    for (let p = 0; p < parts.length; p++) {
      if ((parts[p].z || 0) !== z) continue;
      for (let i = 0; i < list.length; i++) list[i].drawCutoutPart(v, parts[p]);
    }
    let higher = false;
    for (let p = 0; p < parts.length; p++) if ((parts[p].z || 0) > z) higher = true;
    if (shadows && stencil && higher) {
      const ref = 2 + li;
      v.setStencilMode('receiver', ref);
      for (let i = 0; i < list.length; i++) list[i].markCutoutReceiver(v, z);
      v.setStencilMode('shadow', ref);
      for (let i = 0; i < list.length; i++) list[i].drawCutoutShadows(v, z, 'core');
      v.flush();
      for (let i = 0; i < list.length; i++) list[i].drawCutoutShadows(v, z, 'rim');
      v.setStencilMode('off');
    }
  }

  if (!midSmokeDrawn) drawExhaustSmoke(v, 1);
  drawExhaustSmoke(v, 2);

  // trees above cars
  drawWorldMeshes(v, 'tree', TREE_HEIGHT);

  v.setHeight(0);
  v.setStencilMode('off');
}

function render() {
  const effectiveZoom = zoomFactor + zoomEffect;
  const camInfo = camera.buildViewProjection(vgl.width, vgl.height, effectiveZoom, gameState === 'stopped');
  const clearColor = (camInfo.haze && camInfo.haze.strength > 0) ? CAMERA_HAZE_COLOR : CAMERA_SKY_COLOR;
  vgl.beginFrame(clearColor);

  // --- World Space (flat ground plane z = 0, projected by perspective camera) ---
  vgl.setCamera(camInfo.viewProj, {
    eye: camInfo.eye,
    maxDist: camInfo.maxDist,
    haze: camInfo.haze
  });

  vgl.useLayer('bg');
  // Baked raster background (grass, road, lane lines) with ground marks
  // (tire skids & explosion scorches) stamped on top
  vgl.drawTileLayer(trackMarksLayer);

  vgl.useLayer('walls');
  // Walls & start line
  // Wall cutouts are drawn by drawCutoutCars
  drawStartLine(vgl);

  if (guiLevel === 'debug') {
    drawPoints(vgl, preAngleInnerPoints, '#ff00ff99', null, 5);
    drawPoints(vgl, preAngleOuterPoints, '#ff00ff99', null, 5);
    drawPoints(vgl, preRoundInnerPoints, '#ffff0099', null, 3);
    drawPoints(vgl, preRoundOuterPoints, '#ffff0099', null, 3);
    for (let i = 0; i < centerPoints.length - 1; i++) {
      vgl.fillCircle(centerPoints[i].x, centerPoints[i].y, 2, '#ffffff', { segments: 8 });
    }
  }

  vgl.useLayer('world');
  // Trees/bushes (static vector mesh)
  // Trees/bushes are drawn as cutouts by drawCutoutCars

  if (guiLevel === 'debug') {
    cars.forEach(car => car.drawVelocityLine(vgl));
    drivers.forEach(driver => driver.drawTargetAngleLine(vgl));
  }

  // Poster-board cutout cars, drawn level by level across all cars:
  // ground shadows -> tires -> shadows on tires -> bodies -> shadows on bodies -> roofs -> fins
  drawCutoutCars(vgl);

  vgl.useLayer('fx');
  vgl.useLayer('fx');
  // Effects, pickups, bullets, sparks, explosions (glow via 'fx' bloom pass)
  for (let i = 0; i < bgEffects.length; i++) {
    const eff = bgEffects[i];
    if (!(eff instanceof Cloud)) eff.draw(vgl); // exhaust smoke is drawn in height bands
  }
  bgObjects.forEach(obj => obj.draw(vgl));
  fgObjects.forEach(obj => obj.draw(vgl));
  fgEffects.forEach(eff => eff.draw(vgl));

  // Switch back to flat 2D screen space for HUD
  vgl.clearCamera();
  vgl.useLayer('hud');

  // --- Slow-mo Radial Vignette Shader Pass ---
  if (simSpeedEffect < -0.1) {
    const intensity = Math.abs(simSpeedEffect) / Math.abs(minSimSpeedEffect);
    vgl.drawVignette(intensity * 0.5, '#000000');
  }

  // --- Screen-Space All-Vector HUD ---
  drawPlaces(vgl);

  if (guiLevel !== 'off') {
    const trackLengthMiles = (currentTrack.getTotalLength() / 5280).toFixed(2);

    const camPreset = camera.getPreset();
    vgl.fillRoundedRect(10, 10, 255, 78, 8, 'rgba(0, 0, 0, 0.6)');
    vgl.drawText(`FPS: ${fps.toFixed(1)} T: ${gameElapsedTime.toFixed(1)}s x${simSpeedFactor.toFixed(2)}`, 18, 26, {
      size: 10, color: '#ffffff', align: 'left', lineWidth: 1.3
    });
    vgl.drawText(`Zm: ${zoomFactor.toFixed(2)}[${camera.zoomLevel}] ${((((camera.rot % PI2) + PI2) % PI2) / PI * 180).toFixed(0)} Trk: ${trackLengthMiles}mi`, 18, 44, {
      size: 10, color: '#ffffff', align: 'left', lineWidth: 1.3
    });
    vgl.drawText(`Cam: ${camPreset.name} ${camPreset.speedBased ? Math.round(camera.getPitchDeg()) : camPreset.pitchDeg}d [T] Shd[H] ${SHADOWS_ENABLED ? 'on' : 'off'}`, 18, 62, {
      size: 10, color: '#88eeff', align: 'left', lineWidth: 1.3
    });
    vgl.drawText(`${shaderStatusText()}  [G] [ ]`, 18, 80, {
      size: 10, color: '#ffff88', align: 'left', lineWidth: 1.3
    });

    const boxWidth = 210;
    const boxX = 10;
    let currentY = 96;

    allCars.forEach((car, index) => {
      const boxMargin = 8;
      const liveBoxHeight = 40;
      const deadBoxHeight = 20;

      if (car.dead) {
        vgl.fillRoundedRect(boxX, currentY, boxWidth, deadBoxHeight, 8, 'rgba(0, 0, 0, 0.4)');
        vgl.strokeRoundedRect(boxX, currentY, boxWidth, deadBoxHeight, 8, car.color, 2);

        const driver = car.driver;
        vgl.drawText(`${driver.state} ${driver.substate}`, boxX + boxWidth / 2, currentY + deadBoxHeight / 2 + 4, {
          size: 10, color: stateColors[driver.state] || '#cccccc', align: 'center', lineWidth: 1.3
        });
        currentY += deadBoxHeight + boxMargin;
      } else {
        vgl.fillRoundedRect(boxX, currentY, boxWidth, liveBoxHeight, 10, 'rgba(0, 0, 0, 0.4)');
        vgl.strokeRoundedRect(boxX, currentY, boxWidth, liveBoxHeight, 10, car.color, 2);

        if (camera.followCar && camera.followCar.index === index) {
          const iconSize = 10;
          const iconX = boxX + 2;
          const iconY = currentY;
          const tri = [
            { x: iconX, y: iconY },
            { x: iconX + iconSize, y: iconY + iconSize / 2 },
            { x: iconX, y: iconY + iconSize }
          ];
          vgl.fillConvexPolygon(tri, '#ffffff');
          vgl.strokePolyline(tri, '#00000044', 2, { closed: true });
        }

        // Steering wheel gauge
        const steerCenterX = boxX + 25;
        const steerCenterY = currentY + liveBoxHeight / 2;
        const steerRadius = 15;

        vgl.strokeCircle(steerCenterX, steerCenterY, steerRadius, '#776644', 2);

        const steerAngle = -car.steeringAngle - PI / 2;
        for (let sti = -1; sti < 2; sti++) {
          const wheelAngle = -car.steeringAngle * 3 - PI * 1.5 + 2 * sti;
          const steerEndX = steerCenterX + Math.cos(wheelAngle) * steerRadius;
          const steerEndY = steerCenterY + Math.sin(wheelAngle) * steerRadius;
          vgl.line(steerCenterX, steerCenterY, steerEndX, steerEndY, '#776644', 3);
        }

        vgl.fillCircle(steerCenterX, steerCenterY, 5, '#776644');

        const steerStX = steerCenterX + Math.cos(steerAngle) * steerRadius * 0.5;
        const steerStY = steerCenterY + Math.sin(steerAngle) * steerRadius * 0.5;
        const steerEndX = steerCenterX + Math.cos(steerAngle) * (steerRadius + 2);
        const steerEndY = steerCenterY + Math.sin(steerAngle) * (steerRadius + 2);
        vgl.line(steerStX, steerStY, steerEndX, steerEndY, '#ff8833', 2);

        // Brake / Gas / Grip bars
        const barWidth = 6;
        const barHeight = 30;
        const brakeX = steerCenterX + steerRadius + barWidth;
        const brakeY = steerCenterY - barHeight / 2;
        vgl.fillRect(brakeX, brakeY + barHeight * (1 - car.brake), barWidth, barHeight * car.brake, '#ff8855');
        vgl.strokeRect(brakeX, brakeY, barWidth, barHeight, 'white', 1);

        const gasX = brakeX + barWidth + 5;
        vgl.fillRect(gasX, brakeY + barHeight * (1 - car.gas), barWidth, barHeight * car.gas, '#aa33ff');
        vgl.strokeRect(gasX, brakeY, barWidth, barHeight, 'white', 1);

        const gripX = gasX + barWidth + 4;
        const gripY = steerCenterY - barHeight / 2;
        vgl.fillRect(gripX, gripY, barWidth, barHeight, '#ff0000');
        vgl.fillRect(gripX, gripY + barHeight * (1 - car.grip), barWidth, barHeight * car.grip, '#aaaacc');

        // Speedometer arc + needle
        const speedCenterX = gripX + barWidth + 20;
        const speedCenterY = steerCenterY;
        const speedRadius = 15;
        vgl.strokeArc(speedCenterX, speedCenterY, speedRadius, PI, PI2, 'white', 1);

        const speedFraction = car.currentSpeed / 450;
        const speedAngle = PI * (1 + speedFraction);
        const speedEndX = speedCenterX + Math.cos(speedAngle) * speedRadius;
        const speedEndY = speedCenterY + Math.sin(speedAngle) * speedRadius;
        vgl.line(speedCenterX, speedCenterY, speedEndX, speedEndY, 'orange', 2);

        // RPM pie gauge
        const accCenterX = gripX + barWidth + 4;
        const accCenterY = steerCenterY + 15;
        const accRadius = 10;
        const accFraction = car.engineFreq / car.engineFreqMax;
        const accAngle = (PI / 2) * accFraction;
        vgl.strokeArc(accCenterX, accCenterY, accRadius, 0, -PI / 2, '#ffff00', 1, { ccw: true });
        vgl.fillArc(accCenterX, accCenterY, accRadius, 0, -accAngle, '#cccc00', { ccw: true });

        // MPH readout
        vgl.drawText(String(Math.round(car.currentSpeed * toMPH)), speedCenterX + 6, speedCenterY + speedRadius, {
          size: 9, color: 'white', align: 'center', lineWidth: 1.2
        });

        // Health pips
        const healthX = speedCenterX + speedRadius + 4;
        const healthY = steerCenterY - barHeight / 2;
        const healthBarWidth = barWidth - 2;
        const healthBarHeight = barHeight / car.maxHealth;
        for (let i = 0; i < car.maxHealth; i++) {
          const hCol = i < car.health
            ? (car.health > 4 ? '#00ff00' : car.health > 2 ? '#ffff33' : '#ff3333')
            : '#cccccc44';
          vgl.fillRoundedRect(
            healthX,
            healthY + 1 + (car.maxHealth - 1 - i) * healthBarHeight,
            healthBarWidth,
            healthBarHeight - 2,
            2,
            hCol
          );
        }

        // Ammo grid
        const ammoX = healthX + healthBarWidth + 4;
        const ammoY = healthY;
        const cols = 3;
        const rows = Math.ceil(car.maxAmmo / cols);
        const ammoBarWidth = (barWidth * 1.5) / cols;
        const ammoBarHeight = barHeight / rows;
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            const ammoIndex = row * cols + col;
            if (ammoIndex < car.ammo) {
              vgl.fillRect(
                ammoX + ammoBarWidth * col,
                ammoY + 1 + (rows - 1 - row) * ammoBarHeight,
                ammoBarWidth - 1,
                ammoBarHeight - 1,
                '#ff8800'
              );
            }
          }
        }

        // Bomb pips
        const bombsX = ammoX + ammoBarWidth + 8;
        const bombsY = ammoY;
        const bombsBarWidth = barWidth - 2;
        const bombsBarHeight = barHeight / car.maxBombs;
        for (let i = 0; i < car.maxBombs; i++) {
          if (i < car.bombs) {
            vgl.fillRoundedRect(
              bombsX,
              bombsY + 2 + (car.maxBombs - 1 - i) * bombsBarHeight,
              bombsBarWidth,
              bombsBarHeight - 3,
              2,
              '#0066ff'
            );
          }
        }

        // AI state label
        const driver = car.driver;
        const stCol = stateColors[driver.state] || '#cccccc';
        vgl.drawText(`${driver.state}`, bombsX + 39, speedCenterY - 4, {
          size: 9, color: stCol, align: 'center', lineWidth: 1.2
        });
        vgl.drawText(`${driver.substate}`, bombsX + 39, speedCenterY + 12, {
          size: 9, color: stCol, align: 'center', lineWidth: 1.2
        });

        currentY += liveBoxHeight + boxMargin;
      }
    });
  }

  // --- Mini-map (bottom right) ---
  const miniMapSize = 160;
  const miniMapCenterX = trackBoundingBox.minX + trackBoundingBox.width / 2;
  const miniMapCenterY = trackBoundingBox.minY + trackBoundingBox.height / 2;
  const miniMapScale = Math.min(
    miniMapSize / trackBoundingBox.width,
    miniMapSize / trackBoundingBox.height
  );
  const miniMapWidth = trackBoundingBox.width * miniMapScale;
  const miniMapHeight = trackBoundingBox.height * miniMapScale;
  const miniMapX = vgl.width - miniMapWidth - 10;
  const miniMapY = vgl.height - miniMapHeight - 10;

  vgl.save();
  vgl.translate(miniMapX + miniMapWidth / 2, miniMapY + miniMapHeight / 2);
  vgl.scale(miniMapScale, -miniMapScale);
  vgl.translate(-miniMapCenterX, -miniMapCenterY);

  vgl.strokePolyline(centerPoints, '#ffffff77', 5 / miniMapScale, { closed: false, join: 'bevel' });
  vgl.strokePolyline(centerPoints, '#333333', 3 / miniMapScale, { closed: false, join: 'bevel' });
  vgl.fillCircle(centerPoints[0].x, centerPoints[0].y, 2 / miniMapScale, '#ffcc00', { segments: 12 });

  if (placeArray.length > 0) {
    const leadCar = placeArray[0];
    vgl.fillCircle(leadCar.x, leadCar.y, 5 / miniMapScale, leadCar.bodyColor, { segments: 16 });
    vgl.strokeCircle(leadCar.x, leadCar.y, 5 / miniMapScale, leadCar.color, 1.5 / miniMapScale, { segments: 16 });
  }
  vgl.restore();

  // --- Title / Pause Overlay ---
  if (gameState === 'stopped') {
    drawTitleScreen(vgl);
    vgl.drawText('[Enter] to Start Race', vgl.width / 2, vgl.height - 50, {
      size: 28,
      color: '#ffffff',
      lineWidth: 3.2,
      align: 'center',
      shadow: { color: '#000000aa', blur: 2, offsetX: 4, offsetY: 4 }
    });
  } else if (gameState === 'paused') {
    vgl.drawText('Paused - [Space] to Resume', vgl.width / 2, vgl.height - 50, {
      size: 28,
      color: '#ffffff',
      lineWidth: 3.2,
      align: 'center',
      shadow: { color: '#000000aa', blur: 2, offsetX: 4, offsetY: 4 }
    });
  }

  // --- Race Countdown Lights ---
  if (gameState === 'running') {
    raceState.draw(vgl);
  }

  if (shaderNoticeTimer > 0 && guiLevel === 'off') {
    vgl.useLayer('hud');
    vgl.drawText(shaderStatusText(), 18, 26, {
      size: 12, color: '#ffff88', align: 'left', lineWidth: 1.5
    });
  }
  if (cameraNoticeTimer > 0) {
    vgl.useLayer('hud');
    const ny = (guiLevel === 'off') ? (shaderNoticeTimer > 0 ? 48 : 26) : 104;
    const nx = (guiLevel === 'off') ? 18 : 275;
    vgl.drawText(cameraNoticeText, nx, ny, {
      size: 13, color: '#88eeff', align: 'left', lineWidth: 1.6,
      shadow: { color: '#000000cc', blur: 1, offsetX: 1, offsetY: 1 }
    });
  }

  vgl.endFrame();
}

function gameLoop() {
  const currentTime = performance.now();
  let deltaTimeMs = Math.min(currentTime - lastUpdateTime, 100);
  if (gameState === 'paused' || gameState === 'stopped') {
    deltaTimeMs = 0;
  }

  deltaTimeMs *= Math.max(0.1, simSpeedFactor + simSpeedEffect);
  lastDeltaTime = deltaTimeMs / 1000;

  update(lastDeltaTime);

  lastUpdateTime = currentTime;
  setTimeout(gameLoop, updateInterval);
}

function animate(time) {
  const realDt = Math.min((time - lastTime) / 1000, 0.1);
  if (cameraNoticeTimer > 0) cameraNoticeTimer = Math.max(0, cameraNoticeTimer - realDt);
  lastTime = time;

  frameCount++;  
  if (time - lastFPSUpdate >= 1000) {
    fps = frameCount / ((time - lastFPSUpdate) / 1000);
    frameCount = 0;
    lastFPSUpdate = time;
  }

  render();

  requestAnimationFrame(animate);
}

sound = null;

cars = [];
allCars = [];
deadCars = [];
drivers = [];
bgEffects = [];
fgEffects = [];
bgObjects = [];
fgObjects = [];

resetTrack();

camera = new Camera(0, 0);
camera.updateZoomLevel('title');

raceState = new RaceState();

lastTime = performance.now();
lastUpdateTime = performance.now();

setTimeout(gameLoop, updateInterval);
requestAnimationFrame(animate);
