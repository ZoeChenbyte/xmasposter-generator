import { getAssetUrl, type GlobeItem } from '../data/globeCatalog';
import {
  FILTER_PAD,
  getFilteredGlobeCanvas,
  getRawGlowGlobeCanvas,
  getSkyDepthMask,
} from './risographFilter';
import { RisographPass } from './risographPass';

export const TICKET_W = 768;
export const TICKET_H = 1050;

const HERO_VISIBLE_H = 568;
const SIDE_VISIBLE_H = 438;

export type DepthPlane = 'far' | 'mid' | 'near';

export interface SnowParticle {
  x: number; // -1..1 inside dome
  y: number; // 0..1 vertical progress
  r: number;
  speed: number;
  drift: number;
  phase: number;
  plane: DepthPlane;
  isStar: boolean;
  isWarm: boolean;
}

export interface TicketRenderState {
  item: GlobeItem;
  blessingLines: [string, string, string];
  time: number;
  snowLevel: number; // 0..1 progressive snow accumulation
  flurry: number; // 0..1 tap flurry boost
  snowOpacity?: number; // 0..1 falling snow visibility (0 = snow paused / clean PNG export)
  globeImage: HTMLImageElement | null;
  /** Logical px reserved below the stub text for the floating bottom dock (0 for PNG export) */
  bottomDockReserve?: number;
}

export function advanceSnowParticles(
  particles: SnowParticle[],
  dt: number,
  flurry: number
): void {
  const speedMult = 1 + flurry * 2.4;
  for (const p of particles) {
    p.y += dt * p.speed * 0.5 * speedMult;
    if (p.y >= 1) p.y -= Math.floor(p.y);
    p.phase += dt * (p.drift + flurry * 1.2);
  }
}

export function createSnowParticles(count = 74): SnowParticle[] {
  const list: SnowParticle[] = [];
  for (let i = 0; i < count; i++) {
    const plane: DepthPlane = i < 32 ? 'far' : i < 58 ? 'mid' : 'near';
    const r =
      plane === 'far'
        ? 1.0 + Math.random() * 0.65
        : plane === 'mid'
          ? 1.6 + Math.random() * 0.9
          : 3.2 + Math.random() * 2.4;
    const speed =
      plane === 'far'
        ? 0.055 + Math.random() * 0.045
        : plane === 'mid'
          ? 0.095 + Math.random() * 0.065
          : 0.145 + Math.random() * 0.09;

    list.push({
      x: (Math.random() * 2 - 1) * 0.92,
      y: Math.random(),
      r,
      speed,
      drift: 0.35 + Math.random() * 0.75,
      phase: Math.random() * Math.PI * 2,
      plane,
      isStar: plane === 'mid' && i % 7 === 0,
      isWarm: plane === 'near' && i % 3 === 0,
    });
  }
  return list;
}

const svgCache = new Map<string, HTMLImageElement>();
const risographPass = new RisographPass();

const snowTexture = new Image();
snowTexture.src = getAssetUrl('textures/snow-surface.jpg');

// Reusable offscreen work canvases (zero per-frame allocations)
const heroWorkCanvas = document.createElement('canvas');
const farSnowCanvas = document.createElement('canvas');

function getSvgImage(relPath: string): HTMLImageElement {
  const cached = svgCache.get(relPath);
  if (cached) return cached;
  const img = new Image();
  img.src = getAssetUrl(relPath);
  svgCache.set(relPath, img);
  return img;
}

function isReady(img: HTMLImageElement | null): img is HTMLImageElement {
  return Boolean(img && img.complete && img.naturalWidth > 0);
}

function drawRotatedCentered(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  cx: number,
  cy: number,
  drawW: number,
  drawH: number,
  angleDeg: number
): void {
  if (!isReady(img)) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
  ctx.restore();
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  alpha: number
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.quadraticCurveTo(0, 0, size, 0);
  ctx.quadraticCurveTo(0, 0, 0, size);
  ctx.quadraticCurveTo(0, 0, -size, 0);
  ctx.quadraticCurveTo(0, 0, 0, -size);
  ctx.fill();
  ctx.restore();
}

function drawSnowPlane(
  ctx: CanvasRenderingContext2D,
  particles: SnowParticle[],
  plane: DepthPlane,
  cx: number,
  cy: number,
  r: number,
  time: number,
  flurry: number,
  surfaceY: number,
  snowOpacity: number
): void {
  if (snowOpacity <= 0.01) return;
  const topY = cy - r * 0.96;
  const span = Math.max(48, surfaceY - topY);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.955, 0, Math.PI * 2);
  ctx.clip();

  for (const p of particles) {
    if (p.plane !== plane) continue;
    const py = topY + p.y * span;
    const nx = p.x + Math.sin(p.phase) * (0.06 + flurry * 0.08);
    const px = cx + nx * r * 0.9;
    const baseAlpha =
      plane === 'far'
        ? 0.32 + 0.35 * Math.sin(time * 2.0 + p.phase)
        : 0.48 + 0.45 * Math.sin(time * 2.4 + p.phase);
    const alpha = baseAlpha * snowOpacity;

    if (plane === 'near') {
      // Soft-focus foreground bokeh flake
      const grad = ctx.createRadialGradient(px, py, 0, px, py, p.r * 1.45);
      const tint = p.isWarm ? '255, 244, 214' : '240, 248, 255';
      grad.addColorStop(0, `rgba(${tint}, ${Math.min(0.9, alpha)})`);
      grad.addColorStop(0.55, `rgba(${tint}, ${alpha * 0.45})`);
      grad.addColorStop(1, `rgba(${tint}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, p.r * 1.45, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.isStar) {
      drawFourPointStar(ctx, px, py, p.r * 2.0, alpha);
    } else {
      ctx.fillStyle =
        plane === 'far'
          ? `rgba(210, 232, 255, ${alpha})`
          : `rgba(255, 255, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(px, py, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * Draw a real granular snow-textured snowdrift inside the glass bowl with 3D spherical
 * rim shading so it integrates seamlessly before passing through the Bayer 16x16 GPU filter.
 */
function drawTexturedRisingSnowdrift(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  snowLevel: number,
  time: number
): number {
  const baseY = cy + r * 0.72;
  const surfaceY = baseY - snowLevel * (r * 0.58);
  if (snowLevel <= 0.005) return surfaceY;

  const alpha = Math.min(1, snowLevel / 0.1);
  const left = cx - r - 6;
  const right = cx + r + 6;
  const bottom = cy + r + 6;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.965, 0, Math.PI * 2);
  ctx.clip();
  ctx.globalAlpha = alpha;

  // Back shaded snow ridge
  ctx.beginPath();
  ctx.moveTo(left, bottom);
  for (let x = left; x <= right; x += 8) {
    const t = (x - cx) / r;
    const wave = Math.sin(t * 2.9 + 0.8 + time * 0.12) * 9 + Math.cos(t * 5.2 - 0.5) * 4;
    ctx.lineTo(x, surfaceY - 10 + wave);
  }
  ctx.lineTo(right, bottom);
  ctx.closePath();
  ctx.fillStyle = '#9bb2d1';
  ctx.fill();

  // Front granular snow-textured snowdrift
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(left, bottom);
  for (let x = left; x <= right; x += 6) {
    const t = (x - cx) / r;
    const wave = Math.sin(t * 2.5 - 0.35) * 10 + Math.cos(t * 4.8 + 1.1) * 4;
    ctx.lineTo(x, surfaceY + wave);
  }
  ctx.lineTo(right, bottom);
  ctx.closePath();
  ctx.clip();

  if (isReady(snowTexture)) {
    const texSize = r * 2.15;
    ctx.drawImage(snowTexture, cx - texSize * 0.5, surfaceY - 24, texSize, texSize);
    // Cool-blue twilight tint so snow matches the inside-globe lighting
    ctx.fillStyle = 'rgba(186, 208, 238, 0.22)';
    ctx.fillRect(left, surfaceY - 30, right - left, bottom - surfaceY + 36);
  } else {
    const grad = ctx.createLinearGradient(cx, surfaceY - 12, cx, bottom);
    grad.addColorStop(0, '#eef4fc');
    grad.addColorStop(1, '#bccde5');
    ctx.fillStyle = grad;
    ctx.fillRect(left, surfaceY - 20, right - left, bottom - surfaceY + 26);
  }

  // 3D spherical inner glass-bowl wall shadow (curves cleanly around left/right/bottom glass rim)
  const bowlShade = ctx.createRadialGradient(
    cx,
    cy - r * 0.08,
    r * 0.48,
    cx,
    cy,
    r * 0.99
  );
  bowlShade.addColorStop(0, 'rgba(16, 32, 68, 0)');
  bowlShade.addColorStop(0.66, 'rgba(22, 44, 88, 0.22)');
  bowlShade.addColorStop(1, 'rgba(14, 28, 60, 0.62)');
  ctx.fillStyle = bowlShade;
  ctx.fillRect(left, surfaceY - 30, right - left, bottom - surfaceY + 36);

  // Subtle warm fairy-light glow bounce on top center of the snowbank
  const warmBounce = ctx.createRadialGradient(cx, surfaceY + 4, 4, cx, surfaceY + 12, r * 0.55);
  warmBounce.addColorStop(0, 'rgba(255, 226, 175, 0.22)');
  warmBounce.addColorStop(1, 'rgba(255, 226, 175, 0)');
  ctx.fillStyle = warmBounce;
  ctx.fillRect(left, surfaceY - 20, right - left, bottom - surfaceY + 30);

  ctx.restore();

  // Crisp backlit snow ridge highlight
  ctx.beginPath();
  for (let x = left; x <= right; x += 6) {
    const t = (x - cx) / r;
    const wave = Math.sin(t * 2.5 - 0.35) * 10 + Math.cos(t * 4.8 + 1.1) * 4;
    if (x === left) ctx.moveTo(x, surfaceY + wave);
    else ctx.lineTo(x, surfaceY + wave);
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.restore();
  return surfaceY;
}

/** Curved glass dome specular arcs & inner refraction drawn ON TOP of snow & snowdrift */
function drawGlassOverlay(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.985, 0, Math.PI * 2);
  ctx.clip();

  // Left curved studio glass highlight
  ctx.strokeStyle = 'rgba(225, 242, 255, 0.34)';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.89, Math.PI * 1.06, Math.PI * 1.38);
  ctx.stroke();

  // Right subtle specular rim
  ctx.strokeStyle = 'rgba(255, 232, 210, 0.22)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.91, Math.PI * 1.72, Math.PI * 1.96);
  ctx.stroke();

  // Subtle dark-glass outer rim ring
  ctx.strokeStyle = 'rgba(12, 22, 48, 0.32)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.975, 0, Math.PI * 2);
  ctx.stroke();

  ctx.restore();
}

function drawFallbackStub(ctx: CanvasRenderingContext2D, upperH: number, logicalH: number): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, upperH, TICKET_W, logicalH - upperH);
  ctx.fillStyle = '#dadbe0';
  for (let x = 14; x < TICKET_W; x += 26.5) {
    ctx.beginPath();
    ctx.arc(x, upperH, 5.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Render the Figma 32:555 MERRY XMASS ticket with multi-depth snow, granular rising
 * snowdrift, glass dome occlusion, and unified GPU Bayer 16x16 dithering.
 */
export function renderTicket(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: TicketRenderState,
  particles: SnowParticle[]
): void {
  const s = w / TICKET_W;
  const logicalH = Math.round(h / s);
  const stubContentH = 196;
  const dockReserve = state.bottomDockReserve ?? 0;
  const stubTotalH = stubContentH + dockReserve;
  const upperH = Math.max(760, logicalH - stubTotalH);

  ctx.save();
  ctx.scale(s, s);

  const wm1 = getSvgImage('figma/merry-xmass-watermark-1.svg');
  const wm2 = getSvgImage('figma/merry-xmass-watermark-2.svg');
  const titleSvg = getSvgImage('figma/merry-xmass-title.svg');
  const stubSvg = getSvgImage('figma/ticket-stub.svg');

  // --- Layer 1: Upper Ticket Body (0 .. upperH) ---
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, TICKET_W, upperH);
  ctx.clip();

  ctx.fillStyle = '#f1f0f0';
  ctx.fillRect(0, 0, TICKET_W, upperH);

  for (let wy = 185; wy < upperH + 260; wy += 505) {
    drawRotatedCentered(ctx, wm1, 392, wy, 510.92, 817.744, -97.97);
    if (wy + 252 < upperH + 260) {
      drawRotatedCentered(ctx, wm2, 392, wy + 505, 510.92, 817.743, -97.97);
      wy += 505;
    }
  }

  const compH = 790;
  const groupTop = Math.max(28, Math.round((upperH - compH) * 0.48));
  const titleCy = groupTop + 130;
  const globeCy = groupTop + 500;

  drawRotatedCentered(ctx, titleSvg, 384, titleCy, 240.373, 695.842, -90);

  if (isReady(state.globeImage)) {
    const globeKey = state.item.id;
    const side = getFilteredGlobeCanvas(state.globeImage, `${globeKey}-side`, SIDE_VISIBLE_H);
    ctx.drawImage(
      side.canvas,
      Math.round(-72 - side.visibleW * 0.5 - FILTER_PAD),
      Math.round(globeCy - side.visibleH * 0.5 - FILTER_PAD)
    );
    ctx.drawImage(
      side.canvas,
      Math.round(TICKET_W + 72 - side.visibleW * 0.5 - FILTER_PAD),
      Math.round(globeCy - side.visibleH * 0.5 - FILTER_PAD)
    );

    const snowOpacity = state.snowOpacity ?? 1;
    if (state.snowLevel <= 0.005 && snowOpacity <= 0.01) {
      // Clean snow-free Figma 32:555 hero globe (used for PNG export & paused snow with 0 drift)
      const hero = getFilteredGlobeCanvas(state.globeImage, `${globeKey}-hero`, HERO_VISIBLE_H);
      ctx.drawImage(
        hero.canvas,
        Math.round(384 - hero.visibleW * 0.5 - FILTER_PAD),
        Math.round(globeCy - hero.visibleH * 0.5 - FILTER_PAD)
      );
    } else {
      // Pre-dither raw hero globe -> composite 3-depth snow + textured drift + glass -> GPU Bayer pass
      const rawHero = getRawGlowGlobeCanvas(state.globeImage, `${globeKey}-hero`, HERO_VISIBLE_H);
      const fullW = rawHero.canvas.width;
      const fullH = rawHero.canvas.height;

      if (heroWorkCanvas.width !== fullW || heroWorkCanvas.height !== fullH) {
        heroWorkCanvas.width = fullW;
        heroWorkCanvas.height = fullH;
        farSnowCanvas.width = fullW;
        farSnowCanvas.height = fullH;
      }

      const hwCtx = heroWorkCanvas.getContext('2d')!;
      const fsCtx = farSnowCanvas.getContext('2d')!;
      hwCtx.clearRect(0, 0, fullW, fullH);
      hwCtx.drawImage(rawHero.canvas, 0, 0);

      const cx = FILTER_PAD + rawHero.visibleW * 0.5;
      const domeCy = FILTER_PAD + Math.round(rawHero.visibleH * 0.405);
      const domeR = Math.round(rawHero.visibleH * 0.39);
      const surfaceY = domeCy + domeR * 0.72 - state.snowLevel * (domeR * 0.58);

      if (snowOpacity > 0.01) {
        // Depth Plane 1: Far snow behind character masked to starry dark sky
        const skyMask = getSkyDepthMask(rawHero, `${globeKey}-hero`);
        fsCtx.clearRect(0, 0, fullW, fullH);
        drawSnowPlane(
          fsCtx,
          particles,
          'far',
          cx,
          domeCy,
          domeR,
          state.time,
          state.flurry,
          surfaceY,
          snowOpacity
        );
        fsCtx.save();
        fsCtx.globalCompositeOperation = 'destination-in';
        fsCtx.drawImage(skyMask, 0, 0);
        fsCtx.restore();
        hwCtx.drawImage(farSnowCanvas, 0, 0);

        // Depth Plane 2: Mid snow
        drawSnowPlane(
          hwCtx,
          particles,
          'mid',
          cx,
          domeCy,
          domeR,
          state.time,
          state.flurry,
          surfaceY,
          snowOpacity
        );
      }

      // Granular textured rising snowdrift inside curved glass bowl
      drawTexturedRisingSnowdrift(hwCtx, cx, domeCy, domeR, state.snowLevel, state.time);

      if (snowOpacity > 0.01) {
        // Depth Plane 3: Foreground soft-focus bokeh snow
        drawSnowPlane(
          hwCtx,
          particles,
          'near',
          cx,
          domeCy,
          domeR,
          state.time,
          state.flurry,
          surfaceY,
          snowOpacity
        );
      }

      // Glass dome highlights & rim occlusion above all interior snow
      drawGlassOverlay(hwCtx, cx, domeCy, domeR);

      // Unified GPU Figma Bayer 16x16 + lateral RGB chromatic aberration pass
      const ditheredHero = risographPass.render(heroWorkCanvas);
      ctx.drawImage(
        ditheredHero,
        Math.round(384 - rawHero.visibleW * 0.5 - FILTER_PAD),
        Math.round(globeCy - rawHero.visibleH * 0.5 - FILTER_PAD)
      );
    }
  }

  ctx.restore();

  // --- Layer 2: Perforated White Ticket Stub (upperH .. logicalH) ---
  ctx.fillStyle = '#dadbe0';
  ctx.fillRect(0, upperH - 1, TICKET_W, 10);

  if (isReady(stubSvg)) {
    drawRotatedCentered(ctx, stubSvg, 384, upperH + 94.1, 188.211, 768, -90);
    if (logicalH > upperH + 180) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, upperH + 178, TICKET_W, logicalH - (upperH + 178));
    }
  } else {
    drawFallbackStub(ctx, upperH, logicalH);
  }

  ctx.save();
  ctx.translate(46, upperH + 86);
  ctx.rotate((-6.88 * Math.PI) / 180);
  ctx.fillStyle = '#183580';
  ctx.font = '400 52px "Freehand", cursive';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('Merry', 0, 0);
  ctx.fillText('  Christmas', 2, 38);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = 'rgba(24, 53, 128, 0.73)';
  ctx.font = '400 26px "Source Sans 3", "Noto Sans SC", sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const lineY = [upperH + 58, upperH + 95, upperH + 132];
  state.blessingLines.forEach((line, i) => {
    ctx.fillText(line.trim(), 720, lineY[i] ?? upperH + 58 + i * 37);
  });
  ctx.restore();

  ctx.restore();
}
