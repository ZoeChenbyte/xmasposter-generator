import { getAssetUrl } from '../data/globeCatalog';
import { TICKET_H, TICKET_W } from './ticketRenderer';

export interface FrostRitualOptions {
  container: HTMLElement;
  onReveal: () => void;
}

interface DustParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
}

/**
 * Full-screen tactile snow-wiping opening ritual:
 * - Real snow-surface texture (`public/textures/snow-surface.jpg`) + Rhode-style embossed relief
 * - Dynamically resizes to any full-screen mobile height while keeping proportions crisp
 * - Irregular powdery cluster brush (`destination-out`) with CSS drop-shadow raised snowbank edge
 * - Velocity-driven flying snow-dust particle canvas & guided swipe gesture icon
 */
export class FrostRitualOverlay {
  private root: HTMLDivElement;
  private snowCanvas: HTMLCanvasElement;
  private snowCtx: CanvasRenderingContext2D;
  private particleCanvas: HTMLCanvasElement;
  private particleCtx: CanvasRenderingContext2D;
  private guideEl: HTMLDivElement;
  private onReveal: () => void;

  private logicalW = TICKET_W;
  private logicalH = TICKET_H;

  private snowTexture: HTMLImageElement;
  private wordmarkSvg: HTMLImageElement;
  private isDrawing = false;
  private revealed = false;
  private guideDismissed = false;
  private lastX = 0;
  private lastY = 0;
  private totalMoveDist = 0;
  private checkCounter = 0;

  private readonly gridCols = 24;
  private readonly gridRows = 36;
  private erasedCells: Uint8Array;
  private erasedCount = 0;

  private particles: DustParticle[] = [];
  private rafId = 0;

  constructor(options: FrostRitualOptions) {
    this.onReveal = options.onReveal;
    this.erasedCells = new Uint8Array(this.gridCols * this.gridRows);

    this.root = document.createElement('div');
    this.root.className = 'frost-overlay';
    this.root.setAttribute('role', 'button');
    this.root.setAttribute('tabindex', '0');
    this.root.setAttribute('aria-label', '滑擦雪面或按回车揭开你的圣诞水晶球');

    this.snowCanvas = document.createElement('canvas');
    this.snowCanvas.className = 'snow-base-canvas';
    this.snowCanvas.width = this.logicalW;
    this.snowCanvas.height = this.logicalH;
    this.root.appendChild(this.snowCanvas);

    this.particleCanvas = document.createElement('canvas');
    this.particleCanvas.className = 'snow-particles-canvas';
    this.particleCanvas.width = this.logicalW;
    this.particleCanvas.height = this.logicalH;
    this.root.appendChild(this.particleCanvas);

    this.guideEl = document.createElement('div');
    this.guideEl.className = 'snow-guide';
    this.guideEl.setAttribute('aria-hidden', 'true');
    this.guideEl.innerHTML = [
      '<div class="snow-guide-track">',
      '  <div class="snow-guide-trail"></div>',
      '  <div class="snow-guide-hand">',
      '    <svg viewBox="0 0 36 36" aria-hidden="true">',
      '      <circle cx="18" cy="11" r="6" fill="rgba(24,53,128,0.16)" stroke="#183580" stroke-width="1.8"/>',
      '      <path d="M18 11v13m0 0-4.2-3.8M18 24l4.2-3.8" fill="none" stroke="#183580" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      '    </svg>',
      '  </div>',
      '</div>',
      '<div class="snow-guide-pill">滑擦雪面 · 揭开你的圣诞水晶球</div>',
    ].join('');
    this.root.appendChild(this.guideEl);

    options.container.appendChild(this.root);

    const sCtx = this.snowCanvas.getContext('2d');
    const pCtx = this.particleCanvas.getContext('2d');
    if (!sCtx || !pCtx) throw new Error('Snow overlay canvas context unavailable');
    this.snowCtx = sCtx;
    this.particleCtx = pCtx;

    this.snowTexture = new Image();
    this.snowTexture.onload = () => {
      if (!this.revealed && this.erasedCount === 0) {
        this.paintSnowSurface();
      }
    };
    this.snowTexture.src = getAssetUrl('textures/snow-surface.jpg');

    this.wordmarkSvg = new Image();
    this.wordmarkSvg.onload = () => {
      if (!this.revealed && this.erasedCount === 0) {
        this.paintSnowSurface();
      }
    };
    this.wordmarkSvg.src = getAssetUrl('figma/snow-merry-xmass.svg');

    this.bindEvents();
    this.reset();
    this.startParticleLoop();
  }

  public resize(w: number, h: number): void {
    if (w === this.logicalW && h === this.logicalH) return;
    // Skip repainting mid-wipe so active brush strokes aren't cleared on viewport resize
    if (!this.revealed && this.erasedCount > 0) return;

    this.logicalW = w;
    this.logicalH = h;
    this.snowCanvas.width = w;
    this.snowCanvas.height = h;
    this.particleCanvas.width = w;
    this.particleCanvas.height = h;

    if (!this.revealed) {
      this.paintSnowSurface();
    }
  }

  private bindEvents(): void {
    this.root.addEventListener('pointerdown', (e) => {
      if (this.revealed) return;
      this.dismissGuide();
      this.isDrawing = true;
      this.totalMoveDist = 0;
      this.root.setPointerCapture(e.pointerId);
      const pt = this.toCanvasCoords(e.clientX, e.clientY);
      this.lastX = pt.x;
      this.lastY = pt.y;
      this.wipeClusterAt(pt.x, pt.y, 0, 0);
    });

    this.root.addEventListener('pointermove', (e) => {
      if (!this.isDrawing || this.revealed) return;
      const pt = this.toCanvasCoords(e.clientX, e.clientY);
      const dx = pt.x - this.lastX;
      const dy = pt.y - this.lastY;
      const dist = Math.hypot(dx, dy);
      this.totalMoveDist += dist;

      const steps = Math.max(1, Math.ceil(dist / 16));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        this.wipeClusterAt(this.lastX + dx * t, this.lastY + dy * t, dx / steps, dy / steps);
      }
      this.lastX = pt.x;
      this.lastY = pt.y;
    });

    const endPointer = () => {
      if (!this.isDrawing || this.revealed) return;
      this.isDrawing = false;
      if (this.totalMoveDist < 10) {
        this.triggerReveal();
      }
    };

    this.root.addEventListener('pointerup', endPointer);
    this.root.addEventListener('pointercancel', endPointer);
    this.root.addEventListener('keydown', (e) => {
      if (this.revealed) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.dismissGuide();
        this.triggerReveal();
      }
    });
  }

  private dismissGuide(): void {
    if (this.guideDismissed) return;
    this.guideDismissed = true;
    this.guideEl.classList.add('is-hidden');
  }

  private toCanvasCoords(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.snowCanvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * this.logicalW;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * this.logicalH;
    return { x, y };
  }

  private wipeClusterAt(x: number, y: number, vx: number, vy: number): void {
    const ctx = this.snowCtx;
    const baseR = 68;

    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';

    const dabs = [
      { ox: 0, oy: 0, r: baseR },
      { ox: (Math.random() - 0.5) * 34, oy: (Math.random() - 0.5) * 34, r: baseR * 0.72 },
      { ox: (Math.random() - 0.5) * 48, oy: (Math.random() - 0.5) * 48, r: baseR * 0.54 },
      { ox: (Math.random() - 0.5) * 56, oy: (Math.random() - 0.5) * 56, r: baseR * 0.38 },
    ];

    for (const d of dabs) {
      const grad = ctx.createRadialGradient(x + d.ox, y + d.oy, d.r * 0.18, x + d.ox, y + d.oy, d.r);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(0.55, 'rgba(0,0,0,0.88)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x + d.ox, y + d.oy, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const speed = Math.hypot(vx, vy);
    const spawnCount = speed > 2 ? 4 : 2;
    for (let i = 0; i < spawnCount && this.particles.length < 180; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 52,
        y: y + (Math.random() - 0.5) * 52,
        vx: vx * 0.32 + (Math.random() - 0.5) * 3.8,
        vy: vy * 0.32 - 1.2 - Math.random() * 2.5,
        r: 2 + Math.random() * 4.5,
        life: 0,
        maxLife: 24 + Math.random() * 24,
      });
    }

    const minC = Math.max(0, Math.floor(((x - baseR * 0.75) / this.logicalW) * this.gridCols));
    const maxC = Math.min(this.gridCols - 1, Math.floor(((x + baseR * 0.75) / this.logicalW) * this.gridCols));
    const minR = Math.max(0, Math.floor(((y - baseR * 0.75) / this.logicalH) * this.gridRows));
    const maxR = Math.min(this.gridRows - 1, Math.floor(((y + baseR * 0.75) / this.logicalH) * this.gridRows));

    for (let r = minR; r <= maxR; r++) {
      for (let c = minC; c <= maxC; c++) {
        const idx = r * this.gridCols + c;
        if (this.erasedCells[idx] === 0) {
          this.erasedCells[idx] = 1;
          this.erasedCount++;
        }
      }
    }

    this.checkCounter++;
    if (this.checkCounter % 3 === 0) {
      if (this.erasedCount / this.erasedCells.length >= 0.36) {
        this.triggerReveal();
      }
    }
  }

  /** Tint the portrait Figma MERRY XMASS SVG rotated horizontally into the snow-white emboss tone */
  private createTintedWordmark(
    w: number,
    h: number,
    fillStyle: string
  ): HTMLCanvasElement | null {
    if (!this.wordmarkSvg.complete || this.wordmarkSvg.naturalWidth === 0) return null;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const oCtx = off.getContext('2d');
    if (!oCtx) return null;

    oCtx.save();
    oCtx.translate(w * 0.5, h * 0.5);
    // Rotate -90 deg if Figma SVG is naturally portrait (width < height)
    if (this.wordmarkSvg.naturalWidth < this.wordmarkSvg.naturalHeight) {
      oCtx.rotate(-Math.PI / 2);
      oCtx.drawImage(this.wordmarkSvg, -h * 0.5, -w * 0.5, h, w);
    } else {
      oCtx.drawImage(this.wordmarkSvg, -w * 0.5, -h * 0.5, w, h);
    }
    oCtx.restore();

    oCtx.globalCompositeOperation = 'source-in';
    oCtx.fillStyle = fillStyle;
    oCtx.fillRect(0, 0, w, h);
    return off;
  }

  private paintSnowSurface(): void {
    const ctx = this.snowCtx;
    const w = this.logicalW;
    const h = this.logicalH;

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);

    if (this.snowTexture.complete && this.snowTexture.naturalWidth > 0) {
      const iw = this.snowTexture.naturalWidth;
      const ih = this.snowTexture.naturalHeight;
      const scale = Math.max(w / iw, h / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(this.snowTexture, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
      ctx.fillStyle = 'rgba(226, 236, 246, 0.28)';
      ctx.fillRect(0, 0, w, h);
    } else {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#eef4fa');
      grad.addColorStop(0.5, '#e3ebf4');
      grad.addColorStop(1, '#dce6f2');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // Center Rhode-style embossed snow relief vertically across any full-screen height
    const globeCy = Math.round(h * 0.36);
    const wmW = 460;
    const wmH = 160;
    const wmX = Math.round(w * 0.5 - wmW * 0.5);
    const wmY = Math.round(globeCy + 345 - wmH * 0.5);

    const shadowWordmark = this.createTintedWordmark(wmW, wmH, 'rgba(232, 240, 249, 0.72)');
    const highlightWordmark = this.createTintedWordmark(wmW, wmH, 'rgba(242, 247, 252, 0.58)');

    const drawGlobeSilhouette = () => {
      ctx.beginPath();
      ctx.arc(w * 0.5, globeCy, 164, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(w * 0.5 - 112, globeCy + 155);
      ctx.lineTo(w * 0.5 + 112, globeCy + 155);
      ctx.lineTo(w * 0.5 + 142, globeCy + 231);
      ctx.lineTo(w * 0.5 - 142, globeCy + 231);
      ctx.closePath();
      ctx.fill();
    };

    ctx.save();
    ctx.shadowColor = 'rgba(136, 162, 194, 0.58)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetX = 9;
    ctx.shadowOffsetY = 11;
    ctx.fillStyle = 'rgba(232, 240, 249, 0.72)';
    drawGlobeSilhouette();
    if (shadowWordmark) {
      ctx.drawImage(shadowWordmark, wmX, wmY);
    } else {
      ctx.font = '700 62px "Source Sans 3", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('MERRY XMASS', w * 0.5, globeCy + 345);
    }
    ctx.restore();

    ctx.save();
    ctx.shadowColor = 'rgba(255, 255, 255, 0.92)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetX = -7;
    ctx.shadowOffsetY = -8;
    ctx.fillStyle = 'rgba(242, 247, 252, 0.58)';
    drawGlobeSilhouette();
    if (highlightWordmark) {
      ctx.drawImage(highlightWordmark, wmX, wmY);
    } else {
      ctx.font = '700 62px "Source Sans 3", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('MERRY XMASS', w * 0.5, globeCy + 345);
    }
    ctx.restore();

    for (let i = 0; i < 750; i++) {
      const gx = Math.random() * w;
      const gy = Math.random() * h;
      const alpha = 0.08 + Math.random() * 0.16;
      ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(148,172,200,${alpha * 0.7})`;
      ctx.fillRect(gx, gy, 2, 2);
    }

    ctx.restore();
  }

  private startParticleLoop(): void {
    const step = () => {
      const ctx = this.particleCtx;
      ctx.clearRect(0, 0, this.logicalW, this.logicalH);

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life++;
        if (p.life >= p.maxLife) {
          this.particles.splice(i, 1);
          continue;
        }
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.96;
        p.vy += 0.14;

        const alpha = (1 - p.life / p.maxLife) * 0.92;
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  public triggerReveal(): void {
    if (this.revealed) return;
    this.revealed = true;
    this.isDrawing = false;
    this.dismissGuide();

    for (let i = 0; i < 42; i++) {
      this.particles.push({
        x: 100 + Math.random() * (this.logicalW - 200),
        y: 160 + Math.random() * (this.logicalH - 320),
        vx: (Math.random() - 0.5) * 6,
        vy: -2 - Math.random() * 4,
        r: 2 + Math.random() * 4.5,
        life: 0,
        maxLife: 28 + Math.random() * 20,
      });
    }

    this.root.classList.add('is-revealed');
    this.onReveal();
  }

  public reset(): void {
    this.revealed = false;
    this.isDrawing = false;
    this.guideDismissed = false;
    this.erasedCells.fill(0);
    this.erasedCount = 0;
    this.checkCounter = 0;
    this.root.classList.remove('is-revealed');
    this.guideEl.classList.remove('is-hidden');
    this.paintSnowSurface();
  }

  public isRevealed(): boolean {
    return this.revealed;
  }

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
  }
}
