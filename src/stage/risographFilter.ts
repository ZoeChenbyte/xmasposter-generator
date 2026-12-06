/**
 * Offscreen-cached Canvas2D Risograph / Bayer 16x16 Dithering + Chromatic Glow filter.
 * Auto-trims transparent PNG margins so every snow globe renders at an identical visible size,
 * and exposes pre-dither base + dark-sky depth mask for unified GPU post-processing.
 */

export const FILTER_PAD = 36;

export interface FilteredGlobeResult {
  canvas: HTMLCanvasElement;
  visibleW: number;
  visibleH: number;
}

const BAYER_16 = (() => {
  let m = [
    [0, 2],
    [3, 1],
  ];
  for (let size = 2; size < 16; size *= 2) {
    const next: number[][] = Array.from({ length: size * 2 }, () => new Array(size * 2).fill(0));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = m[y][x] * 4;
        next[y][x] = v;
        next[y][x + size] = v + 2;
        next[y + size][x] = v + 3;
        next[y + size][x + size] = v + 1;
      }
    }
    m = next;
  }
  const flat = new Float32Array(256);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      flat[y * 16 + x] = (m[y][x] + 0.5) / 256 - 0.5;
    }
  }
  return flat;
})();

const rawCache = new Map<string, FilteredGlobeResult>();
const filteredCache = new Map<string, FilteredGlobeResult>();
const skyMaskCache = new Map<string, HTMLCanvasElement>();
const boundsCache = new WeakMap<HTMLImageElement, { sx: number; sy: number; sw: number; sh: number }>();

function findOpaqueBounds(img: HTMLImageElement): { sx: number; sy: number; sw: number; sh: number } {
  const cached = boundsCache.get(img);
  if (cached) return cached;

  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const maxSample = 256;
  const scale = Math.min(1, maxSample / Math.max(iw, ih));
  const swSample = Math.max(1, Math.round(iw * scale));
  const shSample = Math.max(1, Math.round(ih * scale));

  const sample = document.createElement('canvas');
  sample.width = swSample;
  sample.height = shSample;
  const sCtx = sample.getContext('2d', { willReadFrequently: true })!;
  sCtx.drawImage(img, 0, 0, swSample, shSample);
  const data = sCtx.getImageData(0, 0, swSample, shSample).data;

  let minX = swSample;
  let minY = shSample;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < shSample; y++) {
    for (let x = 0; x < swSample; x++) {
      if (data[(y * swSample + x) * 4 + 3] > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  let result = { sx: 0, sy: 0, sw: iw, sh: ih };
  if (maxX >= minX && maxY >= minY) {
    const sx = Math.max(0, Math.floor((minX - 1) / scale));
    const sy = Math.max(0, Math.floor((minY - 1) / scale));
    const ex = Math.min(iw, Math.ceil((maxX + 2) / scale));
    const ey = Math.min(ih, Math.ceil((maxY + 2) / scale));
    result = { sx, sy, sw: Math.max(1, ex - sx), sh: Math.max(1, ey - sy) };
  }

  boundsCache.set(img, result);
  return result;
}

function applyRisographPass(glowCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const fullW = glowCanvas.width;
  const fullH = glowCanvas.height;
  const gCtx = glowCanvas.getContext('2d', { willReadFrequently: true })!;
  const src = gCtx.getImageData(0, 0, fullW, fullH).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = fullW;
  outCanvas.height = fullH;
  const oCtx = outCanvas.getContext('2d')!;
  const outImg = oCtx.createImageData(fullW, fullH);
  const dst = outImg.data;

  const pixelSize = 2;
  const levels = 3;
  const step = 255 / levels;
  const shift = 2;

  for (let by = 0; by < fullH; by += pixelSize) {
    const sy = Math.min(fullH - 1, by);
    const bayerRow = ((by / pixelSize) & 15) * 16;

    for (let bx = 0; bx < fullW; bx += pixelSize) {
      const sx = Math.min(fullW - 1, bx);
      const idx = (sy * fullW + sx) * 4;
      if (src[idx + 3] === 0) continue;

      const rx = Math.min(fullW - 1, sx + shift);
      const bxShift = Math.max(0, sx - shift);
      const rIdx = (sy * fullW + rx) * 4;
      const bIdx = (sy * fullW + bxShift) * 4;

      const rRaw = src[rIdx + 3] > 20 ? src[rIdx] : src[idx];
      const gRaw = src[idx + 1];
      const bRaw = src[bIdx + 3] > 20 ? src[bIdx + 2] : src[idx + 2];

      const threshold = BAYER_16[bayerRow + ((bx / pixelSize) & 15)];
      const qr = Math.max(0, Math.min(levels, Math.round((rRaw / 255 + threshold * 0.92) * levels))) * step;
      const qg = Math.max(0, Math.min(levels, Math.round((gRaw / 255 + threshold * 0.92) * levels))) * step;
      const qb = Math.max(0, Math.min(levels, Math.round((bRaw / 255 + threshold * 0.92) * levels))) * step;

      for (let dy = 0; dy < pixelSize && by + dy < fullH; dy++) {
        for (let dx = 0; dx < pixelSize && bx + dx < fullW; dx++) {
          const pIdx = ((by + dy) * fullW + (bx + dx)) * 4;
          const pa = src[pIdx + 3];
          if (pa === 0) continue;
          dst[pIdx] = qr;
          dst[pIdx + 1] = qg;
          dst[pIdx + 2] = qb;
          dst[pIdx + 3] = pa;
        }
      }
    }
  }

  oCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Cached pre-dither trimmed globe with warm yellow & coral-red outer chromatic halo.
 * Used as the base layer before compositing depth-layered snow & running GPU Bayer pass.
 */
export function getRawGlowGlobeCanvas(
  img: HTMLImageElement,
  cacheKey: string,
  targetVisibleH: number
): FilteredGlobeResult {
  const key = `${cacheKey}_${targetVisibleH}`;
  const hit = rawCache.get(key);
  if (hit) return hit;

  const { sx, sy, sw, sh } = findOpaqueBounds(img);
  const targetW = Math.max(1, Math.round(targetVisibleH * (sw / sh)));
  const fullW = targetW + FILTER_PAD * 2;
  const fullH = targetVisibleH + FILTER_PAD * 2;

  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = fullW;
  glowCanvas.height = fullH;
  const gCtx = glowCanvas.getContext('2d', { willReadFrequently: true })!;

  gCtx.save();
  gCtx.shadowColor = '#ffe63b';
  gCtx.shadowBlur = 24;
  gCtx.drawImage(img, sx, sy, sw, sh, FILTER_PAD, FILTER_PAD, targetW, targetVisibleH);

  gCtx.shadowColor = '#ff3b2f';
  gCtx.shadowBlur = 11;
  gCtx.drawImage(img, sx, sy, sw, sh, FILTER_PAD, FILTER_PAD, targetW, targetVisibleH);
  gCtx.shadowColor = 'transparent';
  gCtx.shadowBlur = 0;
  gCtx.drawImage(img, sx, sy, sw, sh, FILTER_PAD, FILTER_PAD, targetW, targetVisibleH);
  gCtx.restore();

  const out: FilteredGlobeResult = {
    canvas: glowCanvas,
    visibleW: targetW,
    visibleH: targetVisibleH,
  };
  rawCache.set(key, out);
  return out;
}

/** Static CPU-dithered globe sprite (for peeking side globes) */
export function getFilteredGlobeCanvas(
  img: HTMLImageElement,
  cacheKey: string,
  targetVisibleH: number
): FilteredGlobeResult {
  const key = `${cacheKey}_${targetVisibleH}`;
  const hit = filteredCache.get(key);
  if (hit) return hit;

  const raw = getRawGlowGlobeCanvas(img, cacheKey, targetVisibleH);
  const out: FilteredGlobeResult = {
    canvas: applyRisographPass(raw.canvas),
    visibleW: raw.visibleW,
    visibleH: raw.visibleH,
  };
  filteredCache.set(key, out);
  return out;
}

/**
 * Cached dark starry-sky depth mask inside the dome so far-background snowflakes
 * naturally pass behind the bright foreground character & tree lights.
 */
export function getSkyDepthMask(
  rawGlobe: FilteredGlobeResult,
  cacheKey: string
): HTMLCanvasElement {
  const key = `${cacheKey}_${rawGlobe.visibleH}`;
  const hit = skyMaskCache.get(key);
  if (hit) return hit;

  const w = rawGlobe.canvas.width;
  const h = rawGlobe.canvas.height;
  const src = rawGlobe.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = w;
  maskCanvas.height = h;
  const mCtx = maskCanvas.getContext('2d')!;
  const outImg = mCtx.createImageData(w, h);
  const dst = outImg.data;

  const maxY = FILTER_PAD + Math.round(rawGlobe.visibleH * 0.68);
  for (let y = FILTER_PAD; y < maxY; y++) {
    for (let x = FILTER_PAD; x < w - FILTER_PAD; x++) {
      const idx = (y * w + x) * 4;
      const a = src[idx + 3];
      if (a < 220) continue;
      const r = src[idx];
      const g = src[idx + 1];
      const b = src[idx + 2];
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      // Night sky behind character: cool dark blue tones
      if (lum < 0.36 && b >= r * 0.95) {
        dst[idx] = 255;
        dst[idx + 1] = 255;
        dst[idx + 2] = 255;
        dst[idx + 3] = 255;
      }
    }
  }

  mCtx.putImageData(outImg, 0, 0);
  skyMaskCache.set(key, maskCanvas);
  return maskCanvas;
}
