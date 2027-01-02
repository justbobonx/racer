// Shared drawing helpers for exported vector models. Points are flat [x0, y0, ...] relative to the part anchor.
const _vecModelPolys = typeof WeakMap === 'function' ? new WeakMap() : null;

function vecModelPoly(part) {
  if (_vecModelPolys && _vecModelPolys.has(part)) return _vecModelPolys.get(part);
  const pts = [];
  const src = part.points || [];
  for (let i = 0; i + 1 < src.length; i += 2) pts.push({ x: src[i], y: src[i + 1] });
  if (_vecModelPolys) _vecModelPolys.set(part, pts);
  return pts;
}

function vecModelColorVisible(color) {
  if (!color || color === 'none') return false;
  if (Array.isArray(color) && color.length > 3 && color[3] <= 0) return false;
  if (color[0] === '#' && color.length === 9 && color.slice(7).toLowerCase() === '00') return false;
  return true;
}

// lines has one flag per outline edge when present.
function vecModelStrokePart(v, part, color, lw) {
  const pts = vecModelPoly(part);
  if (pts.length < 2 || !vecModelColorVisible(color)) return;
  const flags = part.lines;
  if (!flags || flags.length !== pts.length) {
    v.strokePolyline(pts, color, lw, { closed: true, join: 'miter' });
    return;
  }
  const n = pts.length;
  let all = true;
  for (let i = 0; i < n; i++) if (!flags[i]) all = false;
  if (all) {
    v.strokePolyline(pts, color, lw, { closed: true, join: 'miter' });
    return;
  }
  // Start after a hidden edge so a visible run that crosses the start stays one stroke.
  let start = 0;
  while (start < n && flags[start]) start++;
  let i = (start + 1) % n;
  let seen = 0;
  while (seen < n) {
    if (!flags[i]) { i = (i + 1) % n; seen++; continue; }
    const run = [pts[i]];
    while (seen < n && flags[i]) {
      run.push(pts[(i + 1) % n]);
      i = (i + 1) % n;
      seen++;
    }
    if (run.length >= 2) v.strokePolyline(run, color, lw, { closed: false, join: 'miter', cap: 'round' });
  }
}

const VEC_MODEL_ALPHA_STEPS = 32;
const _vecModelAlphaCache = new Map();
const _vecModelArrayAlphaCache = typeof WeakMap === 'function' ? new WeakMap() : null;

// Multiply a color's existing alpha, caching quantized steps across frames.
function vecModelColorAlpha(color, alpha) {
  if (!color || alpha === undefined || alpha === null || alpha === 1) return color;
  const step = Math.max(0, Math.round(alpha * VEC_MODEL_ALPHA_STEPS));
  const cacheStore = typeof color === 'string' ? _vecModelAlphaCache : _vecModelArrayAlphaCache;
  let entries = cacheStore ? cacheStore.get(color) : null;
  if (!entries) {
    entries = [];
    if (cacheStore) cacheStore.set(color, entries);
  }
  if (!entries[step]) {
    const c = VecGL.parseColor(color);
    entries[step] = [c[0], c[1], c[2], Math.min(1, c[3] * step / VEC_MODEL_ALPHA_STEPS)];
  }
  return entries[step];
}

// Draw one model part with its anchor at the current transform origin.
// opts { fill, line } optionally overrides the part's exported colors.
function drawVecModelPartShape(v, part, opts, lineScale, markOnly, alpha) {
  const pts = vecModelPoly(part);
  if (pts.length < 3) return;
  if (!markOnly && alpha !== undefined && alpha !== null && alpha <= 0) return;
  const lw = (part.lineWidth || 1) * (lineScale || 1);
  const fill = markOnly ? '#000000' : (opts && opts.fill != null ? opts.fill : part.fill);
  const line = opts && opts.line != null ? opts.line : part.line;
  const drawFill = markOnly ? fill : vecModelColorAlpha(fill, alpha);
  const drawLine = vecModelColorAlpha(line, alpha);
  if ((vecModelColorVisible(fill) && vecModelColorVisible(drawFill)) || markOnly) v.fillPolygon(pts, drawFill);
  vecModelStrokePart(v, part, drawLine, lw);
}

// Draw one part alone, scaled and rotated around its anchor at (x, y).
function drawVecModelPartAt(v, part, x, y, angle, opts, lineScale, scale, alpha) {
  if (!part) return;
  const s = scale === undefined || scale === null ? 1 : scale;
  if (!(s > 0)) return;
  v.save();
  v.translate(x, y);
  v.rotate(angle || 0);
  if (s !== 1) v.scale(s, s);
  drawVecModelPartShape(v, part, opts, lineScale, false, alpha);
  v.restore();
}

