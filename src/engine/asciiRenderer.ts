import type { FlakeParticle, Point3D, StarParticle } from './types';

// Classic ASCII density ramp from sparse dim to dense bright
const RAMP = ' .,:;-=+*#%@';
const RAMP_LEN = RAMP.length;

export interface RendererState {
  yaw: number;
  pitch: number;
  burst: number;
  time: number;
  buildProgress: number; // 0..1 for right companion snow convergence animation
  caption: string;
}

export class AsciiSnowGlobeRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private glowCanvas: HTMLCanvasElement;
  private glowCtx: CanvasRenderingContext2D;

  // Fixed crisp 9:16 internal canvas resolution for consistent display + export
  public readonly width = 720;
  public readonly height = 1280;

  // ASCII character grid covering the 3D scene viewport
  private readonly cols = 92;
  private readonly rows = 124;
  private readonly cellW: number;
  private readonly cellH: number;
  private readonly offsetX: number;
  private readonly offsetY: number;

  // Pre-allocated Z-buffer & cell attribute buffers (zero GC per frame)
  private readonly cellCount: number;
  private readonly zBuf: Float32Array;
  private readonly rBuf: Uint8ClampedArray;
  private readonly gBuf: Uint8ClampedArray;
  private readonly bBuf: Uint8ClampedArray;
  private readonly lumBuf: Float32Array;
  private readonly charBuf: Int16Array; // char code, 0 = empty

  private staticSolid: Point3D[] = [];
  private leftSnowman: Point3D[] = [];
  private rightCompanion: Point3D[] = [];
  private glassShell: Point3D[] = [];
  private flakes: FlakeParticle[] = [];
  private stars: StarParticle[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Unable to initialize 2D canvas context');
    this.ctx = ctx;

    // Downscaled glow canvas for fast phosphor bloom
    this.glowCanvas = document.createElement('canvas');
    this.glowCanvas.width = 180;
    this.glowCanvas.height = 320;
    const gCtx = this.glowCanvas.getContext('2d');
    if (!gCtx) throw new Error('Unable to initialize glow canvas');
    this.glowCtx = gCtx;

    // Layout ASCII grid in the upper/center 9:16 hero zone
    this.cellW = 7.4;
    this.cellH = 8.8;
    const gridW = this.cols * this.cellW;
    const gridH = this.rows * this.cellH;
    this.offsetX = (this.width - gridW) * 0.5;
    this.offsetY = (this.height - gridH) * 0.36;

    this.cellCount = this.cols * this.rows;
    this.zBuf = new Float32Array(this.cellCount);
    this.rBuf = new Uint8ClampedArray(this.cellCount);
    this.gBuf = new Uint8ClampedArray(this.cellCount);
    this.bBuf = new Uint8ClampedArray(this.cellCount);
    this.lumBuf = new Float32Array(this.cellCount);
    this.charBuf = new Int16Array(this.cellCount);
  }

  public setSceneData(data: {
    staticSolid: Point3D[];
    leftSnowman: Point3D[];
    rightCompanion: Point3D[];
    glassShell: Point3D[];
    flakes: FlakeParticle[];
    stars: StarParticle[];
  }): void {
    this.staticSolid = data.staticSolid;
    this.leftSnowman = data.leftSnowman;
    this.rightCompanion = data.rightCompanion;
    this.glassShell = data.glassShell;
    this.flakes = data.flakes;
    this.stars = data.stars;
  }

  public setRightCompanion(points: Point3D[]): void {
    this.rightCompanion = points;
  }

  private clearBuffers(): void {
    this.zBuf.fill(-1e9);
    this.charBuf.fill(0);
    this.lumBuf.fill(0);
  }

  /** Project a 3D world point to grid cell and write to Z-buffer */
  private plotSolid(
    x: number,
    y: number,
    z: number,
    r: number,
    g: number,
    b: number,
    lum: number,
    cosY: number,
    sinY: number,
    cosP: number,
    sinP: number,
    charOverride?: string,
    isDarkDetail?: boolean
  ): void {
    // Rotate around Y (yaw)
    const x1 = x * cosY + z * sinY;
    const z1 = -x * sinY + z * cosY;
    // Rotate around X (pitch)
    const y2 = y * cosP - z1 * sinP;
    const z2 = y * sinP + z1 * cosP;

    const camDist = 3.55;
    const depth = camDist - z2;
    if (depth <= 0.4) return;
    const fov = 1.98;
    const inv = fov / depth;

    const sx = x1 * inv;
    const sy = -y2 * inv;

    const col = Math.floor((sx * 0.5 + 0.5) * this.cols);
    const row = Math.floor((sy * 0.5 + 0.52) * this.rows);
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;

    const idx = row * this.cols + col;
    // Slight front bias for dark details (eyes/buttons) so they stay crisp
    const zBias = isDarkDetail ? z2 + 0.035 : z2;
    if (zBias <= this.zBuf[idx]) return;

    this.zBuf[idx] = zBias;
    this.rBuf[idx] = r;
    this.gBuf[idx] = g;
    this.bBuf[idx] = b;
    this.lumBuf[idx] = lum;

    if (charOverride) {
      this.charBuf[idx] = charOverride.charCodeAt(0);
    } else {
      const rampIdx = Math.min(RAMP_LEN - 1, Math.max(1, Math.floor(lum * (RAMP_LEN - 1))));
      this.charBuf[idx] = RAMP.charCodeAt(rampIdx);
    }
  }

  /** Additive / translucent overlay for glass rim & snowflakes */
  private plotOverlay(
    x: number,
    y: number,
    z: number,
    r: number,
    g: number,
    b: number,
    lum: number,
    cosY: number,
    sinY: number,
    cosP: number,
    sinP: number,
    charStr: string,
    respectZ: boolean
  ): void {
    const x1 = x * cosY + z * sinY;
    const z1 = -x * sinY + z * cosY;
    const y2 = y * cosP - z1 * sinP;
    const z2 = y * sinP + z1 * cosP;

    const camDist = 3.55;
    const depth = camDist - z2;
    if (depth <= 0.4) return;
    const inv = 1.98 / depth;

    const col = Math.floor((x1 * inv * 0.5 + 0.5) * this.cols);
    const row = Math.floor((-y2 * inv * 0.5 + 0.52) * this.rows);
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;

    const idx = row * this.cols + col;
    if (respectZ && z2 < this.zBuf[idx] - 0.02) return;

    // If cell already has a brighter solid pixel, blend gently or skip
    if (this.charBuf[idx] !== 0 && !respectZ) {
      if (lum <= this.lumBuf[idx] * 0.85) return;
    }

    this.rBuf[idx] = Math.min(255, Math.round(r * lum + this.rBuf[idx] * 0.25));
    this.gBuf[idx] = Math.min(255, Math.round(g * lum + this.gBuf[idx] * 0.25));
    this.bBuf[idx] = Math.min(255, Math.round(b * lum + this.bBuf[idx] * 0.25));
    this.lumBuf[idx] = Math.max(this.lumBuf[idx], lum);
    this.charBuf[idx] = charStr.charCodeAt(0);
    if (respectZ) {
      this.zBuf[idx] = z2;
    }
  }

  public render(state: RendererState): void {
    const { yaw, pitch, burst, time, buildProgress, caption } = state;
    this.clearBuffers();

    // Gentle organic rocking like a real snow globe + user drag yaw/pitch
    const rockAngle = Math.sin(time * 0.85) * 0.045 + Math.sin(time * 9.5) * burst * 0.08;
    const totalYaw = yaw + Math.sin(time * 0.42) * 0.09;
    const totalPitch = pitch + rockAngle * 0.35;

    const cosY = Math.cos(totalYaw);
    const sinY = Math.sin(totalYaw);
    const cosP = Math.cos(totalPitch);
    const sinP = Math.sin(totalPitch);

    // 1. Static environment (blue-gold pedestal + snowy floor mound)
    for (let i = 0; i < this.staticSolid.length; i++) {
      const p = this.staticSolid[i];
      this.plotSolid(p.x, p.y, p.z, p.r, p.g, p.b, p.lum, cosY, sinY, cosP, sinP, p.char, p.isDarkDetail);
    }

    // 2. Left classic snowman
    for (let i = 0; i < this.leftSnowman.length; i++) {
      const p = this.leftSnowman[i];
      this.plotSolid(p.x, p.y, p.z, p.r, p.g, p.b, p.lum, cosY, sinY, cosP, sinP, p.char, p.isDarkDetail);
    }

    // 3. Right companion snowman (with snow-swirl convergence build animation!)
    for (let i = 0; i < this.rightCompanion.length; i++) {
      const p = this.rightCompanion[i];
      if (buildProgress >= 0.999 || p.buildDelay === undefined) {
        this.plotSolid(p.x, p.y, p.z, p.r, p.g, p.b, p.lum, cosY, sinY, cosP, sinP, p.char, p.isDarkDetail);
      } else {
        const localT = (buildProgress - p.buildDelay) / Math.max(0.18, 1 - p.buildDelay);
        if (localT <= 0) continue;
        // Smooth ease-out cubic with gentle spiral inward
        const clamped = localT > 1 ? 1 : localT;
        const ease = 1 - Math.pow(1 - clamped, 3);
        const swirl = (1 - ease) * 3.8;
        const sx = p.startX ?? p.x;
        const sy = p.startY ?? p.y + 0.7;
        const sz = p.startZ ?? p.z;

        const mx = sx + (p.x - sx) * ease + Math.cos(swirl + i) * 0.08 * (1 - ease);
        const my = sy + (p.y - sy) * ease;
        const mz = sz + (p.z - sz) * ease + Math.sin(swirl + i) * 0.08 * (1 - ease);

        const sparkleChar = clamped < 0.75 ? (i % 2 === 0 ? '*' : '+') : p.char;
        const lumBoost = clamped < 0.8 ? Math.min(1, p.lum + 0.25) : p.lum;
        this.plotSolid(mx, my, mz, p.r, p.g, p.b, lumBoost, cosY, sinY, cosP, sinP, sparkleChar, p.isDarkDetail);
      }
    }

    // 4. Interior swirling snowflakes (with blizzard burst!)
    const globeCenterY = 0.12;
    const globeR = 0.91;
    const burstSpin = 1 + burst * 5.2;
    for (let i = 0; i < this.flakes.length; i++) {
      const f = this.flakes[i];
      const ang = f.angle + time * f.orbitSpeed * burstSpin + burst * 1.4 * Math.sin(f.phase + time * 4);
      // Falling loop inside globe
      let fy = f.y - time * f.speedY * (1 - burst * 0.45);
      // Wrap into [-0.55, 0.96]
      const span = 1.51;
      fy = ((((fy + 0.55) % span) + span) % span) - 0.55;
      if (burst > 0.05) {
        fy += Math.sin(time * 5 + f.phase) * 0.14 * burst;
      }

      const dy = fy - globeCenterY;
      const maxR = Math.sqrt(Math.max(0.01, globeR * globeR - dy * dy)) * 0.96;
      const rad = Math.min(f.radius, maxR);
      const fx = Math.cos(ang) * rad;
      const fz = Math.sin(ang) * rad;

      const twinkle = 0.7 + 0.3 * Math.sin(time * 4.5 + f.phase);
      const isSpark = burst > 0.15 && Math.sin(f.phase * 7 + time * 8) > 0.85;
      const r = isSpark ? 255 : 210;
      const g = isSpark ? 242 : 235;
      const b = isSpark ? 185 : 255;
      const lum = Math.min(1, f.brightness * twinkle * (isSpark ? 1.25 : 0.92));

      this.plotOverlay(fx, fy, fz, r, g, b, lum, cosY, sinY, cosP, sinP, isSpark ? '*' : f.char, true);
    }

    // 5. Glass globe shell with Fresnel edge rim glow (front + edge shimmer)
    for (let i = 0; i < this.glassShell.length; i++) {
      const p = this.glassShell[i];
      // Compute rotated normal to find silhouette rim
      const nx = p.x / 0.98;
      const ny = (p.y - globeCenterY) / 0.98;
      const nz = p.z / 0.98;
      const z1 = -nx * sinY + nz * cosY;
      const nzView = ny * sinP + z1 * cosP;

      const rim = Math.pow(1 - Math.abs(nzView), 2.35);
      // Subtle specular highlight at top-left of glass sphere
      const spec = Math.max(0, -nx * 0.55 + ny * 0.65 + nzView * 0.52);
      const specGlow = Math.pow(spec, 8) * 0.85;

      // Only draw bright rim & subtle specular so interior snowmen stay crystal clear
      const alpha = rim * 0.92 + specGlow;
      if (alpha < 0.22) continue;

      const glassChar = alpha > 0.72 ? '#' : alpha > 0.52 ? '+' : alpha > 0.35 ? ':' : '.';
      this.plotOverlay(
        p.x,
        p.y,
        p.z,
        190,
        228,
        255,
        Math.min(1, alpha),
        cosY,
        sinY,
        cosP,
        sinP,
        glassChar,
        false
      );
    }

    // 6. Paint frame onto main 2D Canvas
    const ctx = this.ctx;

    // Deep starry night sky background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, this.height);
    bgGrad.addColorStop(0, '#03050b');
    bgGrad.addColorStop(0.58, '#050914');
    bgGrad.addColorStop(1, '#02040a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle soft radial halo behind the snow globe
    const halo = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.41,
      40,
      this.width * 0.5,
      this.height * 0.41,
      360
    );
    halo.addColorStop(0, 'rgba(72, 130, 235, 0.13)');
    halo.addColorStop(0.6, 'rgba(32, 66, 145, 0.05)');
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle horizon dot-floor beneath pedestal (like the reference!)
    ctx.font = '600 9px "JetBrains Mono", Menlo, Monaco, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const floorStartY = this.offsetY + this.rows * this.cellH * 0.74;
    for (let row = 0; row < 14; row++) {
      const fy = floorStartY + row * 12;
      const alpha = Math.max(0.03, 0.14 - row * 0.008);
      ctx.fillStyle = `rgba(95, 145, 235, ${alpha.toFixed(3)})`;
      for (let col = 0; col < 58; col++) {
        const fx = 24 + col * 12;
        ctx.fillText('.', fx, fy);
      }
    }

    // Exterior twinkling stars
    ctx.font = '500 11px "JetBrains Mono", Menlo, Monaco, monospace';
    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      const sx = (s.x * 0.5 + 0.5) * this.width;
      const sy = (s.y * 0.5 + 0.5) * (this.height * 0.78);
      // Skip stars directly behind the globe center
      const dx = sx - this.width * 0.5;
      const dy = sy - this.height * 0.39;
      if (dx * dx + dy * dy < 240 * 240) continue;

      const tw = 0.25 + 0.65 * (0.5 + 0.5 * Math.sin(time * s.speed + s.phase));
      ctx.fillStyle = `rgba(188, 218, 255, ${tw.toFixed(2)})`;
      ctx.fillText(s.char, sx, sy);
    }

    // Main ASCII character grid pass
    ctx.font = '700 9.5px "JetBrains Mono", Menlo, Monaco, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let row = 0; row < this.rows; row++) {
      const py = this.offsetY + (row + 0.5) * this.cellH;
      const rowOffset = row * this.cols;
      for (let col = 0; col < this.cols; col++) {
        const idx = rowOffset + col;
        const code = this.charBuf[idx];
        if (code === 0) continue;

        const lum = this.lumBuf[idx];
        const r = Math.min(255, Math.round(this.rBuf[idx] * (0.42 + lum * 0.68)));
        const g = Math.min(255, Math.round(this.gBuf[idx] * (0.42 + lum * 0.68)));
        const b = Math.min(255, Math.round(this.bBuf[idx] * (0.42 + lum * 0.68)));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillText(String.fromCharCode(code), this.offsetX + (col + 0.5) * this.cellW, py);
      }
    }

    // Phosphor bloom / glow pass (super fast downscaled composite!)
    this.glowCtx.clearRect(0, 0, this.glowCanvas.width, this.glowCanvas.height);
    this.glowCtx.filter = 'blur(3.5px)';
    this.glowCtx.drawImage(this.canvas, 0, 0, this.glowCanvas.width, this.glowCanvas.height);
    this.glowCtx.filter = 'none';

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.34;
    ctx.drawImage(this.glowCanvas, 0, 0, this.width, this.height);
    ctx.restore();

    // Poetic caption below the globe (baked into live view + poster + video!)
    const trimmed = caption.trim();
    if (trimmed) {
      ctx.save();
      ctx.font = '500 22px "JetBrains Mono", "PingFang SC", "Noto Sans SC", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(120, 185, 255, 0.55)';
      ctx.shadowBlur = 14;
      ctx.fillStyle = 'rgba(220, 238, 255, 0.9)';
      ctx.fillText(trimmed, this.width * 0.5, this.height * 0.855);
      ctx.restore();
    }
  }
}
