import type { FlakeParticle, Point3D, PresetId, StarParticle } from './types';

// Deterministic PRNG for consistent, pleasing point distributions
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Directional 3D lighting helper for snowy surfaces */
function snowLight(nx: number, ny: number, nz: number): number {
  // Key light from top-left-front + gentle cool ambient fill
  const lx = -0.45;
  const ly = 0.65;
  const lz = 0.62;
  const dot = nx * lx + ny * ly + nz * lz;
  const rim = Math.pow(1 - Math.abs(nz), 2) * 0.22;
  return clamp(0.28 + Math.max(0, dot) * 0.72 + rim, 0.16, 1.0);
}

/** Generate points on an ellipsoid surface */
export function addEllipsoid(
  out: Point3D[],
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  count: number,
  color: [number, number, number],
  options?: {
    seed?: number;
    yMinFrac?: number;
    yMaxFrac?: number;
    isDarkDetail?: boolean;
    lumBoost?: number;
    char?: string;
  }
): void {
  const rand = mulberry32(options?.seed ?? 1337);
  const yMin = options?.yMinFrac ?? -1;
  const yMax = options?.yMaxFrac ?? 1;
  const golden = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const ny = yMin + (yMax - yMin) * t;
    const rPlane = Math.sqrt(Math.max(0, 1 - ny * ny));
    const theta = golden * i + (rand() - 0.5) * 0.08;
    const nx = Math.cos(theta) * rPlane;
    const nz = Math.sin(theta) * rPlane;

    const shade = options?.isDarkDetail
      ? 0.85
      : clamp(snowLight(nx, ny, nz) * (options?.lumBoost ?? 1.0), 0.14, 1.0);

    out.push({
      x: cx + nx * rx,
      y: cy + ny * ry,
      z: cz + nz * rz,
      r: color[0],
      g: color[1],
      b: color[2],
      lum: shade,
      kind: 'solid',
      isDarkDetail: options?.isDarkDetail,
      char: options?.char,
    });
  }
}

/** Generate a 3D cylinder / tapered cone frustum */
function addFrustum(
  out: Point3D[],
  cx: number,
  yBottom: number,
  yTop: number,
  cz: number,
  rBottom: number,
  rTop: number,
  rings: number,
  segsPerRing: number,
  colorFn: (u: number, v: number, nx: number, nz: number) => [number, number, number, number]
): void {
  for (let ri = 0; ri < rings; ri++) {
    const v = rings === 1 ? 0.5 : ri / (rings - 1);
    const y = yBottom + (yTop - yBottom) * v;
    const rad = rBottom + (rTop - rBottom) * v;
    for (let si = 0; si < segsPerRing; si++) {
      const u = si / segsPerRing;
      const angle = u * Math.PI * 2;
      const nx = Math.cos(angle);
      const nz = Math.sin(angle);
      const [r, g, b, lum] = colorFn(u, v, nx, nz);
      out.push({
        x: cx + nx * rad,
        y,
        z: cz + nz * rad,
        r,
        g,
        b,
        lum,
        kind: 'solid',
      });
    }
  }
}

/** Generate a 3D line segment (for twig arms, whiskers, etc.) */
export function addSegment(
  out: Point3D[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  steps: number,
  color: [number, number, number],
  lum = 0.82,
  char?: string
): void {
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    out.push({
      x: x0 + (x1 - x0) * t,
      y: y0 + (y1 - y0) * t,
      z: z0 + (z1 - z0) * t,
      r: color[0],
      g: color[1],
      b: color[2],
      lum,
      kind: 'solid',
      char,
    });
  }
}

/** Assign bottom-to-top swirl spawn positions for the snow convergence animation */
export function attachBuildAnimation(points: Point3D[], seed = 9001): Point3D[] {
  if (points.length === 0) return points;
  const rand = mulberry32(seed);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const spanY = Math.max(0.001, maxY - minY);

  return points.map((p) => {
    const normY = (p.y - minY) / spanY; // 0 at bottom, 1 at top
    const angle = rand() * Math.PI * 2;
    const rad = 0.25 + rand() * 0.65;
    return {
      ...p,
      buildDelay: clamp(normY * 0.62 + rand() * 0.14, 0, 0.8),
      startX: Math.cos(angle) * rad,
      startY: 0.75 + rand() * 0.45,
      startZ: Math.sin(angle) * rad,
    };
  });
}

/** Build the static globe base (blue pedestal with glowing golden bands) + snow mound + glass shell */
export function buildGlobeEnvironment(): {
  staticSolid: Point3D[];
  glassShell: Point3D[];
} {
  const staticSolid: Point3D[] = [];
  const glassShell: Point3D[] = [];

  // 1. Blue-and-gold glowing pedestal base (matching reference!)
  addFrustum(
    staticSolid,
    0,
    -1.26,
    -0.78,
    0,
    0.84,
    0.62,
    24,
    82,
    (_u, v, nx, nz) => {
      const shade = clamp(0.35 + Math.max(0, nx * -0.4 + nz * 0.72) * 0.65, 0.22, 1.0);
      // Curved golden ribbons wrapping across the front of the blue pedestal
      const wave = 0.48 + 0.14 * Math.sin(nx * 2.1 + 0.3) * (nz > -0.2 ? 1 : -0.4);
      const distGold1 = Math.abs(v - wave);
      const distGold2 = Math.abs(v - (wave - 0.16));
      if (distGold1 < 0.055 || distGold2 < 0.036) {
        return [255, 224, 118, clamp(shade * 1.15, 0.5, 1.0)];
      }
      // Subtle icy-blue rim highlight at top & bottom of base
      if (v > 0.9 || v < 0.08) {
        return [150, 200, 255, clamp(shade * 0.95, 0.35, 1.0)];
      }
      return [96, 152, 255, shade * 0.88];
    }
  );

  // Subtle top disk of base under the snow mound
  const rand = mulberry32(42);
  for (let i = 0; i < 380; i++) {
    const r = Math.sqrt(rand()) * 0.64;
    const a = rand() * Math.PI * 2;
    staticSolid.push({
      x: Math.cos(a) * r,
      y: -0.78 + (rand() - 0.5) * 0.02,
      z: Math.sin(a) * r,
      r: 120,
      g: 175,
      b: 255,
      lum: 0.45 + 0.25 * (1 - r / 0.64),
      kind: 'solid',
    });
  }

  // 2. Interior snowy floor mound inside the glass globe
  // Fits neatly inside sphere centered at (0, 0.12, 0) with R = 0.96
  for (let i = 0; i < 1100; i++) {
    const rad = Math.sqrt(rand()) * 0.77;
    const a = rand() * Math.PI * 2;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    // Slight soft mound hill in the center
    const hill = Math.cos((rad / 0.77) * Math.PI * 0.5) * 0.08;
    const y = -0.60 + hill - rand() * 0.035;
    const lum = clamp(0.45 + hill * 3.5 + (z * 0.2), 0.28, 0.95);
    staticSolid.push({
      x,
      y,
      z,
      r: 205,
      g: 230,
      b: 255,
      lum,
      kind: 'solid',
    });
  }

  // 3. Glass snow globe sphere shell (centered at y = 0.12, R = 0.98)
  const globeCenterY = 0.12;
  const globeR = 0.98;
  const shellCount = 1550;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < shellCount; i++) {
    const ny = 1 - (2 * (i + 0.5)) / shellCount;
    // Trim very bottom where it meets the pedestal
    if (ny < -0.82) continue;
    const rPlane = Math.sqrt(Math.max(0, 1 - ny * ny));
    const theta = golden * i;
    const nx = Math.cos(theta) * rPlane;
    const nz = Math.sin(theta) * rPlane;
    glassShell.push({
      x: nx * globeR,
      y: globeCenterY + ny * globeR,
      z: nz * globeR,
      r: 185,
      g: 222,
      b: 255,
      lum: 0.5,
      kind: 'glass',
    });
  }

  return { staticSolid, glassShell };
}

/** Build the classic left-side snowman (blue hat, red scarf, carrot nose, twig arms) */
export function buildLeftClassicSnowman(): Point3D[] {
  const pts: Point3D[] = [];
  const cx = -0.27;
  const cz = 0.02;
  const snowWhite: [number, number, number] = [232, 244, 255];

  // Bottom snowball
  addEllipsoid(pts, cx, -0.37, cz, 0.245, 0.215, 0.235, 920, snowWhite, { seed: 101 });
  // Middle snowball
  addEllipsoid(pts, cx, -0.04, cz, 0.19, 0.175, 0.185, 760, snowWhite, { seed: 102 });
  // Head snowball
  addEllipsoid(pts, cx, 0.21, cz, 0.135, 0.13, 0.135, 560, snowWhite, { seed: 103 });

  // Blue top hat brim
  addFrustum(pts, cx, 0.315, 0.34, cz, 0.19, 0.185, 3, 44, (_u, _v, nx, nz) => [
    84,
    148,
    255,
    clamp(0.45 + Math.max(0, nx * -0.4 + nz * 0.7) * 0.55, 0.35, 1.0),
  ]);
  // Blue top hat crown + lighter band
  addFrustum(pts, cx, 0.34, 0.51, cz, 0.125, 0.138, 10, 38, (_u, v, nx, nz) => {
    const shade = clamp(0.45 + Math.max(0, nx * -0.4 + nz * 0.7) * 0.55, 0.32, 1.0);
    if (v < 0.26) {
      return [145, 208, 255, shade];
    }
    return [78, 140, 255, shade];
  });

  // Red knitted scarf around neck
  addFrustum(pts, cx, 0.075, 0.145, cz, 0.158, 0.15, 6, 48, (_u, _v, nx, nz) => [
    245,
    92,
    88,
    clamp(0.5 + Math.max(0, nx * -0.3 + nz * 0.7) * 0.5, 0.38, 1.0),
  ]);
  // Trailing scarf tail on right front
  for (let i = 0; i < 65; i++) {
    const t = i / 65;
    const y = 0.09 - t * 0.17;
    const x = cx + 0.135 + Math.sin(t * 2.5) * 0.03 + ((i % 5) - 2) * 0.011;
    const z = cz + 0.135 + Math.cos(t * 2) * 0.015;
    pts.push({ x, y, z, r: 245, g: 92, b: 88, lum: 0.85, kind: 'solid' });
  }

  // Orange carrot nose pointing forward (+z)
  for (let i = 0; i < 42; i++) {
    const t = i / 42;
    const r = (1 - t) * 0.028;
    const a = i * 2.39996;
    pts.push({
      x: cx + Math.cos(a) * r,
      y: 0.205 + Math.sin(a) * r,
      z: cz + 0.12 + t * 0.11,
      r: 255,
      g: 162,
      b: 64,
      lum: 0.95 - t * 0.15,
      kind: 'solid',
    });
  }

  // Coal eyes (dark contrast dots)
  const coal: [number, number, number] = [32, 42, 62];
  addEllipsoid(pts, cx - 0.048, 0.245, cz + 0.125, 0.018, 0.018, 0.018, 22, coal, {
    seed: 104,
    isDarkDetail: true,
    char: '@',
  });
  addEllipsoid(pts, cx + 0.048, 0.245, cz + 0.125, 0.018, 0.018, 0.018, 22, coal, {
    seed: 105,
    isDarkDetail: true,
    char: '@',
  });

  // Coal belly buttons
  for (const by of [0.02, -0.055, -0.13]) {
    addEllipsoid(pts, cx, by, cz + 0.185, 0.019, 0.019, 0.018, 20, coal, {
      seed: Math.floor((by + 1) * 500),
      isDarkDetail: true,
      char: '#',
    });
  }

  // Warm wooden twig arms (left waving slightly out, right reaching gently toward companion)
  const twig: [number, number, number] = [214, 152, 92];
  addSegment(pts, cx - 0.18, 0.0, cz, cx - 0.40, 0.07, cz + 0.03, 18, twig, 0.85, '-');
  addSegment(pts, cx - 0.34, 0.05, cz + 0.02, cx - 0.40, 0.13, cz + 0.04, 7, twig, 0.8, '/');
  addSegment(pts, cx + 0.18, 0.0, cz, cx + 0.39, 0.08, cz + 0.02, 18, twig, 0.85, '-');
  addSegment(pts, cx + 0.33, 0.06, cz + 0.02, cx + 0.39, 0.14, cz + 0.03, 7, twig, 0.8, '\\');

  return pts.map((point) => ({
    ...point,
    x: -0.35 + (point.x + 0.27) * 0.8,
    y: point.y * 0.94 - 0.01,
  }));
}

/** Built-in right-side companion presets (cat / dog / friend) */
export function buildPresetCompanion(preset: Exclude<PresetId, 'custom'>): Point3D[] {
  const pts: Point3D[] = [];
  const cx = 0.30;
  const cz = 0.02;
  const snow: [number, number, number] = [224, 240, 255];
  const warmSnow: [number, number, number] = [238, 244, 255];
  const dark: [number, number, number] = [34, 46, 68];

  if (preset === 'cat') {
    // Plump sitting snow cat (matches the reference's cute companion!)
    addEllipsoid(pts, cx, -0.37, cz, 0.21, 0.20, 0.20, 760, snow, { seed: 201 });
    addEllipsoid(pts, cx, -0.09, cz, 0.16, 0.15, 0.155, 580, snow, { seed: 202 });
    addEllipsoid(pts, cx, 0.15, cz + 0.01, 0.145, 0.125, 0.135, 560, warmSnow, { seed: 203 });

    // Pointy 3D cat ears (left & right cones)
    for (const side of [-1, 1]) {
      const earX = cx + side * 0.088;
      for (let h = 0; h < 12; h++) {
        const t = h / 11;
        const y = 0.235 + t * 0.125;
        const rad = (1 - t) * 0.048 + 0.008;
        const segs = Math.max(6, Math.round((1 - t) * 18));
        for (let s = 0; s < segs; s++) {
          const a = (s / segs) * Math.PI * 2;
          const isInner = Math.sin(a) > 0.25 && t > 0.15 && t < 0.8;
          pts.push({
            x: earX + Math.cos(a) * rad + side * t * 0.015,
            y,
            z: cz + 0.01 + Math.sin(a) * rad * 0.7,
            r: isInner ? 255 : 230,
            g: isInner ? 186 : 244,
            b: isInner ? 205 : 255,
            lum: isInner ? 0.85 : 0.78 + t * 0.18,
            kind: 'solid',
          });
        }
      }
    }

    // Cat eyes, cute pink nose & whiskers
    addEllipsoid(pts, cx - 0.052, 0.165, cz + 0.132, 0.017, 0.02, 0.015, 18, dark, {
      seed: 204,
      isDarkDetail: true,
      char: '@',
    });
    addEllipsoid(pts, cx + 0.052, 0.165, cz + 0.132, 0.017, 0.02, 0.015, 18, dark, {
      seed: 205,
      isDarkDetail: true,
      char: '@',
    });
    addEllipsoid(pts, cx, 0.13, cz + 0.145, 0.016, 0.012, 0.014, 16, [255, 165, 185], {
      seed: 206,
      lumBoost: 1.1,
    });
    // Whiskers
    const whisk: [number, number, number] = [190, 224, 255];
    for (const side of [-1, 1]) {
      addSegment(pts, cx + side * 0.07, 0.135, cz + 0.13, cx + side * 0.18, 0.15, cz + 0.11, 7, whisk, 0.75, '-');
      addSegment(pts, cx + side * 0.07, 0.118, cz + 0.13, cx + side * 0.18, 0.11, cz + 0.11, 7, whisk, 0.75, '-');
    }

    // Curled snow tail around right-bottom
    for (let i = 0; i < 42; i++) {
      const t = i / 41;
      const ang = -0.3 + t * 2.2;
      const tx = cx + Math.cos(ang) * 0.24;
      const ty = -0.45 + t * 0.24;
      const tz = cz - 0.06 + Math.sin(ang) * 0.18;
      addEllipsoid(pts, tx, ty, tz, 0.032, 0.032, 0.032, 6, snow, { seed: 220 + i });
    }
  } else if (preset === 'dog') {
    // Plump sitting snow puppy with floppy ears & snout
    addEllipsoid(pts, cx, -0.37, cz, 0.215, 0.20, 0.205, 760, snow, { seed: 301 });
    addEllipsoid(pts, cx, -0.08, cz, 0.165, 0.155, 0.16, 580, snow, { seed: 302 });
    addEllipsoid(pts, cx, 0.16, cz + 0.01, 0.145, 0.135, 0.145, 580, warmSnow, { seed: 303 });
    // Cute rounded snout
    addEllipsoid(pts, cx, 0.125, cz + 0.13, 0.062, 0.048, 0.065, 160, warmSnow, { seed: 304 });
    // Button dog nose
    addEllipsoid(pts, cx, 0.14, cz + 0.19, 0.024, 0.019, 0.018, 26, dark, {
      seed: 305,
      isDarkDetail: true,
      char: '@',
    });
    // Floppy hanging ears
    for (const side of [-1, 1]) {
      addEllipsoid(pts, cx + side * 0.155, 0.115, cz + 0.02, 0.046, 0.105, 0.055, 180, [195, 222, 255], {
        seed: 310 + side,
      });
    }
    // Eyes
    addEllipsoid(pts, cx - 0.055, 0.19, cz + 0.132, 0.018, 0.019, 0.015, 18, dark, {
      seed: 312,
      isDarkDetail: true,
      char: '@',
    });
    addEllipsoid(pts, cx + 0.055, 0.19, cz + 0.132, 0.018, 0.019, 0.015, 18, dark, {
      seed: 313,
      isDarkDetail: true,
      char: '@',
    });
    // Warm golden collar
    addFrustum(pts, cx, 0.02, 0.06, cz, 0.155, 0.15, 3, 40, () => [255, 206, 98, 0.9]);
    // Perky wagging tail
    for (let i = 0; i < 24; i++) {
      const t = i / 23;
      addEllipsoid(
        pts,
        cx + 0.17 + t * 0.08,
        -0.36 + t * 0.16,
        cz - 0.12 - t * 0.04,
        0.028,
        0.028,
        0.028,
        6,
        snow,
        { seed: 330 + i }
      );
    }
  } else {
    // 'friend' — cute snow person with coral-pink beanie & rosy cheeks
    addEllipsoid(pts, cx, -0.37, cz, 0.215, 0.20, 0.205, 760, snow, { seed: 401 });
    addEllipsoid(pts, cx, -0.07, cz, 0.165, 0.155, 0.16, 600, snow, { seed: 402 });
    addEllipsoid(pts, cx, 0.17, cz, 0.135, 0.13, 0.135, 540, warmSnow, { seed: 403 });
    // Cozy beanie cap
    addEllipsoid(pts, cx, 0.235, cz, 0.142, 0.11, 0.142, 340, [255, 128, 148], {
      seed: 404,
      yMinFrac: 0.0,
      yMaxFrac: 1.0,
    });
    // Pom-pom on top
    addEllipsoid(pts, cx, 0.365, cz, 0.042, 0.042, 0.042, 70, [255, 240, 245], { seed: 405 });
    // Eyes & rosy cheeks
    addEllipsoid(pts, cx - 0.046, 0.185, cz + 0.128, 0.017, 0.018, 0.015, 18, dark, {
      seed: 406,
      isDarkDetail: true,
      char: '@',
    });
    addEllipsoid(pts, cx + 0.046, 0.185, cz + 0.128, 0.017, 0.018, 0.015, 18, dark, {
      seed: 407,
      isDarkDetail: true,
      char: '@',
    });
    addEllipsoid(pts, cx - 0.072, 0.15, cz + 0.118, 0.022, 0.015, 0.015, 16, [255, 150, 168], {
      seed: 408,
    });
    addEllipsoid(pts, cx + 0.072, 0.15, cz + 0.118, 0.022, 0.015, 0.015, 16, [255, 150, 168], {
      seed: 409,
    });
    // Cute twig arms
    const twig: [number, number, number] = [214, 152, 92];
    addSegment(pts, cx + 0.15, -0.04, cz, cx + 0.30, 0.04, cz + 0.02, 12, twig, 0.85, '-');
    addSegment(pts, cx - 0.15, -0.04, cz, cx - 0.25, 0.03, cz + 0.02, 10, twig, 0.85, '-');
  }

  const animated = attachBuildAnimation(pts, preset === 'cat' ? 2001 : preset === 'dog' ? 3001 : 4001);
  return animated.map((point) => ({
    ...point,
    x: 0.36 + (point.x - 0.36) * 0.78,
    y: point.y * 0.94 - 0.01,
    startX: point.startX === undefined ? undefined : 0.36 + (point.startX - 0.36) * 0.78,
    startY: point.startY === undefined ? undefined : point.startY * 0.94 - 0.01,
  }));
}

/** Build interior swirling ASCII snowflakes */
export function buildFlakes(count = 720): FlakeParticle[] {
  const rand = mulberry32(777);
  const chars = ['*', '+', '.', ':', '·', '°', '%'];
  const flakes: FlakeParticle[] = [];
  for (let i = 0; i < count; i++) {
    flakes.push({
      angle: rand() * Math.PI * 2,
      radius: 0.1 + Math.sqrt(rand()) * 0.82,
      y: -0.58 + rand() * 1.56,
      speedY: 0.08 + rand() * 0.16,
      orbitSpeed: (rand() > 0.5 ? 1 : -1) * (0.18 + rand() * 0.45),
      phase: rand() * Math.PI * 2,
      char: chars[Math.floor(rand() * chars.length)],
      brightness: 0.45 + rand() * 0.55,
    });
  }
  return flakes;
}

/** Build exterior starry sky ambient flakes/stars */
export function buildStars(count = 110): StarParticle[] {
  const rand = mulberry32(888);
  const chars = ['·', '.', '+', '*', '°'];
  const stars: StarParticle[] = [];
  for (let i = 0; i < count; i++) {
    stars.push({
      x: rand() * 2 - 1,
      y: rand() * 2 - 1,
      phase: rand() * Math.PI * 2,
      speed: 0.6 + rand() * 2.2,
      char: chars[Math.floor(rand() * chars.length)],
      size: 0.75 + rand() * 0.4,
    });
  }
  return stars;
}
