/*
 * track_generators.js - Pluggable Track Generator Interface & Default Loop Generator
 *
 * Contract for any track generator registered with TrackGenerators.register(id, gen):
 *   gen = {
 *     id: 'loop',
 *     name: 'Closed Circuit',
 *     isLoop: true,
 *     generate(options) -> TrackData
 *   }
 *
 * TrackData returned by generate(options):
 *   {
 *     id,               // generator id
 *     name,             // display name
 *     isLoop,           // true for closed circuits, false for endless / point-to-point roads
 *     centerPoints,     // [{ x, y, angle, width, index, angleToNext }, ...]
 *     outerPoints,      // [{ x, y, angle, index, angleToNext }, ...]
 *     innerPoints,      // [{ x, y, angle, index, angleToNext }, ...]
 *     bounds,           // { minX, minY, maxX, maxY, width, height, centerX, centerY }
 *     startLine,        // { p1, p2, centerX, centerY, angle, perpAngle, width }
 *     bushes,           // [{ type, x, y, size, rotation, seed }, ...] trees & bushes (size = canopy radius)
 *     debug,            // optional intermediate point arrays for debug view
 *     getStartGrid(numCars), // -> [{ x, y, angle, segmentNum, prevSegmentNum }, ...]
 *     getTotalLength(),      // -> total centerline length in world units
 *     maxRoadWidth,     // widest actual road width (outer wall to inner wall), world units
 *     minRoadWidth,     // narrowest actual road width
 *     avgRoadWidth      // average actual road width
 *     (width stats are optional; consumers should fall back to measuring the walls)
 *   }
 *
 * Compatibility: Chrome 109+, classic <script> global scope.
 * Code Format: 2-space indentation.
 */

(function (global) {
  'use strict';

  const PI = Math.PI;
  const PI2 = Math.PI * 2;

  function _clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function _angleDiff(a1, a2) {
    let diff = (a2 - a1) % PI2;
    if (diff > PI) diff -= PI2;
    if (diff < -PI) diff += PI2;
    return diff;
  }

  function _lineLineIntersect(x1, y1, x2, y2, x3, y3, x4, y4) {
    const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (Math.abs(denom) < 1e-6) return null;
    const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom;
    const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      return {
        x: x1 + t * (x2 - x1),
        y: y1 + t * (y2 - y1)
      };
    }
    return null;
  }

  function calculateAngle(p1, p2, p3) {
    const v1x = p1.x - p2.x;
    const v1y = p1.y - p2.y;
    const v2x = p3.x - p2.x;
    const v2y = p3.y - p2.y;
    const dot = v1x * v2x + v1y * v2y;
    const mag1 = Math.sqrt(v1x * v1x + v1y * v1y);
    const mag2 = Math.sqrt(v2x * v2x + v2y * v2y);
    const cosTheta = dot / (mag1 * mag2);
    return Math.acos(Math.max(-1, Math.min(1, cosTheta)));
  }

  function calculateBisectorDirection(prev, curr, next, centerX, centerY) {
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;

    const mag1 = Math.hypot(v1x, v1y);
    const mag2 = Math.hypot(v2x, v2y);

    const u1x = v1x / mag1;
    const u1y = v1y / mag1;
    const u2x = v2x / mag2;
    const u2y = v2y / mag2;

    let bx = u1x + u2x;
    let by = u1y + u2y;
    const magB = Math.hypot(bx, by);
    bx /= magB || 1;
    by /= magB || 1;

    const toCenterX = centerX - curr.x;
    const toCenterY = centerY - curr.y;
    const dotProduct = bx * toCenterX + by * toCenterY;

    if (dotProduct < 0) {
      bx = -bx;
      by = -by;
    }

    return { x: bx, y: by };
  }

  function calculateTrackBoundingBox(points) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < points.length; i++) {
      const point = points[i];
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }

    return {
      minX: minX,
      minY: minY,
      maxX: maxX,
      maxY: maxY,
      width: maxX - minX,
      height: maxY - minY,
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2
    };
  }

  function createClosedTrack(centerX, centerY, baseRadiusX, baseRadiusY, segments, minAngle, minWidth, maxWidth) {
    const points = [];
    let totalAngle = 0;
    const targetAngle = 2 * PI;
    const baseAngleStep = (2 * PI) / segments;
    let lastAngle = 0;
    let lastRadiusX = baseRadiusX;
    let lastRadiusY = baseRadiusY;

    const FULL_RANDOM_RANGE = 0.35;
    const BASE_MAX_SWING = 0.08;
    const MAX_SWING_ADJUST = 2;
    const BIAS_STRENGTH = 0.0005;
    const FINAL_ANGLE_THRESHOLD = PI / 4;

    let firstRadiusX, firstRadiusY;
    const midWidth = minWidth + (maxWidth - minWidth) / 2;
    let width = midWidth;

    while (totalAngle < targetAngle - baseAngleStep) {
      const angleVariation = (Math.random() * 0.1 + 0.05) * baseAngleStep;
      let angleStep = baseAngleStep - angleVariation;
      const remainingAngle = targetAngle - totalAngle;
      angleStep = Math.min(angleStep, remainingAngle);

      const remAngRatio = 1 - (remainingAngle / FINAL_ANGLE_THRESHOLD);
      const angle = lastAngle + angleStep;
      totalAngle += angleStep;

      const swingFactor = angleStep / baseAngleStep;
      const MAX_SWING = BASE_MAX_SWING * (1 + (swingFactor - 1) * MAX_SWING_ADJUST);

      const fullRandomX = (Math.random() - 0.5) * 2 * FULL_RANDOM_RANGE;
      const fullRandomY = (Math.random() - 0.5) * 2 * FULL_RANDOM_RANGE;
      const targetRadiusX = baseRadiusX * (1 + fullRandomX);
      const targetRadiusY = baseRadiusY * (1 + fullRandomY);

      const minRadiusX = lastRadiusX * (1 - MAX_SWING);
      const maxRadiusX = lastRadiusX * (1 + MAX_SWING);
      const minRadiusY = lastRadiusY * (1 - MAX_SWING);
      const maxRadiusY = lastRadiusY * (1 + MAX_SWING);
      let radiusX = Math.max(minRadiusX, Math.min(maxRadiusX, targetRadiusX));
      let radiusY = Math.max(minRadiusY, Math.min(maxRadiusY, targetRadiusY));

      if (points.length === 0) {
        firstRadiusX = radiusX;
        firstRadiusY = radiusY;
      } else if (remainingAngle <= FINAL_ANGLE_THRESHOLD) {
        const distanceX = firstRadiusX - radiusX;
        const distanceY = firstRadiusY - radiusY;
        const targetBiasX = Math.abs(distanceX) / (MAX_SWING * firstRadiusX);
        const targetBiasY = Math.abs(distanceY) / (MAX_SWING * firstRadiusY);
        const finalBiasX = Math.min(1, targetBiasX);
        const finalBiasY = Math.min(1, targetBiasY);
        const biasX = BIAS_STRENGTH + (finalBiasX - BIAS_STRENGTH) * remAngRatio;
        const biasY = BIAS_STRENGTH + (finalBiasY - BIAS_STRENGTH) * remAngRatio;

        radiusX = radiusX + distanceX * biasX;
        radiusY = radiusY + distanceY * biasY;
      } else {
        const biasRamp = 1 - Math.min(1, remainingAngle / (4 * FINAL_ANGLE_THRESHOLD));
        const dynamicBias = BIAS_STRENGTH * (1 + biasRamp);
        radiusX = radiusX + (baseRadiusX - radiusX) * dynamicBias;
        radiusY = radiusY + (baseRadiusY - radiusY) * dynamicBias;
      }

      const x = centerX + radiusX * Math.cos(angle);
      const y = centerY + radiusY * Math.sin(angle);

      if (Math.abs(_angleDiff(lastAngle, angle)) < 0.18) {
        width = _clamp(width * (0.8 + Math.random() * 0.4), minWidth, maxWidth);
      } else {
        width = _clamp(width * (0.95 + Math.random() * 0.1), minWidth, maxWidth);
        width += (midWidth - width) * 0.15;
      }

      points.push({ x: x, y: y, angle: angle, width: width });
      lastAngle = angle;
      lastRadiusX = radiusX;
      lastRadiusY = radiusY;

      if (totalAngle >= targetAngle - 0.01) break;
    }

    // Rotate so longest segment is last (clean start straight)
    let longestSegmentLength = 0;
    let longestSegmentIndex = 0;
    for (let i = 0; i < points.length; i++) {
      const curr = points[i];
      const next = points[(i + 1) % points.length];
      const segmentLength = Math.hypot(next.x - curr.x, next.y - curr.y);
      next.length = segmentLength;
      if (segmentLength > longestSegmentLength) {
        longestSegmentLength = segmentLength;
        longestSegmentIndex = i;
      }
    }

    if (longestSegmentIndex !== points.length - 1 && points.length > 1) {
      const shiftAmount = longestSegmentIndex + 1;
      const rotatedPoints = points.slice(shiftAmount).concat(points.slice(0, shiftAmount));
      points.length = 0;
      for (let i = 0; i < rotatedPoints.length; i++) points.push(rotatedPoints[i]);
    }

    points.push(Object.assign({}, points[0]));
    return points;
  }

  function adjustPointsForAngle(points, minAngle, centerX, centerY) {
    for (let i = 2; i < points.length - 1; i++) {
      const angleRad = calculateAngle(points[i - 2], points[i - 1], points[i]);
      if (angleRad < minAngle) {
        const prev = points[i - 2];
        const curr = points[i - 1];
        const next = points[i];

        const bisector = calculateBisectorDirection(prev, curr, next, centerX, centerY);
        const targetAngle = minAngle + (Math.random() * 10 * PI / 180);

        const v1x = prev.x - curr.x;
        const v1y = prev.y - curr.y;
        const v2x = next.x - curr.x;
        const v2y = next.y - curr.y;
        const crossProduct = v1x * v2y - v1y * v2x;
        const isConvex = crossProduct > 0;

        const a = Math.hypot(v2x, v2y);
        const b = Math.hypot(v1x, v1y);
        const baseDistance = Math.min(a, b) * 0.5;

        const angleDiffVal = targetAngle - angleRad;
        let distance = baseDistance * Math.tan(angleDiffVal / 2);

        const maxDistance = Math.min(a, b) * 0.5;
        distance = Math.max(-maxDistance, Math.min(maxDistance, distance));
        distance = isConvex ? Math.abs(distance) : -Math.abs(distance);

        points[i - 1].x = curr.x + bisector.x * distance;
        points[i - 1].y = curr.y + bisector.y * distance;
        points[i - 1].angle = Math.atan2(points[i - 1].y - centerY, points[i - 1].x - centerX);
      }
    }
    return points;
  }

  function roundPoints(points, centerX, centerY, angleThreshold, distanceOffset) {
    const thresh = angleThreshold !== undefined ? angleThreshold : 130;
    const offset = distanceOffset !== undefined ? distanceOffset : 0.2;
    let i = 0;
    while (i < points.length - 1) {
      const prev = points[(i - 1 + points.length - 1) % (points.length - 1)];
      const curr = points[i];
      const next = points[(i + 1) % (points.length - 1)];

      const angleRad = calculateAngle(prev, curr, next);

      if (angleRad < thresh) {
        const toPrevX = prev.x - curr.x;
        const toPrevY = prev.y - curr.y;
        const toNextX = next.x - curr.x;
        const toNextY = next.y - curr.y;

        const distToPrev = Math.hypot(toPrevX, toPrevY);
        const distToNext = Math.hypot(toNextX, toNextY);

        const normToPrevX = distToPrev > 0 ? toPrevX / distToPrev : 0;
        const normToPrevY = distToPrev > 0 ? toPrevY / distToPrev : 0;
        const normToNextX = distToNext > 0 ? toNextX / distToNext : 0;
        const normToNextY = distToNext > 0 ? toNextY / distToNext : 0;

        const offsetDist = ((distToPrev + distToNext) / 2) * offset;
        const pointToPrev = {
          x: curr.x + normToPrevX * offsetDist,
          y: curr.y + normToPrevY * offsetDist,
          width: curr.width
        };
        if (curr.centerIdx !== undefined) pointToPrev.centerIdx = curr.centerIdx;
        const pointToNext = {
          x: curr.x + normToNextX * offsetDist,
          y: curr.y + normToNextY * offsetDist,
          width: curr.width
        };
        if (curr.centerIdx !== undefined) pointToNext.centerIdx = curr.centerIdx;

        points.splice(i, 1, pointToPrev, pointToNext);
        i += 2;
      } else {
        i += 1;
      }
    }

    points[points.length - 1] = Object.assign({}, points[0]);
    return points;
  }

  function _ringArea(ring) {
    let s = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      s += a.x * b.y - b.x * a.y;
    }
    return s / 2;
  }

  function _ringPerimeter(ring) {
    let s = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      s += Math.hypot(b.x - a.x, b.y - a.y);
    }
    return s;
  }

  function _toRing(points) {
    const ring = [];
    if (!points || points.length === 0) return ring;
    const closed = points.length > 1 &&
      Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y) < 1e-6;
    const last = closed ? points.length - 1 : points.length;
    for (let i = 0; i < last; i++) ring.push(points[i]);
    return ring;
  }

  function _fromRing(ring) {
    const out = ring.map(p => Object.assign({}, p));
    if (out.length) out.push(Object.assign({}, out[0]));
    return out;
  }

  // Drop consecutive (and wrap-around) points that collapsed onto each other,
  // plus hairpin spikes where the polyline goes out and immediately comes back.
  function dedupeRing(ring, eps) {
    const tol = eps !== undefined ? eps : 0.75;
    if (ring.length < 3) return ring.slice();
    let out = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      if (out.length && Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) < tol) continue;
      out.push(p);
    }
    if (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < tol) {
      out.pop();
    }

    let guard = 0;
    let changed = true;
    while (changed && guard++ < 40 && out.length > 3) {
      changed = false;
      for (let i = 0; i < out.length; i++) {
        const prev = out[(i - 1 + out.length) % out.length];
        const curr = out[i];
        const next = out[(i + 1) % out.length];
        const v1x = curr.x - prev.x;
        const v1y = curr.y - prev.y;
        const v2x = next.x - curr.x;
        const v2y = next.y - curr.y;
        const m1 = Math.hypot(v1x, v1y);
        const m2 = Math.hypot(v2x, v2y);
        if (m1 < tol || m2 < tol) {
          out.splice(i, 1);
          changed = true;
          break;
        }
        const dot = (v1x * v2x + v1y * v2y) / (m1 * m2);
        const back = Math.hypot(next.x - prev.x, next.y - prev.y);
        if (dot < -0.995 && back < Math.max(tol, 0.2 * (m1 + m2))) {
          out.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    return out;
  }

  // Segment intersection. Returns the point when the segments meet, including
  // endpoint touches. Parallel / collinear overlaps are ignored.
  function _segmentsMeet(a, b, c, d) {
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    const sx = d.x - c.x;
    const sy = d.y - c.y;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) return null;
    const qx = c.x - a.x;
    const qy = c.y - a.y;
    const t = (qx * sy - qy * sx) / den;
    const u = (qx * ry - qy * rx) / den;
    const eps = 1e-7;
    if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null;
    const tc = Math.max(0, Math.min(1, t));
    return { x: a.x + tc * rx, y: a.y + tc * ry, t: tc, u: Math.max(0, Math.min(1, u)) };
  }

  function _findRingIntersection(ring) {
    const n = ring.length;
    if (n < 4) return null;
    for (let i = 0; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      for (let j = i + 1; j < n; j++) {
        if (j === i + 1) continue;
        if (i === 0 && j === n - 1) continue;
        const c = ring[j];
        const d = ring[(j + 1) % n];
        const hit = _segmentsMeet(a, b, c, d);
        if (!hit) continue;
        // Ignore a touch that is only the shared vertex of segments that are
        // adjacent the other way around (shouldn't happen) — adjacent pairs
        // are already skipped. A non-adjacent touch is a pinch and is kept.
        return { i: i, j: j, p: hit };
      }
    }
    return null;
  }

  function _keepMainLoop(ring, hit) {
    const n = ring.length;
    const i = hit.i;
    const j = hit.j;
    const P = Object.assign({}, ring[(i + 1) % n], { x: hit.p.x, y: hit.p.y });
    // Section tags: the crossing point records the centerIdx range swallowed by the removed loop
    if (ring[i].centerIdx !== undefined) {
      const loop1Idx = [];
      for (let k = i + 1; k <= j; k++) if (ring[k].centerIdx !== undefined) loop1Idx.push(ring[k].centerIdx);
      const loop2Idx = [];
      for (let k = j + 1; k < n; k++) if (ring[k].centerIdx !== undefined) loop2Idx.push(ring[k].centerIdx);
      for (let k = 0; k <= i; k++) if (ring[k].centerIdx !== undefined) loop2Idx.push(ring[k].centerIdx);
      const a1 = Math.abs(_ringArea([P].concat(ring.slice(i + 1, j + 1))));
      const a2 = Math.abs(_ringArea([P].concat(ring.slice(j + 1), ring.slice(0, i + 1))));
      let keep1;
      if (Math.abs(a1 - a2) > 1e-3) keep1 = a1 >= a2;
      else keep1 = _ringPerimeter([P].concat(ring.slice(i + 1, j + 1))) >= _ringPerimeter([P].concat(ring.slice(j + 1), ring.slice(0, i + 1)));
      const gone = keep1 ? loop2Idx : loop1Idx;
      if (gone.length) {
        P.centerIdxFrom = Math.min.apply(null, gone);
        P.centerIdxTo = Math.max.apply(null, gone);
      }
      if (P.centerIdx === undefined) P.centerIdx = ring[i].centerIdx;
    }

    const loop1 = [P];
    for (let k = i + 1; k <= j; k++) loop1.push(ring[k]);

    const loop2 = [P];
    for (let k = j + 1; k < n; k++) loop2.push(ring[k]);
    for (let k = 0; k <= i; k++) loop2.push(ring[k]);

    const a1 = Math.abs(_ringArea(loop1));
    const a2 = Math.abs(_ringArea(loop2));
    if (Math.abs(a1 - a2) > 1e-3) return a1 >= a2 ? loop1 : loop2;
    return _ringPerimeter(loop1) >= _ringPerimeter(loop2) ? loop1 : loop2;
  }

  // Keep the original start vertex (index 0) as the first point when it
  // survived; otherwise put the closest point on the cleaned ring there so
  // the start line and starting grid stay aligned.
  function _restoreStart(ring, start) {
    if (!ring.length || !start) return ring;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const d = Math.hypot(ring[i].x - start.x, ring[i].y - start.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (bestD < 1.0) {
      if (best === 0) return ring;
      return ring.slice(best).concat(ring.slice(0, best));
    }

    let bestSeg = 0;
    let bestT = 0;
    let bestDist = Infinity;
    let proj = null;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((start.x - a.x) * dx + (start.y - a.y) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + t * dx;
      const py = a.y + t * dy;
      const d = Math.hypot(start.x - px, start.y - py);
      if (d < bestDist) {
        bestDist = d;
        bestSeg = i;
        bestT = t;
        proj = { x: px, y: py };
      }
    }
    if (!proj) return ring;

    if (bestT < 1e-6) {
      return ring.slice(bestSeg).concat(ring.slice(0, bestSeg));
    }
    if (bestT > 1 - 1e-6) {
      const idx = (bestSeg + 1) % ring.length;
      return ring.slice(idx).concat(ring.slice(0, idx));
    }
    const inserted = Object.assign({}, ring[bestSeg], { x: proj.x, y: proj.y });
    const combined = ring.slice(0, bestSeg + 1).concat([inserted], ring.slice(bestSeg + 1));
    const idx = bestSeg + 1;
    return combined.slice(idx).concat(combined.slice(0, idx));
  }

  // Remove self-intersection loops from a closed polyline. Each crossing splits
  // the ring into two sub-loops; the smaller pinch loop is discarded and the
  // main perimeter is kept. Repeats until the ring is simple.
  function removeSelfIntersections(points) {
    if (!points || points.length < 4) return points;
    const start = { x: points[0].x, y: points[0].y };
    let ring = dedupeRing(_toRing(points));
    let guard = 0;
    while (guard++ < 300 && ring.length >= 4) {
      const hit = _findRingIntersection(ring);
      if (!hit) break;
      ring = dedupeRing(_keepMainLoop(ring, hit));
    }
    ring = dedupeRing(ring);
    ring = _restoreStart(ring, start);
    return _fromRing(ring);
  }

  function _infiniteLineIntersect(x1, y1, x2, y2, x3, y3, x4, y4) {
    const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (Math.abs(den) < 1e-9) return null;
    const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
    return { x: x1 + t * (x2 - x1), y: y1 + t * (y2 - y1) };
  }

  // Offset a closed centerline by each point's half-width using miter joins
  // (intersection of the two adjacent offset edges). offsetDir +1 = outer wall,
  // -1 = inner wall. Side is chosen from the ring winding so concave bends
  // offset to the correct side. Long miters are clamped. Self-intersection
  // loops are removed afterwards.
  function generateOffsetPoints(points, offsetDir, minAngle, centerX, centerY) {
    const ringLen = points.length - 1;
    if (ringLen < 3) return points.map(p => Object.assign({}, p));

    let area = 0;
    for (let i = 0; i < ringLen; i++) {
      const a = points[i];
      const b = points[(i + 1) % ringLen];
      area += a.x * b.y - b.x * a.y;
    }
    const ccw = area >= 0;
    const wantInward = offsetDir < 0;
    // Left normal points to the interior of a CCW ring.
    const leftIsInward = ccw ? 1 : -1;
    const side = wantInward ? leftIsInward : -leftIsInward;

    const newPoints = [];
    for (let i = 0; i < ringLen; i++) {
      const curr = points[i];
      const prev = points[(i - 1 + ringLen) % ringLen];
      const next = points[(i + 1) % ringLen];
      const dist = ((curr.width != null ? curr.width : 200) / 2);

      let d1x = curr.x - prev.x;
      let d1y = curr.y - prev.y;
      let d2x = next.x - curr.x;
      let d2y = next.y - curr.y;
      const m1 = Math.hypot(d1x, d1y);
      const m2 = Math.hypot(d2x, d2y);

      let nx;
      let ny;
      if (m1 < 1e-8 || m2 < 1e-8) {
        const bisector = calculateBisectorDirection(prev, curr, next, centerX, centerY);
        const offsetDistance = dist * offsetDir;
        nx = curr.x - bisector.x * offsetDistance;
        ny = curr.y - bisector.y * offsetDistance;
      } else {
        d1x /= m1;
        d1y /= m1;
        d2x /= m2;
        d2y /= m2;
        const n1x = -d1y * side;
        const n1y = d1x * side;
        const n2x = -d2y * side;
        const n2y = d2x * side;

        const p1x = curr.x + n1x * dist;
        const p1y = curr.y + n1y * dist;
        const p2x = curr.x + n2x * dist;
        const p2y = curr.y + n2y * dist;
        const hit = _infiniteLineIntersect(p1x, p1y, p1x + d1x, p1y + d1y, p2x, p2y, p2x + d2x, p2y + d2y);

        let ax = n1x + n2x;
        let ay = n1y + n2y;
        let am = Math.hypot(ax, ay);
        if (am < 1e-8) {
          ax = n1x;
          ay = n1y;
          am = Math.hypot(ax, ay) || 1;
        }
        const fallbackX = curr.x + (ax / am) * dist;
        const fallbackY = curr.y + (ay / am) * dist;

        if (!hit) {
          nx = fallbackX;
          ny = fallbackY;
        } else {
          nx = hit.x;
          ny = hit.y;
          const miterLen = Math.hypot(nx - curr.x, ny - curr.y);
          const sideDot = (nx - curr.x) * ax + (ny - curr.y) * ay;
          const miterLimit = 3.0 * dist;
          if (!(sideDot > 0) || !isFinite(miterLen)) {
            nx = fallbackX;
            ny = fallbackY;
          } else if (miterLen > miterLimit) {
            nx = curr.x + (nx - curr.x) * (miterLimit / miterLen);
            ny = curr.y + (ny - curr.y) * (miterLimit / miterLen);
          }
        }
      }

      newPoints.push({
        x: nx,
        y: ny,
        angle: Math.atan2(ny - centerY, nx - centerX),
        width: curr.width,
        centerIdx: i
      });
    }

    newPoints.push(Object.assign({}, newPoints[0]));
    return removeSelfIntersections(newPoints);
  }

  function addPointData(points) {
    const ringLen = points.length - 1;
    for (let i = 0; i < points.length; i++) {
      points[i].index = i;
      const nextIdx = (i + 1) % ringLen;
      const dx = points[nextIdx].x - points[i].x;
      const dy = points[nextIdx].y - points[i].y;
      points[i].angleToNext = Math.atan2(dy, dx);
    }
    points[points.length - 1].index = points[0].index;
    points[points.length - 1].angleToNext = points[0].angleToNext;
  }

  // Distance from point (px, py) to the polyline through points.
  function _pointToPolylineDist(px, py, points) {
    let best = Infinity;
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

  // Measure the actual road width at each centerline point as the distance to the
  // nearest outer wall plus the distance to the nearest inner wall. Works for any
  // generator regardless of how many points each wall ring has.
  function measureRoadWidths(centerPoints, outerPoints, innerPoints) {
    let maxW = 0;
    let minW = Infinity;
    let sum = 0;
    let count = 0;
    const n = Math.max(0, centerPoints.length - 1);
    for (let i = 0; i < n; i++) {
      const c = centerPoints[i];
      const w = _pointToPolylineDist(c.x, c.y, outerPoints) + _pointToPolylineDist(c.x, c.y, innerPoints);
      if (!isFinite(w)) continue;
      if (w > maxW) maxW = w;
      if (w < minW) minW = w;
      sum += w;
      count++;
    }
    if (count === 0) {
      return { maxRoadWidth: 0, minRoadWidth: 0, avgRoadWidth: 0 };
    }
    return { maxRoadWidth: maxW, minRoadWidth: minW, avgRoadWidth: sum / count };
  }

  // -------------------------------------------------------------------------
  // Trees and bushes along the track edges
  // -------------------------------------------------------------------------
  // Groves of pines or leafy trees (one type per grove), with single bushes and
  // small groups of bushes scattered between them, and a few around the grove
  // edges. Placed in the same band along the edges as the old bushes, on both
  // the outside and the infield side of a loop.
  // size = canopy radius in world units.
  const TREE_MARGIN = 8;             // min gap from canopy edge to a wall
  const TREE_BAND_DEPTH = 40;        // random extra distance out from the wall
  const TREE_GROVE_COUNT = [4, 8];   // trees per grove
  const TREE_GROVE_SPREAD = 55;      // grove radius along the wall
  const TREE_GROVE_GAP = [140, 250]; // gap between groves, filled with bushes
  const TREE_MAX_OVERLAP = 0.2;      // max overlap between two trees, as a fraction of their summed radii
  const TREE_BUSH_OVERLAP = 0.3;     // bushes can tuck a little closer to trees and other bushes
  const TREE_PLACE_TRIES = 16;       // spots to try before shrinking
  const TREE_GRID_SIZE = 100;        // spatial grid cell; at least the largest required spacing
  const TREE_EDGE_BUSHES = [1, 3];   // bushes around each grove's edges
  const TREE_BUSH_SPACING = [70, 120];
  const TREE_BUSH_GROUP_CHANCE = 0.45; // chance a gap also gets a small group of bushes
  const TREE_BUSH_GROUP_COUNT = [2, 4];
  const TREE_SIZE = {
    leafy: [24, 38],   // [edge, center] canopy radius in a grove
    pine: [22, 36],
    bush: [7, 16]
  };

  function _pointInRing(x, y, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y;
      const xj = pts[j].x, yj = pts[j].y;
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  function _randRange(a, b) {
    return a + Math.random() * (b - a);
  }

  function _randIntRange(range) {
    return range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1));
  }

  // Index a wall so the many placement checks only test nearby segments.
  // Same clearance and inside/outside tests as the full scans above.
  function _treeWallIndex(pts, reach) {
    const cell = 128;
    const near = new Map();
    const rows = new Map();
    function put(map, key, value) {
      let list = map.get(key);
      if (!list) {
        list = [];
        map.set(key, list);
      }
      list.push(value);
    }
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      const r0 = Math.floor(Math.min(a.y, b.y) / cell);
      const r1 = Math.floor(Math.max(a.y, b.y) / cell);
      for (let r = r0; r <= r1; r++) put(rows, r, [a, b]);
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const seg = {
        x: a.x, y: a.y, dx: dx, dy: dy, l2: dx * dx + dy * dy,
        minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
        minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y)
      };
      const x0 = Math.floor((seg.minX - reach) / cell), x1 = Math.floor((seg.maxX + reach) / cell);
      const y0 = Math.floor((seg.minY - reach) / cell), y1 = Math.floor((seg.maxY + reach) / cell);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) put(near, x + ',' + y, seg);
      }
    }
    return {
      contains: function (x, y) {
        const list = rows.get(Math.floor(y / cell));
        if (!list) return false;
        let inside = false;
        for (let i = 0; i < list.length; i++) {
          const a = list[i][0], b = list[i][1];
          if (((a.y > y) !== (b.y > y)) && (x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x)) inside = !inside;
        }
        return inside;
      },
      clear: function (x, y, need) {
        if (need > reach) return _pointToPolylineDist(x, y, pts) >= need;
        const list = near.get(Math.floor(x / cell) + ',' + Math.floor(y / cell));
        if (!list) return true;
        const need2 = need * need;
        for (let i = 0; i < list.length; i++) {
          const g = list[i];
          if (x < g.minX - need || x > g.maxX + need || y < g.minY - need || y > g.maxY + need) continue;
          let t = g.l2 > 0 ? ((x - g.x) * g.dx + (y - g.y) * g.dy) / g.l2 : 0;
          t = t < 0 ? 0 : (t > 1 ? 1 : t);
          const ex = x - g.x - t * g.dx, ey = y - g.y - t * g.dy;
          if (ex * ex + ey * ey < need2) return false;
        }
        return true;
      }
    };
  }

  function generateBushSpecs(outerPoints, innerPoints) {
    const specs = [];
    let groveId = 0;
    const wallReach = Math.max(TREE_SIZE.leafy[1], TREE_SIZE.pine[1], TREE_SIZE.bush[1]) * 1.1 + TREE_MARGIN;
    const outerWall = _treeWallIndex(outerPoints, wallReach);
    const innerWall = _treeWallIndex(innerPoints, wallReach);

    // side: 'outer' = outside the outer wall, 'inner' = infield inside the inner wall
    function offRoad(x, y, side) {
      if (side === 'outer') return !outerWall.contains(x, y);
      return innerWall.contains(x, y);
    }

    function fits(x, y, radius, side) {
      if (!offRoad(x, y, side)) return false;
      const need = radius + TREE_MARGIN;
      return outerWall.clear(x, y, need) && innerWall.clear(x, y, need);
    }

    function makeSpec(type, x, y, size, grove) {
      return {
        type: type,
        x: x,
        y: y,
        size: size,
        rotation: Math.random() * PI2,
        seed: Math.floor(Math.random() * 4294967296),
        grove: grove
      };
    }

    // Spatial grid of everything placed so far, on both sides of the track
    const spaceGrid = new Map();

    function spaced(x, y, radius, type) {
      const gx = Math.floor(x / TREE_GRID_SIZE);
      const gy = Math.floor(y / TREE_GRID_SIZE);
      for (let ix = gx - 1; ix <= gx + 1; ix++) {
        for (let iy = gy - 1; iy <= gy + 1; iy++) {
          const cell = spaceGrid.get(ix + ',' + iy);
          if (!cell) continue;
          for (let i = 0; i < cell.length; i++) {
            const o = cell[i];
            const overlap = (type === 'bush' || o.type === 'bush') ? TREE_BUSH_OVERLAP : TREE_MAX_OVERLAP;
            const minD = (radius + o.size) * (1 - overlap);
            const dx = x - o.x;
            const dy = y - o.y;
            if (dx * dx + dy * dy < minD * minD) return false;
          }
        }
      }
      return true;
    }

    function addSpec(type, x, y, size, grove) {
      const spec = makeSpec(type, x, y, size, grove);
      specs.push(spec);
      const key = Math.floor(x / TREE_GRID_SIZE) + ',' + Math.floor(y / TREE_GRID_SIZE);
      let cell = spaceGrid.get(key);
      if (!cell) {
        cell = [];
        spaceGrid.set(key, cell);
      }
      cell.push(spec);
      return spec;
    }

    // Try to place one object starting at (x0, y0), pushing it further out along
    // the outward normal if it is too close to the road. If another tree or bush
    // is in the way, return null so the caller can try a different spot.
    function placeFrom(type, x0, y0, nx, ny, s, side, grove) {
      for (let push = 0; push <= 6; push++) {
        const x = x0 + nx * push * 10;
        const y = y0 + ny * push * 10;
        if (!spaced(x, y, s, type)) return null;
        if (fits(x, y, s, side)) return addSpec(type, x, y, s, grove);
      }
      return null;
    }

    // Place one object, using candidate(attempt) to get wall-relative spots.
    // Try several spots, then try a smaller size, then drop it.
    function placeWithRetries(type, candidate, side, grove) {
      let scale = 1;
      for (let shrink = 0; shrink < 3; shrink++) {
        const tries = shrink === 0 ? TREE_PLACE_TRIES : 8;
        for (let attempt = 0; attempt < tries; attempt++) {
          const c = candidate(attempt);
          const s = c.size * scale;
          if (s < 6) return null;
          const base = s + TREE_MARGIN + Math.random() * TREE_BAND_DEPTH;
          const placed = placeFrom(type, c.x + c.nx * base, c.y + c.ny * base, c.nx, c.ny, s, side, grove);
          if (placed) return placed;
        }
        scale *= 0.75;
      }
      return null;
    }

    function placeAlongSide(points, side) {
      const segLen = [];
      let perimeter = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const l = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
        segLen.push(l);
        perimeter += l;
      }
      if (perimeter <= 0) return;

      // Wall point and outward normal at distance d along the wall
      function at(d) {
        d = ((d % perimeter) + perimeter) % perimeter;
        let i = 0;
        while (i < segLen.length - 1 && d > segLen[i]) {
          d -= segLen[i];
          i++;
        }
        const a = points[i];
        const b = points[i + 1];
        const t = segLen[i] > 0 ? Math.min(1, d / segLen[i]) : 0;
        const bx = a.x + (b.x - a.x) * t;
        const by = a.y + (b.y - a.y) * t;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        let nx = Math.cos(ang + PI / 2);
        let ny = Math.sin(ang + PI / 2);
        if (!offRoad(bx + nx * 3, by + ny * 3, side) && offRoad(bx - nx * 3, by - ny * 3, side)) {
          nx = -nx;
          ny = -ny;
        }
        return { x: bx, y: by, nx: nx, ny: ny };
      }

      function bushCandidate(center, jitter, size) {
        return function (attempt) {
          const along = attempt === 0 ? center : center + _randRange(-jitter, jitter);
          const p = at(along);
          return { x: p.x, y: p.y, nx: p.nx, ny: p.ny, size: size };
        };
      }

      function placeBush(center, jitter, grove) {
        const size = _randRange(TREE_SIZE.bush[0], TREE_SIZE.bush[1]);
        return placeWithRetries('bush', bushCandidate(center, jitter, size), side, grove);
      }

      // Add a bush next to one already in the same small group
      function placeNearBushes(group) {
        let s = _randRange(TREE_SIZE.bush[0], TREE_SIZE.bush[1]);
        for (let shrink = 0; shrink < 3; shrink++) {
          const tries = shrink === 0 ? TREE_PLACE_TRIES : 8;
          for (let attempt = 0; attempt < tries; attempt++) {
            const o = group[Math.floor(Math.random() * group.length)];
            const ang = Math.random() * PI2;
            const d = (o.size + s) * _randRange(0.72, 1.05);
            const x = o.x + Math.cos(ang) * d;
            const y = o.y + Math.sin(ang) * d;
            if (spaced(x, y, s, 'bush') && fits(x, y, s, side)) {
              const placed = addSpec('bush', x, y, s, -1);
              group.push(placed);
              return placed;
            }
          }
          s *= 0.75;
          if (s < 6) break;
        }
        return null;
      }

      const start = Math.random() * perimeter;
      let s = start;
      let firstSpread = 0;
      const end = s + perimeter;
      while (s < end) {
        // --- grove, all trees of one type ---
        const groveType = Math.random() < 0.5 ? 'pine' : 'leafy';
        const n = _randIntRange(TREE_GROVE_COUNT);
        const spread = TREE_GROVE_SPREAD * (0.8 + n / 16);
        // Leave grass between the last grove and the first one where the loop closes
        if (s !== start && end - s < spread + firstSpread + TREE_GROVE_GAP[0] * 0.75) break;
        if (s === start) firstSpread = spread;
        const gid = groveId++;
        const sizes = TREE_SIZE[groveType];
        const center = s;
        for (let k = 0; k < n; k++) {
          const variation = 0.9 + Math.random() * 0.2;
          placeWithRetries(groveType, function () {
            const along = (Math.random() * 2 - 1) * spread;
            const p = at(center + along);
            // bigger toward the grove center
            const f = Math.min(1, Math.abs(along) / spread);
            const size = sizes[1] - (sizes[1] - sizes[0]) * f;
            // sideways offset so the grove has some depth
            const sideOff = (Math.random() - 0.3) * spread * 0.6;
            return {
              x: p.x + p.nx * sideOff,
              y: p.y + p.ny * sideOff,
              nx: p.nx,
              ny: p.ny,
              size: size * variation
            };
          }, side, gid);
        }

        // --- bushes around the grove edges (placed after all trees) ---
        const eb = _randIntRange(TREE_EDGE_BUSHES);
        for (let k = 0; k < eb; k++) {
          const along = (Math.random() < 0.5 ? -1 : 1) * (spread + _randRange(5, 30));
          pendingBushes.push(function () { placeBush(center + along, 15, gid); });
        }

        // --- gap with single bushes and sometimes a small group of bushes ---
        const gap = _randRange(TREE_GROVE_GAP[0], TREE_GROVE_GAP[1]);
        const hasGroup = Math.random() < TREE_BUSH_GROUP_CHANCE;
        const groupCenter = center + spread + gap * _randRange(0.35, 0.65);
        if (hasGroup) {
          const count = _randIntRange(TREE_BUSH_GROUP_COUNT);
          pendingGroups.push(function () {
            const first = placeBush(groupCenter, 15, -1);
            if (!first) return;
            const group = [first];
            for (let k = 1; k < count; k++) placeNearBushes(group);
          });
        }

        let b = s + spread + 30;
        const gapEnd = s + spread + gap;
        while (b < gapEnd) {
          const pos = b;
          pendingBushes.push(function () { placeBush(pos, 25, -1); });
          b += _randRange(TREE_BUSH_SPACING[0], TREE_BUSH_SPACING[1]);
        }
        s = s + spread * 2 + gap;
      }
    }

    const pendingGroups = [];
    const pendingBushes = [];
    // Trees go first on both sides, then bush groups, then single bushes
    placeAlongSide(outerPoints, 'outer');
    placeAlongSide(innerPoints, 'inner');
    for (let i = 0; i < pendingGroups.length; i++) pendingGroups[i]();
    for (let i = 0; i < pendingBushes.length; i++) pendingBushes[i]();
    // Tag each tree/bush with the centerIdx of the wall piece it sits beside
    for (let si = 0; si < specs.length; si++) {
      const sp = specs[si];
      let best = Infinity;
      let tag;
      const walls = [outerPoints, innerPoints];
      for (let w = 0; w < 2; w++) {
        const pts = walls[w];
        for (let k = 0; k < pts.length; k++) {
          const dx = pts[k].x - sp.x, dy = pts[k].y - sp.y;
          const dd = dx * dx + dy * dy;
          if (dd < best) { best = dd; tag = pts[k].centerIdx; }
        }
      }
      if (tag !== undefined) sp.centerIdx = tag;
    }

    // Draw bushes first so trees sit on top of any slight overlap
    return specs.filter(function (o) { return o.type === 'bush'; })
      .concat(specs.filter(function (o) { return o.type !== 'bush'; }));
  }

  // =========================================================================
  // Default Plugin: LoopTrackGenerator (original BattleCart closed circuit)
  // =========================================================================
  const LoopTrackGenerator = {
    id: 'loop',
    name: 'Closed Circuit',
    isLoop: true,

    generate(options) {
      const opts = options || {};
      const targetLength = opts.targetLength || (11000 + Math.random() * 3000);
      const aspectRatio = opts.aspectRatio || (16 / 9);
      const baseRadiusX = Math.sqrt((targetLength * targetLength) / (PI * PI2 * (1 + 1 / (aspectRatio * aspectRatio))));
      const baseRadiusY = baseRadiusX / aspectRatio;

      const trackWidth = baseRadiusX * 2 * (0.8 + Math.random() * 0.4);
      const trackHeight = baseRadiusY * 2 * (0.8 + Math.random() * 0.4);
      const centerX = trackWidth / 2;
      const centerY = trackHeight / 2;

      const segments = opts.segments || 50;
      const roadWidthMin = opts.roadWidthMin || 200;
      const roadWidthMax = opts.roadWidthMax || 300;
      const minAngle = (opts.minAngleDeg || 90) * PI / 180;
      const maxSmoothAngle = (opts.maxSmoothAngleDeg || 140) * PI / 180;

      let centerPoints = createClosedTrack(centerX, centerY, trackWidth * 0.4, trackHeight * 0.4, segments, minAngle, roadWidthMin, roadWidthMax);
      const preAngleCenterPoints = centerPoints.map(p => Object.assign({}, p));
      centerPoints = adjustPointsForAngle(centerPoints, minAngle, centerX, centerY);
      const preRoundCenterPoints = centerPoints.map(p => Object.assign({}, p));
      centerPoints = roundPoints(centerPoints, centerX, centerY, maxSmoothAngle);
      addPointData(centerPoints);

      let outerPoints = generateOffsetPoints(centerPoints, +1, minAngle, centerX, centerY);
      const preAngleOuterPoints = outerPoints.map(p => Object.assign({}, p));
      outerPoints = adjustPointsForAngle(outerPoints, minAngle, centerX, centerY);
      outerPoints = removeSelfIntersections(outerPoints);
      const preRoundOuterPoints = outerPoints.map(p => Object.assign({}, p));
      outerPoints = roundPoints(outerPoints, centerX, centerY, maxSmoothAngle);
      outerPoints = removeSelfIntersections(outerPoints);
      addPointData(outerPoints);

      let innerPoints = generateOffsetPoints(centerPoints, -1, minAngle, centerX, centerY);
      const preAngleInnerPoints = innerPoints.map(p => Object.assign({}, p));
      innerPoints = adjustPointsForAngle(innerPoints, minAngle, centerX, centerY);
      innerPoints = removeSelfIntersections(innerPoints);
      const preRoundInnerPoints = innerPoints.map(p => Object.assign({}, p));
      innerPoints = roundPoints(innerPoints, centerX, centerY, maxSmoothAngle);
      innerPoints = removeSelfIntersections(innerPoints);
      addPointData(innerPoints);

      const bounds = calculateTrackBoundingBox(outerPoints);
      const bushes = generateBushSpecs(outerPoints, innerPoints);
      const sectionCount = Math.max(0, centerPoints.length - 1);
      const wallSections = [];
      for (let i = 0; i < sectionCount; i++) wallSections.push({ centerIdx: i, outer: [], inner: [] });
      const tagRanges = function (pts, key) {
        for (let k = 0; k < pts.length; k++) {
          const c = pts[k].centerIdx;
          if (c === undefined || !wallSections[c]) continue;
          const list = wallSections[c][key];
          if (list.length === 0 || list[list.length - 1][1] !== k - 1) list.push([k, k]);
          else list[list.length - 1][1] = k;
        }
      };
      tagRanges(outerPoints, 'outer');
      tagRanges(innerPoints, 'inner');
      const roadWidths = measureRoadWidths(centerPoints, outerPoints, innerPoints);

      const lastSegmentIdx = centerPoints.length - 2;
      const startPt = centerPoints[0];
      const prevPt = centerPoints[lastSegmentIdx];
      const segmentAngle = Math.atan2(startPt.y - prevPt.y, startPt.x - prevPt.x);
      const perpAngle = segmentAngle + PI / 2;
      const startX = (outerPoints[0].x + innerPoints[0].x) / 2;
      const startY = (outerPoints[0].y + innerPoints[0].y) / 2;
      const startWidth = Math.hypot(outerPoints[0].x - innerPoints[0].x, outerPoints[0].y - innerPoints[0].y);

      const startLine = {
        p1: outerPoints[0],
        p2: innerPoints[0],
        centerX: startX,
        centerY: startY,
        angle: segmentAngle,
        perpAngle: perpAngle,
        width: startWidth
      };

      return {
        id: this.id,
        name: this.name,
        isLoop: true,
        centerPoints: centerPoints,
        outerPoints: outerPoints,
        innerPoints: innerPoints,
        bounds: bounds,
        startLine: startLine,
        bushes: bushes,
        wallSections: wallSections,
        maxRoadWidth: roadWidths.maxRoadWidth,
        minRoadWidth: roadWidths.minRoadWidth,
        avgRoadWidth: roadWidths.avgRoadWidth,
        debug: {
          preAngleCenterPoints: preAngleCenterPoints,
          preRoundCenterPoints: preRoundCenterPoints,
          preAngleOuterPoints: preAngleOuterPoints,
          preRoundOuterPoints: preRoundOuterPoints,
          preAngleInnerPoints: preAngleInnerPoints,
          preRoundInnerPoints: preRoundInnerPoints
        },
        getStartGrid: function (numCars) {
          const slots = [];
          for (let i = 0; i < numCars; i++) {
            const row = Math.floor(i / 2);
            const col = i % 2;
            const rowOffset = -12 - row * 30 - 10;
            const colOffset = startLine.width * (col === 0 ? 0.25 : -0.25);
            slots.push({
              x: startLine.centerX + Math.cos(startLine.angle) * rowOffset + Math.cos(startLine.perpAngle) * colOffset,
              y: startLine.centerY + Math.sin(startLine.angle) * rowOffset + Math.sin(startLine.perpAngle) * colOffset,
              angle: startLine.angle,
              segmentNum: 0,
              prevSegmentNum: lastSegmentIdx
            });
          }
          return slots;
        },
        getTotalLength: function () {
          let total = 0;
          for (let i = 0; i < centerPoints.length - 1; i++) {
            total += Math.hypot(centerPoints[i + 1].x - centerPoints[i].x, centerPoints[i + 1].y - centerPoints[i].y);
          }
          return total;
        }
      };
    }
  };

  // =========================================================================
  // TrackGenerators Registry
  // =========================================================================
  const registry = Object.create(null);

  const TrackGenerators = {
    defaultId: 'loop',

    register: function (id, generator) {
      if (!id || !generator || typeof generator.generate !== 'function') {
        throw new Error('TrackGenerators.register requires an id and a generator with generate(options).');
      }
      registry[id] = generator;
    },

    get: function (id) {
      return registry[id || this.defaultId] || null;
    },

    list: function () {
      return Object.keys(registry).map(k => ({
        id: k,
        name: registry[k].name || k,
        isLoop: !!registry[k].isLoop
      }));
    },

    generate: function (id, options) {
      const gen = this.get(id);
      if (!gen) {
        throw new Error('Unknown track generator: ' + id);
      }
      return gen.generate(options || {});
    }
  };

  TrackGenerators.register('loop', LoopTrackGenerator);

  global.TrackGenerators = TrackGenerators;
  global.LoopTrackGenerator = LoopTrackGenerator;
})(globalThis);
