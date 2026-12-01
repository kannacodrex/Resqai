import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  Film,
  Target,
  Upload,
  XCircle,
} from 'lucide-react';
import type { CaseFile, Detection, GcpInputRecord, GeorefEval } from '../types/resq.ts';
import { SAMPLE_GCP_EVALUATION } from '../data/sampleCaseData.ts';
import { evaluateGeorefRecords } from '../engine/georef.ts';
import { drawDetectionsOnCanvas } from '../engine/sceneDetector.ts';
import { exportDetectionsCSV, exportDetectionsGeoJSON } from '../utils/exportReports.ts';

interface DetectionsViewProps {
  caseFile: CaseFile;
  georefEval: GeorefEval;
  onUpdateGeorefEval: (evalData: GeorefEval) => void;
  includeExifOnExport: boolean;
  onOpenSceneAnalyse: () => void;
}

interface VideoFrameBox {
  time_sec: number;
  class: string;
  confidence: number;
  bbox: [number, number, number, number];
  id?: string;
  ai_estimated?: boolean;
}

export const DetectionsView: React.FC<DetectionsViewProps> = ({
  caseFile,
  georefEval,
  onUpdateGeorefEval,
  includeExifOnExport,
  onOpenSceneAnalyse,
}) => {
  const [classFilter, setClassFilter] = useState<string>('all');
  const [zoneFilter, setZoneFilter] = useState<string>('all');
  const [georefError, setGeorefError] = useState<string | null>(null);

  // User-supplied annotated video state (Item 9: NO fake preloaded video!)
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState<string>('');
  const [videoBoxes, setVideoBoxes] = useState<VideoFrameBox[]>([]);
  const [videoJsonError, setVideoJsonError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const classes = useMemo(() => {
    const s = new Set(caseFile.detections.map((d) => d.class));
    return ['all', ...Array.from(s)];
  }, [caseFile.detections]);

  const filteredDetections = useMemo(() => {
    return caseFile.detections.filter((d) => {
      if (classFilter !== 'all' && d.class !== classFilter) return false;
      if (zoneFilter !== 'all' && d.zone_id !== zoneFilter) return false;
      return true;
    });
  }, [caseFile.detections, classFilter, zoneFilter]);

  // Sync user-supplied video overlay canvas with video.currentTime
  useEffect(() => {
    const vid = videoRef.current;
    const canvas = canvasRef.current;
    if (!vid || !canvas || !videoUrl) return;

    let rafId = 0;
    const render = () => {
      if (vid.videoWidth > 0 && vid.videoHeight > 0) {
        if (canvas.width !== vid.videoWidth || canvas.height !== vid.videoHeight) {
          canvas.width = vid.videoWidth;
          canvas.height = vid.videoHeight;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          const t = vid.currentTime;
          // Use explicit user JSON boxes if loaded, else any detections in caseFile matching video_time
          const activeBoxes =
            videoBoxes.length > 0
              ? videoBoxes.filter((b) => Math.abs(b.time_sec - t) <= 0.6)
              : caseFile.detections
                  .filter((d) => d.video_time !== undefined && Math.abs(d.video_time - t) <= 0.6)
                  .map((d) => ({
                    id: d.id,
                    class: d.class,
                    confidence: d.confidence,
                    bbox: d.bbox,
                    ai_estimated: d.ai_estimated,
                  }));
          drawDetectionsOnCanvas(ctx, activeBoxes);
        }
      }
      if (!vid.paused && !vid.ended) {
        rafId = requestAnimationFrame(render);
      }
    };

    const onEvent = () => render();
    vid.addEventListener('play', onEvent);
    vid.addEventListener('seeked', onEvent);
    vid.addEventListener('timeupdate', onEvent);
    vid.addEventListener('loadedmetadata', onEvent);

    return () => {
      cancelAnimationFrame(rafId);
      vid.removeEventListener('play', onEvent);
      vid.removeEventListener('seeked', onEvent);
      vid.removeEventListener('timeupdate', onEvent);
      vid.removeEventListener('loadedmetadata', onEvent);
    };
  }, [videoUrl, videoBoxes, caseFile.detections]);

  const handleVideoFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(URL.createObjectURL(file));
    setVideoName(file.name);
  };

  const handleVideoDetectionsJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVideoJsonError(null);
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const arr = Array.isArray(raw) ? raw : Array.isArray(raw.detections) ? raw.detections : [];
      const parsed: VideoFrameBox[] = arr
        .filter((x: any) => x && Array.isArray(x.bbox) && x.bbox.length === 4)
        .map((x: any) => ({
          id: x.id ? String(x.id) : undefined,
          time_sec: Number(x.video_time ?? x.time_sec ?? x.timestamp_sec ?? 0),
          class: String(x.class || 'object'),
          confidence: Number(x.confidence ?? 0.8),
          bbox: [Number(x.bbox[0]), Number(x.bbox[1]), Number(x.bbox[2]), Number(x.bbox[3])],
          ai_estimated: Boolean(x.ai_estimated),
        }));
      setVideoBoxes(parsed);
    } catch (err) {
      setVideoJsonError(`Invalid detections JSON: ${(err as Error).message}`);
    }
  };

  const handleGeorefUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setGeorefError(null);
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as GcpInputRecord[];
      onUpdateGeorefEval(evaluateGeorefRecords(parsed, false));
    } catch (err) {
      setGeorefError((err as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Exports */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 font-display">
            Detections & Georeferencing (Sample data + Uploaded scenes)
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Sample UAV detections are labeled <span className="font-mono">sample-data</span> · People records store anonymous counts &amp; boxes only.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenSceneAnalyse}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Camera className="w-4 h-4" />
            Analyse a scene
          </button>
          <button
            type="button"
            onClick={() => exportDetectionsGeoJSON(filteredDetections, includeExifOnExport)}
            className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileJson className="w-3.5 h-3.5" />
            Export GeoJSON
          </button>
          <button
            type="button"
            onClick={() => exportDetectionsCSV(filteredDetections)}
            className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Filters & Detections Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <label htmlFor="det-class-filter" className="font-medium text-slate-700">Class:</label>
            <select
              id="det-class-filter"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
            >
              {classes.map((c) => (
                <option key={c} value={c}>{c === 'all' ? 'All classes' : c}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <label htmlFor="det-zone-filter" className="font-medium text-slate-700">Zone:</label>
            <select
              id="det-zone-filter"
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
            >
              <option value="all">All zones</option>
              {caseFile.zones.map((z) => (
                <option key={z.zone_id} value={z.zone_id}>{z.zone_name}</option>
              ))}
            </select>
          </div>
          <span className="text-slate-500 font-mono">Showing {filteredDetections.length} detections</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-2.5">ID</th>
                <th className="py-2.5 px-2.5">Class</th>
                <th className="py-2.5 px-2.5">Conf</th>
                <th className="py-2.5 px-2.5">BBox [x1,y1,x2,y2]</th>
                <th className="py-2.5 px-2.5">Lat / Lon</th>
                <th className="py-2.5 px-2.5">Radius</th>
                <th className="py-2.5 px-2.5">Frame</th>
                <th className="py-2.5 px-2.5">Engine</th>
                <th className="py-2.5 px-2.5">Source / Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredDetections.map((d: Detection) => (
                <tr key={d.id} className="hover:bg-slate-50">
                  <td className="py-2 px-2.5 font-mono font-semibold text-slate-900">{d.id}</td>
                  <td className="py-2 px-2.5">
                    <span className="font-medium text-slate-900">{d.class}</span>
                    {d.ai_estimated && (
                      <div className="text-[10px] text-amber-800">AI-estimated</div>
                    )}
                  </td>
                  <td className="py-2 px-2.5 font-mono tabular-nums">{Math.round(d.confidence * 100)}%</td>
                  <td className="py-2 px-2.5 font-mono text-[11px] text-slate-600">
                    [{d.bbox.join(', ')}]
                  </td>
                  <td className="py-2 px-2.5 font-mono text-[11px] tabular-nums">
                    {d.lat !== null && d.lon !== null ? (
                      `${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}`
                    ) : (
                      <span className="text-amber-800 font-sans font-medium">unlocated</span>
                    )}
                  </td>
                  <td className="py-2 px-2.5 font-mono tabular-nums">
                    {d.error_radius_m !== null ? `${d.error_radius_m} m` : '—'}
                  </td>
                  <td className="py-2 px-2.5 font-mono">
                    {d.video_time !== undefined ? `${d.video_time.toFixed(1)}s` : `#${d.frame_id}`}
                  </td>
                  <td className="py-2 px-2.5 font-mono text-[11px] text-slate-700">{d.engine}</td>
                  <td className="py-2 px-2.5 text-[11px] text-slate-600">
                    <div>{d.source}</div>
                    <div className="font-mono text-slate-400">{d.timestamp.slice(11, 19)}Z</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom 2-Column Row: User-Supplied Video Slot (Item 9) & Honest Georeferencing Accuracy Card (Item 10) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* User-Supplied Annotated Video Player */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Film className="w-4 h-4 text-teal-700" />
                Annotated Video Slot (User-Supplied)
              </h3>
              <p className="text-xs text-slate-500">
                Plays local MP4/WebM with synced bounding-box canvas overlay. No pre-baked video.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <label className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium cursor-pointer hover:bg-slate-800 flex items-center gap-1">
                <Upload className="w-3.5 h-3.5" />
                Load video
                <input type="file" accept="video/mp4,video/webm,video/quicktime" onChange={handleVideoFileSelect} className="hidden" />
              </label>
              <label className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 cursor-pointer hover:bg-slate-50 flex items-center gap-1">
                <FileJson className="w-3.5 h-3.5" />
                Boxes JSON
                <input type="file" accept=".json,application/json" onChange={handleVideoDetectionsJson} className="hidden" />
              </label>
            </div>
          </div>

          {videoJsonError && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">
              {videoJsonError}
            </div>
          )}

          {!videoUrl ? (
            <div className="aspect-video rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center p-6 text-center space-y-2">
              <Film className="w-8 h-8 text-slate-400" />
              <div className="text-sm font-semibold text-slate-800">Load annotated video</div>
              <p className="text-xs text-slate-500 max-w-xs">
                Select an MP4/WebM UAV clip (and optional timestamped detections JSON) or use &ldquo;Analyse a scene&rdquo; to detect objects in-browser.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="relative aspect-video rounded-lg overflow-hidden bg-black border border-slate-200">
                <video
                  ref={videoRef}
                  src={videoUrl}
                  controls
                  playsInline
                  className="w-full h-full object-contain"
                />
                <canvas
                  ref={canvasRef}
                  className="absolute inset-0 w-full h-full pointer-events-none object-contain"
                />
              </div>
              <div className="text-[11px] text-slate-500 flex justify-between">
                <span>Loaded: {videoName}</span>
                <span>{videoBoxes.length ? `${videoBoxes.length} timed boxes` : 'Synced to scene detections'}</span>
              </div>
            </div>
          )}
        </div>

        {/* Honest Georeferencing Accuracy Card (Item 10) */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Target className="w-4 h-4 text-teal-700" />
                Georeferencing Accuracy Evaluation
              </h3>
              <p className="text-xs text-slate-500">
                Computes Haversine error per GCP against target ≤ 10.0 m.
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <label className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium cursor-pointer hover:bg-slate-800 flex items-center gap-1">
                <Upload className="w-3.5 h-3.5" />
                Load georef_results.json
                <input type="file" accept=".json,application/json" onChange={handleGeorefUpload} className="hidden" />
              </label>
              <button
                type="button"
                onClick={() => {
                  setGeorefError(null);
                  onUpdateGeorefEval(evaluateGeorefRecords(SAMPLE_GCP_EVALUATION, true));
                }}
                className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                Load sample file (Sample data)
              </button>
            </div>
          </div>

          {georefError && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">
              {georefError}
            </div>
          )}

          {!georefEval.loaded ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
              <div className="font-semibold text-slate-800">No evaluation loaded</div>
              <p className="text-slate-600">
                Upload a JSON file matching this expected schema (no hard-coded accuracy numbers are shown before evaluation):
              </p>
              <pre className="rounded bg-slate-900 text-slate-100 p-2.5 text-[11px] font-mono overflow-x-auto">
{`[
  {
    "gcp_id": "GCP-01",
    "est_lat": 13.009872,
    "est_lon": 80.242921,
    "true_lat": 13.009840,
    "true_lon": 80.242965
  }
]`}
              </pre>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <div className="text-slate-500">Mean Error</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {georefEval.mean_error_m} m
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <div className="text-slate-500">Median Error</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {georefEval.median_error_m} m
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <div className="text-slate-500">Max Error</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {georefEval.max_error_m} m
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <div className="text-slate-500">Target 10 m</div>
                  <div
                    className={`text-sm font-bold mt-0.5 flex items-center gap-1 ${
                      georefEval.passes_target ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {georefEval.passes_target ? (
                      <><CheckCircle2 className="w-4 h-4" /> PASS</>
                    ) : (
                      <><XCircle className="w-4 h-4" /> FAIL</>
                    )}
                  </div>
                </div>
              </div>

              {georefEval.is_sample && (
                <div className="text-[11px] text-amber-800 font-medium">
                  Showing Sample data evaluation ({georefEval.gcp_results.length} GCPs).
                </div>
              )}

              <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                    <tr>
                      <th className="py-1.5 px-2">GCP</th>
                      <th className="py-1.5 px-2">Estimated</th>
                      <th className="py-1.5 px-2">Ground Truth</th>
                      <th className="py-1.5 px-2 text-right">Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {georefEval.gcp_results.map((r) => (
                      <tr key={r.gcp_id}>
                        <td className="py-1.5 px-2 font-mono font-semibold">{r.gcp_id}</td>
                        <td className="py-1.5 px-2 font-mono">{r.est_lat.toFixed(5)}, {r.est_lon.toFixed(5)}</td>
                        <td className="py-1.5 px-2 font-mono">{r.true_lat.toFixed(5)}, {r.true_lon.toFixed(5)}</td>
                        <td className="py-1.5 px-2 font-mono text-right font-semibold">{r.error_m} m</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
