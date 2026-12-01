import React, { useState } from 'react';
import { CloudRain, Navigation, RefreshCw, Sparkles, Truck } from 'lucide-react';
import type { CaseFile } from '../types/resq.ts';

interface WhatIfPlannerViewProps {
  caseFile: CaseFile;
  onUpdateWhatIf: (rainMultiplier: number, useLiveOpenMeteo: boolean) => Promise<void>;
  onSelectRegion: (zoneId: string) => void;
}

export const WhatIfPlannerView: React.FC<WhatIfPlannerViewProps> = ({
  caseFile,
  onUpdateWhatIf,
  onSelectRegion,
}) => {
  const [multiplier, setMultiplier] = useState(caseFile.metadata.what_if_rain_multiplier);
  const [useLive, setUseLive] = useState(caseFile.metadata.use_live_open_meteo);
  const [updating, setUpdating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [aiBrief, setAiBrief] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const applyScenario = async (nextMult: number, nextLive: boolean) => {
    setUpdating(true);
    setErrorMsg(null);
    setAiBrief(null);
    try {
      await onUpdateWhatIf(nextMult, nextLive);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setUpdating(false);
    }
  };

  const requestPlannerSummary = async () => {
    setAiLoading(true);
    setErrorMsg(null);
    try {
      const compact = {
        coverage_summary: caseFile.planner.coverage_summary,
        pct_reached_30m: caseFile.planner.pct_reached_30m,
        rain_24h_mm: caseFile.rain_summary.rolling_24h_mm,
        imd_class: caseFile.rain_summary.imd_class,
        assignments: caseFile.planner.assignments.map((a) => ({
          team: a.team_name,
          zone: a.zone_name,
          eta_min: a.eta_min,
          people_covered: a.people_covered,
        })),
      };
      const resp = await fetch('/api/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'planner', lang: 'en', payload: compact }),
      });
      const json = await resp.json();
      if (json.ok && json.text) {
        setAiBrief(json.text);
      } else {
        setAiBrief(caseFile.planner.coverage_summary);
      }
    } catch {
      setAiBrief(caseFile.planner.coverage_summary);
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Rainfall What-If & Live Open-Meteo */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2 font-display">
              <CloudRain className="w-4 h-4 text-sky-700" />
              Rainfall What-If & Travel-Time Planner
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Shortest-path road & boat ETAs recompute automatically when storm intensity changes.
            </p>
          </div>

          <button
            type="button"
            disabled={updating}
            onClick={() => {
              const next = !useLive;
              setUseLive(next);
              applyScenario(multiplier, next);
            }}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 ${
              useLive
                ? 'bg-sky-700 text-white border-sky-700'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${updating ? 'animate-spin' : ''}`} />
            {useLive ? 'Live Open-Meteo Active' : 'Use Live Open-Meteo'}
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="whatif-rain-slider" className="font-semibold text-slate-800">
              Storm Rainfall Multiplier
            </label>
            <span className="font-mono font-bold text-slate-900 tabular-nums">
              {multiplier.toFixed(2)}× · 24h: {caseFile.rain_summary.rolling_24h_mm} mm ({caseFile.rain_summary.imd_class})
            </span>
          </div>
          <input
            id="whatif-rain-slider"
            type="range"
            min={0.5}
            max={2.5}
            step={0.1}
            value={multiplier}
            onChange={(e) => setMultiplier(Number(e.target.value))}
            onMouseUp={() => applyScenario(multiplier, useLive)}
            onTouchEnd={() => applyScenario(multiplier, useLive)}
            className="w-full accent-teal-700"
          />
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500">0.5× easing · 1.0× sample baseline · 2.5× extreme</span>
            <button
              type="button"
              disabled={updating}
              onClick={() => applyScenario(multiplier, useLive)}
              className="min-h-[32px] px-3 py-1 rounded bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              {updating ? 'Recalculating...' : 'Apply Scenario'}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Dijkstra Travel-Time Planner Coverage KPI */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Truck className="w-4 h-4 text-teal-700" />
              Response Coverage (Dijkstra Shortest-Path ETA)
            </h3>
            <p className="text-xs text-slate-700 mt-0.5">{caseFile.planner.coverage_summary}</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono tabular-nums text-lg font-bold text-teal-700">
              {caseFile.planner.pct_reached_30m}% ≤30 min
            </span>
            <button
              type="button"
              disabled={aiLoading}
              onClick={requestPlannerSummary}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-teal-700" />
              {aiLoading ? 'Summarizing...' : 'Plain summary'}
            </button>
          </div>
        </div>

        {aiBrief && (
          <div className="rounded-lg border border-teal-200 bg-teal-50/60 px-3 py-2 text-xs text-slate-800">
            {aiBrief}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {caseFile.planner.assignments.map((a) => (
            <div key={a.team_id} className="rounded-lg border border-slate-200 p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{a.team_name}</span>
                <span className="font-mono font-bold text-teal-700 tabular-nums">{a.eta_min} min ETA</span>
              </div>
              <button
                type="button"
                onClick={() => onSelectRegion(a.zone_id)}
                className="text-slate-700 font-medium hover:text-teal-700 text-left"
              >
                → {a.zone_name}
              </button>
              <div className="text-slate-600 flex items-center gap-1">
                <Navigation className="w-3 h-3 shrink-0" />
                <span>{a.route}</span>
              </div>
              <div className="text-slate-600">{a.reason}</div>
              <div className="text-[11px] text-slate-500 font-mono">
                Covers {a.people_covered.toLocaleString()} / cap {a.capacity_people.toLocaleString()} · {a.boats} boats · {a.medical_kits} med kits
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Hospital & Shelter Capacities */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
        <h3 className="text-sm font-semibold text-slate-900">Hospitals & Relief Shelters (Sample data)</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {caseFile.facilities.map((fac) => {
            const pct = Math.round((fac.occupied * 100) / Math.max(1, fac.capacity));
            return (
              <div key={fac.id} className="rounded-lg border border-slate-200 p-2.5 text-xs space-y-1">
                <div className="font-semibold text-slate-900 truncate">{fac.name}</div>
                <div className="font-mono tabular-nums text-slate-700">
                  {fac.occupied}/{fac.capacity} ({pct}%)
                </div>
                <div className="w-full h-1.5 rounded bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full ${pct >= 90 ? 'bg-red-600' : pct >= 70 ? 'bg-amber-500' : 'bg-emerald-600'}`}
                    style={{ width: `${Math.min(100, pct)}%` }}
                  />
                </div>
                <div className="text-[11px] text-slate-500">{fac.notes}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
