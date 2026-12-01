import React from 'react';
import { FileSpreadsheet, Info } from 'lucide-react';
import type { CaseFile, RiskLevel } from '../types/resq.ts';
import { exportPriorityExcel } from '../utils/exportReports.ts';

interface PriorityViewProps {
  caseFile: CaseFile;
  selectedRegionId: string;
  onSelectRegion: (zoneId: string) => void;
  onOpenMethod: () => void;
}

const LEVEL_BADGE: Record<RiskLevel, string> = {
  Critical: 'bg-red-600 text-white',
  High: 'bg-orange-600 text-white',
  Moderate: 'bg-amber-600 text-white',
  Low: 'bg-emerald-600 text-white',
};

export const PriorityView: React.FC<PriorityViewProps> = ({
  caseFile,
  selectedRegionId,
  onSelectRegion,
  onOpenMethod,
}) => {
  const sorted = [...caseFile.zones].sort(
    (a, b) => b.risk_pct - a.risk_pct || a.time_to_critical_minutes - b.time_to_critical_minutes
  );

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 font-display">
            Priority Action Queue (Sample data)
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Prioritisation index, not a probability · Tap any row to open region breakdown ·{' '}
            <button type="button" onClick={onOpenMethod} className="text-teal-700 underline font-medium">
              View weights & method
            </button>
          </p>
        </div>

        {/* Excel (.xlsx) export ONLY — no CSV fallback and no GeoJSON on Priority tab */}
        <button
          type="button"
          onClick={() => exportPriorityExcel(sorted, 'all')}
          className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-2 whitespace-nowrap"
        >
          <FileSpreadsheet className="w-4 h-4" />
          Export Excel (.xlsx)
        </button>
      </div>

      {/* Desktop Table */}
      <div className="hidden md:block rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-3">Rank</th>
                <th className="py-3 px-3">Zone</th>
                <th className="py-3 px-3">Prioritisation Index</th>
                <th className="py-3 px-3">Confidence</th>
                <th className="py-3 px-3">At Risk</th>
                <th className="py-3 px-3">Access</th>
                <th className="py-3 px-3">Time to Critical (screening)</th>
                <th className="py-3 px-3">Sensitivity (±20% weights)</th>
                <th className="py-3 px-3">Assigned Team</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sorted.map((z) => {
                const selected = z.zone_id === selectedRegionId;
                return (
                  <tr
                    key={z.zone_id}
                    onClick={() => onSelectRegion(z.zone_id)}
                    className={`cursor-pointer transition-colors ${
                      selected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-3 font-mono font-bold text-slate-900">#{z.rank}</td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900">{z.zone_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {z.unverified_field_flag ? 'Unverified field report · ' : ''}
                        {z.damage_level} damage (sample)
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${LEVEL_BADGE[z.level]}`}>
                          {z.level}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {z.risk_pct}% ({z.range_low}–{z.range_high})
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-700">
                      <div>{z.confidence.label}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {z.confidence.sources_agreeing}/{z.confidence.sources_present.length} agree
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-900">{z.people_at_risk_range}</td>
                    <td className="py-3 px-3 capitalize text-slate-800">{z.road_access}</td>
                    <td className="py-3 px-3 text-slate-800">{z.time_to_critical}</td>
                    <td className="py-3 px-3 text-[11px] text-slate-600 max-w-[200px]">
                      {z.sensitivity.rank_changes ? (
                        <span className="text-amber-800 font-medium">{z.sensitivity.details}</span>
                      ) : (
                        <span>Stable</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-slate-800">{z.assigned_team}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Cards */}
      <div className="md:hidden space-y-2.5">
        {sorted.map((z) => (
          <button
            key={z.zone_id}
            type="button"
            onClick={() => onSelectRegion(z.zone_id)}
            className={`w-full text-left rounded-xl border p-3.5 space-y-2 ${
              z.zone_id === selectedRegionId
                ? 'border-teal-600 bg-teal-50/40'
                : 'border-slate-200 bg-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-sm text-slate-900">
                #{z.rank} {z.zone_name}
              </span>
              <span className={`px-2 py-0.5 rounded text-xs font-bold shrink-0 ${LEVEL_BADGE[z.level]}`}>
                {z.level}, {z.risk_pct}% ({z.range_low}–{z.range_high})
              </span>
            </div>
            <div className="text-xs text-slate-600 flex flex-wrap gap-x-2">
              <span>{z.confidence.label}</span>
              <span>·</span>
              <span>At risk: {z.people_at_risk_range}</span>
              <span>·</span>
              <span>TTC (screening): {z.time_to_critical}</span>
            </div>
            <div className="text-xs text-slate-700">{z.assigned_team}</div>
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 flex items-center gap-2">
        <Info className="w-4 h-4 text-slate-500 shrink-0" />
        <span>
          Excel export includes colour-coded band rows and computed confidence metadata. For raw detection GeoJSON or CSV, open the Detections tab.
        </span>
      </div>
    </div>
  );
};
