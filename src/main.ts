import './style.css';
import { drawRandomGlobe, getAssetUrl, type GlobeItem } from './data/globeCatalog';
import { exportHiResPosterPNG } from './engine/exporter';
import { FrostRitualOverlay } from './stage/frostRitual';
import {
  advanceSnowParticles,
  createSnowParticles,
  renderTicket,
  TICKET_H,
  TICKET_W,
} from './stage/ticketRenderer';

const root = document.getElementById('app');
if (!root) throw new Error('App mount point is missing.');

root.innerHTML = [
  '<main class="app-shell">',
  '  <div class="stage-wrap">',
  '    <div class="stage-frame" id="stage-frame">',
  `      <canvas id="ticket-canvas" width="${TICKET_W}" height="${TICKET_H}" tabindex="0" aria-label="圣诞水晶球祝福票根，轻点可激起一阵雪花"></canvas>`,
  '      <div class="snow-controls is-hidden" id="snow-controls" aria-label="下雪控制">',
  '        <button type="button" class="mini-pill" id="snow-toggle-btn" aria-pressed="true">',
  '          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M4.9 6.5l14.2 11M19.1 6.5 4.9 17.5"/></svg>',
  '          <span id="snow-toggle-label">停雪</span>',
  '        </button>',
  '        <button type="button" class="mini-pill" id="shovel-btn" hidden>',
  '          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 5 9 15m0 0-3.5 3.5a2.1 2.1 0 0 1-3-3L6 12l3 3Zm5-10 5 5"/></svg>',
  '          <span>铲雪</span>',
  '        </button>',
  '      </div>',
  '      <div class="frost-slot" id="frost-slot"></div>',
  '    </div>',
  '  </div>',
  '  <div class="toast-pill" id="toast-pill" role="status" aria-live="polite"></div>',
  '  <nav class="floating-dock is-hidden" id="floating-dock" aria-label="水晶球操作">',
  '    <button type="button" class="dock-pill dock-pill--primary" id="draw-btn">',
  '      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/></svg>',
  '      <span>再抽一颗</span>',
  '    </button>',
  '    <button type="button" class="dock-pill" id="caption-btn">',
  '      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5 8.3 18l9.9-9.9a2.1 2.1 0 0 0-3-3L5.3 15.1 4 19.5Z"/></svg>',
  '      <span>修改祝福</span>',
  '    </button>',
  '    <button type="button" class="dock-pill" id="save-btn">',
  '      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 16v3.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V16"/></svg>',
  '      <span>保存海报</span>',
  '    </button>',
  '  </nav>',
  '  <dialog class="caption-dialog" id="caption-dialog" aria-labelledby="caption-title">',
  '    <form id="caption-form">',
  '      <span class="panel-eyebrow">TICKET BLESSING</span>',
  '      <h2 id="caption-title">编辑票根三行祝福</h2>',
  '      <p class="caption-help">每行一句，最多支持 3 行右对齐显示（留空将恢复默认文案）。</p>',
  '      <textarea id="caption-input" rows="3" maxlength="72"></textarea>',
  '      <div class="dialog-actions">',
  '        <button type="button" class="dialog-btn" id="caption-cancel">取消</button>',
  '        <button type="submit" class="dialog-btn dialog-btn--primary">保存</button>',
  '      </div>',
  '    </form>',
  '  </dialog>',
  '</main>',
].join('');

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error('Missing element: ' + id);
  return node as T;
}

const stageFrame = el<HTMLElement>('stage-frame');
const ticketCanvas = el<HTMLCanvasElement>('ticket-canvas');
const ticketCtx = ticketCanvas.getContext('2d')!;
const frostSlot = el<HTMLElement>('frost-slot');
const snowControls = el<HTMLElement>('snow-controls');
const snowToggleBtn = el<HTMLButtonElement>('snow-toggle-btn');
const snowToggleLabel = el<HTMLElement>('snow-toggle-label');
const shovelBtn = el<HTMLButtonElement>('shovel-btn');
const floatingDock = el<HTMLElement>('floating-dock');
const toastPill = el<HTMLElement>('toast-pill');

let toastTimer = 0;
function showToast(msg: string, duration = 2600): void {
  toastPill.textContent = msg;
  toastPill.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastPill.classList.remove('is-visible');
  }, duration);
}

const imageCache = new Map<string, HTMLImageElement>();
function loadGlobeImage(item: GlobeItem): HTMLImageElement {
  const url = getAssetUrl(item.imageFile);
  const cached = imageCache.get(url);
  if (cached) return cached;
  const img = new Image();
  img.src = url;
  imageCache.set(url, img);
  return img;
}

let currentItem: GlobeItem = drawRandomGlobe();
let customLines: [string, string, string] | null = null;
const snowParticles = createSnowParticles(54);

let snowLevel = 0;
let flurry = 0;
let isSnowing = true;
let snowOpacity = 1;
let shoveling = false;
let lastTime = performance.now();

loadGlobeImage(currentItem);

const snowOverlay = new FrostRitualOverlay({
  container: frostSlot,
  onReveal: () => {
    frostSlot.classList.add('is-done');
    floatingDock.classList.remove('is-hidden');
    snowControls.classList.remove('is-hidden');
    snowLevel = 0;
    shoveling = false;
    flurry = isSnowing ? 0.6 : 0;
    showToast(`已拆开「${currentItem.name}」· 轻点水晶球可下雪`, 3000);
  },
});

let logicalH = TICKET_H;

function syncStageSize(): void {
  const rect = stageFrame.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const nextH = Math.max(1050, Math.min(1850, Math.round(TICKET_W * (rect.height / rect.width))));
  if (nextH === logicalH && ticketCanvas.height === nextH) return;
  logicalH = nextH;
  ticketCanvas.width = TICKET_W;
  ticketCanvas.height = logicalH;
  snowOverlay.resize(TICKET_W, logicalH);
}

new ResizeObserver(() => syncStageSize()).observe(stageFrame);
syncStageSize();

function drawTicketTo(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  nowSec: number,
  override?: { snowLevel: number; snowOpacity: number; flurry: number; bottomDockReserve: number }
): void {
  renderTicket(
    ctx,
    w,
    h,
    {
      item: currentItem,
      blessingLines: customLines ?? currentItem.blessingLines,
      time: nowSec,
      snowLevel: override ? override.snowLevel : snowLevel,
      snowOpacity: override ? override.snowOpacity : snowOpacity,
      flurry: override ? override.flurry : flurry,
      globeImage: loadGlobeImage(currentItem),
      bottomDockReserve: override ? override.bottomDockReserve : 156,
    },
    snowParticles
  );
}

function tick(now: number): void {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  snowOpacity += ((isSnowing ? 1 : 0) - snowOpacity) * Math.min(1, dt * 6);

  if (shoveling) {
    snowLevel = Math.max(0, snowLevel - dt * 1.65);
    if (snowLevel <= 0) shoveling = false;
  } else if (snowOverlay.isRevealed() && isSnowing) {
    // 0.5x snow accumulation speed (~80s to reach full depth)
    snowLevel = Math.min(1, snowLevel + dt / 80);
  }
  flurry = Math.max(0, flurry - dt * 0.45);
  shovelBtn.hidden = !(snowOverlay.isRevealed() && snowLevel > 0.08 && !shoveling);

  if (snowOpacity > 0.01) {
    advanceSnowParticles(snowParticles, dt, flurry);
  }
  drawTicketTo(ticketCtx, TICKET_W, logicalH, now / 1000);
  requestAnimationFrame(tick);
}

ticketCanvas.addEventListener('click', () => {
  if (!snowOverlay.isRevealed() || !isSnowing) return;
  flurry = 1;
});

ticketCanvas.addEventListener('keydown', (e) => {
  if (!snowOverlay.isRevealed() || !isSnowing) return;
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    flurry = 1;
  }
});

snowToggleBtn.addEventListener('click', () => {
  isSnowing = !isSnowing;
  snowToggleBtn.setAttribute('aria-pressed', String(isSnowing));
  snowToggleLabel.textContent = isSnowing ? '停雪' : '下雪';
  if (!isSnowing) flurry = 0;
  showToast(isSnowing ? '继续飘雪' : '已暂停下雪');
});

shovelBtn.addEventListener('click', () => {
  shoveling = true;
  flurry = isSnowing ? 0.65 : 0;
  showToast('已铲平球内积雪');
});

el('draw-btn').addEventListener('click', () => {
  currentItem = drawRandomGlobe(currentItem.id);
  loadGlobeImage(currentItem);
  customLines = null;
  snowLevel = 0;
  flurry = 0;
  shoveling = false;
  isSnowing = true;
  snowOpacity = 1;
  snowToggleBtn.setAttribute('aria-pressed', 'true');
  snowToggleLabel.textContent = '停雪';
  floatingDock.classList.add('is-hidden');
  snowControls.classList.add('is-hidden');
  frostSlot.classList.remove('is-done');
  snowOverlay.reset();
});

const captionDialog = el<HTMLDialogElement>('caption-dialog');
const captionInput = el<HTMLTextAreaElement>('caption-input');
el('caption-btn').addEventListener('click', () => {
  captionInput.value = (customLines ?? currentItem.blessingLines).join('\n');
  captionDialog.showModal();
});
el('caption-cancel').addEventListener('click', () => captionDialog.close());
el<HTMLFormElement>('caption-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = captionInput.value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  customLines = raw.length === 0 ? null : [raw[0] ?? '', raw[1] ?? '', raw[2] ?? ''];
  captionDialog.close();
  showToast('票根祝福已更新');
});

el('save-btn').addEventListener('click', async () => {
  showToast('正在生成 1536×2100 无积雪高清海报…', 1800);
  await exportHiResPosterPNG((ctx, w, h) =>
    drawTicketTo(ctx, w, h, performance.now() / 1000, {
      snowLevel: 0,
      snowOpacity: 0,
      flurry: 0,
      bottomDockReserve: 0,
    })
  );
  showToast('高清圣诞海报已保存');
});

void document.fonts.ready.then(() => {
  requestAnimationFrame(tick);
});
