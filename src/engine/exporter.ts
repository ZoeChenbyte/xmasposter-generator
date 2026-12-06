
export interface VideoProgress {
  elapsed: number;
  duration: number;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 45_000);
}

export async function exportPosterPNG(canvas: HTMLCanvasElement): Promise<void> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('The browser could not encode the poster.'));
    }, 'image/png');
  });
  triggerDownload(blob, 'christmas-snow-globe.png');
}

export async function exportHiResPosterPNG(
  drawPoster: (ctx: CanvasRenderingContext2D, width: number, height: number) => void
): Promise<void> {
  const offscreen = document.createElement('canvas');
  offscreen.width = 1536;
  offscreen.height = 2100;
  const ctx = offscreen.getContext('2d');
  if (!ctx) throw new Error('Offscreen 2D context is unavailable.');
  drawPoster(ctx, offscreen.width, offscreen.height);
  await exportPosterPNG(offscreen);
}

export async function recordSnowGlobeVideo(
  canvas: HTMLCanvasElement,
  onStart: () => void,
  onProgress?: (state: VideoProgress) => void
): Promise<{ filename: string; mimeType: string }> {
  if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
    throw new Error('Video recording is not supported in this browser.');
  }

  const stream = canvas.captureStream(30);
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType = candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: BlobPart[] = [];
  const duration = 6000;
  let interval = 0;
  let timeout = 0;

  return new Promise((resolve, reject) => {
    const cleanUp = () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
      for (const track of stream.getTracks()) track.stop();
    };

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => {
      cleanUp();
      reject(new Error('The video recording stopped unexpectedly.'));
    };
    recorder.onstop = () => {
      cleanUp();
      if (chunks.length === 0) {
        reject(new Error('The browser returned an empty recording.'));
        return;
      }
      const actualType = recorder.mimeType || mimeType || 'video/webm';
      const extension = actualType.includes('mp4') ? 'mp4' : 'webm';
      const filename = 'christmas-snow-globe-6s.' + extension;
      triggerDownload(new Blob(chunks, { type: actualType }), filename);
      onProgress?.({ elapsed: duration, duration });
      resolve({ filename, mimeType: actualType });
    };

    recorder.onstart = () => {
      onStart();
      const started = performance.now();
      onProgress?.({ elapsed: 0, duration });
      interval = window.setInterval(() => {
        const elapsed = Math.min(duration, performance.now() - started);
        onProgress?.({ elapsed, duration });
      }, 100);
      timeout = window.setTimeout(() => recorder.stop(), duration);
    };

    recorder.start(250);
  });
}

