/*
 * vecgl_shaders.js - Shader plugin controller for VecGL (VecShaders)
 *
 * Modeled on the lunch_money shader plugin API:
 *   VecShaders.registerShaderType({ type, label, fragment, uniforms, defaults, rows, bind })
 * Built-in ports: 'crt' and 'slats' from lunch_money/js/shaders.js, each with a
 * selectable pixel_size (screen pixels per virtual pixel / scanline / slat).
 *
 * Shaders can target the whole composited picture ('final') or one named VecGL
 * layer ('bg', 'world', 'hud', ...). Layer shaders run with uLayerPass = 1 so
 * gaps turn see-through instead of painting the gap color over lower layers.
 *
 * Zero libraries, classic <script> global scope, Chrome 109+ / WebGL 2.
 * Code Format: 2-space indentation.
 */

(function (global) {
  'use strict';

  const SHADER_DEFAULT_MIX = 100;
  const SLATS_DISTANCE_MAX = Math.sqrt(3);
  const PIXEL_SIZE_MIN = 1;
  const PIXEL_SIZE_MAX = 8;

  // Fullscreen triangle (same trick as VecGL's FULLSCREEN_VS).
  const PRESENT_VS = `#version 300 es
    void main() {
      vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
      gl_Position = vec4(pos, 0.0, 1.0);
    }
  `;

  // The old screen look, ported from lunch_money (CRT_FRAGMENT_SHADER).
  const CRT_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform float uRow;
uniform float uCol;
uniform float uSceneScale;
uniform float uWidth;
uniform float uHeight;
uniform float uRatio;
uniform float uDepth;
uniform float uDots;
uniform float uRatioX;
uniform float uDepthX;
uniform float uBleed;
uniform float uBleedLight;
uniform float uBleedDark;
uniform float uStreakLength;
uniform float uStreakBrightness;
uniform vec3 uGapColor;
uniform float uPhosphor;
uniform float uGpp;
uniform float uPhosphorLow;
uniform float uBoost;
uniform float uMix;
uniform float uLayerPass;
vec3 gapColor() {
	return uLayerPass > 0.5 ? vec3(0.0) : uGapColor;
}
out vec4 outColor;
const vec3 lumaW = vec3(0.299, 0.587, 0.114);
float waveAt(float d, float ratio, float depth) {
	float h = ratio * 0.5;
	if (d <= h) return 1.0;
	if (depth <= 0.0) return 0.0;
	float v = d - h;
	if (v >= depth) return 0.0;
	return 0.5 + 0.5 * cos(3.14159265 * v / depth);
}
float waveArea(float d, float ratio, float depth) {
	float h = ratio * 0.5;
	if (d <= h) return d;
	if (depth <= 0.0) return h;
	float v = min(d - h, depth);
	return h + 0.5 * v + 0.5 * depth / 3.14159265 * sin(3.14159265 * v / depth);
}
float waveSpan(float a, float b, float ratio, float depth) {
	return sign(b) * waveArea(abs(b), ratio, depth) - sign(a) * waveArea(abs(a), ratio, depth);
}
vec3 sceneAt(vec2 at, ivec2 size) {
	ivec2 p = clamp(ivec2(floor(at)), ivec2(0), size - 1);
	return texelFetch(uScene, p, 0).rgb;
}
vec3 shapedAt(float gx, float gy, ivec2 size) {
	int cr = int(floor(gy));
	float fx = gx - floor(gx);
	float fy = gy - float(cr);
	float wx = 1.0;
	if (uDots > 0.5) wx = waveAt(abs(fx - 0.5), uRatioX, uDepthX);
	float wy = waveAt(abs(fy - 0.5), uRatio, uDepth);
	return mix(gapColor(), sceneAt(vec2(gx * uSceneScale, float(size.y) - gy * uSceneScale), size), wx * wy);
}
vec3 smoothShapedAt(float gx, float gy, ivec2 size) {
	int cr = int(floor(gy));
	float fx = gx - floor(gx);
	float fy = gy - float(cr);
	float wx = 1.0;
	if (uDots > 0.5) wx = waveAt(abs(fx - 0.5), uRatioX, uDepthX);
	float wy = waveAt(abs(fy - 0.5), uRatio, uDepth);
	vec2 uv = vec2(gx * uSceneScale / float(size.x), 1.0 - gy * uSceneScale / float(size.y));
	return mix(gapColor(), texture(uScene, uv).rgb, wx * wy);
}
vec3 bleedFrom(vec3 own, float gx, float gy, float dx, float dy, float reach, ivec2 size) {
	vec3 sum = vec3(0.0);
	float wsum = 0.0;
	for (int i = 0; i < 4; i++) {
		float t = (float(i) + 0.5) / 4.0;
		float fall = 1.0 - t;
		sum += shapedAt(gx + dx * t * reach, gy + dy * t * reach, size) * fall;
		wsum += fall;
	}
	vec3 other = sum / wsum;
	float lo = dot(own, lumaW);
	float ln = dot(other, lumaW);
	float w = 0.5;
	if (ln > lo) w = min(0.5 * uBleedLight, 1.0);
	else if (ln < lo) w = min(0.5 * uBleedDark, 1.0);
	return mix(own, other, w);
}
void main() {
	vec4 c = texelFetch(uScene, ivec2(gl_FragCoord.xy), 0);
	float fromTop = uHeight - gl_FragCoord.y;
	int rowIdx = int(floor(fromTop / uRow));
	float inRow = mod(fromTop, uRow) / uRow;
	float py = 1.0 / uRow;
	int colIdx = int(floor(gl_FragCoord.x / uCol));
	float inPix = (gl_FragCoord.x - float(colIdx) * uCol) / uCol;
	float px = 1.0 / uCol;
	ivec2 size = textureSize(uScene, 0);
	float reach = uBleed * 0.50;
	vec3 beam = vec3(0.0);
	float cover = 0.0;
	int reachRows = int(ceil(0.5 * py + 0.5));
	int reachCols = uDots > 0.5 ? int(ceil(0.5 * px + 0.5)) : 0;
	for (int k = -reachRows; k <= reachRows; k++) {
		float ay = clamp(inRow - 0.5 * py - 0.5 - float(k), -0.5, 0.5);
		float by = clamp(inRow + 0.5 * py - 0.5 - float(k), -0.5, 0.5);
		if (by <= ay) continue;
		float covY = (by - ay) / py;
		float avgWaveY = waveSpan(ay, by, uRatio, uDepth) / (by - ay);
		for (int j = -reachCols; j <= reachCols; j++) {
			float covX = 1.0;
			float avgWaveX = 1.0;
			if (uDots > 0.5) {
				float ax = clamp(inPix - 0.5 * px - 0.5 - float(j), -0.5, 0.5);
				float bx = clamp(inPix + 0.5 * px - 0.5 - float(j), -0.5, 0.5);
				if (bx <= ax) continue;
				covX = (bx - ax) / px;
				avgWaveX = waveSpan(ax, bx, uRatioX, uDepthX) / (bx - ax);
			}
			vec3 mid = sceneAt(gl_FragCoord.xy + vec2(float(j), -float(k)) * uSceneScale, size);
			vec3 lit = mix(gapColor(), mid, avgWaveX * avgWaveY);
			beam += lit * (covX * covY);
			cover += avgWaveX * avgWaveY * covX * covY;
		}
	}
	if (reach > 0.0) {
		float gx = float(colIdx) + inPix;
		float gy = float(rowIdx) + inRow;
		beam = bleedFrom(beam, gx, gy, -1.0, 0.0, reach, size);
		beam = bleedFrom(beam, gx, gy, 1.0, 0.0, reach, size);
		if (uDots > 0.5) {
			beam = bleedFrom(beam, gx, gy, 0.0, -1.0, reach, size);
			beam = bleedFrom(beam, gx, gy, 0.0, 1.0, reach, size);
		}
	}
	if (uStreakLength > 0.0 && uStreakBrightness > 0.0) {
		float gx = float(colIdx) + inPix;
		float gy = float(rowIdx) + inRow;
		for (int i = 40; i >= 1; i--) {
			if (float(i) > uStreakLength) continue;
			float ownLuma = dot(beam, lumaW);
			float weight = uStreakBrightness * (uStreakLength + 1.0 - float(i)) / uStreakLength;
			vec3 left = smoothShapedAt(gx - float(i), gy, size);
			vec3 right = smoothShapedAt(gx + float(i), gy, size);
			bool leftBrighter = dot(left, lumaW) > ownLuma;
			bool rightBrighter = dot(right, lumaW) > ownLuma;
			if (leftBrighter && rightBrighter) beam = mix(beam, (left + right) * 0.5, weight);
			else if (leftBrighter) beam = mix(beam, left, weight);
			else if (rightBrighter) beam = mix(beam, right, weight);
		}
	}
	vec3 lit = beam;
	vec3 row = vec3(1.0);
	vec3 glow = vec3(1.0);
	if (uPhosphor > 0.5) {
		float inGame = mod(gl_FragCoord.x, uCol) / uCol;
		float column = floor(mod(inGame * uGpp, 1.0) * 3.0);
		glow = uPhosphorLow + vec3(equal(vec3(column), vec3(0.0, 1.0, 2.0))) * (1.0 - uPhosphorLow);
		glow *= 1.0 + uBoost * (3.0 / (1.0 + 2.0 * uPhosphorLow) - 1.0);
	}
	if (uLayerPass > 0.5) {
		if (c.a <= 0.0) {
			outColor = vec4(0.0);
			return;
		}
		outColor = vec4(mix(c.rgb, lit * glow * row, uMix), mix(c.a, c.a * cover, uMix));
		return;
	}
	outColor = vec4(mix(c.rgb, lit * glow * row, uMix), c.a);
}`;

  // The slats look, ported from lunch_money (SLATS_FRAGMENT_SHADER).
  const SLATS_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform float uWidth;
uniform float uHeight;
uniform float uViewW;
uniform float uViewH;
uniform float uThickness;
uniform vec3 uGapColor;
uniform float uCutoff;
uniform float uArc;
uniform float uMix;
uniform float uLayerPass;
out vec4 outColor;
const int searchMax = 128;
float colorDistance(vec3 a, vec3 b) {
	vec3 d = a - b;
	return sqrt(dot(d, d));
}
bool outsideEnd(float b, float dy, float h) {
	if (b >= 0.5) return false;
	if (h <= 0.0) return true;
	float off = 0.5 - b;
	float n = 1.0 + uArc;
	return pow(off / h, n) + pow(abs(dy) / h, n) > 1.0;
}
void main() {
	vec4 c = texelFetch(uScene, ivec2(gl_FragCoord.xy), 0);
	ivec2 size = textureSize(uScene, 0);
	int px = int(floor(gl_FragCoord.x));
	int py = int(floor(gl_FragCoord.y));
	float perX = uWidth / uViewW;
	float perY = uHeight / uViewH;
	float gy = (uHeight - gl_FragCoord.y) / perY;
	float dy = gy - floor(gy) - 0.5;
	float h = uThickness * 0.5;
	bool gap = abs(dy) > h;
	float reach = perX * 0.5 + 1.0;
	if (!gap) {
	for (int k = 1; k <= searchMax; k++) {
		if (float(k) > reach || px - k < 0) break;
		vec3 other = texelFetch(uScene, ivec2(px - k, py), 0).rgb;
		if (colorDistance(other, c.rgb) > uCutoff) {
			float b = (gl_FragCoord.x - float(px - k + 1)) / perX;
			if (outsideEnd(b, dy, h)) gap = true;
			break;
		}
	}
	for (int k = 1; k <= searchMax; k++) {
		if (float(k) > reach || px + k >= size.x) break;
		vec3 other = texelFetch(uScene, ivec2(px + k, py), 0).rgb;
		if (colorDistance(other, c.rgb) > uCutoff) {
			float b = (float(px + k) - gl_FragCoord.x) / perX;
			if (outsideEnd(b, dy, h)) gap = true;
			break;
		}
	}
	}
	if (uLayerPass > 0.5) {
		if (c.a <= 0.0) {
			outColor = vec4(0.0);
			return;
		}
		outColor = gap ? c * (1.0 - uMix) : c;
		return;
	}
	vec3 lit = gap ? uGapColor : c.rgb;
	outColor = vec4(mix(c.rgb, lit, uMix), c.a);
}`;

  // Registered shader kinds, keyed by type name, and their listing order.
  // Alpha-silhouette outer outline pass (traces only outer silhouette of opaque pixels)
  const OUTLINE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform float uWidth;
uniform float uHeight;
uniform float uMix;
uniform float uThickness;
uniform vec3 uColor;
uniform float uAlpha;
uniform float uThreshold;
out vec4 outColor;

void main() {
  vec2 res = vec2(uWidth, uHeight);
  vec2 uv = gl_FragCoord.xy / res;
  vec4 c = texture(uScene, uv);

  if (uMix <= 0.0 || uThickness <= 0.0 || uAlpha <= 0.0 || c.a >= uThreshold) {
    outColor = c;
    return;
  }

  vec2 texel = 1.0 / res;
  float r = uThickness;
  float maxA = 0.0;

  // 12-direction ring at full radius
  const float STEP = 0.5235987756; // 2*PI / 12
  for (int i = 0; i < 12; i++) {
    float a = float(i) * STEP;
    vec2 dir = vec2(cos(a), sin(a));
    float sa = texture(uScene, uv + dir * r * texel).a;
    maxA = max(maxA, sa);
    // Inner sample when thick so outlines have no gaps
    if (r > 1.5) {
      float sb = texture(uScene, uv + dir * (r * 0.5) * texel).a;
      maxA = max(maxA, sb);
    }
  }

  float edge = smoothstep(uThreshold - 0.18, uThreshold + 0.02, maxA);
  float outA = uAlpha * edge * uMix;
  vec4 outline = vec4(uColor * outA, outA);
  // Composite existing premultiplied pixel c over the outline
  outColor = c + outline * (1.0 - c.a);
}
`;

  // Multi-pass bloom (glow): extract bright pixels -> separable blur at half & quarter res -> add back
  const BLOOM_EXTRACT_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform vec2 uDstSize;
uniform float uThreshold;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec4 c = texture(uScene, uv);
  float br = max(c.r, max(c.g, c.b));
  float w = smoothstep(uThreshold, uThreshold + 0.25, br);
  outColor = vec4(c.rgb * w, 0.0);
}
`;

  const BLOOM_BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDstSize;
uniform vec2 uDir;      // (1,0) or (0,1)
uniform float uRadius;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec2 stepUv = (uDir * uRadius) / uDstSize;
  vec3 sum = texture(uTex, uv).rgb * 0.227027;
  sum += (texture(uTex, uv + stepUv * 1.0).rgb + texture(uTex, uv - stepUv * 1.0).rgb) * 0.1945946;
  sum += (texture(uTex, uv + stepUv * 2.0).rgb + texture(uTex, uv - stepUv * 2.0).rgb) * 0.1216216;
  sum += (texture(uTex, uv + stepUv * 3.0).rgb + texture(uTex, uv - stepUv * 3.0).rgb) * 0.054054;
  sum += (texture(uTex, uv + stepUv * 4.0).rgb + texture(uTex, uv - stepUv * 4.0).rgb) * 0.016216;
  outColor = vec4(sum, 0.0);
}
`;

  const BLOOM_COMPOSITE_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloomHalf;
uniform sampler2D uBloomQuarter;
uniform vec2 uDstSize;
uniform float uStrength;
uniform float uMix;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec4 base = texture(uScene, uv);
  vec3 glow = (texture(uBloomHalf, uv).rgb * 0.55 + texture(uBloomQuarter, uv).rgb * 0.75) * uStrength * uMix;
  // Keeping alpha = base.a makes premultiplied layer compositing add glow purely additively
  outColor = vec4(base.rgb + glow, base.a);
}
`;

  const SHADER_TYPES = {};
  const SHADER_TYPE_ORDER = [];

  function registerShaderType(def) {
    if (!def || typeof def.type !== 'string') return;
    if (SHADER_TYPES[def.type] === undefined) SHADER_TYPE_ORDER.push(def.type);
    SHADER_TYPES[def.type] = def;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function num(v, fallback) {
    return typeof v === 'number' && isFinite(v) ? v : fallback;
  }

  // '#rgb', '#rrggbb', '#rrggbbaa' -> [r, g, b] 0..255
  function colorOf(str) {
    if (typeof str !== 'string') return [0, 0, 0];
    let s = str.trim().replace('#', '');
    if (s.length === 3 || s.length === 4) s = s.split('').map(ch => ch + ch).join('');
    const n = parseInt(s.slice(0, 6), 16);
    if (!isFinite(n)) return [0, 0, 0];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function pixelSizeOf(p) {
    return clamp(num(p.pixel_size, 3), 0.25, 64);
  }

  registerShaderType({
    type: 'crt',
    label: 'crt',
    fragment: CRT_FRAGMENT_SHADER,
    uniforms: [
      'uRow', 'uCol', 'uRatio', 'uDepth', 'uDots', 'uRatioX', 'uDepthX',
      'uBleed', 'uBleedLight', 'uBleedDark', 'uStreakLength', 'uStreakBrightness',
      'uGapColor', 'uPhosphor', 'uGpp', 'uPhosphorLow', 'uBoost'
    ],
    defaults: {
      pixel_size: 3,
      gap_color: '#000000',
      ratio: 50,
      depth: 50,
      dots: false,
      ratio_x: 50,
      depth_x: 50,
      bleed: 50,
      bleed_light: 100,
      bleed_dark: 50,
      streak_length: 0,
      streak_brightness: 100,
      phosphor_on: false,
      phosphor_gpp: 1,
      phosphor_low: 30,
      phosphor_boost: 100
    },
    rows: [
      { key: 'pixel_size', label: 'pixel size', kind: 'slider', min: PIXEL_SIZE_MIN, max: PIXEL_SIZE_MAX, step: 0.5 },
      { key: 'gap_color', label: 'gap color', kind: 'color' },
      { key: 'ratio', label: 'thickness', kind: 'slider', min: 0, max: 100, step: 1 },
      { key: 'depth', label: 'depth', kind: 'slider', min: 0, max: 200, step: 1 },
      { key: 'dots', label: 'dots', kind: 'tick' },
      { key: 'ratio_x', label: 'thickness x', kind: 'slider', min: 0, max: 100, step: 1, when: 'dots' },
      { key: 'depth_x', label: 'depth x', kind: 'slider', min: 0, max: 200, step: 1, when: 'dots' },
      { key: 'bleed', label: 'bleed', kind: 'slider', min: 0, max: 200, step: 1 },
      { key: 'bleed_light', label: 'bleed light', kind: 'slider', min: 0, max: 200, step: 1 },
      { key: 'bleed_dark', label: 'bleed dark', kind: 'slider', min: 0, max: 200, step: 1 },
      { key: 'streak_length', label: 'streak length', kind: 'slider', min: 0, max: 40, step: 1 },
      { key: 'streak_brightness', label: 'streak brightness', kind: 'slider', min: 0, max: 100, step: 1 },
      { key: 'phosphor_on', label: 'phosphor', kind: 'tick' },
      { key: 'phosphor_gpp', label: 'groups per pixel', kind: 'slider', min: 0.5, max: 4, step: 0.5, when: 'phosphor_on' },
      { key: 'phosphor_low', label: 'low', kind: 'slider', min: 0, max: 100, step: 1, when: 'phosphor_on' },
      { key: 'phosphor_boost', label: 'boost', kind: 'slider', min: 0, max: 200, step: 5, when: 'phosphor_on' }
    ],
    bind(gl, at, entry, ctx) {
      const p = entry.params;
      // one virtual pixel (scanline / dot cell) is pixel_size CSS pixels tall and wide
      const px = pixelSizeOf(p) * ctx.dpr;
      gl.uniform1f(at.uRow, px);
      gl.uniform1f(at.uCol, px);
      gl.uniform1f(at.uSceneScale, px);
      gl.uniform1f(at.uRatio, p.ratio / 100);
      gl.uniform1f(at.uDepth, p.depth / 100);
      gl.uniform1f(at.uDots, p.dots ? 1 : 0);
      gl.uniform1f(at.uRatioX, p.ratio_x / 100);
      gl.uniform1f(at.uDepthX, p.depth_x / 100);
      gl.uniform1f(at.uBleed, p.bleed / 100);
      gl.uniform1f(at.uBleedLight, p.bleed_light / 100);
      gl.uniform1f(at.uBleedDark, p.bleed_dark / 100);
      gl.uniform1f(at.uStreakLength, p.streak_length);
      gl.uniform1f(at.uStreakBrightness, p.streak_brightness / 100);
      const gap = colorOf(p.gap_color);
      gl.uniform3f(at.uGapColor, gap[0] / 255, gap[1] / 255, gap[2] / 255);
      gl.uniform1f(at.uPhosphor, p.phosphor_on ? 1 : 0);
      gl.uniform1f(at.uGpp, p.phosphor_gpp);
      gl.uniform1f(at.uPhosphorLow, p.phosphor_low / 100);
      gl.uniform1f(at.uBoost, p.phosphor_boost / 100);
    }
  });

  registerShaderType({
    type: 'slats',
    label: 'slats',
    fragment: SLATS_FRAGMENT_SHADER,
    uniforms: ['uThickness', 'uGapColor', 'uCutoff', 'uArc', 'uViewW', 'uViewH'],
    defaults: {
      pixel_size: 3,
      thickness: 50,
      gap_color: '#000000',
      cutoff: 50,
      arc: 100
    },
    rows: [
      { key: 'pixel_size', label: 'pixel size', kind: 'slider', min: PIXEL_SIZE_MIN, max: PIXEL_SIZE_MAX, step: 1 },
      { key: 'thickness', label: 'thickness', kind: 'slider', min: 0, max: 100, step: 1 },
      { key: 'gap_color', label: 'gap color', kind: 'color' },
      { key: 'cutoff', label: 'cutoff', kind: 'slider', min: 0, max: 100, step: 1 },
      { key: 'arc', label: 'arc', kind: 'slider', min: 0, max: 100, step: 1 }
    ],
    bind(gl, at, entry, ctx) {
      const p = entry.params;
      // perX = uWidth / uViewW = pixel_size (in backing pixels), so each slat row is pixel_size tall
      const px = pixelSizeOf(p) * ctx.dpr;
      gl.uniform1f(at.uThickness, p.thickness / 100);
      const gap = colorOf(p.gap_color);
      gl.uniform3f(at.uGapColor, gap[0] / 255, gap[1] / 255, gap[2] / 255);
      gl.uniform1f(at.uCutoff, p.cutoff / 100 * SLATS_DISTANCE_MAX);
      gl.uniform1f(at.uArc, p.arc / 100);
      gl.uniform1f(at.uViewW, ctx.width / px);
      gl.uniform1f(at.uViewH, ctx.height / px);
    }
  });

  registerShaderType({
    type: 'outline',
    label: 'Outline',
    fragment: OUTLINE_FRAGMENT_SHADER,
    uniforms: ['uThickness', 'uColor', 'uAlpha', 'uThreshold'],
    defaults: {
      thickness: 1.5,
      color: '#061208',
      alpha: 0.85,
      threshold: 0.75
    },
    bind(gl, at, entry, ctx) {
      const p = entry.params;
      const dpr = ctx.dpr || 1;
      const thick = clamp(num(p.thickness, 1.5), 0, 8) * dpr;
      const col = colorOf(p.color || '#061208');
      const alpha = clamp(num(p.alpha, 0.85), 0, 1);
      const thresh = clamp(num(p.threshold, 0.75), 0.05, 0.99);
      gl.uniform1f(at.uThickness, thick);
      gl.uniform3f(at.uColor, col[0] / 255, col[1] / 255, col[2] / 255);
      gl.uniform1f(at.uAlpha, alpha);
      gl.uniform1f(at.uThreshold, thresh);
    }
  });

  registerShaderType({
    type: 'bloom',
    label: 'Bloom Glow',
    fragment: BLOOM_COMPOSITE_FS,
    uniforms: [],
    defaults: {
      strength: 0.9,
      threshold: 0.55,
      radius: 2.5
    },
    run(shaders, fromTex, destFbo, entry, layerPass, w, h) {
      return shaders._runBloom(fromTex, destFbo, entry, w, h);
    }
  });

  const BUILTIN_UNIFORMS = ['uScene', 'uSceneScale', 'uWidth', 'uHeight', 'uMix', 'uLayerPass'];

  class VecShaders {
    constructor(vgl, opts) {
      const o = opts || {};
      this.vgl = vgl;
      this.gl = vgl.gl;
      this.entries = [];
      this.presets = {};
      this.presetOrder = [];
      this.presetName = null;
      this._programs = {};
      this._nextNum = {};
      this._fades = [];
      this._compProg = null;
      this._vao = null;
      this._bloomProgs = null;
      this._bloomTargets = null;
      this._enabledByUs = false;

      vgl.shaders = this;
      if (typeof vgl._ensureShaderTargets === 'function') vgl._ensureShaderTargets();

      this.registerPreset('off', []);
      this.registerPreset('crt', [
        { id: 'crt 1', type: 'crt', mix: 100, params: { pixel_size: 3 } }
      ]);
      this.registerPreset('crt_heavy', [
        { id: 'crt 1', type: 'crt', mix: 100, params: { pixel_size: 3, depth: 80, bleed: 120 } }
      ]);
      this.registerPreset('slats', [
        { id: 'slats 1', type: 'slats', mix: 100, params: { pixel_size: 3 } }
      ]);
      this.registerPreset('crt_slats', [
        { id: 'slats 1', type: 'slats', mix: 100, params: { pixel_size: 3 } },
        { id: 'crt 1', type: 'crt', mix: 70, params: { pixel_size: 3, depth: 45 } }
      ]);
      this.registerPreset('world_slats', [
        { id: 'slats world', type: 'slats', target: 'world', mix: 100, params: { pixel_size: 3 } }
      ]);

      this.applyPreset(o.preset || 'off');
    }

    static registerShaderType(def) {
      registerShaderType(def);
    }

    static getShaderType(type) {
      return SHADER_TYPES[type];
    }

    // -------------------------------------------------------------------
    // Entries
    // -------------------------------------------------------------------
    _nextId(type) {
      let n = this._nextNum[type] || 1;
      const used = new Set(this.entries.map(e => e.id));
      while (used.has(type + ' ' + n)) n++;
      this._nextNum[type] = n + 1;
      return type + ' ' + n;
    }

    _normalize(raw) {
      if (!raw || typeof raw.type !== 'string') return null;
      const def = SHADER_TYPES[raw.type];
      if (!def) return null;
      let id = typeof raw.id === 'string' ? raw.id.trim() : '';
      if (id === '' || this.entries.some(e => e.id === id)) id = this._nextId(raw.type);
      const enabled = typeof raw.enabled === 'boolean' ? raw.enabled
        : (typeof raw.on === 'boolean' ? raw.on : true);
      const params = Object.assign({}, def.defaults || {});
      if (raw.params && typeof raw.params === 'object') {
        for (const k of Object.keys(raw.params)) params[k] = raw.params[k];
      }
      return {
        id: id,
        type: raw.type,
        target: typeof raw.target === 'string' && raw.target ? raw.target : 'final',
        enabled: enabled,
        mix: clamp(num(raw.mix, SHADER_DEFAULT_MIX), 0, 100),
        params: params
      };
    }

    // add(type, params, id) or add(type, params, { id, target, mix, enabled })
    add(type, params, idOrOpts) {
      const raw = { type: type, params: params || {} };
      if (typeof idOrOpts === 'string') raw.id = idOrOpts;
      else if (idOrOpts && typeof idOrOpts === 'object') Object.assign(raw, idOrOpts, { type: type, params: params || idOrOpts.params || {} });
      const entry = this._normalize(raw);
      if (!entry) return null;
      this.entries.push(entry);
      this.presetName = null;
      this._syncPost();
      return entry.id;
    }

    find(id) {
      return this.entries.find(e => e.id === id) || null;
    }

    remove(id) {
      const i = this.entries.findIndex(e => e.id === id);
      if (i === -1) return false;
      this.entries.splice(i, 1);
      this._fades = this._fades.filter(f => f.id !== id);
      this.presetName = null;
      this._syncPost();
      return true;
    }

    // clear() removes every shader; clear(target) removes only that target's shaders.
    clear(target) {
      if (target === undefined || target === null) {
        this.entries.length = 0;
        this._fades.length = 0;
      } else {
        this.entries = this.entries.filter(e => e.target !== target);
        this._fades = this._fades.filter(f => {
          const e = this.find(f.id);
          return !!e;
        });
      }
      this.presetName = null;
      this._syncPost();
    }

    setParam(id, key, value) {
      const e = this.find(id);
      if (!e) return false;
      e.params[key] = value;
      return true;
    }

    setMix(id, mix) {
      const e = this.find(id);
      if (!e) return false;
      e.mix = clamp(num(mix, e.mix), 0, 100);
      this._fades = this._fades.filter(f => f.id !== id);
      this._syncPost();
      return true;
    }

    // Smoothly moves a shader's wet/dry mix toward targetMix over durationSec.
    fadeMix(id, targetMix, durationSec) {
      const e = this.find(id);
      if (!e) return false;
      const target = clamp(num(targetMix, e.mix), 0, 100);
      this._fades = this._fades.filter(f => f.id !== id);
      if (!(durationSec > 0)) {
        e.mix = target;
        this._syncPost();
        return true;
      }
      this._fades.push({ id: id, from: e.mix, to: target, t: 0, dur: durationSec });
      return true;
    }

    setEnabled(id, on) {
      const e = this.find(id);
      if (!e) return false;
      e.enabled = !!on;
      this._syncPost();
      return true;
    }

    setTarget(id, target) {
      const e = this.find(id);
      if (!e) return false;
      e.target = typeof target === 'string' && target ? target : 'final';
      this._syncPost();
      return true;
    }

    reorder(fromIdx, toIdx) {
      if (fromIdx < 0 || fromIdx >= this.entries.length) return false;
      const to = clamp(toIdx, 0, this.entries.length - 1);
      const [e] = this.entries.splice(fromIdx, 1);
      this.entries.splice(to, 0, e);
      return true;
    }

    // getEntries() -> copies of all entries; getEntries(target) -> only that target's.
    getEntries(target) {
      const list = (target === undefined || target === null)
        ? this.entries
        : this.entries.filter(e => e.target === target);
      return list.map(e => ({
        id: e.id, type: e.type, target: e.target, enabled: e.enabled, mix: e.mix,
        params: Object.assign({}, e.params)
      }));
    }

    listTypes() {
      return SHADER_TYPE_ORDER.map(t => {
        const d = SHADER_TYPES[t];
        return { type: d.type, label: d.label || d.type, rows: d.rows || [], defaults: Object.assign({}, d.defaults) };
      });
    }

    // -------------------------------------------------------------------
    // Presets
    // -------------------------------------------------------------------
    registerPreset(name, entries) {
      if (this.presets[name] === undefined) this.presetOrder.push(name);
      this.presets[name] = (entries || []).map(e => JSON.parse(JSON.stringify(e)));
    }

    applyPreset(name) {
      const list = this.presets[name];
      if (!list) return false;
      this.entries.length = 0;
      this._fades.length = 0;
      for (const raw of list) {
        const entry = this._normalize(raw);
        if (entry) this.entries.push(entry);
      }
      this.presetName = name;
      this._syncPost();
      return true;
    }

    listPresets() {
      return this.presetOrder.slice();
    }

    getPresetName() {
      return this.presetName;
    }

    // -------------------------------------------------------------------
    // pixel_size helpers
    // -------------------------------------------------------------------
    getPixelSize() {
      for (const e of this.entries) {
        if (e.params && typeof e.params.pixel_size === 'number') return e.params.pixel_size;
      }
      return null;
    }

    // Sets pixel_size on every entry that has one (clamped 1..8).
    setPixelSize(size) {
      const v = clamp(num(size, 3), PIXEL_SIZE_MIN, PIXEL_SIZE_MAX);
      for (const e of this.entries) {
        if (SHADER_TYPES[e.type] && SHADER_TYPES[e.type].defaults && 'pixel_size' in SHADER_TYPES[e.type].defaults) {
          e.params.pixel_size = v;
        }
      }
      return v;
    }

    adjustPixelSize(delta) {
      const cur = this.getPixelSize();
      if (cur === null) return null;
      return this.setPixelSize(cur + delta);
    }

    // -------------------------------------------------------------------
    // Frame update (fades) and VecGL hooks
    // -------------------------------------------------------------------
    update(dtSec) {
      if (this._fades.length === 0) return;
      const dt = Math.max(0, num(dtSec, 0));
      const keep = [];
      for (const f of this._fades) {
        const e = this.find(f.id);
        if (!e) continue;
        f.t += dt;
        const k = Math.min(1, f.t / f.dur);
        e.mix = f.from + (f.to - f.from) * k;
        if (k < 1) keep.push(f);
      }
      this._fades = keep;
      this._syncPost();
    }

    _isLive(e) {
      return e.enabled && e.mix > 0 && SHADER_TYPES[e.type] !== undefined;
    }

    _layerNames() {
      return typeof this.vgl.getLayers === 'function' ? this.vgl.getLayers() : [];
    }

    // A target is a layer target only if it names a declared layer.
    _isLayerTarget(target) {
      return target !== 'final' && this._layerNames().indexOf(target) !== -1;
    }

    hasActive() {
      return this.entries.some(e => this._isLive(e));
    }

    _activeFor(target, layerPass) {
      return this.entries.filter(e => {
        if (!this._isLive(e)) return false;
        if (layerPass) return e.target === target;
        return !this._isLayerTarget(e.target);
      });
    }

    // VecGL asks: does any declared layer have live shaders (so layers need isolating)?
    _needsLayerIsolation() {
      return this.entries.some(e => this._isLive(e) && this._isLayerTarget(e.target));
    }

    _layerHasShaders(name) {
      return this._activeFor(name, true).length > 0;
    }

    // Turns VecGL's offscreen pipeline on while shaders are live, off again after.
    _syncPost() {
      const vgl = this.vgl;
      const need = this.hasActive();
      if (need && !vgl._postEnabled) {
        vgl.enablePostProcess(true);
        this._enabledByUs = true;
      } else if (!need && this._enabledByUs && vgl._postPasses.length === 0) {
        vgl.enablePostProcess(false);
        this._enabledByUs = false;
      }
    }

    // -------------------------------------------------------------------
    // GL programs and passes
    // -------------------------------------------------------------------
    _compile(type, src) {
      const gl = this.gl;
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error('VecShaders shader compile error: ' + log);
      }
      return sh;
    }

    _link(fsSrc) {
      const gl = this.gl;
      const vs = this._compile(gl.VERTEX_SHADER, PRESENT_VS);
      const fs = this._compile(gl.FRAGMENT_SHADER, fsSrc);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(prog);
        gl.deleteProgram(prog);
        throw new Error('VecShaders program link error: ' + log);
      }
      return prog;
    }

    _programFor(type) {
      if (this._programs[type]) return this._programs[type];
      const def = SHADER_TYPES[type];
      if (!def) return null;
      const gl = this.gl;
      const program = this._link(def.fragment);
      const at = {};
      for (const name of BUILTIN_UNIFORMS) at[name] = gl.getUniformLocation(program, name);
      for (const name of (def.uniforms || [])) at[name] = gl.getUniformLocation(program, name);
      const rec = { program: program, at: at };
      this._programs[type] = rec;
      return rec;
    }

    _ensureCompProgram() {
      if (this._compProg) return;
      const gl = this.gl;
      this._compProg = this._link(`#version 300 es
        precision highp float;
        uniform sampler2D uScene;
        out vec4 outColor;
        void main() {
          outColor = texelFetch(uScene, ivec2(gl_FragCoord.xy), 0);
        }
      `);
      this._uCompScene = gl.getUniformLocation(this._compProg, 'uScene');
      this._vao = gl.createVertexArray();
    }

    _ctx(w, h) {
      return {
        width: w,
        height: h,
        dpr: this.vgl.dpr || 1,
        vgl: this.vgl
      };
    }

    _makeAuxTarget(w, h) {
      const gl = this.gl;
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
      return { fbo, tex, w, h };
    }

    _destroyAuxTargets() {
      const gl = this.gl;
      const bt = this._bloomTargets;
      if (!bt) return;
      for (const t of [bt.hA, bt.hB, bt.qA, bt.qB]) {
        if (!t) continue;
        gl.deleteFramebuffer(t.fbo);
        gl.deleteTexture(t.tex);
      }
      this._bloomTargets = null;
    }

    _ensureBloom(w, h) {
      const gl = this.gl;
      if (!this._bloomProgs) {
        const pExt = this._link(BLOOM_EXTRACT_FS);
        const pBlur = this._link(BLOOM_BLUR_FS);
        const pComp = this._link(BLOOM_COMPOSITE_FS);
        this._bloomProgs = {
          ext: {
            prog: pExt,
            uScene: gl.getUniformLocation(pExt, 'uScene'),
            uDstSize: gl.getUniformLocation(pExt, 'uDstSize'),
            uThreshold: gl.getUniformLocation(pExt, 'uThreshold')
          },
          blur: {
            prog: pBlur,
            uTex: gl.getUniformLocation(pBlur, 'uTex'),
            uDstSize: gl.getUniformLocation(pBlur, 'uDstSize'),
            uDir: gl.getUniformLocation(pBlur, 'uDir'),
            uRadius: gl.getUniformLocation(pBlur, 'uRadius')
          },
          comp: {
            prog: pComp,
            uScene: gl.getUniformLocation(pComp, 'uScene'),
            uBloomHalf: gl.getUniformLocation(pComp, 'uBloomHalf'),
            uBloomQuarter: gl.getUniformLocation(pComp, 'uBloomQuarter'),
            uDstSize: gl.getUniformLocation(pComp, 'uDstSize'),
            uStrength: gl.getUniformLocation(pComp, 'uStrength'),
            uMix: gl.getUniformLocation(pComp, 'uMix')
          }
        };
      }
      const hw = Math.max(1, Math.floor(w / 2));
      const hh = Math.max(1, Math.floor(h / 2));
      const qw = Math.max(1, Math.floor(w / 4));
      const qh = Math.max(1, Math.floor(h / 4));
      if (!this._bloomTargets || this._bloomTargets.hw !== hw || this._bloomTargets.hh !== hh) {
        this._destroyAuxTargets();
        this._bloomTargets = {
          hw, hh, qw, qh,
          hA: this._makeAuxTarget(hw, hh),
          hB: this._makeAuxTarget(hw, hh),
          qA: this._makeAuxTarget(qw, qh),
          qB: this._makeAuxTarget(qw, qh)
        };
      }
      return { progs: this._bloomProgs, t: this._bloomTargets };
    }

    _runBloom(fromTex, destFbo, entry, w, h) {
      const gl = this.gl;
      const { progs, t } = this._ensureBloom(w, h);
      const p = entry.params || {};
      const strength = clamp(num(p.strength, 0.9), 0, 4);
      const threshold = clamp(num(p.threshold, 0.55), 0, 1);
      const radius = clamp(num(p.radius, 2.5), 0.25, 10) * (this.vgl.dpr || 1);
      const mix = clamp(entry.mix / 100, 0, 1);

      gl.disable(gl.BLEND);
      gl.bindVertexArray(this._vao);

      // 1. Extract bright pixels -> half-res hA
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.hA.fbo);
      gl.viewport(0, 0, t.hw, t.hh);
      gl.useProgram(progs.ext.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fromTex);
      gl.uniform1i(progs.ext.uScene, 0);
      gl.uniform2f(progs.ext.uDstSize, t.hw, t.hh);
      gl.uniform1f(progs.ext.uThreshold, threshold);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 2. Separable blur at half-res (hA -> hB -> hA)
      gl.useProgram(progs.blur.prog);
      gl.uniform1i(progs.blur.uTex, 0);
      gl.uniform2f(progs.blur.uDstSize, t.hw, t.hh);
      gl.uniform1f(progs.blur.uRadius, radius * 0.5);

      gl.bindFramebuffer(gl.FRAMEBUFFER, t.hB.fbo);
      gl.bindTexture(gl.TEXTURE_2D, t.hA.tex);
      gl.uniform2f(progs.blur.uDir, 1, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, t.hA.fbo);
      gl.bindTexture(gl.TEXTURE_2D, t.hB.tex);
      gl.uniform2f(progs.blur.uDir, 0, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 3. Downsample & wider blur at quarter-res (hA -> qB -> qA)
      gl.viewport(0, 0, t.qw, t.qh);
      gl.uniform2f(progs.blur.uDstSize, t.qw, t.qh);
      gl.uniform1f(progs.blur.uRadius, radius * 0.65);

      gl.bindFramebuffer(gl.FRAMEBUFFER, t.qB.fbo);
      gl.bindTexture(gl.TEXTURE_2D, t.hA.tex);
      gl.uniform2f(progs.blur.uDir, 1, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, t.qA.fbo);
      gl.bindTexture(gl.TEXTURE_2D, t.qB.tex);
      gl.uniform2f(progs.blur.uDir, 0, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 4. Composite base + half + quarter bloom -> destFbo
      gl.bindFramebuffer(gl.FRAMEBUFFER, destFbo);
      gl.viewport(0, 0, w, h);
      gl.useProgram(progs.comp.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fromTex);
      gl.uniform1i(progs.comp.uScene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, t.hA.tex);
      gl.uniform1i(progs.comp.uBloomHalf, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, t.qA.tex);
      gl.uniform1i(progs.comp.uBloomQuarter, 2);
      gl.uniform2f(progs.comp.uDstSize, w, h);
      gl.uniform1f(progs.comp.uStrength, strength);
      gl.uniform1f(progs.comp.uMix, mix);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.activeTexture(gl.TEXTURE0);
      return true;
    }

    // Runs one shader pass: fromTex -> destFbo (null = screen).
    _runPass(fromTex, destFbo, entry, layerPass, w, h) {
      const def = SHADER_TYPES[entry.type];
      if (!def) return false;
      if (typeof def.run === 'function') {
        return def.run(this, fromTex, destFbo, entry, layerPass, w, h);
      }
      const rec = this._programFor(entry.type);
      if (!rec) return false;
      const gl = this.gl;
      const at = rec.at;
      gl.bindFramebuffer(gl.FRAMEBUFFER, destFbo);
      gl.viewport(0, 0, w, h);
      gl.useProgram(rec.program);
      if (at.uSceneScale) gl.uniform1f(at.uSceneScale, 1);
      if (at.uWidth) gl.uniform1f(at.uWidth, w);
      if (at.uHeight) gl.uniform1f(at.uHeight, h);
      if (at.uMix) gl.uniform1f(at.uMix, entry.mix / 100);
      if (at.uLayerPass) gl.uniform1f(at.uLayerPass, layerPass ? 1 : 0);
      if (typeof def.bind === 'function') def.bind(gl, at, entry, this._ctx(w, h));
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fromTex);
      if (at.uScene) gl.uniform1i(at.uScene, 0);
      gl.bindVertexArray(this._vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    }

    // Runs a chain of shaders on srcTex. ping = [{fbo, tex}, {fbo, tex}].
    // If toScreen, the last pass draws to the canvas; otherwise the result stays
    // in a texture, which is returned.
    _runChain(srcTex, list, layerPass, ping, toScreen, w, h) {
      let from = srcTex;
      let nextIdx = 0;
      for (let i = 0; i < list.length; i++) {
        const last = i === list.length - 1;
        if (last && toScreen) {
          this._runPass(from, null, list[i], layerPass, w, h);
          return null;
        }
        // pick a ping target that is not the current source
        let dst = ping[nextIdx];
        if (dst.tex === from) dst = ping[1 - nextIdx];
        if (this._runPass(from, dst.fbo, list[i], layerPass, w, h)) {
          from = dst.tex;
          nextIdx = dst === ping[0] ? 1 : 0;
        }
      }
      return from;
    }

    // Copies a texture to destFbo (null = screen). premult: blend as premultiplied.
    _blit(tex, destFbo, premult, w, h) {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, destFbo);
      gl.viewport(0, 0, w, h);
      gl.useProgram(this._compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(this._uCompScene, 0);
      if (premult) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.disable(gl.BLEND);
      }
      gl.bindVertexArray(this._vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
    }

    // Called by VecGL.endFrame().
    //   sceneTex: resolved picture (straight composite of all layers drawn together)
    //   composite: { fbo, tex } target the layers are composited into (layer mode)
    //   layers: [{ name, tex }] resolved layer pictures in draw order (layer mode)
    //   ping: two scratch targets
    _present(info) {
      const gl = this.gl;
      const w = info.w, h = info.h;
      this._ensureCompProgram();
      gl.disable(gl.BLEND);

      let result;
      if (info.layers) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, info.composite.fbo);
        gl.viewport(0, 0, w, h);
        const cc = info.clearColor || [0, 0, 0, 1];
        gl.clearColor(cc[0], cc[1], cc[2], cc[3]);
        gl.clear(gl.COLOR_BUFFER_BIT);
        for (const layer of info.layers) {
          let tex = layer.tex;
          const list = this._activeFor(layer.name, true);
          if (list.length > 0) tex = this._runChain(tex, list, true, info.ping, false, w, h);
          this._blit(tex, info.composite.fbo, true, w, h);
        }
        result = info.composite.tex;
      } else {
        result = info.sceneTex;
      }

      const finals = this._activeFor('final', false);
      if (finals.length > 0) {
        this._runChain(result, finals, false, info.ping, true, w, h);
      } else {
        this._blit(result, null, false, w, h);
      }

      gl.bindVertexArray(null);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
  }

  VecShaders.PIXEL_SIZE_MIN = PIXEL_SIZE_MIN;
  VecShaders.PIXEL_SIZE_MAX = PIXEL_SIZE_MAX;
  global.VecShaders = VecShaders;
})(globalThis);
