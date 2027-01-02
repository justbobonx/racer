/*
 * vecgl.js - Zero-library WebGL 2 Vector Drawing Engine for 2D Games
 *
 * Features:
 *   - Hardware-accelerated WebGL 2 vector primitives (rects, rounded rects,
 *     circles, arcs/wedges, lines, polylines, dashed strokes, concave polygons,
 *     polygons with holes, quadratic curves via path builder)
 *   - 2D affine transform stack (save / restore / translate / rotate / scale)
 *   - Retained static meshes (beginStatic / endStatic -> 1 draw call) and
 *     appendable dynamic meshes (createDynamicMesh / beginAppend / endAppend)
 *   - Tiled render-to-texture layers for persistent ground marks
 *     (createTileLayer / layer.stamp / drawTileLayer)
 *   - Baked raster backgrounds in a tile layer, with an optional per-pixel
 *     HSL noise fill and splotchy grass fill (layer.bake)
 *   - Built-in crisp vector stroke font with alignment, baseline, shadows & glow
 *   - Drop shadows, soft outer glow halos, and additive blending
 *   - Built-in radial vignette shader + optional FBO post-process shader hook
 *     for future bloom / CRT / custom vector effects
 *
 * Compatibility: Chrome 109+ / WebGL 2, classic <script> global scope.
 * Code Format: 2-space indentation.
 */

(function (global) {
  'use strict';

  const PI = Math.PI;
  const PI2 = Math.PI * 2;
  const EPS = 1e-6;

  // =========================================================================
  // Color Parsing (cached)
  // =========================================================================
  const NAMED_COLORS = {
    transparent: [0, 0, 0, 0],
    black: [0, 0, 0, 1],
    white: [1, 1, 1, 1],
    red: [1, 0, 0, 1],
    green: [0, 0.502, 0, 1],
    lime: [0, 1, 0, 1],
    blue: [0, 0, 1, 1],
    yellow: [1, 1, 0, 1],
    orange: [1, 0.647, 0, 1],
    cyan: [0, 1, 1, 1],
    magenta: [1, 0, 1, 1],
    purple: [0.502, 0, 0.502, 1],
    gray: [0.502, 0.502, 0.502, 1],
    grey: [0.502, 0.502, 0.502, 1],
    silver: [0.753, 0.753, 0.753, 1],
    gold: [1, 0.843, 0, 1]
  };

  const colorCache = Object.create(null);

  function parseColor(color) {
    if (!color) return [1, 1, 1, 1];
    if (Array.isArray(color)) {
      return [
        color[0] !== undefined ? color[0] : 1,
        color[1] !== undefined ? color[1] : 1,
        color[2] !== undefined ? color[2] : 1,
        color[3] !== undefined ? color[3] : 1
      ];
    }
    if (typeof color !== 'string') return [1, 1, 1, 1];
    const cached = colorCache[color];
    if (cached) return cached;

    let out = [1, 1, 1, 1];
    const s = color.trim().toLowerCase();

    if (NAMED_COLORS[s]) {
      out = NAMED_COLORS[s].slice();
    } else if (s[0] === '#') {
      const hex = s.slice(1);
      if (hex.length === 3) {
        out = [
          parseInt(hex[0] + hex[0], 16) / 255,
          parseInt(hex[1] + hex[1], 16) / 255,
          parseInt(hex[2] + hex[2], 16) / 255,
          1
        ];
      } else if (hex.length === 4) {
        out = [
          parseInt(hex[0] + hex[0], 16) / 255,
          parseInt(hex[1] + hex[1], 16) / 255,
          parseInt(hex[2] + hex[2], 16) / 255,
          parseInt(hex[3] + hex[3], 16) / 255
        ];
      } else if (hex.length === 6) {
        out = [
          parseInt(hex.slice(0, 2), 16) / 255,
          parseInt(hex.slice(2, 4), 16) / 255,
          parseInt(hex.slice(4, 6), 16) / 255,
          1
        ];
      } else if (hex.length === 8) {
        out = [
          parseInt(hex.slice(0, 2), 16) / 255,
          parseInt(hex.slice(2, 4), 16) / 255,
          parseInt(hex.slice(4, 6), 16) / 255,
          parseInt(hex.slice(6, 8), 16) / 255
        ];
      }
    } else if (s.startsWith('rgb')) {
      const m = s.match(/rgba?\s*\(([^)]+)\)/);
      if (m) {
        const parts = m[1].split(',').map(p => parseFloat(p.trim()));
        out = [
          Math.max(0, Math.min(255, parts[0] || 0)) / 255,
          Math.max(0, Math.min(255, parts[1] || 0)) / 255,
          Math.max(0, Math.min(255, parts[2] || 0)) / 255,
          parts.length >= 4 && !isNaN(parts[3]) ? Math.max(0, Math.min(1, parts[3])) : 1
        ];
      }
    }

    // Limit cache growth
    if (Object.keys(colorCache).length < 2048) {
      colorCache[color] = out;
    }
    return out;
  }

  // =========================================================================
  // Polygon Geometry & Ear-Clipping Triangulation (with Hole Support)
  // =========================================================================
  function cleanRing(pts) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (out.length > 0) {
        const prev = out[out.length - 1];
        if (Math.abs(p.x - prev.x) < EPS && Math.abs(p.y - prev.y) < EPS) continue;
      }
      out.push({ x: p.x, y: p.y });
    }
    if (out.length > 1) {
      const first = out[0];
      const last = out[out.length - 1];
      if (Math.abs(first.x - last.x) < EPS && Math.abs(first.y - last.y) < EPS) {
        out.pop();
      }
    }
    return out;
  }

  function signedArea(ring) {
    let area = 0;
    const n = ring.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      area += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
    }
    // Positive => CCW in standard math (y-up) coords
    return area * 0.5;
  }

  function cross2(a, b, c) {
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  }

  function pointInTriangle(p, a, b, c) {
    // Assumes a, b, c are CCW (cross2(a,b,c) >= 0)
    const c1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (c1 < -EPS) return false;
    const c2 = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x);
    if (c2 < -EPS) return false;
    const c3 = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x);
    if (c3 < -EPS) return false;
    return true;
  }

  // Merge holes into outer ring using Eberly's bridge-cut algorithm.
  // Outer must be CCW (signedArea > 0), holes must be CW (signedArea < 0).
  function mergeHoles(outerRing, holeRings) {
    let poly = outerRing.slice();
    if (!holeRings || holeRings.length === 0) return poly;

    // Prepare holes sorted by max-x vertex descending
    const holes = [];
    for (let h = 0; h < holeRings.length; h++) {
      let hr = cleanRing(holeRings[h]);
      if (hr.length < 3) continue;
      if (signedArea(hr) > 0) hr.reverse(); // Make CW
      let maxIdx = 0;
      for (let i = 1; i < hr.length; i++) {
        if (hr[i].x > hr[maxIdx].x) maxIdx = i;
      }
      holes.push({ ring: hr, maxIdx: maxIdx, maxX: hr[maxIdx].x });
    }
    holes.sort((a, b) => b.maxX - a.maxX);

    for (let h = 0; h < holes.length; h++) {
      const hr = holes[h].ring;
      const mIdx = holes[h].maxIdx;
      const M = hr[mIdx];

      // Cast ray +x from M to find closest intersection with poly edges
      let bestDist = Infinity;
      let bestEdgeIdx = -1;
      let bestIx = Infinity;

      const n = poly.length;
      for (let i = 0; i < n; i++) {
        const A = poly[i];
        const B = poly[(i + 1) % n];
        // Check if edge crosses M.y
        if ((A.y <= M.y && B.y > M.y) || (B.y <= M.y && A.y > M.y)) {
          const t = (M.y - A.y) / (B.y - A.y);
          const ix = A.x + t * (B.x - A.x);
          if (ix >= M.x - EPS) {
            const d = ix - M.x;
            if (d < bestDist) {
              bestDist = d;
              bestEdgeIdx = i;
              bestIx = ix;
            }
          }
        }
      }

      let bridgeIdx = -1;
      if (bestEdgeIdx !== -1) {
        const A = poly[bestEdgeIdx];
        const B = poly[(bestEdgeIdx + 1) % n];
        const P = A.x >= B.x ? A : B;
        bridgeIdx = A.x >= B.x ? bestEdgeIdx : (bestEdgeIdx + 1) % n;

        const I = { x: bestIx, y: M.y };
        // Check if any reflex vertex of poly lies inside triangle (M, I, P)
        let bestAngle = Infinity;
        let bestRefDist = Infinity;
        const triArea = cross2(M, I, P);
        const ta = triArea >= 0 ? M : M;
        const tb = triArea >= 0 ? I : P;
        const tc = triArea >= 0 ? P : I;

        for (let i = 0; i < n; i++) {
          if (i === bridgeIdx) continue;
          const V = poly[i];
          if (V.x < M.x - EPS) continue;
          if (Math.abs(V.x - M.x) < EPS && Math.abs(V.y - M.y) < EPS) continue;
          if (Math.abs(V.x - P.x) < EPS && Math.abs(V.y - P.y) < EPS) continue;

          const prev = poly[(i - 1 + n) % n];
          const next = poly[(i + 1) % n];
          // Reflex vertex in CCW polygon has cross2 < 0
          if (cross2(prev, V, next) < 0 && Math.abs(triArea) > EPS && pointInTriangle(V, ta, tb, tc)) {
            const dx = V.x - M.x;
            const dy = Math.abs(V.y - M.y);
            const ang = Math.atan2(dy, dx);
            const distSq = dx * dx + dy * dy;
            if (ang < bestAngle - EPS || (Math.abs(ang - bestAngle) < EPS && distSq < bestRefDist)) {
              bestAngle = ang;
              bestRefDist = distSq;
              bridgeIdx = i;
            }
          }
        }
      } else {
        // Fallback: closest vertex on outer polygon
        let minD = Infinity;
        for (let i = 0; i < n; i++) {
          const dx = poly[i].x - M.x;
          const dy = poly[i].y - M.y;
          const d = dx * dx + dy * dy;
          if (d < minD) {
            minD = d;
            bridgeIdx = i;
          }
        }
      }

      if (bridgeIdx !== -1) {
        // Splice hole at bridgeIdx: poly[0..bridgeIdx], hole[mIdx..], hole[0..mIdx], poly[bridgeIdx..]
        const merged = [];
        for (let i = 0; i <= bridgeIdx; i++) merged.push(poly[i]);
        for (let i = 0; i < hr.length; i++) merged.push(hr[(mIdx + i) % hr.length]);
        merged.push({ x: M.x, y: M.y });
        merged.push({ x: poly[bridgeIdx].x, y: poly[bridgeIdx].y });
        for (let i = bridgeIdx + 1; i < n; i++) merged.push(poly[i]);
        poly = merged;
      }
    }

    return poly;
  }

  // Ear-clipping triangulation. Returns flat array of triangle vertex coords [x0,y0, x1,y1, x2,y2, ...].
  function triangulatePolygon(ring, holes) {
    let pts = cleanRing(ring);
    if (pts.length < 3) return [];

    // Ensure CCW winding (signedArea > 0)
    if (signedArea(pts) < 0) {
      pts.reverse();
    }

    if (holes && holes.length > 0) {
      pts = mergeHoles(pts, holes);
    }

    const n = pts.length;
    if (n === 3) {
      return [pts[0].x, pts[0].y, pts[1].x, pts[1].y, pts[2].x, pts[2].y];
    }

    const indices = [];
    for (let i = 0; i < n; i++) indices.push(i);

    const out = [];
    let guard = n * n + 100;
    let i = 0;

    while (indices.length > 3 && guard-- > 0) {
      const len = indices.length;
      let earFound = false;

      for (let step = 0; step < len; step++) {
        const currPos = (i + step) % len;
        const prevPos = (currPos - 1 + len) % len;
        const nextPos = (currPos + 1) % len;

        const a = pts[indices[prevPos]];
        const b = pts[indices[currPos]];
        const c = pts[indices[nextPos]];

        const cr = cross2(a, b, c);
        if (cr <= EPS) continue; // Reflex or collinear

        let hasInside = false;
        for (let k = 0; k < len; k++) {
          if (k === prevPos || k === currPos || k === nextPos) continue;
          const p = pts[indices[k]];
          // Skip bridge duplicate vertices equal to triangle corners
          if ((Math.abs(p.x - a.x) < EPS && Math.abs(p.y - a.y) < EPS) ||
              (Math.abs(p.x - b.x) < EPS && Math.abs(p.y - b.y) < EPS) ||
              (Math.abs(p.x - c.x) < EPS && Math.abs(p.y - c.y) < EPS)) {
            continue;
          }
          if (pointInTriangle(p, a, b, c)) {
            hasInside = true;
            break;
          }
        }

        if (!hasInside) {
          out.push(a.x, a.y, b.x, b.y, c.x, c.y);
          indices.splice(currPos, 1);
          i = currPos % indices.length;
          earFound = true;
          break;
        }
      }

      if (!earFound) {
        // Fallback for degenerate / collinear vertices: remove smallest-area ear
        let bestPos = 0;
        let bestScore = Infinity;
        const len2 = indices.length;
        for (let k = 0; k < len2; k++) {
          const a = pts[indices[(k - 1 + len2) % len2]];
          const b = pts[indices[k]];
          const c = pts[indices[(k + 1) % len2]];
          const area = Math.abs(cross2(a, b, c));
          if (area < bestScore) {
            bestScore = area;
            bestPos = k;
          }
        }
        const a = pts[indices[(bestPos - 1 + len2) % len2]];
        const b = pts[indices[bestPos]];
        const c = pts[indices[(bestPos + 1) % len2]];
        if (bestScore > EPS) {
          out.push(a.x, a.y, b.x, b.y, c.x, c.y);
        }
        indices.splice(bestPos, 1);
        i = bestPos % indices.length;
      }
    }

    if (indices.length === 3) {
      const a = pts[indices[0]];
      const b = pts[indices[1]];
      const c = pts[indices[2]];
      out.push(a.x, a.y, b.x, b.y, c.x, c.y);
    }

    return out;
  }

  // =========================================================================
  // Fluent Path Builder (lines, quadratic curves, arcs, rounded rects)
  // =========================================================================
  // Attaches a stencil (DEPTH24_STENCIL8) renderbuffer to the currently bound framebuffer.
  function attachStencilBuffer(gl, w, h, samples) {
    const rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    if (samples > 1) {
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH24_STENCIL8, w, h);
    } else {
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, w, h);
    }
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, rb);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE ||
        (gl.getParameter(gl.STENCIL_BITS) || 0) < 8) {
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, null);
      gl.deleteRenderbuffer(rb);
      return null;
    }
    gl.clearStencil(0);
    gl.stencilMask(0xff);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    return rb;
  }

  class VecPath {
    constructor() {
      this.points = [];
      this.closed = false;
    }

    moveTo(x, y) {
      this.points.push({ x, y });
      return this;
    }

    lineTo(x, y) {
      this.points.push({ x, y });
      return this;
    }

    quadraticCurveTo(cpx, cpy, x, y, segments) {
      if (this.points.length === 0) {
        this.points.push({ x: cpx, y: cpy });
      }
      const p0 = this.points[this.points.length - 1];
      const segs = segments || 10;
      for (let i = 1; i <= segs; i++) {
        const t = i / segs;
        const mt = 1 - t;
        const px = mt * mt * p0.x + 2 * mt * t * cpx + t * t * x;
        const py = mt * mt * p0.y + 2 * mt * t * cpy + t * t * y;
        this.points.push({ x: px, y: py });
      }
      return this;
    }

    bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y, segments) {
      if (this.points.length === 0) {
        this.points.push({ x: cp1x, y: cp1y });
      }
      const p0 = this.points[this.points.length - 1];
      const segs = segments || 10;
      for (let i = 1; i <= segs; i++) {
        const t = i / segs;
        const mt = 1 - t;
        const mt2 = mt * mt;
        const t2 = t * t;
        const px = mt2 * mt * p0.x + 3 * mt2 * t * cp1x + 3 * mt * t2 * cp2x + t2 * t * x;
        const py = mt2 * mt * p0.y + 3 * mt2 * t * cp1y + 3 * mt * t2 * cp2y + t2 * t * y;
        this.points.push({ x: px, y: py });
      }
      return this;
    }

    arc(cx, cy, r, startAngle, endAngle, ccw, segments) {
      let sweep = endAngle - startAngle;
      if (ccw) {
        if (sweep > 0) sweep -= PI2;
      } else {
        if (sweep < 0) sweep += PI2;
      }
      const segs = segments || Math.max(8, Math.ceil(Math.abs(sweep) * Math.max(8, r * 0.6) / PI2));
      for (let i = 0; i <= segs; i++) {
        const a = startAngle + (sweep * i) / segs;
        this.points.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
      return this;
    }

    arcTo(x1, y1, x2, y2, r, segments) {
      if (this.points.length === 0) {
        this.points.push({ x: x1, y: y1 });
        return this;
      }
      const p0 = this.points[this.points.length - 1];
      const v1x = p0.x - x1;
      const v1y = p0.y - y1;
      const v2x = x2 - x1;
      const v2y = y2 - y1;
      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);
      if (len1 < EPS || len2 < EPS || r <= 0) {
        this.points.push({ x: x1, y: y1 });
        return this;
      }
      const u1x = v1x / len1;
      const u1y = v1y / len1;
      const u2x = v2x / len2;
      const u2y = v2y / len2;
      const cross = u1x * u2y - u1y * u2x;
      if (Math.abs(cross) < EPS) {
        this.points.push({ x: x1, y: y1 });
        return this;
      }
      const dot = Math.max(-1, Math.min(1, u1x * u2x + u1y * u2y));
      const angle = Math.acos(dot);
      const dist = r / Math.tan(angle / 2);
      const t1x = x1 + u1x * dist;
      const t1y = y1 + u1y * dist;
      const t2x = x1 + u2x * dist;
      const t2y = y1 + u2y * dist;

      // Center of arc
      const n1x = cross > 0 ? -u1y : u1y;
      const n1y = cross > 0 ? u1x : -u1x;
      const cx = t1x + n1x * r;
      const cy = t1y + n1y * r;

      const startA = Math.atan2(t1y - cy, t1x - cx);
      const endA = Math.atan2(t2y - cy, t2x - cx);
      const ccw = cross > 0;
      this.points.push({ x: t1x, y: t1y });
      this.arc(cx, cy, r, startA, endA, ccw, segments || 8);
      return this;
    }

    closePath() {
      this.closed = true;
      return this;
    }
  }

  // =========================================================================
  // Built-in Crisp Vector Stroke Font
  // Normalized coordinates: x in [0..width], y in [0..1] (0 = top, 1 = baseline)
  // Each glyph: { w: advanceWidth, s: [ [x0,y0, x1,y1, ...], ... ] }
  // =========================================================================
  const VECTOR_FONT = {
    ' ': { w: 0.48, s: [] },
    'A': { w: 0.68, s: [[0,1, 0.30,0, 0.60,1], [0.10,0.68, 0.50,0.68]] },
    'B': { w: 0.68, s: [[0,1, 0,0, 0.42,0, 0.56,0.12, 0.56,0.36, 0.42,0.48, 0,0.48], [0.42,0.48, 0.60,0.60, 0.60,0.88, 0.44,1, 0,1]] },
    'C': { w: 0.66, s: [[0.58,0.18, 0.44,0, 0.16,0, 0,0.18, 0,0.82, 0.16,1, 0.44,1, 0.58,0.82]] },
    'D': { w: 0.68, s: [[0,1, 0,0, 0.38,0, 0.60,0.22, 0.60,0.78, 0.38,1, 0,1]] },
    'E': { w: 0.62, s: [[0.54,0, 0,0, 0,1, 0.54,1], [0,0.50, 0.44,0.50]] },
    'F': { w: 0.60, s: [[0.54,0, 0,0, 0,1], [0,0.50, 0.44,0.50]] },
    'G': { w: 0.68, s: [[0.58,0.18, 0.44,0, 0.16,0, 0,0.18, 0,0.82, 0.16,1, 0.46,1, 0.60,0.82, 0.60,0.54, 0.34,0.54]] },
    'H': { w: 0.68, s: [[0,0, 0,1], [0.58,0, 0.58,1], [0,0.50, 0.58,0.50]] },
    'I': { w: 0.44, s: [[0.08,0, 0.36,0], [0.22,0, 0.22,1], [0.08,1, 0.36,1]] },
    'J': { w: 0.60, s: [[0.14,0, 0.52,0], [0.46,0, 0.46,0.80, 0.32,1, 0.12,1, 0,0.84]] },
    'K': { w: 0.66, s: [[0,0, 0,1], [0.58,0, 0.04,0.54], [0.20,0.40, 0.58,1]] },
    'L': { w: 0.60, s: [[0,0, 0,1, 0.54,1]] },
    'M': { w: 0.78, s: [[0,1, 0,0, 0.34,0.56, 0.68,0, 0.68,1]] },
    'N': { w: 0.68, s: [[0,1, 0,0, 0.58,1, 0.58,0]] },
    'O': { w: 0.68, s: [[0.16,0, 0.44,0, 0.60,0.18, 0.60,0.82, 0.44,1, 0.16,1, 0,0.82, 0,0.18, 0.16,0]] },
    'P': { w: 0.66, s: [[0,1, 0,0, 0.42,0, 0.58,0.14, 0.58,0.40, 0.42,0.54, 0,0.54]] },
    'Q': { w: 0.68, s: [[0.16,0, 0.44,0, 0.60,0.18, 0.60,0.82, 0.44,1, 0.16,1, 0,0.82, 0,0.18, 0.16,0], [0.38,0.72, 0.62,1.05]] },
    'R': { w: 0.68, s: [[0,1, 0,0, 0.42,0, 0.58,0.14, 0.58,0.38, 0.42,0.52, 0,0.52], [0.34,0.52, 0.58,1]] },
    'S': { w: 0.66, s: [[0.56,0.14, 0.42,0, 0.16,0, 0,0.14, 0,0.34, 0.14,0.46, 0.44,0.54, 0.58,0.68, 0.58,0.86, 0.44,1, 0.14,1, 0,0.86]] },
    'T': { w: 0.64, s: [[0,0, 0.58,0], [0.29,0, 0.29,1]] },
    'U': { w: 0.68, s: [[0,0, 0,0.80, 0.16,1, 0.44,1, 0.58,0.80, 0.58,0]] },
    'V': { w: 0.68, s: [[0,0, 0.30,1, 0.60,0]] },
    'W': { w: 0.84, s: [[0,0, 0.16,1, 0.38,0.42, 0.60,1, 0.76,0]] },
    'X': { w: 0.66, s: [[0,0, 0.58,1], [0.58,0, 0,1]] },
    'Y': { w: 0.66, s: [[0,0, 0.29,0.48, 0.58,0], [0.29,0.48, 0.29,1]] },
    'Z': { w: 0.66, s: [[0,0, 0.58,0, 0,1, 0.58,1]] },

    'a': { w: 0.60, s: [[0.06,0.42, 0.20,0.32, 0.42,0.32, 0.52,0.44, 0.52,1], [0.52,0.60, 0.16,0.60, 0.02,0.72, 0.02,0.88, 0.16,1, 0.38,1, 0.52,0.86]] },
    'b': { w: 0.60, s: [[0,0, 0,1], [0,0.48, 0.16,0.34, 0.38,0.34, 0.52,0.48, 0.52,0.84, 0.38,1, 0.16,1, 0,0.86]] },
    'c': { w: 0.56, s: [[0.48,0.46, 0.36,0.34, 0.16,0.34, 0,0.48, 0,0.86, 0.16,1, 0.36,1, 0.48,0.88]] },
    'd': { w: 0.60, s: [[0.52,0, 0.52,1], [0.52,0.48, 0.36,0.34, 0.14,0.34, 0,0.48, 0,0.84, 0.14,1, 0.36,1, 0.52,0.86]] },
    'e': { w: 0.58, s: [[0,0.66, 0.50,0.66, 0.50,0.48, 0.36,0.34, 0.14,0.34, 0,0.48, 0,0.86, 0.16,1, 0.46,1]] },
    'f': { w: 0.46, s: [[0.40,0.06, 0.28,0, 0.16,0.12, 0.16,1], [0.02,0.38, 0.36,0.38]] },
    'g': { w: 0.60, s: [[0.52,0.34, 0.52,1.18, 0.38,1.30, 0.14,1.30, 0.04,1.20], [0.52,0.48, 0.36,0.34, 0.14,0.34, 0,0.48, 0,0.84, 0.14,1, 0.36,1, 0.52,0.86]] },
    'h': { w: 0.60, s: [[0,0, 0,1], [0,0.52, 0.16,0.34, 0.38,0.34, 0.52,0.48, 0.52,1]] },
    'i': { w: 0.30, s: [[0.14,0.34, 0.14,1], [0.14,0.10, 0.14,0.16]] },
    'j': { w: 0.38, s: [[0.24,0.34, 0.24,1.18, 0.12,1.30, 0,1.24], [0.24,0.10, 0.24,0.16]] },
    'k': { w: 0.56, s: [[0,0, 0,1], [0.48,0.34, 0.04,0.70], [0.18,0.58, 0.48,1]] },
    'l': { w: 0.30, s: [[0.14,0, 0.14,0.92, 0.22,1]] },
    'm': { w: 0.80, s: [[0,0.34, 0,1], [0,0.48, 0.14,0.34, 0.26,0.34, 0.36,0.48, 0.36,1], [0.36,0.48, 0.48,0.34, 0.60,0.34, 0.72,0.48, 0.72,1]] },
    'n': { w: 0.60, s: [[0,0.34, 0,1], [0,0.50, 0.16,0.34, 0.38,0.34, 0.52,0.48, 0.52,1]] },
    'o': { w: 0.60, s: [[0.14,0.34, 0.38,0.34, 0.52,0.48, 0.52,0.86, 0.38,1, 0.14,1, 0,0.86, 0,0.48, 0.14,0.34]] },
    'p': { w: 0.60, s: [[0,0.34, 0,1.30], [0,0.48, 0.16,0.34, 0.38,0.34, 0.52,0.48, 0.52,0.84, 0.38,1, 0.16,1, 0,0.86]] },
    'q': { w: 0.60, s: [[0.52,0.34, 0.52,1.30], [0.52,0.48, 0.36,0.34, 0.14,0.34, 0,0.48, 0,0.84, 0.14,1, 0.36,1, 0.52,0.86]] },
    'r': { w: 0.46, s: [[0,0.34, 0,1], [0,0.52, 0.16,0.34, 0.38,0.34]] },
    's': { w: 0.56, s: [[0.48,0.44, 0.36,0.34, 0.14,0.34, 0.02,0.44, 0.02,0.56, 0.14,0.64, 0.36,0.70, 0.48,0.80, 0.48,0.90, 0.36,1, 0.12,1, 0,0.90]] },
    't': { w: 0.44, s: [[0.18,0.08, 0.18,0.90, 0.28,1, 0.38,0.96], [0.02,0.34, 0.36,0.34]] },
    'u': { w: 0.60, s: [[0,0.34, 0,0.86, 0.14,1, 0.36,1, 0.52,0.86], [0.52,0.34, 0.52,1]] },
    'v': { w: 0.56, s: [[0,0.34, 0.24,1, 0.48,0.34]] },
    'w': { w: 0.78, s: [[0,0.34, 0.16,1, 0.35,0.52, 0.54,1, 0.70,0.34]] },
    'x': { w: 0.56, s: [[0,0.34, 0.48,1], [0.48,0.34, 0,1]] },
    'y': { w: 0.58, s: [[0,0.34, 0.24,1], [0.48,0.34, 0.18,1.26, 0.06,1.30]] },
    'z': { w: 0.56, s: [[0,0.34, 0.48,0.34, 0,1, 0.48,1]] },

    '0': { w: 0.66, s: [[0.16,0, 0.42,0, 0.58,0.16, 0.58,0.84, 0.42,1, 0.16,1, 0,0.84, 0,0.16, 0.16,0], [0.08,0.82, 0.50,0.18]] },
    '1': { w: 0.52, s: [[0.10,0.20, 0.28,0, 0.28,1], [0.10,1, 0.46,1]] },
    '2': { w: 0.66, s: [[0,0.20, 0.16,0, 0.42,0, 0.58,0.16, 0.58,0.36, 0,1, 0.58,1]] },
    '3': { w: 0.66, s: [[0.04,0.14, 0.18,0, 0.44,0, 0.58,0.14, 0.58,0.34, 0.42,0.48, 0.22,0.48], [0.42,0.48, 0.58,0.62, 0.58,0.86, 0.44,1, 0.16,1, 0,0.86]] },
    '4': { w: 0.66, s: [[0.44,1, 0.44,0, 0,0.66, 0.58,0.66]] },
    '5': { w: 0.66, s: [[0.54,0, 0.04,0, 0.02,0.44, 0.42,0.44, 0.58,0.58, 0.58,0.86, 0.42,1, 0.14,1, 0,0.86]] },
    '6': { w: 0.66, s: [[0.52,0.12, 0.40,0, 0.18,0, 0,0.18, 0,0.84, 0.16,1, 0.42,1, 0.58,0.84, 0.58,0.60, 0.42,0.46, 0,0.46]] },
    '7': { w: 0.64, s: [[0,0, 0.56,0, 0.18,1]] },
    '8': { w: 0.66, s: [[0.16,0.48, 0.04,0.36, 0.04,0.14, 0.18,0, 0.40,0, 0.54,0.14, 0.54,0.36, 0.42,0.48, 0.16,0.48, 0,0.62, 0,0.86, 0.16,1, 0.42,1, 0.58,0.86, 0.58,0.62, 0.42,0.48]] },
    '9': { w: 0.66, s: [[0.58,0.52, 0.16,0.52, 0,0.38, 0,0.16, 0.16,0, 0.42,0, 0.58,0.16, 0.58,0.82, 0.42,1, 0.16,1, 0.04,0.88]] },

    '.': { w: 0.30, s: [[0.12,0.92, 0.12,1]] },
    ',': { w: 0.32, s: [[0.16,0.90, 0.10,1.12]] },
    ':': { w: 0.30, s: [[0.12,0.32, 0.12,0.40], [0.12,0.88, 0.12,0.96]] },
    ';': { w: 0.32, s: [[0.14,0.32, 0.14,0.40], [0.16,0.88, 0.10,1.12]] },
    '!': { w: 0.32, s: [[0.14,0, 0.14,0.70], [0.14,0.92, 0.14,1]] },
    '?': { w: 0.60, s: [[0.04,0.20, 0.16,0, 0.40,0, 0.52,0.16, 0.52,0.34, 0.28,0.54, 0.28,0.70], [0.28,0.92, 0.28,1]] },
    '-': { w: 0.52, s: [[0.06,0.54, 0.44,0.54]] },
    '_': { w: 0.58, s: [[0,1.06, 0.52,1.06]] },
    '+': { w: 0.58, s: [[0.06,0.52, 0.50,0.52], [0.28,0.28, 0.28,0.76]] },
    '=': { w: 0.58, s: [[0.06,0.38, 0.50,0.38], [0.06,0.66, 0.50,0.66]] },
    '/': { w: 0.52, s: [[0.06,1, 0.44,0]] },
    '\\': { w: 0.52, s: [[0.06,0, 0.44,1]] },
    '(': { w: 0.38, s: [[0.28,0, 0.12,0.24, 0.12,0.76, 0.28,1]] },
    ')': { w: 0.38, s: [[0.10,0, 0.26,0.24, 0.26,0.76, 0.10,1]] },
    '[': { w: 0.40, s: [[0.30,0, 0.10,0, 0.10,1, 0.30,1]] },
    ']': { w: 0.40, s: [[0.10,0, 0.30,0, 0.30,1, 0.10,1]] },
    '<': { w: 0.54, s: [[0.44,0.18, 0.08,0.52, 0.44,0.86]] },
    '>': { w: 0.54, s: [[0.08,0.18, 0.44,0.52, 0.08,0.86]] },
    '%': { w: 0.72, s: [[0.08,1, 0.58,0], [0.04,0.12, 0.16,0.02, 0.24,0.12, 0.16,0.24, 0.04,0.12], [0.42,0.84, 0.54,0.74, 0.62,0.84, 0.54,0.96, 0.42,0.84]] },
    '#': { w: 0.68, s: [[0.20,0, 0.10,1], [0.50,0, 0.40,1], [0.02,0.34, 0.60,0.34], [0,0.68, 0.58,0.68]] },
    '\'': { w: 0.26, s: [[0.12,0, 0.10,0.26]] },
    '"': { w: 0.42, s: [[0.10,0, 0.10,0.26], [0.28,0, 0.28,0.26]] },
    '*': { w: 0.54, s: [[0.26,0.16, 0.26,0.64], [0.06,0.28, 0.46,0.52], [0.46,0.28, 0.06,0.52]] },
    '&': { w: 0.68, s: [[0.58,0.98, 0.10,0.40, 0.10,0.14, 0.24,0, 0.40,0, 0.48,0.14, 0.44,0.30, 0.04,0.64, 0.04,0.86, 0.18,1, 0.38,1, 0.58,0.72]] },
    '@': { w: 0.78, s: [[0.54,0.72, 0.40,0.82, 0.24,0.82, 0.16,0.68, 0.16,0.46, 0.28,0.32, 0.44,0.32, 0.52,0.46, 0.46,0.74, 0.62,0.74, 0.68,0.48, 0.62,0.18, 0.44,0.04, 0.20,0.04, 0.04,0.22, 0.04,0.76, 0.20,0.98, 0.52,0.98]] }
  };

  // =========================================================================
  // 4x4 Matrix Helpers (column-major Float32Array for WebGL)
  // =========================================================================
  function writeOrthoMat4(out, w, h) {
    out.fill(0);
    out[0] = 2 / w;
    out[5] = -2 / h;
    out[10] = 1;
    out[12] = -1;
    out[13] = 1;
    out[15] = 1;
    return out;
  }

  function invertMat4(m) {
    const out = new Float32Array(16);
    const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
    const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
    const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
    const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

    const b00 = a00 * a11 - a01 * a10;
    const b01 = a00 * a12 - a02 * a10;
    const b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11;
    const b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30;
    const b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31;
    const b10 = a21 * a33 - a23 * a31;
    const b11 = a22 * a33 - a23 * a32;

    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (Math.abs(det) < 1e-12) return null;
    det = 1.0 / det;

    out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
    out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
    out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
    out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
    out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
    out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
    out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
    out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
    out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return out;
  }

  function unprojectNdc(invVP, nx, ny, nz) {
    const x = invVP[0] * nx + invVP[4] * ny + invVP[8] * nz + invVP[12];
    const y = invVP[1] * nx + invVP[5] * ny + invVP[9] * nz + invVP[13];
    const z = invVP[2] * nx + invVP[6] * ny + invVP[10] * nz + invVP[14];
    const w = invVP[3] * nx + invVP[7] * ny + invVP[11] * nz + invVP[15];
    if (Math.abs(w) < 1e-9) return null;
    return { x: x / w, y: y / w, z: z / w };
  }

  // =========================================================================
  // Shaders (WebGL 2 GLSL ES 3.00)
  // =========================================================================
  const VECTOR_VS = `#version 300 es
    precision highp float;
    layout(location = 0) in vec2 a_pos;
    layout(location = 1) in vec4 a_color;
    uniform mat4 u_viewProj;
    uniform mat3 u_matrix;
    uniform vec3 u_haze;      // x = startDist, y = endDist, z = strength
    uniform float u_height;   // height above the ground plane, world units
    out vec4 v_color;
    out float v_fog;
    void main() {
      vec3 p = u_matrix * vec3(a_pos, 1.0);
      gl_Position = u_viewProj * vec4(p.xy, u_height, 1.0);
      v_color = a_color;
      v_fog = (u_haze.z > 0.0)
        ? clamp((gl_Position.w - u_haze.x) / max(u_haze.y - u_haze.x, 1.0), 0.0, 1.0) * u_haze.z
        : 0.0;
    }
  `;

  const VECTOR_FS = `#version 300 es
    precision highp float;
    in vec4 v_color;
    in float v_fog;
    uniform vec3 u_hazeColor;
    out vec4 outColor;
    void main() {
      outColor = vec4(mix(v_color.rgb, u_hazeColor, v_fog), v_color.a);
    }
  `;

  const FULLSCREEN_VS = `#version 300 es
    precision highp float;
    out vec2 v_uv;
    void main() {
      vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
      v_uv = pos * 0.5 + 0.5;
      gl_Position = vec4(pos, 0.0, 1.0);
    }
  `;

  const VIGNETTE_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    uniform vec4 u_color;
    uniform float u_intensity;
    out vec4 outColor;
    void main() {
      vec2 d = v_uv - vec2(0.5);
      float dist = length(d) * 1.41421356;
      float alpha = clamp(dist, 0.0, 1.0) * u_intensity * u_color.a;
      outColor = vec4(u_color.rgb, alpha);
    }
  `;

  const COPY_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    uniform sampler2D u_scene;
    out vec4 outColor;
    void main() {
      outColor = texture(u_scene, v_uv);
    }
  `;

  // Tiled render-to-texture layer: textured quads (local 2D transform applied on CPU,
  // view-projection applied in vertex shader for perspective-correct UVs)
  const TILE_VS = `#version 300 es
    precision highp float;
    layout(location = 0) in vec2 a_pos;
    layout(location = 1) in vec2 a_uv;
    uniform mat4 u_viewProj;
    uniform vec3 u_haze;      // x = startDist, y = endDist, z = strength
    out vec2 v_uv;
    out float v_fog;
    void main() {
      gl_Position = u_viewProj * vec4(a_pos, 0.0, 1.0);
      v_uv = a_uv;
      v_fog = (u_haze.z > 0.0)
        ? clamp((gl_Position.w - u_haze.x) / max(u_haze.y - u_haze.x, 1.0), 0.0, 1.0) * u_haze.z
        : 0.0;
    }
  `;

  const TILE_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    in float v_fog;
    uniform sampler2D u_tex;
    uniform vec3 u_hazeColor;
    out vec4 outColor;
    void main() {
      // Tile textures store premultiplied alpha
      vec4 c = texture(u_tex, v_uv);
      outColor = vec4(mix(c.rgb, u_hazeColor * c.a, v_fog), c.a);
    }
  `;

  // Noise fill (used with VECTOR_VS while baking into tiles): each texel's
  // fill color gets a bell-curve offset in HSL saturation and lightness.
  // Hue stays fixed. The noise is keyed on the world-space texel, so it is
  // continuous across tile edges.
  const NOISE_FS = `#version 300 es
    precision highp float;
    precision highp int;
    in vec4 v_color;
    uniform ivec2 u_origin;   // this tile's first texel, in world texels
    uniform vec3 u_noise;     // x = lightness spread, y = saturation spread, z = clamp (in spreads)
    out vec4 outColor;

    uint pcgHash(uint n) {
      uint state = n * 747796405u + 2891336453u;
      uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
      return (word >> 22u) ^ word;
    }

    vec3 rgbToHsl(vec3 c) {
      float mx = max(c.r, max(c.g, c.b));
      float mn = min(c.r, min(c.g, c.b));
      float l = (mx + mn) * 0.5;
      float d = mx - mn;
      float h = 0.0;
      float s = 0.0;
      if (d > 0.00001) {
        s = d / max(1.0 - abs(2.0 * l - 1.0), 0.00001);
        if (mx == c.r) {
          h = mod((c.g - c.b) / d, 6.0);
        } else if (mx == c.g) {
          h = (c.b - c.r) / d + 2.0;
        } else {
          h = (c.r - c.g) / d + 4.0;
        }
        h = h / 6.0;
      }
      return vec3(h, s, l);
    }

    vec3 hslToRgb(vec3 hsl) {
      vec3 k = clamp(abs(mod(hsl.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
      float chroma = (1.0 - abs(2.0 * hsl.z - 1.0)) * hsl.y;
      return hsl.z + chroma * (k - 0.5);
    }

    void main() {
      ivec2 cell = u_origin + ivec2(floor(gl_FragCoord.xy));
      uint h = pcgHash(uint(cell.x) ^ pcgHash(uint(cell.y)));

      // Sum of 4 uniform randoms per channel: mean 2, variance 1/3.
      // Scaling by sqrt(3) gives a bell curve with a standard deviation of 1.
      vec2 sum = vec2(0.0);
      for (int i = 0; i < 4; i++) {
        h = pcgHash(h);
        sum += vec2(float(h & 65535u), float(h >> 16u)) / 65535.0;
      }
      vec2 z = (sum - 2.0) * 1.7320508;
      z = clamp(z, -u_noise.z, u_noise.z);

      vec3 hsl = rgbToHsl(v_color.rgb);
      hsl.z = clamp(hsl.z + z.x * u_noise.x, 0.0, 1.0);
      hsl.y = clamp(hsl.y + z.y * u_noise.y, 0.0, 1.0);
      outColor = vec4(hslToRgb(hsl), v_color.a);
    }
  `;
  // Grass splotch fill (used with VECTOR_VS while baking into tiles): the
  // base grass color gets two layers of random round blobs (a coarse layer A
  // and a finer layer B), each blob with its own bell-curve offset in HSL
  // lightness and saturation and a small hue shift toward yellow-green, then
  // a per-pixel bell-curve grain like the road noise. Everything is keyed on
  // world position and a per-track seed, so it is continuous across tiles.
  const GRASS_FS = `#version 300 es
    precision highp float;
    precision highp int;
    in vec4 v_color;
    uniform ivec2 u_origin;   // this tile's first texel, in world texels
    uniform float u_ppu;      // texels per world unit
    uniform uint u_seed;      // per-track seed
    uniform vec4 u_blobA;     // layer A: cell size, fill chance, min diameter, max diameter
    uniform vec4 u_blobB;     // layer B: same
    uniform vec3 u_toneA;     // layer A: lightness spread, saturation spread, max hue shift
    uniform vec3 u_toneB;     // layer B: same
    uniform vec4 u_grain;     // x = lightness spread, y = saturation spread, z = clamp (spreads), w = edge softness (world units)
    out vec4 outColor;

    uint pcgHash(uint n) {
      uint state = n * 747796405u + 2891336453u;
      uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
      return (word >> 22u) ^ word;
    }

    // Hash of an integer cell index plus a salt. Cell indexes stay small, so
    // this is exact even far from the origin.
    uint cellHash(ivec2 c, uint salt) {
      uint hx = pcgHash(uint(c.x) ^ pcgHash(salt));
      return pcgHash(uint(c.y) ^ hx ^ pcgHash(salt + 0x9e3779b9u));
    }

    float hashUnit(uint h) {
      return float(h & 16777215u) / 16777215.0;
    }

    // Bell curve from the average of 4 uniform randoms: mean 0, standard deviation 1
    float bell(uint h) {
      float sum = 0.0;
      for (int i = 0; i < 4; i++) {
        h = pcgHash(h);
        sum += float(h & 65535u) / 65535.0;
      }
      return (sum - 2.0) * 1.7320508;
    }

    vec3 rgbToHsl(vec3 c) {
      float mx = max(c.r, max(c.g, c.b));
      float mn = min(c.r, min(c.g, c.b));
      float l = (mx + mn) * 0.5;
      float d = mx - mn;
      float h = 0.0;
      float s = 0.0;
      if (d > 0.00001) {
        s = d / max(1.0 - abs(2.0 * l - 1.0), 0.00001);
        if (mx == c.r) {
          h = mod((c.g - c.b) / d, 6.0);
        } else if (mx == c.g) {
          h = (c.b - c.r) / d + 2.0;
        } else {
          h = (c.r - c.g) / d + 4.0;
        }
        h = h / 6.0;
      }
      return vec3(h, s, l);
    }

    vec3 hslToRgb(vec3 hsl) {
      vec3 k = clamp(abs(mod(hsl.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
      float chroma = (1.0 - abs(2.0 * hsl.z - 1.0)) * hsl.y;
      return hsl.z + chroma * (k - 0.5);
    }

    // One blob layer. Each grid cell may hold one round blob, jittered inside
    // the cell. The neighboring cells are checked too, so blobs can cross
    // cell edges. Where blobs overlap, the one whose center is nearest wins,
    // and the coverage is the strongest of the overlapping blobs, so the soft
    // edge of one blob never shows a halo over another blob.
    // Returns the pixel color after painting this layer's blobs over col.
    vec3 blobLayer(vec3 col, vec3 baseHsl, vec2 world, vec4 blob, vec3 tone, uint salt, float soft, float clampN) {
      float cell = max(blob.x, 0.001);
      float maxR = max(blob.z, blob.w) * 0.5;
      // A blob reaches at most maxR + soft/2 from its center, and its center
      // lies inside its own cell, so a 3x3 neighborhood is enough as long as
      // that reach is no more than one cell. Bigger blobs widen the search.
      int reach = int(clamp(ceil((maxR + soft * 0.5) / cell), 1.0, 4.0));
      ivec2 base = ivec2(floor(world / cell));
      float bestDist = 1e9;
      float bestCover = 0.0;
      vec3 bestTone = vec3(0.0);

      for (int dy = -reach; dy <= reach; dy++) {
        for (int dx = -reach; dx <= reach; dx++) {
          ivec2 c = base + ivec2(dx, dy);
          uint h = cellHash(c, salt);
          if (hashUnit(h) >= blob.y) continue;          // this cell has no blob
          h = pcgHash(h);
          vec2 jitter = vec2(float(h & 65535u), float(h >> 16u)) / 65535.0;
          h = pcgHash(h);
          float radius = mix(blob.z, blob.w, hashUnit(h)) * 0.5;
          vec2 center = (vec2(c) + jitter) * cell;
          float dist = distance(world, center);
          float cover = 1.0 - smoothstep(radius - soft * 0.5, radius + soft * 0.5, dist);
          if (cover <= 0.0) continue;
          bestCover = max(bestCover, cover);   // outer edges stay soft, overlaps stay solid
          if (dist >= bestDist) continue;
          bestDist = dist;
          uint hc = pcgHash(h ^ 0x68bc21ebu);
          float dl = clamp(bell(hc), -clampN, clampN) * tone.x;
          float ds = clamp(bell(hc ^ 0x02e5be93u), -clampN, clampN) * tone.y;
          float dh = hashUnit(pcgHash(hc ^ 0x967a889bu)) * tone.z;   // toward yellow
          bestTone = vec3(dh, ds, dl);
        }
      }

      if (bestCover <= 0.0) return col;
      vec3 hsl = baseHsl;
      hsl.x = fract(hsl.x - bestTone.x);
      hsl.y = clamp(hsl.y + bestTone.y, 0.0, 1.0);
      hsl.z = clamp(hsl.z + bestTone.z, 0.0, 1.0);
      return mix(col, hslToRgb(hsl), bestCover);
    }

    void main() {
      ivec2 texel = u_origin + ivec2(floor(gl_FragCoord.xy));
      vec2 world = (vec2(texel) + 0.5) / max(u_ppu, 0.0001);
      float soft = max(u_grain.w, 0.001);
      float clampN = max(u_grain.z, 0.0);
      vec3 baseHsl = rgbToHsl(v_color.rgb);

      vec3 col = v_color.rgb;
      col = blobLayer(col, baseHsl, world, u_blobA, u_toneA, u_seed ^ 0x51ed270bu, soft, clampN);
      col = blobLayer(col, baseHsl, world, u_blobB, u_toneB, u_seed ^ 0x2f1b3c4du, soft, clampN);

      // Per-pixel grain, same bell curve as the road noise
      uint h = pcgHash(uint(texel.x) ^ pcgHash(uint(texel.y) ^ pcgHash(u_seed ^ 0x7f4a7c15u)));
      float grainL = clamp(bell(h), -clampN, clampN);
      float grainS = clamp(bell(pcgHash(h ^ 0x1b873593u)), -clampN, clampN);
      vec3 hsl = rgbToHsl(col);
      hsl.z = clamp(hsl.z + grainL * u_grain.x, 0.0, 1.0);
      hsl.y = clamp(hsl.y + grainS * u_grain.y, 0.0, 1.0);
      outColor = vec4(hslToRgb(hsl), v_color.a);
    }
  `;

  function compileShader(gl, type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error('VecGL shader compile error: ' + log);
    }
    return sh;
  }

  function createProgram(gl, vsSrc, fsSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error('VecGL program link error: ' + log);
    }
    return prog;
  }

  // =========================================================================
  // Retained Meshes (Static & Appendable Dynamic)
  // =========================================================================
  class VecMesh {
    constructor(gl, data, vertexCount, isDynamic) {
      this.gl = gl;
      this.vbo = gl.createBuffer();
      this.vao = gl.createVertexArray();
      this.vertexCount = vertexCount;
      this.isDynamic = !!isDynamic;
      this.capacityFloats = data.length;

      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, isDynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
      gl.bindVertexArray(null);
    }

    clear() {
      this.vertexCount = 0;
    }

    append(floatData, floatCount) {
      if (floatCount <= 0) return;
      const gl = this.gl;
      const currentFloats = this.vertexCount * 6;
      const neededFloats = currentFloats + floatCount;

      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      if (neededFloats > this.capacityFloats) {
        // Grow buffer while preserving existing GPU data via copyBufferSubData
        let newCap = Math.max(this.capacityFloats * 2, neededFloats + 6000);
        const newVbo = gl.createBuffer();
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, newVbo);
        gl.bufferData(gl.COPY_WRITE_BUFFER, newCap * 4, gl.DYNAMIC_DRAW);
        if (currentFloats > 0) {
          gl.bindBuffer(gl.COPY_READ_BUFFER, this.vbo);
          gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, currentFloats * 4);
        }
        gl.bindBuffer(gl.COPY_READ_BUFFER, null);
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);

        gl.deleteBuffer(this.vbo);
        this.vbo = newVbo;
        this.capacityFloats = newCap;

        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
        gl.bindVertexArray(null);
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, currentFloats * 4, floatData.subarray(0, floatCount));
      this.vertexCount += floatCount / 6;
    }

    dispose() {
      if (this.vbo) {
        this.gl.deleteBuffer(this.vbo);
        this.vbo = null;
      }
      if (this.vao) {
        this.gl.deleteVertexArray(this.vao);
        this.vao = null;
      }
      this.vertexCount = 0;
    }
  }

  // =========================================================================
  // Tiled Render-to-Texture Layer
  // =========================================================================
  class VecTileLayer {
    constructor(engine, options) {
      const o = options || {};
      this.engine = engine;
      this.pxPerUnit = o.pxPerUnit > 0 ? o.pxPerUnit : 1;
      const size = Math.max(16, Math.floor(o.tileSize || 1024));
      const maxTex = engine.gl.getParameter(engine.gl.MAX_TEXTURE_SIZE) || 4096;
      this.tileSize = Math.min(size, maxTex);
      this.tileWorld = this.tileSize / this.pxPerUnit;
      this.mipmaps = o.mipmaps !== false;
      this.tiles = new Map(); // 'tx,ty' -> { tx, ty, tex, fbo, mipDirty }
      this._dirtyMipTiles = new Set();
      this._disposed = false;
    }

    // Runs normal VecGL draw calls (world coordinates, identity transform) and
    // renders the emitted triangles into every tile their bounds touch.
    stamp(fn) {
      this.engine._stampTileLayer(this, fn);
    }

    // Bakes a whole background into this layer in one go. Each pass is
    // { draw(v), program, params } and passes are drawn in order.
    //   program: 'noise' -> bell-curve HSL noise on the fill color, with
    //            params { lSpread, sSpread, clamp }
    //   program: 'grass' -> splotchy grass: two layers of random round blobs
    //            plus per-pixel grain, with params { seed, a, b,
    //            grainLSpread, grainSSpread, clamp, edge }; a and b are
    //            { cell, fill, minD, maxD, lSpread, sSpread, hueSpread }
    // options.antialias (default true) smooths edges through one temporary
    // multisampled target. Tiles under the passes' bounds are created and
    // their old contents replaced.
    bake(passes, options) {
      this.engine._bakeTileLayer(this, passes, options);
    }

    // Drops every tile and frees its texture. Tiles are recreated lazily.
    clear() {
      const gl = this.engine.gl;
      for (const t of this.tiles.values()) {
        gl.deleteFramebuffer(t.fbo);
        gl.deleteTexture(t.tex);
      }
      this.tiles.clear();
      this._dirtyMipTiles.clear();
      this._disposed = false;
    }

    dispose() {
      this.clear();
      this._disposed = true;
    }
  }


  // =========================================================================
  // VecGL Main Engine Class
  // =========================================================================
  class VecGL {
    constructor(options) {
      const opts = options || {};
      this.dpr = opts.dpr !== undefined ? opts.dpr : Math.min(window.devicePixelRatio || 1, 2);
      this.width = opts.width || window.innerWidth;
      this.height = opts.height || window.innerHeight;
      this.containerId = opts.containerId || 'game_box';

      if (opts.canvas) {
        this.canvas = opts.canvas;
      } else {
        this._setupDocumentAndCanvas();
      }

      const gl = this.canvas.getContext('webgl2', {
        antialias: opts.antialias !== false,
        alpha: !!opts.alpha,
        depth: false,
        stencil: true,
        premultipliedAlpha: false,
        preserveDrawingBuffer: !!opts.preserveDrawingBuffer
      });

      if (!gl) {
        throw new Error('VecGL requires WebGL 2 support.');
      }
      this.gl = gl;

      // Optional anisotropic filtering for tilted tile layers
      this._anisoExt = gl.getExtension('EXT_texture_filter_anisotropic') ||
        gl.getExtension('MOZ_EXT_texture_filter_anisotropic') ||
        gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
      this._anisoMax = this._anisoExt
        ? Math.min(4, gl.getParameter(this._anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1)
        : 1;

      // Programs
      this._vecProg = createProgram(gl, VECTOR_VS, VECTOR_FS);
      this._uVP = gl.getUniformLocation(this._vecProg, 'u_viewProj');
      this._uMat = gl.getUniformLocation(this._vecProg, 'u_matrix');
      this._uHaze = gl.getUniformLocation(this._vecProg, 'u_haze');
      this._uHazeColor = gl.getUniformLocation(this._vecProg, 'u_hazeColor');
      this._uHeight = gl.getUniformLocation(this._vecProg, 'u_height');
      this._drawHeight = 0;
      const ctxAttrs = gl.getContextAttributes();
      this._canvasStencilOK = !!(ctxAttrs && ctxAttrs.stencil) && (gl.getParameter(gl.STENCIL_BITS) || 0) >= 8;
      this._stencilOK = this._canvasStencilOK;
      this._stencilMode = 'off';
      this._stencilRef = 0;
      this._stencilActive = false;

      this._vigProg = createProgram(gl, FULLSCREEN_VS, VIGNETTE_FS);
      this._uVigColor = gl.getUniformLocation(this._vigProg, 'u_color');
      this._uVigInt = gl.getUniformLocation(this._vigProg, 'u_intensity');

      this._copyProg = createProgram(gl, FULLSCREEN_VS, COPY_FS);
      this._uCopyScene = gl.getUniformLocation(this._copyProg, 'u_scene');

      this._emptyVao = gl.createVertexArray();

      // Dynamic streaming batch buffer
      this._batchCap = 65536 * 6; // 65k vertices initial
      this._batchData = new Float32Array(this._batchCap);
      this._batchCount = 0; // floats written

      this._batchVbo = gl.createBuffer();
      this._batchVao = gl.createVertexArray();
      gl.bindVertexArray(this._batchVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._batchVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this._batchCap * 4, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
      gl.bindVertexArray(null);

      // Recording target (null = live frame batch, or temporary array for static/append)
      this._recordBuf = null;
      this._recordCount = 0;
      this._appendTarget = null;

      // 2D affine matrix stack: [a, b, c, d, tx, ty]
      // x' = a*x + c*y + tx
      // y' = b*x + d*y + ty
      this._mat = [1, 0, 0, 1, 0, 0];
      this._stack = [];

      // Optional 3D perspective camera (null = standard 2D screen-space ortho)
      this._camVP = null;
      this._camInvVP = null;
      this._camEye = null;
      this._camMaxDist = 8000;
      this._camHaze = [0, 1, 0];
      this._camHazeColor = [0, 0, 0];
      this._orthoMat = new Float32Array(16);
      this._tileOrthoMat = new Float32Array(16);

      // Blend state
      this._blendMode = 'normal';

      // Optional FBO post-processing pipeline
      this._postEnabled = false;
      this._postPasses = [];
      this._fbo = null;

      // Lightweight named layers (see defineLayers / useLayer)
      this._layers = [{ name: 'default', target: null, used: false }];
      this._layerIndex = 0;
      this._layerIsolated = false;
      this._frameClear = [0, 0, 0, 1];
      this.shaders = null;

      // Resize to initial dimensions
      this.resize(this.width, this.height);

      // Default GL state
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }

    _setupDocumentAndCanvas() {
      if (!document.body) {
        document.documentElement.appendChild(document.createElement('body'));
      }
      document.body.innerHTML = '';

      const gameBox = document.createElement('div');
      gameBox.id = this.containerId;
      document.body.appendChild(gameBox);

      const styles = `
        body {
          background: #000000;
          position: relative;
          margin: 0;
          padding: 0;
          width: 100%;
          height: 100vh;
          overflow: hidden;
        }
        #${this.containerId} {
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
        }
      `;
      let style = document.querySelector('style');
      if (!style) {
        style = document.createElement('style');
        document.head.appendChild(style);
      }
      style.textContent = styles + style.textContent;

      this.canvas = document.createElement('canvas');
      this.canvas.style.position = 'absolute';
      this.canvas.style.left = '0';
      this.canvas.style.top = '0';
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.canvas.style.display = 'block';
      gameBox.appendChild(this.canvas);
    }

    resize(width, height) {
      this.width = Math.max(1, Math.floor(width));
      this.height = Math.max(1, Math.floor(height));

      const gameBox = document.getElementById(this.containerId);
      if (gameBox) {
        gameBox.style.width = this.width + 'px';
        gameBox.style.height = this.height + 'px';
      }

      const backingW = Math.max(1, Math.floor(this.width * this.dpr));
      const backingH = Math.max(1, Math.floor(this.height * this.dpr));
      this.canvas.width = backingW;
      this.canvas.height = backingH;
      this.gl.viewport(0, 0, backingW, backingH);

      if (this._postEnabled) {
        this._rebuildPostFBO(backingW, backingH);
      }
      this._destroyLayerTargets();
    }

    resizeToFullscreen() {
      this.resize(window.innerWidth, window.innerHeight);
    }

    // -----------------------------------------------------------------------
    // Post-Process Pipeline (Ready for future Glow / Bloom / CRT shaders)
    // -----------------------------------------------------------------------
    enablePostProcess(enabled) {
      this._postEnabled = !!enabled;
      if (this._postEnabled) {
        this._rebuildPostFBO(this.canvas.width, this.canvas.height);
      } else {
        this._destroyPostFBO();
      }
    }

    addPostPass(name, fragmentSource, setUniforms) {
      const prog = createProgram(this.gl, FULLSCREEN_VS, fragmentSource);
      this._postPasses.push({
        name: name,
        prog: prog,
        uScene: this.gl.getUniformLocation(prog, 'u_scene'),
        uRes: this.gl.getUniformLocation(prog, 'u_resolution'),
        setUniforms: setUniforms || null
      });
      if (!this._postEnabled) this.enablePostProcess(true);
    }

    removePostPass(name) {
      const idx = this._postPasses.findIndex(p => p.name === name);
      if (idx !== -1) {
        this.gl.deleteProgram(this._postPasses[idx].prog);
        this._postPasses.splice(idx, 1);
      }
    }

    _destroyPostFBO() {
      if (!this._fbo) return;
      const gl = this.gl;
      gl.deleteFramebuffer(this._fbo.msaaFbo);
      gl.deleteRenderbuffer(this._fbo.msaaRb);
      for (let i = 0; i < 2; i++) {
        gl.deleteFramebuffer(this._fbo.pingFbo[i]);
        gl.deleteTexture(this._fbo.pingTex[i]);
      }
      if (this._fbo.msaaStencilRb) gl.deleteRenderbuffer(this._fbo.msaaStencilRb);
      if (this._fbo.compFbo) {
        gl.deleteFramebuffer(this._fbo.compFbo);
        gl.deleteTexture(this._fbo.compTex);
      }
      this._fbo = null;
      this._destroyLayerTargets();
      if (this.shaders && typeof this.shaders._destroyAuxTargets === 'function') {
        this.shaders._destroyAuxTargets();
      }
    }

    _rebuildPostFBO(w, h) {
      this._destroyPostFBO();
      const gl = this.gl;
      const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);

      const msaaFbo = gl.createFramebuffer();
      const msaaRb = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
      gl.bindRenderbuffer(gl.RENDERBUFFER, msaaRb);
      if (samples > 1) {
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
      } else {
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
      }
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaaRb);
      const msaaStencilRb = attachStencilBuffer(gl, w, h, samples);

      const pingFbo = [];
      const pingTex = [];
      for (let i = 0; i < 2; i++) {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        pingFbo.push(fbo);
        pingTex.push(tex);
      }

      // Composite target that isolated layers are blended into, in layer order
      const compTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, compTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const compFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, compFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, compTex, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this._fbo = { msaaFbo, msaaRb, msaaStencilRb, pingFbo, pingTex, compFbo, compTex, w, h };
    }

    _ensureShaderTargets() {
      // hook point for VecShaders; nothing to allocate until a frame needs it
    }

    // -----------------------------------------------------------------------
    // Lightweight Layers
    // -----------------------------------------------------------------------
    // Declares the ordered named layers for this game, bottom first.
    // Without this call there is one implicit 'default' layer.
    defineLayers(names) {
      this._destroyLayerTargets();
      const list = Array.isArray(names) && names.length ? names : ['default'];
      this._layers = list.map(name => ({ name: String(name), target: null, used: false }));
      this._layerIndex = 0;
    }

    addLayer(name) {
      if (this._layers.length === 1 && this._layers[0].name === 'default' && name !== 'default') {
        this._layers = [];
      }
      if (!this._layers.some(l => l.name === name)) {
        this._layers.push({ name: String(name), target: null, used: false });
      }
    }

    getLayers() {
      return this._layers.map(l => l.name);
    }

    getLayer() {
      return this._layers[this._layerIndex].name;
    }

    // Switches which layer later draw calls go to. Safe to call in any order
    // within a frame; each isolated layer keeps its contents until endFrame.
    useLayer(name) {
      const idx = this._layers.findIndex(l => l.name === name);
      if (idx === -1 || idx === this._layerIndex) return false;
      this.flush();
      this._layerIndex = idx;
      this._bindDrawTarget();
      return true;
    }

    withLayer(name, fn) {
      const prev = this._layers[this._layerIndex].name;
      this.useLayer(name);
      try {
        fn(this);
      } finally {
        this.useLayer(prev);
      }
    }

    _layerIsolationWanted() {
      return !!(this.shaders && typeof this.shaders._needsLayerIsolation === 'function' &&
        this.shaders._needsLayerIsolation() && this._postEnabled && this._fbo);
    }

    _bindDrawTarget() {
      const gl = this.gl;
      if (this._layerIsolated) {
        const layer = this._layers[this._layerIndex];
        if (!layer.target) layer.target = this._makeLayerTarget(this._fbo.w, this._fbo.h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, layer.target.msaaFbo);
        if (!layer.used) {
          gl.clearColor(0, 0, 0, 0);
          gl.stencilMask(0xff);
          gl.clearStencil(0);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
          if (this._stencilActive && this._stencilMode === 'shadow') gl.stencilMask(0x80);
          layer.used = true;
        }
      } else if (this._postEnabled && this._fbo) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo.msaaFbo);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    _makeLayerTarget(w, h) {
      const gl = this.gl;
      const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
      const msaaFbo = gl.createFramebuffer();
      const msaaRb = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
      gl.bindRenderbuffer(gl.RENDERBUFFER, msaaRb);
      if (samples > 1) {
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
      } else {
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
      }
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaaRb);
      const stencilRb = attachStencilBuffer(gl, w, h, samples);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { msaaFbo, msaaRb, stencilRb, fbo, tex, w, h };
    }

    _destroyLayerTargets() {
      const gl = this.gl;
      if (!this._layers) return;
      for (const layer of this._layers) {
        const t = layer.target;
        if (!t) continue;
        gl.deleteFramebuffer(t.msaaFbo);
        gl.deleteRenderbuffer(t.msaaRb);
        if (t.stencilRb) gl.deleteRenderbuffer(t.stencilRb);
        gl.deleteFramebuffer(t.fbo);
        gl.deleteTexture(t.tex);
        layer.target = null;
      }
    }

    _resolveInto(readFbo, drawFbo, w, h) {
      const gl = this.gl;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawFbo);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }

    // -----------------------------------------------------------------------
    // Frame Lifecycle
    // -----------------------------------------------------------------------
    beginFrame(clearColor) {
      const gl = this.gl;
      this._batchCount = 0;
      this._stack.length = 0;
      this._mat = [1, 0, 0, 1, 0, 0];
      this._blendMode = 'normal';
      this._camVP = null;
      this._camInvVP = null;
      this._camEye = null;
      this._camHaze = [0, 1, 0];
      this._camHazeColor = [0, 0, 0];
      this._drawHeight = 0;
      if (this._stencilMode !== 'off' || this._stencilActive) {
        this._stencilMode = 'off';
        this._stencilRef = 0;
        this._stencilActive = false;
        this._applyStencilState();
      }

      this._frameClear = clearColor ? parseColor(clearColor) : [0, 0, 0, 1];
      this._layerIndex = 0;
      this._layerIsolated = this._layerIsolationWanted();
      for (const layer of this._layers) layer.used = false;

      this._restoreBlendFunc();

      if (this._layerIsolated) {
        // Each layer is cleared (transparent) the first time it is drawn to this frame.
        this._bindDrawTarget();
      } else {
        if (this._postEnabled && this._fbo) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo.msaaFbo);
        } else {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        if (clearColor) {
          const c = this._frameClear;
          gl.clearColor(c[0], c[1], c[2], c[3]);
          gl.stencilMask(0xff);
          gl.clearStencil(0);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
        }
      }
    }

    endFrame() {
      this.flush();
      const shaders = this.shaders;
      const shadersLive = !!(shaders && typeof shaders._present === 'function' && shaders.hasActive() && this._fbo);

      if (shadersLive && this._postPasses.length === 0) {
        const gl = this.gl;
        const f = this._fbo;
        const ping = [
          { fbo: f.pingFbo[0], tex: f.pingTex[0] },
          { fbo: f.pingFbo[1], tex: f.pingTex[1] }
        ];
        if (this._layerIsolated) {
          const layers = [];
          for (const layer of this._layers) {
            if (!layer.target) layer.target = this._makeLayerTarget(f.w, f.h);
            if (!layer.used) {
              gl.bindFramebuffer(gl.FRAMEBUFFER, layer.target.msaaFbo);
              gl.clearColor(0, 0, 0, 0);
              gl.stencilMask(0xff);
              gl.clearStencil(0);
              gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
              layer.used = true;
            }
            this._resolveInto(layer.target.msaaFbo, layer.target.fbo, f.w, f.h);
            layers.push({ name: layer.name, tex: layer.target.tex });
          }
          shaders._present({
            layers: layers,
            composite: { fbo: f.compFbo, tex: f.compTex },
            ping: ping,
            clearColor: this._frameClear,
            w: f.w,
            h: f.h
          });
        } else {
          this._resolveInto(f.msaaFbo, f.pingFbo[0], f.w, f.h);
          shaders._present({ sceneTex: f.pingTex[0], layers: null, ping: ping, w: f.w, h: f.h });
        }
        this._layerIsolated = false;
        return;
      }

      if (this._layerIsolated && this._fbo) {
        // Old addPostPass passes are in use: flatten isolated layers into the scene first.
        this._flattenLayersToScene();
      }
      this._layerIsolated = false;

      if (this._postEnabled && this._fbo) {
        const gl = this.gl;
        const f = this._fbo;
        // Resolve MSAA to pingTex[0]
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, f.msaaFbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, f.pingFbo[0]);
        gl.blitFramebuffer(0, 0, f.w, f.h, 0, 0, f.w, f.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);

        gl.disable(gl.BLEND);
        gl.bindVertexArray(this._emptyVao);

        let srcIdx = 0;
        const passes = this._postPasses;
        if (passes.length === 0) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.useProgram(this._copyProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, f.pingTex[0]);
          gl.uniform1i(this._uCopyScene, 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        } else {
          for (let i = 0; i < passes.length; i++) {
            const p = passes[i];
            const isLast = i === passes.length - 1;
            const dstIdx = 1 - srcIdx;
            gl.bindFramebuffer(gl.FRAMEBUFFER, isLast ? null : f.pingFbo[dstIdx]);
            gl.useProgram(p.prog);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, f.pingTex[srcIdx]);
            if (p.uScene) gl.uniform1i(p.uScene, 0);
            if (p.uRes) gl.uniform2f(p.uRes, f.w, f.h);
            if (p.setUniforms) p.setUniforms(gl, p.prog, this);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            srcIdx = dstIdx;
          }
        }

        gl.bindVertexArray(null);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
    }

    // Combines isolated layers (in layer order) into the shared scene MSAA target.
    _flattenLayersToScene() {
      const gl = this.gl;
      const f = this._fbo;
      gl.bindFramebuffer(gl.FRAMEBUFFER, f.msaaFbo);
      gl.viewport(0, 0, f.w, f.h);
      const cc = this._frameClear;
      gl.clearColor(cc[0], cc[1], cc[2], cc[3]);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this._emptyVao);
      for (const layer of this._layers) {
        if (!layer.used || !layer.target) continue;
        this._resolveInto(layer.target.msaaFbo, layer.target.fbo, f.w, f.h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f.msaaFbo);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this._copyProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, layer.target.tex);
        gl.uniform1i(this._uCopyScene, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.bindVertexArray(null);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }

    setBlendMode(mode) {
      if (mode === this._blendMode) return;
      this.flush();
      this._blendMode = mode;
      this._restoreBlendFunc();
    }

    // -----------------------------------------------------------------------
    // 3D Perspective Camera (world-space ground plane z = 0)
    // -----------------------------------------------------------------------
    setCamera(viewProj, opts) {
      this.flush();
      const o = opts || {};
      this._camVP = viewProj ? new Float32Array(viewProj) : null;
      this._camInvVP = this._camVP ? invertMat4(this._camVP) : null;
      this._camEye = o.eye || null;
      this._camMaxDist = (typeof o.maxDist === 'number' && o.maxDist > 0) ? o.maxDist : 8000;
      if (o.haze && o.haze.strength > 0) {
        this._camHaze = [o.haze.start || 0, o.haze.end || 1, o.haze.strength];
        const hc = o.haze.color ? parseColor(o.haze.color) : [0.3, 0.4, 0.35, 1];
        this._camHazeColor = [hc[0], hc[1], hc[2]];
      } else {
        this._camHaze = [0, 1, 0];
        this._camHazeColor = [0, 0, 0];
      }
    }

    clearCamera() {
      this.flush();
      this._camVP = null;
      this._camInvVP = null;
      this._camEye = null;
      this._camHaze = [0, 1, 0];
      this._camHazeColor = [0, 0, 0];
    }

    _activeViewProj() {
      if (this._camVP) return this._camVP;
      return writeOrthoMat4(this._orthoMat, this.width, this.height);
    }

    // Computes the conservative world-space bounding box of the visible ground
    // plane (z = 0). Under a perspective camera, intersects the 4 frustum
    // corner rays with z = 0, clamped to _camMaxDist so steep pitch never
    // stretches to infinity.
    getVisibleGroundBounds() {
      if (this._camInvVP) {
        const invVP = this._camInvVP;
        const maxD = this._camMaxDist;
        const eye = this._camEye || unprojectNdc(invVP, 0, 0, -1) || { x: 0, y: 0, z: 1000 };
        const ndcCorners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        const pts = [];
        for (let i = 0; i < 4; i++) {
          const p0 = unprojectNdc(invVP, ndcCorners[i][0], ndcCorners[i][1], -1);
          const p1 = unprojectNdc(invVP, ndcCorners[i][0], ndcCorners[i][1], 1);
          if (!p0 || !p1) continue;
          const dx = p1.x - p0.x;
          const dy = p1.y - p0.y;
          const dz = p1.z - p0.z;
          let gx, gy;
          if (dz < -1e-6) {
            const t = -p0.z / dz;
            if (t > 0) {
              gx = p0.x + t * dx;
              gy = p0.y + t * dy;
              const rx = gx - eye.x, ry = gy - eye.y;
              const d = Math.hypot(rx, ry);
              if (d > maxD) {
                const s = maxD / d;
                gx = eye.x + rx * s;
                gy = eye.y + ry * s;
              }
            } else {
              const hlen = Math.hypot(dx, dy) || 1;
              gx = eye.x + (dx / hlen) * maxD;
              gy = eye.y + (dy / hlen) * maxD;
            }
          } else {
            // Ray is at or above horizon: project horizontally to maxD
            const hlen = Math.hypot(dx, dy) || 1;
            gx = eye.x + (dx / hlen) * maxD;
            gy = eye.y + (dy / hlen) * maxD;
          }
          pts.push({ x: gx, y: gy });
        }
        if (pts.length > 0) {
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (const p of pts) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
          }
          return { minX, minY, maxX, maxY, corners: pts };
        }
      }

      // 2D ortho fallback: invert current 2D transform on the 4 screen corners
      const m = this._mat;
      const det = m[0] * m[3] - m[2] * m[1];
      if (Math.abs(det) <= 1e-12) {
        return { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity, corners: null };
      }
      const ia = m[3] / det, ib = -m[1] / det, ic = -m[2] / det, id = m[0] / det;
      const itx = -(ia * m[4] + ic * m[5]);
      const ity = -(ib * m[4] + id * m[5]);
      const W = this.width, H = this.height;
      const screenCorners = [0, 0, W, 0, W, H, 0, H];
      const pts = [];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < 8; i += 2) {
        const wx = ia * screenCorners[i] + ic * screenCorners[i + 1] + itx;
        const wy = ib * screenCorners[i] + id * screenCorners[i + 1] + ity;
        pts.push({ x: wx, y: wy });
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
      }
      return { minX, minY, maxX, maxY, corners: pts };
    }

    // -----------------------------------------------------------------------
    // Transform Stack
    // -----------------------------------------------------------------------
    save() {
      this._stack.push(this._mat.slice());
    }

    restore() {
      if (this._stack.length > 0) {
        this._mat = this._stack.pop();
      }
    }

    resetTransform() {
      this._mat = [1, 0, 0, 1, 0, 0];
    }

    translate(x, y) {
      const m = this._mat;
      m[4] += m[0] * x + m[2] * y;
      m[5] += m[1] * x + m[3] * y;
    }

    scale(sx, sy) {
      const s2 = sy === undefined ? sx : sy;
      const m = this._mat;
      m[0] *= sx;
      m[1] *= sx;
      m[2] *= s2;
      m[3] *= s2;
    }

    rotate(rad) {
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const m = this._mat;
      const a = m[0], b = m[1], c0 = m[2], d = m[3];
      m[0] = a * c + c0 * s;
      m[1] = b * c + d * s;
      m[2] = c0 * c - a * s;
      m[3] = d * c - b * s;
    }

    // -----------------------------------------------------------------------
    // Retained Static & Appendable Dynamic Meshes
    // -----------------------------------------------------------------------
    beginStatic() {
      this._recordBuf = new Float32Array(65536 * 6);
      this._recordCount = 0;
      this._appendTarget = null;
      this.save();
      this.resetTransform();
    }

    endStatic() {
      const slice = this._recordBuf.subarray(0, this._recordCount);
      const mesh = new VecMesh(this.gl, slice, this._recordCount / 6, false);
      this._recordBuf = null;
      this._recordCount = 0;
      this.restore();
      return mesh;
    }

    createDynamicMesh(initialVertices) {
      const floats = (initialVertices || 4096) * 6;
      const empty = new Float32Array(floats);
      const mesh = new VecMesh(this.gl, empty, 0, true);
      return mesh;
    }

    beginAppend(mesh) {
      this._recordBuf = new Float32Array(8192 * 6);
      this._recordCount = 0;
      this._appendTarget = mesh;
      this.save();
      this.resetTransform();
    }

    endAppend() {
      if (this._appendTarget && this._recordCount > 0) {
        this._appendTarget.append(this._recordBuf, this._recordCount);
      }
      this._recordBuf = null;
      this._recordCount = 0;
      this._appendTarget = null;
      this.restore();
    }

    drawMesh(mesh) {
      if (!mesh || mesh.vertexCount === 0) return;
      this.flush();
      const gl = this.gl;
      const m = this._mat;
      gl.useProgram(this._vecProg);
      gl.uniformMatrix4fv(this._uVP, false, this._activeViewProj());
      gl.uniform3f(this._uHaze, this._camHaze[0], this._camHaze[1], this._camHaze[2]);
      gl.uniform3f(this._uHazeColor, this._camHazeColor[0], this._camHazeColor[1], this._camHazeColor[2]);
      gl.uniform1f(this._uHeight, this._drawHeight);
      // Column-major mat3 for GLSL
      gl.uniformMatrix3fv(this._uMat, false, [
        m[0], m[1], 0,
        m[2], m[3], 0,
        m[4], m[5], 1
      ]);
      gl.bindVertexArray(mesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.vertexCount);
      gl.bindVertexArray(null);
    }

    // -----------------------------------------------------------------------
    // Internal Vertex Emission & Flushing
    // -----------------------------------------------------------------------
    _ensureCapacity(extraFloats) {
      if (this._recordBuf) {
        if (this._recordCount + extraFloats > this._recordBuf.length) {
          let newLen = Math.max(this._recordBuf.length * 2, this._recordCount + extraFloats + 12000);
          const next = new Float32Array(newLen);
          next.set(this._recordBuf.subarray(0, this._recordCount));
          this._recordBuf = next;
        }
      } else {
        if (this._batchCount + extraFloats > this._batchCap) {
          this.flush();
          if (extraFloats > this._batchCap) {
            this._batchCap = extraFloats + 12000;
            this._batchData = new Float32Array(this._batchCap);
            const gl = this.gl;
            gl.bindBuffer(gl.ARRAY_BUFFER, this._batchVbo);
            gl.bufferData(gl.ARRAY_BUFFER, this._batchCap * 4, gl.DYNAMIC_DRAW);
          }
        }
      }
    }

    _pushTriShaded(x0, y0, x1, y1, x2, y2, colors) {
      const m = this._mat;
      this._ensureCapacity(18);
      const buf = this._recordBuf || this._batchData;
      let o = this._recordBuf ? this._recordCount : this._batchCount;
      const xs = this._shTsX || (this._shTsX = [0, 0, 0]);
      const ys = this._shTsY || (this._shTsY = [0, 0, 0]);
      xs[0] = x0; xs[1] = x1; xs[2] = x2;
      ys[0] = y0; ys[1] = y1; ys[2] = y2;
      for (let i = 0; i < 3; i++) {
        const c = colors[i];
        buf[o++] = m[0] * xs[i] + m[2] * ys[i] + m[4];
        buf[o++] = m[1] * xs[i] + m[3] * ys[i] + m[5];
        buf[o++] = c[0]; buf[o++] = c[1]; buf[o++] = c[2]; buf[o++] = c[3];
      }
      if (this._recordBuf) this._recordCount = o;
      else this._batchCount = o;
    }

    _pushTri(x0, y0, x1, y1, x2, y2, c) {
      const m = this._mat;
      const tx0 = m[0] * x0 + m[2] * y0 + m[4];
      const ty0 = m[1] * x0 + m[3] * y0 + m[5];
      const tx1 = m[0] * x1 + m[2] * y1 + m[4];
      const ty1 = m[1] * x1 + m[3] * y1 + m[5];
      const tx2 = m[0] * x2 + m[2] * y2 + m[4];
      const ty2 = m[1] * x2 + m[3] * y2 + m[5];

      this._ensureCapacity(18);
      const buf = this._recordBuf || this._batchData;
      let o = this._recordBuf ? this._recordCount : this._batchCount;
      const r = c[0], g = c[1], b = c[2], a = c[3];

      buf[o++] = tx0; buf[o++] = ty0; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
      buf[o++] = tx1; buf[o++] = ty1; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
      buf[o++] = tx2; buf[o++] = ty2; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;

      if (this._recordBuf) this._recordCount = o;
      else this._batchCount = o;
    }

    _pushQuad(x0, y0, x1, y1, x2, y2, x3, y3, c) {
      const m = this._mat;
      const tx0 = m[0] * x0 + m[2] * y0 + m[4];
      const ty0 = m[1] * x0 + m[3] * y0 + m[5];
      const tx1 = m[0] * x1 + m[2] * y1 + m[4];
      const ty1 = m[1] * x1 + m[3] * y1 + m[5];
      const tx2 = m[0] * x2 + m[2] * y2 + m[4];
      const ty2 = m[1] * x2 + m[3] * y2 + m[5];
      const tx3 = m[0] * x3 + m[2] * y3 + m[4];
      const ty3 = m[1] * x3 + m[3] * y3 + m[5];

      this._ensureCapacity(36);
      const buf = this._recordBuf || this._batchData;
      let o = this._recordBuf ? this._recordCount : this._batchCount;
      const r = c[0], g = c[1], b = c[2], a = c[3];

      buf[o++] = tx0; buf[o++] = ty0; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
      buf[o++] = tx1; buf[o++] = ty1; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
      buf[o++] = tx2; buf[o++] = ty2; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;

      buf[o++] = tx0; buf[o++] = ty0; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
      buf[o++] = tx2; buf[o++] = ty2; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
      buf[o++] = tx3; buf[o++] = ty3; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;

      if (this._recordBuf) this._recordCount = o;
      else this._batchCount = o;
    }

    flush() {
      if (this._batchCount === 0) return;
      const gl = this.gl;
      gl.useProgram(this._vecProg);
      gl.uniformMatrix4fv(this._uVP, false, this._activeViewProj());
      gl.uniform3f(this._uHaze, this._camHaze[0], this._camHaze[1], this._camHaze[2]);
      gl.uniform3f(this._uHazeColor, this._camHazeColor[0], this._camHazeColor[1], this._camHazeColor[2]);
      gl.uniform1f(this._uHeight, this._drawHeight);
      gl.uniformMatrix3fv(this._uMat, false, [
        1, 0, 0,
        0, 1, 0,
        0, 0, 1
      ]);
      gl.bindVertexArray(this._batchVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._batchVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._batchData.subarray(0, this._batchCount));
      gl.drawArrays(gl.TRIANGLES, 0, this._batchCount / 6);
      gl.bindVertexArray(null);
      this._batchCount = 0;
    }


    // -----------------------------------------------------------------------
    // Height above the ground plane (flat cutouts) and stencil helpers
    // -----------------------------------------------------------------------
    // Sets the height (world units) for later vector drawing. Flushes first.
    setHeight(z) {
      const h = (typeof z === 'number' && isFinite(z)) ? z : 0;
      if (h === this._drawHeight) return;
      this.flush();
      this._drawHeight = h;
    }

    getHeight() {
      return this._drawHeight;
    }

    // Stencil availability depends on the target the current frame draws into.
    hasStencil() {
      if (this._layerIsolated) {
        const t = this._layers[this._layerIndex].target;
        this._stencilOK = !!(t && t.stencilRb);
      } else if (this._postEnabled && this._fbo) {
        this._stencilOK = !!this._fbo.msaaStencilRb;
      } else {
        this._stencilOK = !!this._canvasStencilOK;
      }
      return this._stencilOK;
    }

    clearStencil() {
      this.flush();
      if (!this.hasStencil()) return;
      const gl = this.gl;
      gl.stencilMask(0xff);
      gl.clearStencil(0);
      gl.clear(gl.STENCIL_BUFFER_BIT);
      if (this._stencilActive && this._stencilMode === 'shadow') gl.stencilMask(0x80);
    }

    // Shared stencil modes for one level:
    //   'receiver'      : mark receiver surface with ref, no color
    //   'receiverColor' : draw normally and mark receiver surface with ref
    //   'shadow'        : draw where stencil == ref and set bit 7 in the same draw,
    //                     so overlapping shadows on this level do not stack
    //   'off'           : restore normal drawing
    setStencilMode(mode, ref) {
      mode = mode || 'off';
      const r = mode === 'off' ? 0 : ((ref || 0) & 0x7f);
      const active = mode !== 'off' && this.hasStencil();
      if (mode === this._stencilMode && r === this._stencilRef && active === this._stencilActive) return;
      this.flush();
      this._stencilMode = mode;
      this._stencilRef = r;
      this._stencilActive = active;
      this._applyStencilState();
    }

    _applyStencilState() {
      const gl = this.gl;
      const mode = this._stencilMode;
      const r = this._stencilRef;
      gl.stencilMask(0xff);
      if (this._stencilActive && (mode === 'receiver' || mode === 'receiverColor')) {
        gl.enable(gl.STENCIL_TEST);
        gl.stencilFunc(gl.ALWAYS, r, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      } else if (this._stencilActive && mode === 'shadow') {
        gl.enable(gl.STENCIL_TEST);
        gl.stencilFunc(gl.EQUAL, r, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
        gl.stencilMask(0x80);
      } else {
        gl.disable(gl.STENCIL_TEST);
        gl.stencilFunc(gl.ALWAYS, 0, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      }
      const hide = mode === 'receiver';
      gl.colorMask(!hide, !hide, !hide, !hide);
    }

    // Tiles have no stencil buffer and are drawn flat; restore the scene state afterwards.
    _beginTileState() {
      const gl = this.gl;
      gl.disable(gl.STENCIL_TEST);
      gl.colorMask(true, true, true, true);
      gl.useProgram(this._vecProg);
      gl.uniform1f(this._uHeight, 0);
    }

    _endTileState() {
      this._bindDrawTarget();
      this._stencilActive = this._stencilMode !== 'off' && this.hasStencil();
      this._applyStencilState();
      this._restoreBlendFunc();
    }

    // Quad with per-vertex alpha: inner edge (x0,y0)-(x1,y1) uses color, outer edge fades to alpha 0.
    fillFadedBand(x0, y0, x1, y1, x2, y2, x3, y3, color) {
      const outer = this._fbOuter || (this._fbOuter = [0, 0, 0, 0]);
      outer[0] = color[0]; outer[1] = color[1]; outer[2] = color[2]; outer[3] = 0;
      this._pushTriShaded(x0, y0, x1, y1, x2, y2, [color, color, outer]);
      this._pushTriShaded(x0, y0, x2, y2, x3, y3, [color, outer, outer]);
    }

    // Shadow of a convex polygon shifted by (ox, oy) in local units.
    // part: 'core' (solid core only), 'rim' (faded outer rim only), otherwise both.
    // coreColor / rimColor: [r, g, b, a]. Rim fades from rimColor at the core edge to alpha 0.
    fillShadowPolygon(points, ox, oy, rimWidth, coreColor, rimColor, part) {
      const n = points ? points.length : 0;
      if (n < 3 || n > 128) return;
      const X = this._shX || (this._shX = new Float64Array(128));
      const Y = this._shY || (this._shY = new Float64Array(128));
      const RX = this._shRX || (this._shRX = new Float64Array(128));
      const RY = this._shRY || (this._shRY = new Float64Array(128));
      let area = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        area += points[i].x * points[j].y - points[j].x * points[i].y;
      }
      const sgn = area >= 0 ? 1 : -1;
      for (let i = 0; i < n; i++) {
        X[i] = points[i].x + ox;
        Y[i] = points[i].y + oy;
      }
      if (part !== 'rim') {
        for (let i = 1; i < n - 1; i++) {
          this._pushTri(X[0], Y[0], X[i], Y[i], X[i + 1], Y[i + 1], coreColor);
        }
        if (part === 'core') return;
      }
      if (!(rimWidth > 0)) return;
      for (let i = 0; i < n; i++) {
        const ip = (i - 1 + n) % n, inx = (i + 1) % n;
        let d0x = X[i] - X[ip], d0y = Y[i] - Y[ip];
        let l = Math.hypot(d0x, d0y) || 1; d0x /= l; d0y /= l;
        let d1x = X[inx] - X[i], d1y = Y[inx] - Y[i];
        l = Math.hypot(d1x, d1y) || 1; d1x /= l; d1y /= l;
        const n0x = sgn * d0y, n0y = -sgn * d0x;
        const n1x = sgn * d1y, n1y = -sgn * d1x;
        let mx = n0x + n1x, my = n0y + n1y;
        const ml = Math.hypot(mx, my);
        if (ml < 1e-6) { mx = n1x; my = n1y; }
        else { mx /= ml; my /= ml; }
        const dot = Math.max(0.34, mx * n1x + my * n1y);
        const sc = rimWidth / dot;
        RX[i] = X[i] + mx * sc;
        RY[i] = Y[i] + my * sc;
      }
      const rc = rimColor;
      const outer = this._shOuter || (this._shOuter = [0, 0, 0, 0]);
      outer[0] = rc[0]; outer[1] = rc[1]; outer[2] = rc[2]; outer[3] = 0;
      const cols = this._shCols || (this._shCols = [null, null, null]);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        cols[0] = rc; cols[1] = rc; cols[2] = outer;
        this._pushTriShaded(X[i], Y[i], X[j], Y[j], RX[j], RY[j], cols);
        cols[0] = rc; cols[1] = outer; cols[2] = outer;
        this._pushTriShaded(X[i], Y[i], RX[j], RY[j], RX[i], RY[i], cols);
      }
    }

    // -----------------------------------------------------------------------
    // Shadow Helper (applies screen/world-aligned drop shadow before drawFn)
    // -----------------------------------------------------------------------
    _withShadow(opts, drawFn) {
      if (opts && opts.shadow) {
        const sh = opts.shadow;
        const sc = parseColor(sh.color || '#000000aa');
        const ox = sh.offsetX || 0;
        const oy = sh.offsetY || 0;
        const blur = sh.blur || 0;
        // Translate in current coordinate space
        this.save();
        if (sh.screenSpace) {
          this._mat[4] += ox;
          this._mat[5] += oy;
        } else {
          this.translate(ox, oy);
        }
        if (blur > 1) {
          const soft = [sc[0], sc[1], sc[2], sc[3] * 0.45];
          drawFn(soft, blur * 0.5);
        }
        drawFn(sc, 0);
        this.restore();
      }
    }

    // -----------------------------------------------------------------------
    // Path Factory
    // -----------------------------------------------------------------------
    path() {
      return new VecPath();
    }

    // -----------------------------------------------------------------------
    // Basic Primitives: Rect & Rounded Rect
    // -----------------------------------------------------------------------
    fillRect(x, y, w, h, color, opts) {
      if (w === 0 || h === 0) return;
      const c = parseColor(color);
      this._withShadow(opts, (sc, expand) => {
        this._pushQuad(
          x - expand, y - expand,
          x + w + expand, y - expand,
          x + w + expand, y + h + expand,
          x - expand, y + h + expand,
          sc
        );
      });
      this._pushQuad(x, y, x + w, y, x + w, y + h, x, y + h, c);
    }

    strokeRect(x, y, w, h, color, lineWidth, opts) {
      const pts = [
        { x: x, y: y },
        { x: x + w, y: y },
        { x: x + w, y: y + h },
        { x: x, y: y + h }
      ];
      this.strokePolyline(pts, color, lineWidth, Object.assign({ closed: true, join: 'miter' }, opts));
    }

    _roundedRectPoints(x, y, w, h, r) {
      const rad = Math.max(0, Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5));
      if (rad < 0.25) {
        return [
          { x: x, y: y },
          { x: x + w, y: y },
          { x: x + w, y: y + h },
          { x: x, y: y + h }
        ];
      }
      const pts = [];
      const segs = Math.max(3, Math.min(8, Math.ceil(rad * 0.8)));
      const corners = [
        { cx: x + w - rad, cy: y + rad, start: -PI / 2, end: 0 },
        { cx: x + w - rad, cy: y + h - rad, start: 0, end: PI / 2 },
        { cx: x + rad, cy: y + h - rad, start: PI / 2, end: PI },
        { cx: x + rad, cy: y + rad, start: PI, end: PI * 1.5 }
      ];
      for (let c = 0; c < 4; c++) {
        const cn = corners[c];
        for (let i = 0; i <= segs; i++) {
          const a = cn.start + ((cn.end - cn.start) * i) / segs;
          pts.push({ x: cn.cx + Math.cos(a) * rad, y: cn.cy + Math.sin(a) * rad });
        }
      }
      return pts;
    }

    fillRoundedRect(x, y, w, h, radius, color, opts) {
      const pts = this._roundedRectPoints(x, y, w, h, radius);
      this.fillConvexPolygon(pts, color, opts);
    }

    strokeRoundedRect(x, y, w, h, radius, color, lineWidth, opts) {
      const pts = this._roundedRectPoints(x, y, w, h, radius);
      this.strokePolyline(pts, color, lineWidth, Object.assign({ closed: true, join: 'bevel' }, opts));
    }

    // -----------------------------------------------------------------------
    // Circles & Arcs
    // -----------------------------------------------------------------------
    fillCircle(cx, cy, r, color, opts) {
      if (r <= 0) return;
      const c = parseColor(color);
      const segs = (opts && opts.segments) || Math.max(14, Math.min(64, Math.ceil(r * 1.4)));

      if (opts && opts.glow) {
        const gc = parseColor(opts.glow.color || color);
        const rad = opts.glow.radius || 6;
        const steps = 3;
        for (let s = steps; s >= 1; s--) {
          const t = s / steps;
          const halo = [gc[0], gc[1], gc[2], gc[3] * 0.22 * (1 - t * 0.55)];
          this._fillCircleRaw(cx, cy, r + rad * t, segs, halo);
        }
      }

      this._withShadow(opts, (sc, expand) => {
        this._fillCircleRaw(cx, cy, r + expand, segs, sc);
      });

      this._fillCircleRaw(cx, cy, r, segs, c);
    }

    _fillCircleRaw(cx, cy, r, segs, c) {
      let px = cx + r;
      let py = cy;
      for (let i = 1; i <= segs; i++) {
        const a = (i / segs) * PI2;
        const nx = cx + Math.cos(a) * r;
        const ny = cy + Math.sin(a) * r;
        this._pushTri(cx, cy, px, py, nx, ny, c);
        px = nx;
        py = ny;
      }
    }

    strokeCircle(cx, cy, r, color, lineWidth, opts) {
      if (r <= 0) return;
      const segs = (opts && opts.segments) || Math.max(16, Math.min(72, Math.ceil(r * 1.5)));
      const pts = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * PI2;
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
      this.strokePolyline(pts, color, lineWidth, Object.assign({ closed: true, join: 'bevel' }, opts));
    }

    fillArc(cx, cy, r, startAngle, endAngle, color, opts) {
      if (r <= 0) return;
      const c = parseColor(color);
      const ccw = !!(opts && opts.ccw);
      let sweep = endAngle - startAngle;
      if (ccw) {
        if (sweep > 0) sweep -= PI2;
      } else {
        if (sweep < 0) sweep += PI2;
      }
      if (Math.abs(sweep) < EPS) return;
      const segs = (opts && opts.segments) || Math.max(8, Math.ceil((Math.abs(sweep) / PI2) * Math.max(20, r * 1.2)));
      let px = cx + Math.cos(startAngle) * r;
      let py = cy + Math.sin(startAngle) * r;
      for (let i = 1; i <= segs; i++) {
        const a = startAngle + (sweep * i) / segs;
        const nx = cx + Math.cos(a) * r;
        const ny = cy + Math.sin(a) * r;
        this._pushTri(cx, cy, px, py, nx, ny, c);
        px = nx;
        py = ny;
      }
    }

    strokeArc(cx, cy, r, startAngle, endAngle, color, lineWidth, opts) {
      if (r <= 0) return;
      const ccw = !!(opts && opts.ccw);
      let sweep = endAngle - startAngle;
      if (ccw) {
        if (sweep > 0) sweep -= PI2;
      } else {
        if (sweep < 0) sweep += PI2;
      }
      if (Math.abs(sweep) < EPS) return;
      const segs = (opts && opts.segments) || Math.max(8, Math.ceil((Math.abs(sweep) / PI2) * Math.max(24, r * 1.4)));
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const a = startAngle + (sweep * i) / segs;
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
      this.strokePolyline(pts, color, lineWidth, Object.assign({ closed: false, join: 'bevel' }, opts));
    }

    // -----------------------------------------------------------------------
    // Polygons (Convex fast path, General concave ear-clipping, Holes)
    // -----------------------------------------------------------------------
    fillConvexPolygon(points, color, opts) {
      if (!points || points.length < 3) return;
      const c = parseColor(color);
      this._withShadow(opts, (sc) => {
        this._fillFan(points, sc);
      });
      this._fillFan(points, c);
    }

    _fillFan(pts, c) {
      const p0 = pts[0];
      for (let i = 1; i < pts.length - 1; i++) {
        this._pushTri(p0.x, p0.y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, c);
      }
    }

    fillPolygon(points, color, opts) {
      if (!points || points.length < 3) return;
      const c = parseColor(color);
      const tris = triangulatePolygon(points, null);
      if (tris.length === 0) return;

      this._withShadow(opts, (sc) => {
        for (let i = 0; i < tris.length; i += 6) {
          this._pushTri(tris[i], tris[i + 1], tris[i + 2], tris[i + 3], tris[i + 4], tris[i + 5], sc);
        }
      });

      for (let i = 0; i < tris.length; i += 6) {
        this._pushTri(tris[i], tris[i + 1], tris[i + 2], tris[i + 3], tris[i + 4], tris[i + 5], c);
      }
    }

    fillPolygonWithHoles(outerPoints, holes, color, opts) {
      if (!outerPoints || outerPoints.length < 3) return;
      const c = parseColor(color);
      const tris = triangulatePolygon(outerPoints, holes);
      if (tris.length === 0) return;

      this._withShadow(opts, (sc) => {
        for (let i = 0; i < tris.length; i += 6) {
          this._pushTri(tris[i], tris[i + 1], tris[i + 2], tris[i + 3], tris[i + 4], tris[i + 5], sc);
        }
      });

      for (let i = 0; i < tris.length; i += 6) {
        this._pushTri(tris[i], tris[i + 1], tris[i + 2], tris[i + 3], tris[i + 4], tris[i + 5], c);
      }
    }

    // -----------------------------------------------------------------------
    // Lines & Polylines (with joins, caps, dashes, shadows, glow)
    // -----------------------------------------------------------------------
    line(x1, y1, x2, y2, color, lineWidth, opts) {
      this.strokePolyline([{ x: x1, y: y1 }, { x: x2, y: y2 }], color, lineWidth, opts);
    }

    strokePolyline(points, color, lineWidth, opts) {
      if (!points || points.length < 2) return;
      const lw = lineWidth !== undefined ? lineWidth : 1;
      if (lw <= 0) return;
      const o = opts || {};
      const c = parseColor(color);
      const closed = !!o.closed;
      const join = o.join || 'bevel';
      const cap = o.cap || 'butt';
      const dash = o.dash;

      if (o.glow) {
        const gc = parseColor(o.glow.color || color);
        const rad = o.glow.radius || 4;
        for (let s = 2; s >= 1; s--) {
          const halo = [gc[0], gc[1], gc[2], gc[3] * (0.28 / s)];
          const w = lw + rad * s * 0.9;
          this._strokePolylinePass(points, halo, w, closed, join, cap, dash);
        }
      }

      this._withShadow(o, (sc, expand) => {
        this._strokePolylinePass(points, sc, lw + expand, closed, join, cap, dash);
      });

      this._strokePolylinePass(points, c, lw, closed, join, cap, dash);
    }

    _strokePolylinePass(points, color, lineWidth, closed, join, cap, dash) {
      if (dash && dash.length >= 2) {
        const sublines = this._dashPolyline(points, closed, dash);
        for (let i = 0; i < sublines.length; i++) {
          this._strokeSolidPolyline(sublines[i], color, lineWidth, false, join, cap);
        }
      } else {
        this._strokeSolidPolyline(points, color, lineWidth, closed, join, cap);
      }
    }

    _dashPolyline(points, closed, dash) {
      const segs = [];
      const n = points.length;
      const count = closed ? n : n - 1;
      let dashIdx = 0;
      let dashRemain = dash[0];
      let drawing = true;
      let current = [];

      for (let i = 0; i < count; i++) {
        const p0 = points[i];
        const p1 = points[(i + 1) % n];
        const dx = p1.x - p0.x;
        const dy = p1.y - p0.y;
        const segLen = Math.hypot(dx, dy);
        if (segLen < EPS) continue;

        let pos = 0;
        if (drawing && current.length === 0) {
          current.push({ x: p0.x, y: p0.y });
        }

        while (pos < segLen - EPS) {
          const step = Math.min(dashRemain, segLen - pos);
          const nextPos = pos + step;
          const t = nextPos / segLen;
          const nx = p0.x + dx * t;
          const ny = p0.y + dy * t;

          if (drawing) {
            current.push({ x: nx, y: ny });
          }

          pos = nextPos;
          dashRemain -= step;
          if (dashRemain <= EPS) {
            if (drawing && current.length >= 2) {
              segs.push(current);
            }
            current = [];
            drawing = !drawing;
            dashIdx = (dashIdx + 1) % dash.length;
            dashRemain = Math.max(0.01, dash[dashIdx]);
            if (drawing && pos < segLen - EPS) {
              current.push({ x: nx, y: ny });
            }
          }
        }
      }

      if (drawing && current.length >= 2) {
        segs.push(current);
      }
      return segs;
    }

    _strokeSolidPolyline(points, c, lineWidth, closed, join, cap) {
      // Filter consecutive duplicate vertices
      const pts = [];
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (pts.length > 0) {
          const prev = pts[pts.length - 1];
          if (Math.abs(p.x - prev.x) < EPS && Math.abs(p.y - prev.y) < EPS) continue;
        }
        pts.push(p);
      }
      if (closed && pts.length > 1) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (Math.abs(first.x - last.x) < EPS && Math.abs(first.y - last.y) < EPS) {
          pts.pop();
        }
      }
      if (pts.length < 2) return;

      const hw = lineWidth * 0.5;
      const n = pts.length;
      const segCount = closed ? n : n - 1;

      // Precompute segment normals
      const normals = [];
      for (let i = 0; i < segCount; i++) {
        const p0 = pts[i];
        const p1 = pts[(i + 1) % n];
        const dx = p1.x - p0.x;
        const dy = p1.y - p0.y;
        const len = Math.hypot(dx, dy);
        if (len < EPS) {
          normals.push({ x: 0, y: 0, ux: 1, uy: 0 });
        } else {
          const ux = dx / len;
          const uy = dy / len;
          normals.push({ x: -uy * hw, y: ux * hw, ux: ux, uy: uy });
        }
      }

      // Draw segment rectangles
      for (let i = 0; i < segCount; i++) {
        const p0 = pts[i];
        const p1 = pts[(i + 1) % n];
        const nm = normals[i];
        let x0 = p0.x, y0 = p0.y, x1 = p1.x, y1 = p1.y;

        if (!closed && cap === 'square') {
          if (i === 0) { x0 -= nm.ux * hw; y0 -= nm.uy * hw; }
          if (i === segCount - 1) { x1 += nm.ux * hw; y1 += nm.uy * hw; }
        }

        this._pushQuad(
          x0 + nm.x, y0 + nm.y,
          x1 + nm.x, y1 + nm.y,
          x1 - nm.x, y1 - nm.y,
          x0 - nm.x, y0 - nm.y,
          c
        );
      }

      // Draw joins
      const joinStart = closed ? 0 : 1;
      const joinEnd = closed ? n : n - 1;
      for (let i = joinStart; i < joinEnd; i++) {
        const p = pts[i];
        const nPrev = normals[(i - 1 + segCount) % segCount];
        const nCurr = normals[i % segCount];
        const cross = nPrev.ux * nCurr.uy - nPrev.uy * nCurr.ux;
        if (Math.abs(cross) < 1e-4) continue;

        // Outer corner side
        const sign = cross > 0 ? -1 : 1;
        const ax = p.x + nPrev.x * sign;
        const ay = p.y + nPrev.y * sign;
        const bx = p.x + nCurr.x * sign;
        const by = p.y + nCurr.y * sign;

        if (join === 'round') {
          const a1 = Math.atan2(ay - p.y, ax - p.x);
          const a2 = Math.atan2(by - p.y, bx - p.x);
          let diff = a2 - a1;
          while (diff > PI) diff -= PI2;
          while (diff < -PI) diff += PI2;
          const steps = Math.max(2, Math.ceil(Math.abs(diff) / (PI / 6)));
          let lx = ax, ly = ay;
          for (let s = 1; s <= steps; s++) {
            const ang = a1 + (diff * s) / steps;
            const nx = p.x + Math.cos(ang) * hw;
            const ny = p.y + Math.sin(ang) * hw;
            this._pushTri(p.x, p.y, lx, ly, nx, ny, c);
            lx = nx; ly = ny;
          }
        } else if (join === 'miter') {
          // Intersect outer lines; fall back to bevel if miter > 2.5 * hw
          const d1x = nPrev.ux, d1y = nPrev.uy;
          const d2x = nCurr.ux, d2y = nCurr.uy;
          const denom = d1x * d2y - d1y * d2x;
          if (Math.abs(denom) > 1e-4) {
            const t = ((bx - ax) * d2y - (by - ay) * d2x) / denom;
            const mx = ax + d1x * t;
            const my = ay + d1y * t;
            if (Math.hypot(mx - p.x, my - p.y) <= hw * 2.5) {
              this._pushTri(p.x, p.y, ax, ay, mx, my, c);
              this._pushTri(p.x, p.y, mx, my, bx, by, c);
              continue;
            }
          }
          this._pushTri(p.x, p.y, ax, ay, bx, by, c);
        } else {
          // bevel
          this._pushTri(p.x, p.y, ax, ay, bx, by, c);
        }
      }

      // Draw round caps for open polylines
      if (!closed && cap === 'round') {
        const capSegs = Math.max(6, Math.min(14, Math.ceil(hw * 2)));
        this._fillCircleRaw(pts[0].x, pts[0].y, hw, capSegs, c);
        this._fillCircleRaw(pts[n - 1].x, pts[n - 1].y, hw, capSegs, c);
      }
    }

    // -----------------------------------------------------------------------
    // Built-in Vector Stroke Text
    // -----------------------------------------------------------------------
    measureText(text, size, letterSpacing) {
      const str = String(text);
      const sz = size || 16;
      const spacing = letterSpacing !== undefined ? letterSpacing : 0.08;
      let w = 0;
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        const g = VECTOR_FONT[ch] || VECTOR_FONT[ch.toUpperCase()] || VECTOR_FONT[' '];
        w += g.w + (i < str.length - 1 ? spacing : 0);
      }
      return { width: w * sz, height: sz };
    }

    drawText(text, x, y, opts) {
      const str = String(text);
      if (!str.length) return;
      const o = opts || {};
      const size = o.size || 16;
      const color = o.color || '#ffffff';
      const lineWidth = o.lineWidth !== undefined ? o.lineWidth : Math.max(1.2, size * 0.11);
      const align = o.align || 'left';
      const baseline = o.baseline || 'alphabetic';
      const letterSpacing = o.letterSpacing !== undefined ? o.letterSpacing : 0.08;

      const measured = this.measureText(str, size, letterSpacing);
      let startX = x;
      if (align === 'center') startX -= measured.width * 0.5;
      else if (align === 'right') startX -= measured.width;

      let startY = y;
      if (baseline === 'alphabetic') startY -= size;
      else if (baseline === 'middle') startY -= size * 0.5;
      else if (baseline === 'bottom') startY -= size;
      // 'top' => startY = y

      const drawGlyphPass = (col, lw, ox, oy) => {
        let cx = startX + ox;
        const cy = startY + oy;
        for (let i = 0; i < str.length; i++) {
          const ch = str[i];
          const g = VECTOR_FONT[ch] || VECTOR_FONT[ch.toUpperCase()] || VECTOR_FONT[' '];
          const strokes = g.s;
          for (let s = 0; s < strokes.length; s++) {
            const arr = strokes[s];
            const pts = [];
            for (let k = 0; k < arr.length; k += 2) {
              pts.push({ x: cx + arr[k] * size, y: cy + arr[k + 1] * size });
            }
            this._strokeSolidPolyline(pts, col, lw, false, 'round', 'round');
          }
          cx += (g.w + letterSpacing) * size;
        }
      };

      // Optional drop shadow
      if (o.shadow) {
        const sc = parseColor(o.shadow.color || '#000000aa');
        drawGlyphPass(sc, lineWidth + (o.shadow.blur ? o.shadow.blur * 0.4 : 0), o.shadow.offsetX || 0, o.shadow.offsetY || 0);
      }

      // Optional outer glow
      if (o.glow) {
        const gc = parseColor(o.glow.color || color);
        const rad = o.glow.radius || 4;
        drawGlyphPass([gc[0], gc[1], gc[2], gc[3] * 0.25], lineWidth + rad * 1.5, 0, 0);
        drawGlyphPass([gc[0], gc[1], gc[2], gc[3] * 0.4], lineWidth + rad * 0.7, 0, 0);
      }

      // Optional thick under-stroke (for arcade outline look, e.g. title text)
      if (o.outlineColor) {
        const oc = parseColor(o.outlineColor);
        const ow = o.outlineWidth !== undefined ? o.outlineWidth : lineWidth + Math.max(2, size * 0.06);
        drawGlyphPass(oc, ow, 0, 0);
      }

      const mainColor = parseColor(color);
      drawGlyphPass(mainColor, lineWidth, 0, 0);
    }

    // -----------------------------------------------------------------------
    // Built-in Fullscreen Radial Vignette Shader Pass
    // -----------------------------------------------------------------------
    drawVignette(intensity, color) {
      if (intensity <= 0.001) return;
      this.flush();
      const gl = this.gl;
      const c = parseColor(color || '#000000');
      gl.useProgram(this._vigProg);
      gl.uniform4f(this._uVigColor, c[0], c[1], c[2], c[3]);
      gl.uniform1f(this._uVigInt, intensity);
      gl.bindVertexArray(this._emptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    // -----------------------------------------------------------------------
    // Tiled Render-to-Texture Layers (persistent ground marks: skids, scorches)
    // -----------------------------------------------------------------------
    // Tiles store premultiplied RGBA. Texture orientation follows world y-up:
    //   texel column = (worldX - tx * tileWorld) * pxPerUnit
    //   texel row    = (worldY - ty * tileWorld) * pxPerUnit  (GL rows run bottom-up)
    createTileLayer(options) {
      return new VecTileLayer(this, options);
    }

    _ensureTilePrograms() {
      if (this._tileProg) return;
      const gl = this.gl;
      this._tileProg = createProgram(gl, TILE_VS, TILE_FS);
      this._uTileVP = gl.getUniformLocation(this._tileProg, 'u_viewProj');
      this._uTileTex = gl.getUniformLocation(this._tileProg, 'u_tex');
      this._uTileHaze = gl.getUniformLocation(this._tileProg, 'u_haze');
      this._uTileHazeColor = gl.getUniformLocation(this._tileProg, 'u_hazeColor');
      this._tileQuadData = new Float32Array(6 * 4);
      this._tileQuadVbo = gl.createBuffer();
      this._tileQuadVao = gl.createVertexArray();
      gl.bindVertexArray(this._tileQuadVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._tileQuadVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this._tileQuadData.byteLength, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.bindVertexArray(null);

      this._stampVbo = gl.createBuffer();
      this._stampVao = gl.createVertexArray();
      this._stampCap = 0;
      gl.bindVertexArray(this._stampVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._stampVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
      gl.bindVertexArray(null);
    }

    _makeTile(layer, tx, ty) {
      const gl = this.gl;
      const size = layer.tileSize;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER,
        layer.mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (layer.mipmaps && this._anisoExt && this._anisoMax > 1) {
        gl.texParameterf(gl.TEXTURE_2D, this._anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, this._anisoMax);
      }
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (layer.mipmaps) {
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      const tile = { tx: tx, ty: ty, tex: tex, fbo: fbo, mipDirty: false };
      layer.tiles.set(tx + ',' + ty, tile);
      return tile;
    }

    _restoreBlendFunc() {
      const gl = this.gl;
      if (this._blendMode === 'add') {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      } else if (this._layerIsolated) {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
    }

    _stampTileLayer(layer, fn) {
      if (typeof fn !== 'function' || layer._disposed) return;
      const gl = this.gl;
      this.flush();

      // Record the stamp in world coordinates (identity transform, like beginAppend)
      const prevBuf = this._recordBuf;
      const prevCount = this._recordCount;
      const prevAppend = this._appendTarget;
      this._recordBuf = this._stampRecord || new Float32Array(8192 * 6);
      this._recordCount = 0;
      this._appendTarget = null;
      this.save();
      this.resetTransform();
      try {
        fn(this);
      } finally {
        this.restore();
      }
      const count = this._recordCount;
      const data = this._recordBuf; // may have grown while recording
      this._stampRecord = data;
      this._recordBuf = prevBuf;
      this._recordCount = prevCount;
      this._appendTarget = prevAppend;
      if (count === 0) return;

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < count; i += 6) {
        const x = data[i], y = data[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (!isFinite(minX) || !isFinite(minY) || !isFinite(maxX) || !isFinite(maxY)) return;

      this._ensureTilePrograms();
      const tw = layer.tileWorld;
      const eps = 1e-4;
      const tx0 = Math.floor(minX / tw);
      const ty0 = Math.floor(minY / tw);
      const tx1 = Math.max(tx0, Math.floor((maxX - eps) / tw));
      const ty1 = Math.max(ty0, Math.floor((maxY - eps) / tw));

      // Upload captured triangles (world-space positions, straight colors)
      gl.bindVertexArray(this._stampVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._stampVbo);
      if (count > this._stampCap) {
        this._stampCap = Math.max(count, this._stampCap * 2, 8192 * 6);
        gl.bufferData(gl.ARRAY_BUFFER, this._stampCap * 4, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, count));

      const size = layer.tileSize;
      const ppu = layer.pxPerUnit;
      this._beginTileState();
      gl.useProgram(this._vecProg);
      gl.uniformMatrix4fv(this._uVP, false, writeOrthoMat4(this._tileOrthoMat, size, size));
      gl.uniform3f(this._uHaze, 0, 1, 0);
      gl.uniform3f(this._uHazeColor, 0, 0, 0);
      gl.viewport(0, 0, size, size);
      gl.enable(gl.BLEND);
      // Premultiplied accumulation onto the tile:
      //   rgb: src.rgb * src.a + dst.rgb * (1 - src.a)
      //   a:   src.a           + dst.a   * (1 - src.a)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const tile = layer.tiles.get(tx + ',' + ty) || this._makeTile(layer, tx, ty);
          gl.bindFramebuffer(gl.FRAMEBUFFER, tile.fbo);
          // Map the tile's world rect onto the tile texture: x right, world y up -> pixel y up.
          // The vector shader flips y (it expects y-down screen space), so undo that flip:
          //   pixelY = size - (worldY - oy) * ppu   in the shader's y-down input,
          //   which lands at framebuffer row (worldY - oy) * ppu.
          const ox = tx * tw;
          const oy = ty * tw;
          gl.uniformMatrix3fv(this._uMat, false, [
            ppu, 0, 0,
            0, -ppu, 0,
            -ox * ppu, size + oy * ppu, 1
          ]);
          gl.drawArrays(gl.TRIANGLES, 0, count / 6);
          if (layer.mipmaps) {
            tile.mipDirty = true;
            layer._dirtyMipTiles.add(tile);
          }
        }
      }
      gl.bindVertexArray(null);

      // Restore frame target, viewport and blend
      this._endTileState();
    }

    _ensureNoiseProgram() {
      if (this._noiseProg !== undefined) return this._noiseProg;
      const gl = this.gl;
      try {
        const prog = createProgram(gl, VECTOR_VS, NOISE_FS);
        this._noiseProg = {
          prog: prog,
          uVP: gl.getUniformLocation(prog, 'u_viewProj'),
          uMat: gl.getUniformLocation(prog, 'u_matrix'),
          uOrigin: gl.getUniformLocation(prog, 'u_origin'),
          uNoise: gl.getUniformLocation(prog, 'u_noise')
        };
      } catch (err) {
        // Fall back to a plain fill rather than stopping the game
        console.warn('VecGL noise fill unavailable:', err);
        this._noiseProg = null;
      }
      return this._noiseProg;
    }

    _ensureGrassProgram() {
      if (this._grassProg !== undefined) return this._grassProg;
      const gl = this.gl;
      try {
        const prog = createProgram(gl, VECTOR_VS, GRASS_FS);
        const u = (name) => gl.getUniformLocation(prog, name);
        this._grassProg = {
          prog: prog,
          uVP: u('u_viewProj'),
          uMat: u('u_matrix'),
          uOrigin: u('u_origin'),
          uPpu: u('u_ppu'),
          uSeed: u('u_seed'),
          uBlobA: u('u_blobA'),
          uBlobB: u('u_blobB'),
          uToneA: u('u_toneA'),
          uToneB: u('u_toneB'),
          uGrain: u('u_grain')
        };
      } catch (err) {
        // Fall back to a plain fill rather than stopping the game
        console.warn('VecGL grass fill unavailable:', err);
        this._grassProg = null;
      }
      return this._grassProg;
    }

    // Records draw calls in world coordinates and returns a copy of the vertices.
    _recordWorld(fn) {
      const prevBuf = this._recordBuf;
      const prevCount = this._recordCount;
      const prevAppend = this._appendTarget;
      this._recordBuf = new Float32Array(16384 * 6);
      this._recordCount = 0;
      this._appendTarget = null;
      this.save();
      this.resetTransform();
      try {
        fn(this);
        return this._recordBuf.slice(0, this._recordCount);
      } finally {
        this.restore();
        this._recordBuf = prevBuf;
        this._recordCount = prevCount;
        this._appendTarget = prevAppend;
      }
    }

    _bakeTileLayer(layer, passes, options) {
      if (!Array.isArray(passes) || layer._disposed) return;
      const o = options || {};
      const gl = this.gl;
      this.flush();

      // Record every pass once and pack them into one vertex array
      const list = [];
      let total = 0;
      for (const pass of passes) {
        if (!pass || typeof pass.draw !== 'function') continue;
        const data = this._recordWorld(pass.draw);
        if (data.length === 0) continue;
        list.push({ data: data, first: total / 6, count: data.length / 6, pass: pass });
        total += data.length;
      }
      if (total === 0) return;
      const all = new Float32Array(total);
      for (const p of list) all.set(p.data, p.first * 6);

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < total; i += 6) {
        const x = all[i], y = all[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (!isFinite(minX) || !isFinite(minY) || !isFinite(maxX) || !isFinite(maxY)) return;

      this._ensureTilePrograms();
      const noise = list.some(p => p.pass.program === 'noise') ? this._ensureNoiseProgram() : null;
      const grass = list.some(p => p.pass.program === 'grass') ? this._ensureGrassProgram() : null;
      const tw = layer.tileWorld;
      const size = layer.tileSize;
      const ppu = layer.pxPerUnit;
      const eps = 1e-4;
      const tx0 = Math.floor(minX / tw);
      const ty0 = Math.floor(minY / tw);
      const tx1 = Math.max(tx0, Math.floor((maxX - eps) / tw));
      const ty1 = Math.max(ty0, Math.floor((maxY - eps) / tw));

      // Temporary multisampled target, shared by all tiles and freed afterwards
      let msFbo = null, msRb = null;
      const samples = o.antialias === false ? 0 : Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
      if (samples > 1) {
        msFbo = gl.createFramebuffer();
        msRb = gl.createRenderbuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, msFbo);
        gl.bindRenderbuffer(gl.RENDERBUFFER, msRb);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, size, size);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msRb);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.deleteFramebuffer(msFbo);
          gl.deleteRenderbuffer(msRb);
          msFbo = msRb = null;
        }
      }

      const mesh = new VecMesh(gl, all, total / 6, false);
      gl.bindVertexArray(mesh.vao);
      gl.viewport(0, 0, size, size);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const tileVP = writeOrthoMat4(this._tileOrthoMat, size, size);
      this._beginTileState();
      gl.useProgram(this._vecProg);
      gl.uniformMatrix4fv(this._uVP, false, tileVP);
      gl.uniform3f(this._uHaze, 0, 1, 0);
      gl.uniform3f(this._uHazeColor, 0, 0, 0);
      if (noise) {
        gl.useProgram(noise.prog);
        gl.uniformMatrix4fv(noise.uVP, false, tileVP);
      }
      if (grass) {
        gl.useProgram(grass.prog);
        gl.uniformMatrix4fv(grass.uVP, false, tileVP);
      }

      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const tile = layer.tiles.get(tx + ',' + ty) || this._makeTile(layer, tx, ty);
          gl.bindFramebuffer(gl.FRAMEBUFFER, msFbo || tile.fbo);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          // Same tile mapping as _stampTileLayer
          const mat = [
            ppu, 0, 0,
            0, -ppu, 0,
            -tx * tw * ppu, size + ty * tw * ppu, 1
          ];
          for (const p of list) {
            if (noise && p.pass.program === 'noise') {
              const prm = p.pass.params || {};
              gl.useProgram(noise.prog);
              gl.uniformMatrix3fv(noise.uMat, false, mat);
              gl.uniform2i(noise.uOrigin, tx * size, ty * size);
              gl.uniform3f(noise.uNoise,
                prm.lSpread !== undefined ? prm.lSpread : 0.02,
                prm.sSpread !== undefined ? prm.sSpread : 0.03,
                prm.clamp !== undefined ? Math.max(0, prm.clamp) : 3);
            } else if (grass && p.pass.program === 'grass') {
              const prm = p.pass.params || {};
              const num = (v, d) => (typeof v === 'number' && isFinite(v)) ? v : d;
              const a = prm.a || {}, b = prm.b || {};
              gl.useProgram(grass.prog);
              gl.uniformMatrix3fv(grass.uMat, false, mat);
              gl.uniform2i(grass.uOrigin, tx * size, ty * size);
              gl.uniform1f(grass.uPpu, ppu);
              gl.uniform1ui(grass.uSeed, num(prm.seed, 1) >>> 0);
              gl.uniform4f(grass.uBlobA, num(a.cell, 10), num(a.fill, 0.7), num(a.minD, 2), num(a.maxD, 10));
              gl.uniform4f(grass.uBlobB, num(b.cell, 4), num(b.fill, 0.7), num(b.minD, 1), num(b.maxD, 4));
              gl.uniform3f(grass.uToneA, num(a.lSpread, 0.03), num(a.sSpread, 0.03), num(a.hueSpread, 0.015));
              gl.uniform3f(grass.uToneB, num(b.lSpread, 0.03), num(b.sSpread, 0.03), num(b.hueSpread, 0.015));
              gl.uniform4f(grass.uGrain,
                num(prm.grainLSpread, 0.01),
                num(prm.grainSSpread, 0.01),
                prm.clamp !== undefined ? Math.max(0, num(prm.clamp, 5)) : 5,
                num(prm.edge, 1));
            } else {
              gl.useProgram(this._vecProg);
              gl.uniformMatrix3fv(this._uMat, false, mat);
            }
            gl.drawArrays(gl.TRIANGLES, p.first, p.count);
          }
          if (msFbo) this._resolveInto(msFbo, tile.fbo, size, size);
          if (layer.mipmaps) {
            gl.bindTexture(gl.TEXTURE_2D, tile.tex);
            gl.generateMipmap(gl.TEXTURE_2D);
            tile.mipDirty = false;
            layer._dirtyMipTiles.delete(tile);
          }
        }
      }
      gl.bindVertexArray(null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      mesh.dispose();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (msFbo) {
        gl.deleteFramebuffer(msFbo);
        gl.deleteRenderbuffer(msRb);
      }

      this._endTileState();
    }

    // Draws a tile layer under the current transform, into the current layer/target
    // (same as drawMesh).
    drawTileLayer(layer) {
      if (!layer || layer._disposed || layer.tiles.size === 0) return;
      this.flush();
      const gl = this.gl;
      this._ensureTilePrograms();

      // Conservative world-space view bounds (perspective frustum-ground wedge
      // when a 3D camera is active, or 2D screen rect otherwise).
      const m = this._mat;
      const bounds = this.getVisibleGroundBounds();
      let vx0 = bounds.minX, vy0 = bounds.minY, vx1 = bounds.maxX, vy1 = bounds.maxY;
      // If a 3D camera is active AND a non-identity local 2D transform is pushed,
      // transform the world bounds back into the tile layer's local space.
      if (this._camVP && bounds.corners &&
          (m[0] !== 1 || m[1] !== 0 || m[2] !== 0 || m[3] !== 1 || m[4] !== 0 || m[5] !== 0)) {
        const det = m[0] * m[3] - m[2] * m[1];
        if (Math.abs(det) > 1e-12) {
          const ia = m[3] / det, ib = -m[1] / det, ic = -m[2] / det, id = m[0] / det;
          const itx = -(ia * m[4] + ic * m[5]);
          const ity = -(ib * m[4] + id * m[5]);
          vx0 = Infinity; vy0 = Infinity; vx1 = -Infinity; vy1 = -Infinity;
          for (const p of bounds.corners) {
            const lx = ia * p.x + ic * p.y + itx;
            const ly = ib * p.x + id * p.y + ity;
            if (lx < vx0) vx0 = lx;
            if (lx > vx1) vx1 = lx;
            if (ly < vy0) vy0 = ly;
            if (ly > vy1) vy1 = ly;
          }
        }
      }

      const tw = layer.tileWorld;
      const q = this._tileQuadData;
      gl.useProgram(this._tileProg);
      gl.uniformMatrix4fv(this._uTileVP, false, this._activeViewProj());
      gl.uniform3f(this._uTileHaze, this._camHaze[0], this._camHaze[1], this._camHaze[2]);
      gl.uniform3f(this._uTileHazeColor, this._camHazeColor[0], this._camHazeColor[1], this._camHazeColor[2]);
      gl.uniform1i(this._uTileTex, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(this._tileQuadVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._tileQuadVbo);
      gl.enable(gl.BLEND);
      // Tiles are premultiplied
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      for (const tile of layer.tiles.values()) {
        const x0 = tile.tx * tw, y0 = tile.ty * tw;
        const x1 = x0 + tw, y1 = y0 + tw;
        if (x1 < vx0 || x0 > vx1 || y1 < vy0 || y0 > vy1) continue;

        gl.bindTexture(gl.TEXTURE_2D, tile.tex);
        if (layer.mipmaps && tile.mipDirty) {
          gl.generateMipmap(gl.TEXTURE_2D);
          tile.mipDirty = false;
          layer._dirtyMipTiles.delete(tile);
        }

        // Corners in world space; v = 0 at the world-bottom edge (texture bottom)
        const px = [x0, x1, x1, x0];
        const py = [y0, y0, y1, y1];
        const pu = [0, 1, 1, 0];
        const pv = [0, 0, 1, 1];
        const sx = [0, 0, 0, 0], sy = [0, 0, 0, 0];
        for (let k = 0; k < 4; k++) {
          sx[k] = m[0] * px[k] + m[2] * py[k] + m[4];
          sy[k] = m[1] * px[k] + m[3] * py[k] + m[5];
        }
        const order = [0, 1, 2, 0, 2, 3];
        for (let k = 0; k < 6; k++) {
          const c = order[k];
          q[k * 4] = sx[c];
          q[k * 4 + 1] = sy[c];
          q[k * 4 + 2] = pu[c];
          q[k * 4 + 3] = pv[c];
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, q);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      gl.bindVertexArray(null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      this._restoreBlendFunc();
    }
  }

  VecGL.parseColor = parseColor;
  VecGL.triangulatePolygon = triangulatePolygon;
  VecGL.FONT = VECTOR_FONT;
  VecGL.Path = VecPath;
  VecGL.Mesh = VecMesh;
  VecGL.TileLayer = VecTileLayer;

  global.VecGL = VecGL;
})(globalThis);
