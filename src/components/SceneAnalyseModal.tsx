import React, { useEffect, useRef, useState } from 'react';
import * as exifr from 'exifr';
import {
  AlertTriangle,
  Camera,
  Check,
  Download,
  FileSpreadsheet,
  Film,
  MapPin,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { CaseFile, Detection, FieldReport, TelemetryRow } from '../types/resq.ts';
import {
  matchTelemetryByTimeOrIndex,
  parseTelemetryCsv,
  pixelToGroundLatLon,
} from '../engine/georef.ts';
import {
  classColor,
  detectWithCustomYoloEndpoint,
  detectWithLocalCoco,
  drawDetectionsOnCanvas,
  SimpleIoUTracker,
  type FrameRawDetection,
} from '../engine/sceneDetector.ts';

interface SceneAnalyseModalProps {
  caseFile: CaseFile;
  yoloEndpointUrl: string;
  pickedCoords: { lat: number; lon: number } | null;
  onRequestMapPick: () => void;
  onClearPickedCoords: () => void;
  onCommitScene: (params: {
    detections: Detection[];
    fieldReport: FieldReport;
    logSummary: string;
  }) => void;
  onClose: () => void;
}

const MAX_BYTES = 50 * 1024 * 1024; // 50 MB limit (Item 16)

interface VideoTimelinePoint {
  time_sec: number;
  count: number;
  boxes: Array<FrameRawDetection & { trackId: number }>;
}

export const SceneAnalyseModal: React.FC<SceneAnalyseModalProps> = ({
  caseFile,
  yoloEndpointUrl,
  pickedCoords,
  onRequestMapPick,
  onClearPickedCoords,
  onCommitScene,
  onClose,
}) => {
  const [mode, setMode] = useState<'idle' | 'photo' | 'video'>('idle');
  const [fileName, setFileName] = useState('');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // EXIF & Telemetry
  const [exifInfo, setExifInfo] = useState<{
    lat?: number;
    lon?: number;
    timestamp?: string;
    camera?: string;
    orientation?: number;
  } | null>(null);
  const [telemetryRows, setTelemetryRows] = useState<TelemetryRow[]>([]);
  const [telemetryName, setTelemetryName] = useState('');

  // Photo detections
  const [photoDims, setPhotoDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [photoDetections, setPhotoDetections] = useState<
    Array<FrameRawDetection & { id: string }>
  >([]);
  const [hiddenClasses, setHiddenClasses] = useState<Set<string>>(new Set());
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [engineUsed, setEngineUsed] = useState<string>('tfjs-coco-ssd');
  const [modelProgress, setModelProgress] = useState<{ pct: number; stage: string } | null>(null);
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);

  // Video sampling & playback
  const [sampleFps, setSampleFps] = useState<number>(1);
  const [videoSampling, setVideoSampling] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [videoTimeline, setVideoTimeline] = useState<VideoTimelinePoint[]>([]);
  const [uniqueObjectsCount, setUniqueObjectsCount] = useState(0);
  const [canExportAnnotatedVideo, setCanExportAnnotatedVideo] = useState(false);
  const [exportingVideo, setExportingVideo] = useState(false);
  const cancelSamplingRef = useRef(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const photoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const supported =
      typeof MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      'captureStream' in HTMLCanvasElement.prototype;
    setCanExportAnnotatedVideo(supported);
  }, []);

  useEffect(() => {
    return () => {
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    };
  }, [mediaUrl]);

  // Redraw photo overlay whenever detections / filters / highlight change
  useEffect(() => {
    if (mode !== 'photo' || !photoCanvasRef.current || !photoDims.w) return;
    const canvas = photoCanvasRef.current;
    canvas.width = photoDims.w;
    canvas.height = photoDims.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const visible = new Set(
      photoDetections.map((d) => d.class).filter((c) => !hiddenClasses.has(c))
    );
    drawDetectionsOnCanvas(ctx, photoDetections, {
      visibleClasses: visible,
      highlightedId,
    });
  }, [mode, photoDims, photoDetections, hiddenClasses, highlightedId]);

  // Sync video playback overlay canvas
  useEffect(() => {
    const vid = videoRef.current;
    const canvas = videoCanvasRef.current;
    if (mode !== 'video' || !vid || !canvas) return;

    const renderFrameBoxes = () => {
      if (!vid.videoWidth || !vid.videoHeight) return;
      if (canvas.width !== vid.videoWidth || canvas.height !== vid.videoHeight) {
        canvas.width = vid.videoWidth;
        canvas.height = vid.videoHeight;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const t = vid.currentTime;
      let nearest: VideoTimelinePoint | null = null;
      let bestDiff = 0.75;
      for (const pt of videoTimeline) {
        const d = Math.abs(pt.time_sec - t);
        if (d < bestDiff) {
          bestDiff = d;
          nearest = pt;
        }
      }
      if (nearest) {
        drawDetectionsOnCanvas(
          ctx,
          nearest.boxes.map((b) => ({ ...b, id: `TRK-${b.trackId}` }))
        );
      }
    };

    vid.addEventListener('timeupdate', renderFrameBoxes);
    vid.addEventListener('seeked', renderFrameBoxes);
    vid.addEventListener('loadedmetadata', renderFrameBoxes);
    return () => {
      vid.removeEventListener('timeupdate', renderFrameBoxes);
      vid.removeEventListener('seeked', renderFrameBoxes);
      vid.removeEventListener('loadedmetadata', renderFrameBoxes);
    };
  }, [mode, videoTimeline]);

  const nearestZoneId = (lat: number, lon: number) => {
    let best = caseFile.zones[0]?.zone_id || 'zone-velachery';
    let bestD = Infinity;
    for (const z of caseFile.zones) {
      const d = Math.hypot(z.lat - lat, z.lon - lon);
      if (d < bestD) {
        bestD = d;
        best = z.zone_id;
      }
    }
    return best;
  };

  const handleTelemetryCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const rows = parseTelemetryCsv(await f.text());
      if (!rows.length) throw new Error('No valid lat/lon rows found in CSV.');
      setTelemetryRows(rows);
      setTelemetryName(f.name);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(`Telemetry CSV error: ${(err as Error).message}`);
    }
  };

  const runPhotoInference = async (imgEl: HTMLImageElement) => {
    setErrorMsg(null);
    setAiSummary(null);
    try {
      let raw: FrameRawDetection[] = [];
      let used = 'tfjs-coco-ssd';

      // Engine 1: Optional custom YOLO endpoint
      if (yoloEndpointUrl.trim()) {
        setModelProgress({ pct: 50, stage: 'Sending frame to custom YOLO endpoint...' });
        const off = document.createElement('canvas');
        off.width = imgEl.naturalWidth;
        off.height = imgEl.naturalHeight;
        off.getContext('2d')?.drawImage(imgEl, 0, 0);
        try {
          raw = await detectWithCustomYoloEndpoint(yoloEndpointUrl.trim(), off);
          used = 'custom-yolo-endpoint';
        } catch (err) {
          setErrorMsg(`Custom YOLO endpoint failed (${(err as Error).message}); falling back to built-in detector.`);
        }
      }

      // Engine 2: Built-in TF.js coco-ssd
      if (used !== 'custom-yolo-endpoint') {
        raw = await detectWithLocalCoco(imgEl, (pct, stage) =>
          setModelProgress({ pct, stage })
        );
      }

      setEngineUsed(used);
      setPhotoDetections(raw.map((r, i) => ({ ...r, id: `SCN-${i + 1}` })));
      setModelProgress(null);
    } catch (err) {
      setModelProgress(null);
      setErrorMsg(`Detection error: ${(err as Error).message}`);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);

    if (file.size > MAX_BYTES) {
      setErrorMsg(`File exceeds 50 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`);
      return;
    }

    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    const url = URL.createObjectURL(file);
    setMediaUrl(url);
    setFileName(file.name);
    setPhotoDetections([]);
    setVideoTimeline([]);
    setUniqueObjectsCount(0);
    setAiSummary(null);
    onClearPickedCoords();

    const isVid =
      file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name);

    if (isVid) {
      setMode('video');
      setExifInfo(null);
    } else {
      setMode('photo');
      try {
        const meta = await exifr.parse(file, {
          gps: true,
          tiff: true,
          exif: true,
        });
        setExifInfo(
          meta
            ? {
                lat: typeof meta.latitude === 'number' ? Number(meta.latitude.toFixed(6)) : undefined,
                lon: typeof meta.longitude === 'number' ? Number(meta.longitude.toFixed(6)) : undefined,
                timestamp: meta.DateTimeOriginal
                  ? new Date(meta.DateTimeOriginal).toISOString()
                  : undefined,
                camera: [meta.Make, meta.Model].filter(Boolean).join(' ') || undefined,
                orientation: meta.Orientation,
              }
            : null
        );
      } catch {
        setExifInfo(null);
      }
    }
  };

  const handleDeepAnalysisConfirm = async () => {
    setAiConfirmOpen(false);
    if (!imgRef.current) return;
    setModelProgress({ pct: 40, stage: 'Running Gemini Vision deep analysis...' });
    setErrorMsg(null);
    try {
      const off = document.createElement('canvas');
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(imgRef.current.naturalWidth, imgRef.current.naturalHeight));
      off.width = Math.round(imgRef.current.naturalWidth * scale);
      off.height = Math.round(imgRef.current.naturalHeight * scale);
      off.getContext('2d')?.drawImage(imgRef.current, 0, 0, off.width, off.height);
      const dataUrl = off.toDataURL('image/jpeg', 0.82);

      const resp = await fetch('/api/scene-vision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_base64: dataUrl, mime_type: 'image/jpeg' }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }

      const w = imgRef.current.naturalWidth;
      const h = imgRef.current.naturalHeight;
      const mapped: Array<FrameRawDetection & { id: string }> = (json.objects || []).map(
        (o: { class: string; confidence: number; bbox_pct: [number, number, number, number] }, idx: number) => ({
          id: `AI-${idx + 1}`,
          class: o.class,
          confidence: o.confidence,
          bbox: [
            Math.round((o.bbox_pct[0] / 100) * w),
            Math.round((o.bbox_pct[1] / 100) * h),
            Math.round((o.bbox_pct[2] / 100) * w),
            Math.round((o.bbox_pct[3] / 100) * h),
          ],
          ai_estimated: true,
        })
      );
      setEngineUsed('gemini-vision');
      setPhotoDetections(mapped);
      setAiSummary(
        `${json.summary} (${json.ai_estimated_notice || 'AI-estimated, less precise than a trained detector'})`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setModelProgress(null);
    }
  };

  const runVideoSampling = async () => {
    const vid = videoRef.current;
    if (!vid || !Number.isFinite(vid.duration) || vid.duration <= 0) {
      setErrorMsg('Video metadata not ready yet.');
      return;
    }

    cancelSamplingRef.current = false;
    setVideoSampling(true);
    setVideoProgress(0);
    setErrorMsg(null);

    try {
      const stepSec = 1 / sampleFps;
      const totalFrames = Math.min(300, Math.max(1, Math.floor(vid.duration * sampleFps) + 1));
      const workCanvas = document.createElement('canvas');
      workCanvas.width = vid.videoWidth || 640;
      workCanvas.height = vid.videoHeight || 360;
      const ctx = workCanvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');

      const tracker = new SimpleIoUTracker();
      const timeline: VideoTimelinePoint[] = [];

      for (let i = 0; i < totalFrames; i++) {
        if (cancelSamplingRef.current) break;
        const t = Math.min(vid.duration - 0.05, i * stepSec);
        vid.currentTime = t;
        await new Promise<void>((resolve) => {
          const onSeek = () => {
            vid.removeEventListener('seeked', onSeek);
            resolve();
          };
          vid.addEventListener('seeked', onSeek);
        });

        ctx.drawImage(vid, 0, 0, workCanvas.width, workCanvas.height);
        let raw: FrameRawDetection[] = [];
        if (yoloEndpointUrl.trim()) {
          try {
            raw = await detectWithCustomYoloEndpoint(yoloEndpointUrl.trim(), workCanvas);
            setEngineUsed('custom-yolo-endpoint');
          } catch {
            raw = await detectWithLocalCoco(workCanvas, (pct, stage) =>
              setModelProgress({ pct, stage })
            );
            setEngineUsed('tfjs-coco-ssd');
          }
        } else {
          raw = await detectWithLocalCoco(workCanvas, (pct, stage) =>
            setModelProgress({ pct, stage })
          );
          setEngineUsed('tfjs-coco-ssd');
        }
        setModelProgress(null);

        const tracked = tracker.assign(i, raw);
        timeline.push({ time_sec: Number(t.toFixed(2)), count: tracked.length, boxes: tracked });
        setVideoProgress(Math.round(((i + 1) / totalFrames) * 100));
      }

      setVideoTimeline(timeline);
      setUniqueObjectsCount(tracker.uniqueCount);
    } catch (err) {
      setErrorMsg(`Video analysis failed: ${(err as Error).message}`);
    } finally {
      setVideoSampling(false);
    }
  };

  const handleExportAnnotatedVideo = async () => {
    const vid = videoRef.current;
    if (!vid || !canExportAnnotatedVideo) return;
    setExportingVideo(true);
    try {
      const recCanvas = document.createElement('canvas');
      recCanvas.width = vid.videoWidth || 640;
      recCanvas.height = vid.videoHeight || 360;
      const ctx = recCanvas.getContext('2d')!;
      const stream = recCanvas.captureStream(15);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      vid.currentTime = 0;
      recorder.start();
      await vid.play();

      await new Promise<void>((resolve) => {
        const drawStep = () => {
          ctx.drawImage(vid, 0, 0, recCanvas.width, recCanvas.height);
          const t = vid.currentTime;
          const pt = videoTimeline.find((p) => Math.abs(p.time_sec - t) <= 0.6);
          if (pt) drawDetectionsOnCanvas(ctx, pt.boxes);
          if (vid.ended || vid.paused) {
            recorder.stop();
            resolve();
            return;
          }
          requestAnimationFrame(drawStep);
        };
        vid.onended = () => {
          if (recorder.state !== 'inactive') recorder.stop();
          resolve();
        };
        requestAnimationFrame(drawStep);
      });

      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });

      const blob = new Blob(chunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `annotated_${fileName.replace(/\.[^.]+$/, '')}.webm`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(`Video export unavailable on this browser: ${(err as Error).message}`);
    } finally {
      setExportingVideo(false);
    }
  };

  const handleAddToCaseFile = () => {
    const ts = exifInfo?.timestamp || new Date().toISOString();
    const resolvedExifLat = exifInfo?.lat;
    const resolvedExifLon = exifInfo?.lon;
    const manualLat = pickedCoords?.lat;
    const manualLon = pickedCoords?.lon;

    const detectionsToAdd: Detection[] = [];

    const resolveLocation = (
      bbox: [number, number, number, number],
      timeSec?: number
    ): {
      lat: number | null;
      lon: number | null;
      radius: number | null;
      status: Detection['location_status'];
      zoneId: string;
    } => {
      if (telemetryRows.length > 0) {
        const row = matchTelemetryByTimeOrIndex(telemetryRows, timeSec, ts);
        if (row) {
          const u = (bbox[0] + bbox[2]) / 2;
          const v = (bbox[1] + bbox[3]) / 2;
          const proj = pixelToGroundLatLon({
            u,
            v,
            uav_lat: row.lat,
            uav_lon: row.lon,
            uav_alt_m: row.altitude_m,
            yaw_deg: row.yaw_deg,
            pitch_deg: row.pitch_deg,
            roll_deg: row.roll_deg,
            focal_length_mm: row.focal_length_mm,
            sensor_width_mm: row.sensor_width_mm,
            img_w: photoDims.w || row.img_w,
            img_h: photoDims.h || row.img_h,
            ground_elev_m: 3.0,
          });
          return {
            lat: proj.lat,
            lon: proj.lon,
            radius: proj.radius_m,
            status: 'georeferenced',
            zoneId: nearestZoneId(proj.lat, proj.lon),
          };
        }
      }
      if (manualLat !== undefined && manualLon !== undefined) {
        return {
          lat: manualLat,
          lon: manualLon,
          radius: 15,
          status: 'manually_placed',
          zoneId: nearestZoneId(manualLat, manualLon),
        };
      }
      if (resolvedExifLat !== undefined && resolvedExifLon !== undefined) {
        return {
          lat: resolvedExifLat,
          lon: resolvedExifLon,
          radius: 12,
          status: 'exif_gps',
          zoneId: nearestZoneId(resolvedExifLat, resolvedExifLon),
        };
      }
      return {
        lat: null,
        lon: null,
        radius: null,
        status: 'unlocated',
        zoneId: caseFile.zones[0]?.zone_id || 'zone-velachery',
      };
    };

    if (mode === 'photo') {
      photoDetections.forEach((d, idx) => {
        const loc = resolveLocation(d.bbox);
        detectionsToAdd.push({
          id: `USR-${Date.now().toString().slice(-4)}-${idx + 1}`,
          class: d.class,
          confidence: d.confidence,
          bbox: d.bbox,
          frame_id: 1,
          zone_id: loc.zoneId,
          lat: loc.lat,
          lon: loc.lon,
          error_radius_m: loc.radius,
          location_status: loc.status,
          count: 1,
          engine: engineUsed,
          source: 'User scene photo',
          source_filename: fileName,
          low_confidence_flag: d.confidence < 0.65,
          timestamp: ts,
          ai_estimated: d.ai_estimated,
        });
      });
    } else if (mode === 'video') {
      const seenTracks = new Set<number>();
      videoTimeline.forEach((pt) => {
        pt.boxes.forEach((b) => {
          if (seenTracks.has(b.trackId)) return;
          seenTracks.add(b.trackId);
          const loc = resolveLocation(b.bbox, pt.time_sec);
          detectionsToAdd.push({
            id: `VID-${Date.now().toString().slice(-4)}-T${b.trackId}`,
            class: b.class,
            confidence: b.confidence,
            bbox: b.bbox,
            frame_id: Math.round(pt.time_sec * sampleFps) + 1,
            video_time: pt.time_sec,
            zone_id: loc.zoneId,
            lat: loc.lat,
            lon: loc.lon,
            error_radius_m: loc.radius,
            location_status: loc.status,
            count: 1,
            engine: engineUsed,
            source: 'User scene video',
            source_filename: fileName,
            low_confidence_flag: b.confidence < 0.65,
            timestamp: ts,
          });
        });
      });
    }

    const repLat = detectionsToAdd.find((d) => d.lat !== null)?.lat ?? manualLat ?? resolvedExifLat ?? caseFile.zones[0].lat;
    const repLon = detectionsToAdd.find((d) => d.lon !== null)?.lon ?? manualLon ?? resolvedExifLon ?? caseFile.zones[0].lon;
    const repZone = detectionsToAdd[0]?.zone_id || nearestZoneId(repLat, repLon);
    const primaryClass = detectionsToAdd[0]?.class || 'scene_observation';

    const fieldReport: FieldReport = {
      id: `REP-USR-${Date.now().toString().slice(-4)}`,
      zone_id: repZone,
      lat: repLat,
      lon: repLon,
      time: ts,
      photo_count: 1,
      reporter_trust_weight: 0.75,
      detected_class: primaryClass,
      summary:
        aiSummary ||
        `Analysed ${mode} (${fileName}) via ${engineUsed}: ${
          mode === 'video' ? `${uniqueObjectsCount} unique objects` : `${detectionsToAdd.length} detections`
        }.`,
      source: 'scene_analysis',
      status: 'active',
      independent_group_id: `usr-${Date.now()}`,
      exif_meta: exifInfo
        ? {
            camera: exifInfo.camera,
            timestamp: exifInfo.timestamp,
            orientation: exifInfo.orientation,
            hasGps: exifInfo.lat !== undefined,
          }
        : undefined,
    };

    onCommitScene({
      detections: detectionsToAdd,
      fieldReport,
      logSummary: `Scene Analysis (${engineUsed}) processed ${fileName}: added ${detectionsToAdd.length} detections + 1 field report (cannot raise band alone without 2nd independent report within 500 m).`,
    });
    onClose();
  };

  const uniqueClasses = Array.from(new Set(photoDetections.map((d) => d.class)));
  const hasPhotoLocation = Boolean(exifInfo?.lat !== undefined || pickedCoords || telemetryRows.length > 0);

  return (
    <div className="fixed inset-0 z-[1000] bg-black/55 backdrop-blur-sm flex items-center justify-center p-3 md:p-6">
      <div className="w-full max-w-4xl max-h-[92vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2 font-display">
              <Camera className="w-4 h-4 text-teal-700" />
              Analyse a Scene (Photo or Video)
            </h2>
            <p className="text-xs text-slate-500">
              Built-in model detects people and vehicles only · Max 50 MB · People boxes are anonymous.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Upload Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <label className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer hover:bg-slate-800 flex items-center gap-1.5">
              <Upload className="w-4 h-4" />
              Upload Photo / Video
              <input
                type="file"
                accept="image/jpeg,image/png,image/heic,image/heif,video/mp4,video/quicktime,video/webm"
                onChange={handleFileSelected}
                className="hidden"
              />
            </label>

            <label className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-medium cursor-pointer hover:bg-slate-50 flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-teal-700" />
              Take Photo
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileSelected}
                className="hidden"
              />
            </label>

            <label className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium cursor-pointer hover:bg-slate-50 flex items-center gap-1.5">
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {telemetryName ? `Telemetry: ${telemetryName}` : 'Optional Telemetry CSV'}
              <input type="file" accept=".csv,text/csv" onChange={handleTelemetryCsv} className="hidden" />
            </label>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {errorMsg}
            </div>
          )}

          {modelProgress && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
              <div className="flex justify-between font-medium text-slate-800">
                <span>{modelProgress.stage}</span>
                <span className="font-mono">{modelProgress.pct}%</span>
              </div>
              <div className="w-full h-2 rounded bg-slate-200 overflow-hidden">
                <div className="h-full bg-teal-700 transition-all" style={{ width: `${modelProgress.pct}%` }} />
              </div>
            </div>
          )}

          {/* PHOTO WORKSPACE */}
          {mode === 'photo' && mediaUrl && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 space-y-2">
                <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-950">
                  <img
                    ref={imgRef}
                    src={mediaUrl}
                    alt="Uploaded disaster scene"
                    onLoad={(e) => {
                      const el = e.currentTarget;
                      setPhotoDims({ w: el.naturalWidth, h: el.naturalHeight });
                      runPhotoInference(el);
                    }}
                    className="w-full h-auto block"
                  />
                  <canvas
                    ref={photoCanvasRef}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  />
                </div>

                {/* Class toggles */}
                {uniqueClasses.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-500">Classes:</span>
                    {uniqueClasses.map((cls) => {
                      const hidden = hiddenClasses.has(cls);
                      return (
                        <button
                          key={cls}
                          type="button"
                          onClick={() => {
                            const next = new Set(hiddenClasses);
                            if (hidden) next.delete(cls);
                            else next.add(cls);
                            setHiddenClasses(next);
                          }}
                          className={`px-2.5 py-1 rounded border text-[11px] font-medium flex items-center gap-1.5 ${
                            hidden ? 'bg-slate-100 text-slate-400 border-slate-200' : 'bg-white text-slate-900 border-slate-300'
                          }`}
                        >
                          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: classColor(cls) }} />
                          {cls}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 space-y-3">
                {/* Location & EXIF Card */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                  <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-teal-700" />
                    Location & EXIF
                  </div>
                  {telemetryRows.length > 0 ? (
                    <div className="text-emerald-800">
                      Ray-to-ground georeferencing via {telemetryName} ({telemetryRows.length} rows).
                    </div>
                  ) : pickedCoords ? (
                    <div className="text-teal-800 font-mono">
                      Manually placed: {pickedCoords.lat}, {pickedCoords.lon}
                    </div>
                  ) : exifInfo?.lat !== undefined ? (
                    <div className="text-slate-800 font-mono">
                      EXIF GPS: {exifInfo.lat}, {exifInfo.lon}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="text-amber-800">
                        No GPS in photo — detections will be marked &ldquo;unlocated&rdquo; unless placed on map.
                      </div>
                      <button
                        type="button"
                        onClick={onRequestMapPick}
                        className="min-h-[34px] px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-100"
                      >
                        Tap map to set location
                      </button>
                    </div>
                  )}
                  {exifInfo?.camera && <div className="text-slate-500">Camera: {exifInfo.camera}</div>}
                  {exifInfo?.timestamp && <div className="text-slate-500">Captured: {exifInfo.timestamp}</div>}
                </div>

                {/* Deep Analysis Button (Gemini Vision with privacy confirm) */}
                <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      Engine: <span className="font-mono">{engineUsed}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setAiConfirmOpen(true)}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-50 flex items-center gap-1"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-teal-700" />
                      Deep analysis (flood/damage)
                    </button>
                  </div>
                  {aiSummary && (
                    <div className="rounded bg-amber-50 border border-amber-200 p-2 text-amber-950">
                      {aiSummary}
                    </div>
                  )}
                </div>

                {/* Detections List */}
                <div className="rounded-xl border border-slate-200 p-3 space-y-2 max-h-56 overflow-y-auto">
                  <div className="font-semibold text-slate-900">
                    Detections ({photoDetections.length})
                  </div>
                  {photoDetections.length === 0 ? (
                    <div className="text-slate-500">No objects detected above confidence threshold.</div>
                  ) : (
                    photoDetections.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setHighlightedId(d.id === highlightedId ? null : d.id)}
                        className={`w-full text-left px-2.5 py-1.5 rounded border flex items-center justify-between ${
                          highlightedId === d.id
                            ? 'border-teal-700 bg-teal-50'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <span className="font-medium text-slate-900">
                          {d.id} · {d.class}
                        </span>
                        <span className="font-mono text-slate-600">{Math.round(d.confidence * 100)}%</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* VIDEO WORKSPACE */}
          {mode === 'video' && mediaUrl && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center gap-2">
                  <Film className="w-4 h-4 text-teal-700" />
                  <span className="font-semibold text-slate-900">{fileName}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="fps-select" className="text-slate-700">Sample rate:</label>
                  <select
                    id="fps-select"
                    value={sampleFps}
                    onChange={(e) => setSampleFps(Number(e.target.value))}
                    disabled={videoSampling}
                    className="min-h-[32px] rounded border border-slate-300 bg-white px-2"
                  >
                    <option value={0.5}>0.5 fps</option>
                    <option value={1}>1 fps (default)</option>
                    <option value={2}>2 fps</option>
                  </select>
                  {videoSampling ? (
                    <button
                      type="button"
                      onClick={() => {
                        cancelSamplingRef.current = true;
                      }}
                      className="min-h-[34px] px-3 py-1 rounded bg-red-600 text-white font-medium"
                    >
                      Cancel ({videoProgress}%)
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={runVideoSampling}
                      className="min-h-[34px] px-3 py-1 rounded bg-teal-700 text-white font-semibold hover:bg-teal-800"
                    >
                      Analyse Frames (max 300)
                    </button>
                  )}
                </div>
              </div>

              <div className="relative aspect-video max-h-[340px] mx-auto rounded-xl overflow-hidden bg-black border border-slate-200">
                <video ref={videoRef} src={mediaUrl} controls playsInline className="w-full h-full object-contain" />
                <canvas ref={videoCanvasRef} className="absolute inset-0 w-full h-full pointer-events-none object-contain" />
              </div>

              {videoTimeline.length > 0 && (
                <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      Unique objects tracked (IoU): <span className="font-mono text-teal-700">{uniqueObjectsCount}</span> across {videoTimeline.length} frames
                    </span>
                    {canExportAnnotatedVideo && (
                      <button
                        type="button"
                        disabled={exportingVideo}
                        onClick={handleExportAnnotatedVideo}
                        className="min-h-[34px] px-3 py-1 rounded border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-50 flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {exportingVideo ? 'Recording WebM...' : 'Export annotated video'}
                      </button>
                    )}
                  </div>
                  <div className="flex items-end gap-1 h-12 pt-2 overflow-x-auto">
                    {videoTimeline.map((pt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        title={`${pt.time_sec}s: ${pt.count} objects`}
                        onClick={() => {
                          if (videoRef.current) videoRef.current.currentTime = pt.time_sec;
                        }}
                        className="flex-1 min-w-[6px] bg-teal-600 hover:bg-teal-800 rounded-t"
                        style={{ height: `${Math.max(12, Math.min(100, pt.count * 22))}%` }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === 'idle' && (
            <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-2">
              <Camera className="w-9 h-9 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-800">
                Upload a disaster photo or video to detect people, vehicles, or hazards
              </div>
              <p className="text-slate-500 max-w-md mx-auto">
                Runs directly on your device using TensorFlow.js coco-ssd. Optional telemetry CSV projects pixel boxes onto the Chennai map.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            {mode !== 'idle' && !hasPhotoLocation
              ? 'Detections without GPS or map placement export with geometry: null.'
              : 'Adding a scene creates 1 field observation (2+ within 500 m required to raise a band).'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={mode === 'idle' || videoSampling}
              onClick={handleAddToCaseFile}
              className="min-h-[38px] px-4 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-40 flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              Add to Case File
            </button>
          </div>
        </div>

        {/* Explicit Privacy Confirmation for Cloud Gemini Vision (Item 16a/f) */}
        {aiConfirmOpen && (
          <div className="fixed inset-0 z-[1100] bg-black/50 flex items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 p-5 shadow-xl space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Send frame for cloud Deep Analysis?</h4>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    A resized copy of this single frame will be sent to the cloud AI vision model to assess floodwater and building damage. Results are labeled <strong>AI-estimated, less precise than a trained detector</strong>.
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAiConfirmOpen(false)}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                >
                  Stay local
                </button>
                <button
                  type="button"
                  onClick={handleDeepAnalysisConfirm}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                >
                  Confirm & Analyse
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
