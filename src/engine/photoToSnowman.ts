
import { addEllipsoid, addSegment, attachBuildAnimation } from './sceneBuilders';
import type { ColorTone, Point3D, SculptMode } from './types';

export type ModelProgress = (label: string, progress: number) => void;

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasFromBlob(blob: Blob): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      const canvas = createCanvas(image.naturalWidth, image.naturalHeight);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) {
        URL.revokeObjectURL(url);
        reject(new Error('Canvas is unavailable.'));
        return;
      }
      context.drawImage(image, 0, 0);
      URL.revokeObjectURL(url);
      resolve(canvas);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('The image could not be decoded.'));
    };
    image.src = url;
  });
}

/** Decode and cap the working image size so segmentation remains practical on phones. */
export async function imageFileToCanvas(file: File, maxDimension = 960): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const canvas = createCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      bitmap.close();
      throw new Error('Canvas is unavailable.');
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas;
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = createCanvas(Math.max(1, Math.round(image.naturalWidth * scale)), Math.max(1, Math.round(image.naturalHeight * scale)));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas is unavailable.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Fast local matte for immediate feedback. It estimates the border color and
 * combines color distance with a gentle center prior; the AI pass can replace it.
 */
export function extractForegroundFast(source: HTMLCanvasElement, threshold = 28): HTMLCanvasElement {
  const width = source.width;
  const height = source.height;
  const output = createCanvas(width, height);
  const sourceContext = source.getContext('2d', { willReadFrequently: true });
  const outputContext = output.getContext('2d', { willReadFrequently: true });
  if (!sourceContext || !outputContext) throw new Error('Canvas pixel access is unavailable.');

  const image = sourceContext.getImageData(0, 0, width, height);
  const pixels = image.data;
  const red: number[] = [];
  const green: number[] = [];
  const blue: number[] = [];
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 70));

  function sampleEdge(x: number, y: number): void {
    const index = (y * width + x) * 4;
    if (pixels[index + 3] < 16) return;
    red.push(pixels[index]);
    green.push(pixels[index + 1]);
    blue.push(pixels[index + 2]);
  }

  for (let x = 0; x < width; x += stride) {
    sampleEdge(x, 0);
    sampleEdge(x, height - 1);
  }
  for (let y = stride; y < height - 1; y += stride) {
    sampleEdge(0, y);
    sampleEdge(width - 1, y);
  }

  function median(values: number[]): number {
    if (values.length === 0) return 0;
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  }

  const bgR = median(red);
  const bgG = median(green);
  const bgB = median(blue);
  const edgeThreshold = Math.max(6, threshold);
  const softness = Math.max(14, threshold * 0.72);
  const centerX = (width - 1) * 0.5;
  const centerY = (height - 1) * 0.5;
  const radiusX = Math.max(1, width * 0.43);
  const radiusY = Math.max(1, height * 0.46);

  for (let y = 0; y < height; y++) {
    const dy = (y - centerY) / radiusY;
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      const originalAlpha = pixels[index + 3] / 255;
      if (originalAlpha === 0) continue;
      const dr = pixels[index] - bgR;
      const dg = pixels[index + 1] - bgG;
      const db = pixels[index + 2] - bgB;
      const distance = Math.sqrt(dr * dr + dg * dg + db * db);
      const dx = (x - centerX) / radiusX;
      const insidePrior = dx * dx + dy * dy < 1 ? 1 : 0;
      const localThreshold = edgeThreshold + insidePrior * edgeThreshold * 0.22;
      const matte = smoothStep(localThreshold, localThreshold + softness, distance);
      pixels[index + 3] = Math.round(pixels[index + 3] * matte);
    }
  }

  outputContext.putImageData(image, 0, 0);
  return output;
}

/** Runs the optional, on-device segmentation model after the fast preview. */
export async function extractForegroundAI(
  source: HTMLCanvasElement,
  onProgress?: ModelProgress
): Promise<HTMLCanvasElement> {
  const { removeBackground } = await import('@imgly/background-removal');
  const blob = await removeBackground(source, {
    output: { format: 'image/png', quality: 0.95 },
    progress: (stage, current, total) => {
      const ratio = total > 0 ? current / total : 0;
      onProgress?.(String(stage), Math.max(0, Math.min(1, ratio)));
    },
  });
  return canvasFromBlob(blob);
}

function smoothStep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Exact squared Euclidean distance transform for a single row or column. */
function distanceTransform1D(input: Float32Array, output: Float32Array, length: number): void {
  const sites = new Int32Array(length);
  const boundaries = new Float64Array(length + 1);
  let k = 0;
  sites[0] = 0;
  boundaries[0] = -Infinity;
  boundaries[1] = Infinity;

  for (let q = 1; q < length; q++) {
    let intersection =
      ((input[q] + q * q) - (input[sites[k]] + sites[k] * sites[k])) / (2 * q - 2 * sites[k]);
    while (intersection <= boundaries[k] && k > 0) {
      k -= 1;
      intersection =
        ((input[q] + q * q) - (input[sites[k]] + sites[k] * sites[k])) / (2 * q - 2 * sites[k]);
    }
    k += 1;
    sites[k] = q;
    boundaries[k] = intersection;
    boundaries[k + 1] = Infinity;
  }

  k = 0;
  for (let q = 0; q < length; q++) {
    while (boundaries[k + 1] < q) k += 1;
    const delta = q - sites[k];
    output[q] = delta * delta + input[sites[k]];
  }
}

function distanceToBackground(mask: Uint8Array, width: number, height: number): Float32Array {
  const far = 1_000_000;
  const horizontal = new Float32Array(width * height);
  const rowInput = new Float32Array(width);
  const rowOutput = new Float32Array(width);

  for (let y = 0; y < height; y++) {
    const offset = y * width;
    for (let x = 0; x < width; x++) rowInput[x] = mask[offset + x] ? far : 0;
    distanceTransform1D(rowInput, rowOutput, width);
    horizontal.set(rowOutput, offset);
  }

  const result = new Float32Array(width * height);
  const columnInput = new Float32Array(height);
  const columnOutput = new Float32Array(height);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) columnInput[y] = horizontal[y * width + x];
    distanceTransform1D(columnInput, columnOutput, height);
    for (let y = 0; y < height; y++) result[y * width + x] = columnOutput[y];
  }
  return result;
}

function snowColor(r: number, g: number, b: number, tone: ColorTone): [number, number, number, boolean] {
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const minimum = Math.min(r, g, b);
  const maximum = Math.max(r, g, b);
  const saturation = maximum > 0 ? (maximum - minimum) / maximum : 0;

  if (luminance < 0.18) return [24, 35, 52, true];

  const light = Math.max(0, Math.min(1, luminance));
  const baseR = 218 + light * 30;
  const baseG = 232 + light * 20;
  const baseB = 246 + light * 9;
  const preserve = tone === 'icy' ? 0.08 : saturation > 0.22 ? 0.52 : 0.28;
  const gray = luminance * 255;
  return [
    Math.round(Math.max(20, Math.min(255, baseR + (r - gray) * preserve))),
    Math.round(Math.max(24, Math.min(255, baseG + (g - gray) * preserve))),
    Math.round(Math.max(30, Math.min(255, baseB + (b - gray) * preserve))),
    false,
  ];
}

/** Convert an alpha-matted image into a front/back snow-volume point cloud. */
export function sculptPointsFromCutout(
  cutout: HTMLCanvasElement,
  mode: SculptMode,
  tone: ColorTone
): Point3D[] {
  const sourceContext = cutout.getContext('2d', { willReadFrequently: true });
  if (!sourceContext) throw new Error('Canvas pixel access is unavailable.');
  const source = sourceContext.getImageData(0, 0, cutout.width, cutout.height);
  const data = source.data;

  let minX = cutout.width;
  let minY = cutout.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < cutout.height; y++) {
    for (let x = 0; x < cutout.width; x++) {
      if (data[(y * cutout.width + x) * 4 + 3] < 28) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (maxX < minX || maxY < minY) return [];

  const padX = Math.round((maxX - minX + 1) * 0.015);
  const padY = Math.round((maxY - minY + 1) * 0.015);
  minX = Math.max(0, minX - padX);
  minY = Math.max(0, minY - padY);
  maxX = Math.min(cutout.width - 1, maxX + padX);
  maxY = Math.min(cutout.height - 1, maxY + padY);

  let cropHeight = maxY - minY + 1;
  if (mode === 'head-body') cropHeight = Math.max(1, Math.round(cropHeight * 0.62));

  const sampleWidth = 48;
  const sampleHeight = 64;
  const sampling = createCanvas(sampleWidth, sampleHeight);
  const samplingContext = sampling.getContext('2d', { willReadFrequently: true });
  if (!samplingContext) throw new Error('Canvas pixel access is unavailable.');
  samplingContext.clearRect(0, 0, sampleWidth, sampleHeight);
  samplingContext.drawImage(cutout, minX, minY, maxX - minX + 1, cropHeight, 0, 0, sampleWidth, sampleHeight);
  const sample = samplingContext.getImageData(0, 0, sampleWidth, sampleHeight);
  const pixels = sample.data;
  const mask = new Uint8Array(sampleWidth * sampleHeight);
  let maxDistance = 0;

  for (let i = 0; i < mask.length; i++) {
    mask[i] = pixels[i * 4 + 3] > 60 ? 1 : 0;
  }
  const distances = distanceToBackground(mask, sampleWidth, sampleHeight);
  for (let i = 0; i < distances.length; i++) {
    if (mask[i]) maxDistance = Math.max(maxDistance, Math.sqrt(distances[i]));
  }

  const points: Point3D[] = [];
  if (mode === 'head-body') {
    addEllipsoid(points, 0.36, -0.34, 0.02, 0.19, 0.19, 0.18, 680, [224, 240, 255], { seed: 5101 });
    addEllipsoid(points, 0.36, -0.055, 0.02, 0.15, 0.155, 0.15, 540, [235, 245, 255], { seed: 5102 });
    const coal: [number, number, number] = [34, 46, 66];
    for (const y of [-0.20, -0.29, -0.38]) {
      addEllipsoid(points, 0.36, y, 0.17, 0.016, 0.016, 0.014, 18, coal, {
        seed: Math.round((y + 1) * 1000),
        isDarkDetail: true,
        char: '#',
      });
    }
    const twig: [number, number, number] = [204, 150, 96];
    addSegment(points, 0.24, -0.06, 0.025, 0.12, 0.06, 0.035, 14, twig, 0.82, '-');
    addSegment(points, 0.48, -0.06, 0.025, 0.60, 0.06, 0.035, 14, twig, 0.82, '-');
  }

  const targetWidth = mode === 'full' ? 0.46 : 0.30;
  const targetHeight = mode === 'full' ? 0.76 : 0.40;
  const scale = Math.min(targetWidth / sampleWidth, targetHeight / sampleHeight);
  const centerX = 0.36;
  const centerY = mode === 'full' ? -0.09 : 0.18;
  const maxThickness = mode === 'full' ? 0.15 : 0.12;
  const normalizedMaxDistance = Math.max(1, maxDistance);

  for (let y = 0; y < sampleHeight; y++) {
    for (let x = 0; x < sampleWidth; x++) {
      const index = y * sampleWidth + x;
      if (!mask[index]) continue;
      const alpha = pixels[index * 4 + 3] / 255;
      const [r, g, b, isDarkDetail] = snowColor(
        pixels[index * 4],
        pixels[index * 4 + 1],
        pixels[index * 4 + 2],
        tone
      );
      const distance = Math.sqrt(distances[index]);
      const thickness = maxThickness * Math.sqrt(distance / normalizedMaxDistance);
      const wx = centerX + (x - (sampleWidth - 1) * 0.5) * scale;
      const wy = centerY + ((sampleHeight - 1) * 0.5 - y) * scale;
      const brightness = Math.max(0.2, Math.min(1, 0.38 + (0.62 * (r * 0.21 + g * 0.72 + b * 0.07)) / 255));

      points.push({
        x: wx,
        y: wy,
        z: 0.06 + thickness,
        r,
        g,
        b,
        lum: brightness * alpha,
        kind: 'solid',
        isDarkDetail,
        char: isDarkDetail ? '@' : undefined,
      });
      points.push({
        x: wx,
        y: wy,
        z: 0.06 - thickness,
        r,
        g,
        b,
        lum: brightness * alpha * 0.76,
        kind: 'solid',
        isDarkDetail,
        char: isDarkDetail ? '@' : undefined,
      });
    }
  }

  return attachBuildAnimation(points, mode === 'full' ? 7101 : 7201);
}

