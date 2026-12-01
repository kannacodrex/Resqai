import type { Detection } from '../types/resq.ts';

export interface FrameRawDetection {
  class: string;
  confidence: number;
  bbox: [number, number, number, number]; // [x1, y1, x2, y2]
  ai_estimated?: boolean;
}

let cachedCocoPromise: Promise<any> | null = null;

/**
 * Lazy-loads TensorFlow.js + coco-ssd in the browser with progress callback.
 * Built-in model detects people and vehicles (car, truck, bus, motorcycle, bicycle, boat).
 */
export async function loadLocalCocoModel(
  onProgress?: (pct: number, stage: string) => void
): Promise<any> {
  if (cachedCocoPromise) {
    onProgress?.(100, 'Built-in detector ready (cached)');
    return cachedCocoPromise;
  }

  cachedCocoPromise = (async () => {
    onProgress?.(15, 'Loading TensorFlow.js runtime...');
    const tf = await import('@tensorflow/tfjs');
    onProgress?.(45, 'Initializing WebGL/CPU backend...');
    await tf.ready();
    onProgress?.(65, 'Loading coco-ssd people & vehicle detector...');
    const cocoSsd = await import('@tensorflow-models/coco-ssd');
    const model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
    onProgress?.(100, 'Built-in detector ready');
    return model;
  })().catch((err) => {
    cachedCocoPromise = null;
    throw err;
  });

  return cachedCocoPromise;
}

const COCO_RELEVANT_CLASSES = new Set([
  'person',
  'car',
  'truck',
  'bus',
  'motorcycle',
  'bicycle',
  'boat',
]);

export async function detectWithLocalCoco(
  source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
  onProgress?: (pct: number, stage: string) => void
): Promise<FrameRawDetection[]> {
  const model = await loadLocalCocoModel(onProgress);
  const preds = (await model.detect(source)) as Array<{
    class: string;
    score: number;
    bbox: [number, number, number, number]; // [x, y, width, height]
  }>;

  return preds
    .filter((p) => COCO_RELEVANT_CLASSES.has(p.class) && p.score >= 0.35)
    .map((p) => ({
      class: p.class,
      confidence: Number(p.score.toFixed(2)),
      bbox: [
        Math.round(p.bbox[0]),
        Math.round(p.bbox[1]),
        Math.round(p.bbox[0] + p.bbox[2]),
        Math.round(p.bbox[1] + p.bbox[3]),
      ],
    }));
}

export async function detectWithCustomYoloEndpoint(
  endpointUrl: string,
  canvas: HTMLCanvasElement
): Promise<FrameRawDetection[]> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error('Failed to encode frame for YOLO endpoint');

  const form = new FormData();
  form.append('file', blob, 'scene.jpg');

  const resp = await fetch(endpointUrl, { method: 'POST', body: form });
  if (!resp.ok) {
    throw new Error(`YOLO endpoint returned HTTP ${resp.status}`);
  }
  const json = (await resp.json()) as { detections?: Array<{ class: string; confidence: number; bbox: number[] }> };
  const list = Array.isArray(json.detections) ? json.detections : Array.isArray(json) ? (json as any[]) : [];
  return list
    .filter((d) => d && typeof d.class === 'string' && Array.isArray(d.bbox) && d.bbox.length === 4)
    .map((d) => ({
      class: d.class,
      confidence: Number((Number(d.confidence) || 0.75).toFixed(2)),
      bbox: [
        Math.round(Number(d.bbox[0])),
        Math.round(Number(d.bbox[1])),
        Math.round(Number(d.bbox[2])),
        Math.round(Number(d.bbox[3])),
      ] as [number, number, number, number],
    }));
}

export function computeIoU(a: [number, number, number, number], b: [number, number, number, number]): number {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[2], b[2]);
  const y2 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const areaA = Math.max(1, (a[2] - a[0]) * (a[3] - a[1]));
  const areaB = Math.max(1, (b[2] - b[0]) * (b[3] - b[1]));
  return inter / (areaA + areaB - inter);
}

/**
 * Simple multi-frame IoU tracker to count unique objects across sampled video frames.
 */
export class SimpleIoUTracker {
  private nextId = 1;
  private activeTracks: Array<{
    trackId: number;
    cls: string;
    bbox: [number, number, number, number];
    lastFrame: number;
  }> = [];

  assign(
    frameIdx: number,
    detections: FrameRawDetection[]
  ): Array<FrameRawDetection & { trackId: number }> {
    const out: Array<FrameRawDetection & { trackId: number }> = [];
    const usedTrackIds = new Set<number>();

    for (const det of detections) {
      let bestTrackIdx = -1;
      let bestIoU = 0.28; // minimum overlap threshold

      for (let i = 0; i < this.activeTracks.length; i++) {
        const tr = this.activeTracks[i];
        if (usedTrackIds.has(tr.trackId)) continue;
        if (frameIdx - tr.lastFrame > 4) continue;
        if (tr.cls !== det.class) continue;
        const iou = computeIoU(tr.bbox, det.bbox);
        if (iou > bestIoU) {
          bestIoU = iou;
          bestTrackIdx = i;
        }
      }

      if (bestTrackIdx >= 0) {
        const tr = this.activeTracks[bestTrackIdx];
        tr.bbox = det.bbox;
        tr.lastFrame = frameIdx;
        usedTrackIds.add(tr.trackId);
        out.push({ ...det, trackId: tr.trackId });
      } else {
        const tid = this.nextId++;
        this.activeTracks.push({ trackId: tid, cls: det.class, bbox: det.bbox, lastFrame: frameIdx });
        usedTrackIds.add(tid);
        out.push({ ...det, trackId: tid });
      }
    }

    return out;
  }

  get uniqueCount(): number {
    return this.nextId - 1;
  }
}

export function classColor(cls: string): string {
  const c = cls.toLowerCase();
  if (c.includes('person')) return '#DC2626'; // red
  if (c.includes('boat')) return '#0284C7'; // sky blue
  if (c.includes('flood')) return '#2563EB'; // blue
  if (c.includes('building') || c.includes('debris')) return '#EA580C'; // orange
  return '#0D9488'; // teal for vehicles/other
}

export function drawDetectionsOnCanvas(
  ctx: CanvasRenderingContext2D,
  detections: Array<{
    id?: string;
    class: string;
    confidence: number;
    bbox: [number, number, number, number];
    ai_estimated?: boolean;
  }>,
  options: {
    scaleX?: number;
    scaleY?: number;
    visibleClasses?: Set<string>;
    highlightedId?: string | null;
  } = {}
) {
  const sx = options.scaleX ?? 1;
  const sy = options.scaleY ?? 1;

  for (const det of detections) {
    if (options.visibleClasses && !options.visibleClasses.has(det.class)) continue;
    const [x1, y1, x2, y2] = det.bbox;
    const rx = x1 * sx;
    const ry = y1 * sy;
    const rw = Math.max(4, (x2 - x1) * sx);
    const rh = Math.max(4, (y2 - y1) * sy);
    const color = classColor(det.class);
    const isHL = options.highlightedId && det.id === options.highlightedId;

    ctx.strokeStyle = color;
    ctx.lineWidth = isHL ? 4 : 2.2;
    ctx.strokeRect(rx, ry, rw, rh);

    if (isHL) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(rx, ry, rw, rh);
    }

    const label = `${det.class} ${Math.round(det.confidence * 100)}%${det.ai_estimated ? ' (AI)' : ''}`;
    ctx.font = '600 11px sans-serif';
    const textW = ctx.measureText(label).width + 8;
    const labelY = Math.max(16, ry);
    ctx.fillStyle = color;
    ctx.fillRect(rx, labelY - 16, textW, 16);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(label, rx + 4, labelY - 4);
  }
}

export function summarizeDetectionsByClass(detections: Detection[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const d of detections) {
    counts[d.class] = (counts[d.class] || 0) + 1;
  }
  return counts;
}
