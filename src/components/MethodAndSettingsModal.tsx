import React, { useState } from 'react';
import { BookOpen, RotateCcw, Settings, Shield, X } from 'lucide-react';
import {
  DEFAULT_RISK_WEIGHTS,
  type AppSettings,
  type CaseFile,
  type RiskWeights,
} from '../types/resq.ts';

interface MethodAndSettingsModalProps {
  initialTab: 'method' | 'settings';
  caseFile: CaseFile;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onClose: () => void;
}

export const MethodAndSettingsModal: React.FC<MethodAndSettingsModalProps> = ({
  initialTab,
  caseFile,
  settings,
  onUpdateSettings,
  onClose,
}) => {
  const [tab, setTab] = useState<'method' | 'settings'>(initialTab);
  const [weightsDraft, setWeightsDraft] = useState<RiskWeights>(settings.riskWeights);

  const applyWeights = (nextW: RiskWeights) => {
    setWeightsDraft(nextW);
    onUpdateSettings({ ...settings, riskWeights: nextW });
  };

  const weightKeys: Array<[keyof RiskWeights, string]> = [
    ['hazard', 'Hazard (damage & flood)'],
    ['exposure', 'Exposure (people at risk)'],
    ['vulnerability', 'Vulnerability (drainage & elderly)'],
    ['accessibility', 'Accessibility (road cutoff)'],
    ['time', 'Time pressure (time to critical)'],
  ];

  const totalDraft =
    weightsDraft.hazard +
    weightsDraft.exposure +
    weightsDraft.vulnerability +
    weightsDraft.accessibility +
    weightsDraft.time;

  return (
    <div className="fixed inset-0 z-[1000] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[88vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('method')}
              className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 ${
                tab === 'method' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Method & Validation
            </button>
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 ${
                tab === 'settings' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              Settings
            </button>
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
        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {tab === 'method' ? (
            <>
              {/* Editable Risk Weights & Sensitivity (Item 2) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Prioritisation Index Weights (Editable)
                    </h3>
                    <p className="text-slate-500">
                      Prioritisation index, not a calibrated probability. Normalized sum = {totalDraft.toFixed(2)}.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => applyWeights(DEFAULT_RISK_WEIGHTS)}
                    className="min-h-[32px] px-2.5 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                </div>

                <div className="space-y-2 rounded-xl border border-slate-200 p-3 bg-slate-50">
                  {weightKeys.map(([key, label]) => (
                    <div key={key} className="grid grid-cols-12 items-center gap-2">
                      <label htmlFor={`w-${key}`} className="col-span-5 text-slate-800 font-medium">
                        {label}
                      </label>
                      <input
                        id={`w-${key}`}
                        type="range"
                        min={0.05}
                        max={0.6}
                        step={0.02}
                        value={weightsDraft[key]}
                        onChange={(e) =>
                          applyWeights({ ...weightsDraft, [key]: Number(e.target.value) })
                        }
                        className="col-span-5 accent-teal-700"
                      />
                      <span className="col-span-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {Math.round((weightsDraft[key] / Math.max(0.01, totalDraft)) * 100)}%
                      </span>
                    </div>
                  ))}
                </div>

                {/* Sensitivity summary */}
                <div className="rounded-lg border border-slate-200 p-3 space-y-1">
                  <div className="font-semibold text-slate-900">Sensitivity Note (±20% weight shift)</div>
                  {caseFile.zones.map((z) => (
                    <div key={z.zone_id} className="flex justify-between gap-2 text-[11px] text-slate-700">
                      <span className="font-medium">#{z.rank} {z.zone_name.split('—')[0].trim()}</span>
                      <span className={z.sensitivity.rank_changes ? 'text-amber-800 font-medium' : 'text-slate-500'}>
                        {z.sensitivity.details}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Computed Confidence Formula (Item 3) */}
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">Computed Confidence & Range Formula</h3>
                <p className="text-slate-700 leading-relaxed">
                  Confidence (0–100) is computed per zone from independent sources present (satellite, drone, rain, road data, field reports), how many agree within ±1 Risk band, and average source age:
                </p>
                <div className="rounded bg-slate-900 text-slate-100 p-2 font-mono text-[11px]">
                  confidence = clamp(22, 96, 25 + (sources/5)*35 + (agreeing/sources)*30 - max(0, (avg_age_min - 15)*0.22))
                  <br />
                  range_half_width = clamp(4, 15, round(18 - (confidence/100)*14))
                </div>
              </div>

              {/* Validation Placeholder Table (Item 2) */}
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                <h3 className="text-sm font-bold text-slate-900">External Validation Status</h3>
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1.5">Benchmark</th>
                      <th className="py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="py-2 font-medium text-slate-800">Rank agreement with labelled damage data (xBD)</td>
                      <td className="py-2 font-mono text-amber-800">not yet run</td>
                    </tr>
                    <tr>
                      <td className="py-2 font-medium text-slate-800">Time-to-Critical forecast uncertainty</td>
                      <td className="py-2 text-slate-700">Screening estimate (rainfall ×0.8 to ×1.2 bounds)</td>
                    </tr>
                    <tr>
                      <td className="py-2 font-medium text-slate-800">Hindi alert translations</td>
                      <td className="py-2 text-amber-800">Needs review by a native speaker</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Privacy & Data Handling (Item 14) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-teal-700" />
                  Privacy & Data Handling
                </h3>
                <ul className="list-disc pl-4 space-y-1 text-slate-700">
                  <li>People detections store anonymous counts and bounding boxes only (no faces, names, or identities).</li>
                  <li>Responder location (&ldquo;Locate me&rdquo;) stays strictly in browser memory and is never sent or stored.</li>
                  <li>EXIF metadata is stripped on export/share unless explicitly opted in under Settings.</li>
                  <li>Preloaded zones, imagery comparisons, and baseline detections are clearly marked as Sample data.</li>
                </ul>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {/* Analyst View Toggle (Item 1) */}
              <div className="rounded-xl border border-slate-200 p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900">Analyst view</div>
                  <p className="text-slate-600 mt-0.5">
                    Shows the &ldquo;How this was decided&rdquo; tab with full pipeline logs, inputs, outputs, and field report reject controls.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.analystView}
                  onChange={(e) => onUpdateSettings({ ...settings, analystView: e.target.checked })}
                  className="w-5 h-5 accent-teal-700 shrink-0"
                />
              </div>

              {/* Custom YOLO Endpoint URL (Item 16a) */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                <label htmlFor="yolo-url" className="block text-sm font-semibold text-slate-900">
                  Custom YOLO Detection Endpoint URL (Optional)
                </label>
                <p className="text-slate-600">
                  If set, &ldquo;Analyse a scene&rdquo; sends frames here via HTTP POST before falling back to the built-in browser detector.
                </p>
                <input
                  id="yolo-url"
                  type="url"
                  placeholder="https://your-yolo-server.example/detect"
                  value={settings.yoloEndpointUrl}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, yoloEndpointUrl: e.target.value })
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                />
              </div>

              {/* Include EXIF Toggle (Item 16g) */}
              <div className="rounded-xl border border-slate-200 p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900">Include EXIF metadata in exports</div>
                  <p className="text-slate-600 mt-0.5">
                    Off by default. When off, original filenames and camera EXIF fields are stripped when exporting GeoJSON.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.includeExifOnExport}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, includeExifOnExport: e.target.checked })
                  }
                  className="w-5 h-5 accent-teal-700 shrink-0"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
