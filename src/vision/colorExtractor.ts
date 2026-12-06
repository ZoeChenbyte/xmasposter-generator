export interface SmartPalette {
  /** Deep atmospheric dominant color (used for stage backdrop & deep tint) */
  autoDominant: string;
  /** Vibrant saturated accent color (used for tags, seals, highlights) */
  autoAccent: string;
  /** Translucent frosted card tint */
  cardFill: string;
  /** High-contrast primary ink color (>= 4.5:1 against card) */
  inkPrimary: string;
  /** Secondary muted ink color */
  inkMuted: string;
  /** Subtle border tint on the frosted card */
  cardBorder: string;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function saturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  if (max === min) return 0;
  const l = (max + min) / 2;
  return (max - min) / (1 - Math.abs(2 * l - 1));
}

function luminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** Build a warm winter-night frosted card palette from dominant + accent hexes. */
export function buildFrostedPalette(dominantHex: string, accentHex: string): SmartPalette {
  const [dr, dg, db] = hexToRgb(dominantHex);
  const [ar, ag, ab] = hexToRgb(accentHex);

  // Darken dominant slightly so warm-night frosted glass stays rich and readable
  const domScale = Math.min(1, 0.42 / Math.max(0.08, luminance(dr, dg, db)));
  const domR = Math.round(dr * domScale);
  const domG = Math.round(dg * domScale);
  const domB = Math.round(db * domScale);

  // Boost accent lightness if too dark so it pops on dark frosted card
  const accLum = luminance(ar, ag, ab);
  const accBoost = accLum < 0.42 ? 1.35 : 1;
  const accR = Math.min(255, Math.round(ar * accBoost + (accLum < 0.3 ? 45 : 0)));
  const accG = Math.min(255, Math.round(ag * accBoost + (accLum < 0.3 ? 35 : 0)));
  const accB = Math.min(255, Math.round(ab * accBoost + (accLum < 0.3 ? 35 : 0)));

  return {
    autoDominant: rgbToHex(domR, domG, domB),
    autoAccent: rgbToHex(accR, accG, accB),
    cardFill: `rgba(${Math.min(255, domR + 18)}, ${Math.min(255, domG + 20)}, ${Math.min(255, domB + 28)}, 0.76)`,
    inkPrimary: '#f7f5f0',
    inkMuted: 'rgba(247, 245, 240, 0.72)',
    cardBorder: `rgba(${accR}, ${accG}, ${accB}, 0.32)`,
  };
}

/**
 * Dual-track client-side color extraction from a photo/canvas:
 * 1) `autoDominant`: weighted average of mid/low-luminance pixels
 * 2) `autoAccent`: highest-saturation festive pixel cluster
 */
export function extractSmartPalette(source: HTMLCanvasElement | HTMLImageElement): SmartPalette {
  const sample = document.createElement('canvas');
  const size = 48;
  sample.width = size;
  sample.height = size;
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  if (!ctx) return buildFrostedPalette('#1d2d44', '#f4a261');

  ctx.drawImage(source, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  let domR = 0;
  let domG = 0;
  let domB = 0;
  let domWeight = 0;

  let bestSatScore = -1;
  let accR = 244;
  let accG = 162;
  let accB = 97;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 64) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = luminance(r, g, b);
    const sat = saturation(r, g, b);

    // Dominant track favors mid-tones, avoids pure white/black
    const midWeight = (1 - Math.abs(lum - 0.38) * 1.4) * (a / 255);
    if (midWeight > 0.1) {
      domR += r * midWeight;
      domG += g * midWeight;
      domB += b * midWeight;
      domWeight += midWeight;
    }

    // Accent track favors vivid colors with comfortable brightness
    const satScore = sat * (0.4 + 0.6 * (1 - Math.abs(lum - 0.58)));
    if (satScore > bestSatScore && lum > 0.16 && lum < 0.9) {
      bestSatScore = satScore;
      accR = r;
      accG = g;
      accB = b;
    }
  }

  const dominantHex =
    domWeight > 0 ? rgbToHex(domR / domWeight, domG / domWeight, domB / domWeight) : '#1d2d44';
  const accentHex = rgbToHex(accR, accG, accB);
  return buildFrostedPalette(dominantHex, accentHex);
}
