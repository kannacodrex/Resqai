import React, { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  Navigation,
  ShieldCheck,
  Table,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { AlertLang, CaseFile, RegionSubTab, RiskLevel } from '../types/resq.ts';
import { RiskCharts } from './RiskCharts.tsx';

interface RegionPanelProps {
  caseFile: CaseFile;
  selectedRegionId: string;
  regionSubTab: RegionSubTab;
  onChangeSubTab: (t: RegionSubTab) => void;
  onShowAllRegions: () => void;
  onSelectRegion: (zoneId: string) => void;
  lang: AlertLang;
  analystView: boolean;
  onRejectFieldReport: (reportId: string) => void;
  onOpenMethod: () => void;
  isBottomSheet?: boolean;
  onCloseSheet?: () => void;
}

const LEVEL_BADGE: Record<RiskLevel, string> = {
  Critical: 'bg-red-600 text-white',
  High: 'bg-orange-600 text-white',
  Moderate: 'bg-amber-600 text-white',
  Low: 'bg-emerald-600 text-white',
};

export const RegionPanel: React.FC<RegionPanelProps> = ({
  caseFile,
  selectedRegionId,
  regionSubTab,
  onChangeSubTab,
  onShowAllRegions,
  onSelectRegion,
  lang,
  analystView,
  onRejectFieldReport,
  onOpenMethod,
  isBottomSheet,
  onCloseSheet,
}) => {
  const [showBreakdown, setShowBreakdown] = useState(true);
  const zone =
    caseFile.zones.find((z) => z.zone_id === selectedRegionId) || caseFile.zones[0] || null;

  if (!zone) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Select a zone pin or priority row to inspect region details.
      </div>
    );
  }

  const zoneAlerts = caseFile.alerts.filter((a) => a.zone_id === zone.zone_id);
  const zoneReports = caseFile.field_reports.filter((r) => r.zone_id === zone.zone_id);
  const zoneDetections = caseFile.detections.filter((d) => d.zone_id === zone.zone_id);

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      {/* Region Header */}
      <div className="p-4 border-b border-slate-200 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-semibold text-slate-800">Rank #{zone.rank}</span>
              <span aria-hidden="true">·</span>
              <span>Sample data</span>
              {zone.unverified_field_flag && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-800 font-medium">Unverified field report</span>
                </>
              )}
              {zone.band_raised_by_reports && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-red-700 font-medium">Band raised by 2+ reports</span>
                </>
              )}
            </div>
            <h2 className="text-base font-bold text-slate-900 mt-0.5 truncate font-display">
              {zone.zone_name}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onShowAllRegions}
              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              Show all regions
            </button>
            {isBottomSheet && onCloseSheet && (
              <button
                type="button"
                onClick={onCloseSheet}
                aria-label="Close region panel"
                className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-300 bg-white flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Band-First Risk Score Readout (Item 2) */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className={`px-2 py-0.5 rounded text-xs font-bold ${LEVEL_BADGE[zone.level]}`}>
                {zone.level}
              </span>
              <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                {zone.level}, {zone.risk_pct}% ({zone.range_low}–{zone.range_high})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowBreakdown(!showBreakdown)}
              className="text-xs font-medium text-teal-700 hover:underline flex items-center gap-0.5"
            >
              Breakdown {showBreakdown ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{zone.index_label}</span>
            <span aria-hidden="true">·</span>
            <span>
              {zone.confidence.label} ({zone.confidence.sources_agreeing}/{zone.confidence.sources_present.length} sources agree)
            </span>
            <button type="button" onClick={onOpenMethod} className="text-teal-700 underline font-medium">
              Method
            </button>
          </div>
          <div className="text-[11px] text-slate-600">
            Sensitivity: {zone.sensitivity.details}
          </div>

          {showBreakdown && (
            <div className="pt-2 mt-2 border-t border-slate-200 grid grid-cols-5 gap-1.5 text-center">
              {(
                [
                  ['Hazard', zone.breakdown.hazard],
                  ['Exposure', zone.breakdown.exposure],
                  ['Vuln.', zone.breakdown.vulnerability],
                  ['Access', zone.breakdown.accessibility],
                  ['Time', zone.breakdown.time_pressure],
                ] as const
              ).map(([label, item]) => (
                <div key={label} className="rounded bg-white border border-slate-200 py-1.5 px-1">
                  <div className="text-[10px] text-slate-500">{label}</div>
                  <div className="text-xs font-bold font-mono tabular-nums text-slate-900">{item.score}</div>
                  <div className="text-[9px] text-slate-400 font-mono">w={Math.round(item.weight * 100)}%</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Plain-Language Evidence Section (Item 1 — zero agent jargon) */}
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs">
          <div className="font-semibold text-slate-900 mb-0.5 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
            Evidence
          </div>
          <p className="text-slate-700 leading-relaxed">
            Based on: {zone.evidence_plain.join(', ')}.
          </p>
        </div>

        {/* Zone Quick Switcher */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {caseFile.zones.map((z) => (
            <button
              key={z.zone_id}
              type="button"
              onClick={() => onSelectRegion(z.zone_id)}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium border whitespace-nowrap ${
                z.zone_id === zone.zone_id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              #{z.rank} {z.zone_name.split('—')[0].trim()}
            </button>
          ))}
        </div>

        {/* Sub-Tabs: Table | Graph | Alerts */}
        <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-lg">
          {(
            [
              ['table', 'Table', <Table className="w-3.5 h-3.5" />],
              ['graph', 'Graph', <BarChart3 className="w-3.5 h-3.5" />],
              ['alerts', `Alerts (${zoneAlerts.length})`, <Bell className="w-3.5 h-3.5" />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeSubTab(id)}
              className={`min-h-[36px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                regionSubTab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Sub-tab Body */}
      <div className="p-4 space-y-4">
        {regionSubTab === 'table' && (
          <>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg border border-slate-200 p-2.5">
                <div className="text-slate-500 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5" /> People at risk
                </div>
                <div className="font-semibold font-mono tabular-nums text-slate-900 mt-1">
                  {zone.people_at_risk_range}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 p-2.5">
                <div className="text-slate-500 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> Time to Critical (screening estimate)
                </div>
                <div className="font-semibold text-slate-900 mt-1">{zone.time_to_critical}</div>
              </div>
              <div className="rounded-lg border border-slate-200 p-2.5">
                <div className="text-slate-500 flex items-center gap-1">
                  <Layers className="w-3.5 h-3.5" /> Damage (sample data)
                </div>
                <div className="font-semibold capitalize text-slate-900 mt-1">
                  {zone.damage_level} · {zoneDetections.length} detections
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 p-2.5">
                <div className="text-slate-500 flex items-center gap-1">
                  <Navigation className="w-3.5 h-3.5" /> Road access
                </div>
                <div className="font-semibold capitalize text-slate-900 mt-1">
                  {zone.road_access}
                  {zone.safe_route_eta_min !== null ? ` (~${zone.safe_route_eta_min} min)` : ''}
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5">
              <div className="font-semibold text-slate-900">Recommended Dispatch & Evacuation</div>
              <div className="text-slate-700">{zone.recommended_action}</div>
              <div className="text-slate-500 pt-1 border-t border-slate-100">
                Nearest hospital: {zone.nearest_hospital} · Nearest shelter: {zone.nearest_shelter}
              </div>
              {zone.safe_route_passes_high_critical && (
                <div className="flex items-center gap-1.5 text-amber-800 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Route crosses a High or Critical zone.
                </div>
              )}
            </div>

            {/* Field Reports Trust Table (Item 7) */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-900">
                Field Reports ({zoneReports.filter((r) => r.status === 'active').length} active)
              </div>
              {zoneReports.length === 0 ? (
                <p className="text-xs text-slate-500">No field reports logged for this zone.</p>
              ) : (
                <div className="space-y-1.5">
                  {zoneReports.map((rep) => (
                    <div
                      key={rep.id}
                      className={`rounded-lg border p-2.5 text-xs ${
                        rep.status === 'rejected'
                          ? 'border-slate-200 bg-slate-50 opacity-60'
                          : rep.status === 'merged'
                          ? 'border-amber-200 bg-amber-50/50'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900">
                          {rep.id} · {rep.detected_class} · {rep.photo_count} photo(s) · trust{' '}
                          {rep.reporter_trust_weight.toFixed(2)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-mono text-slate-600 capitalize">
                            {rep.status === 'merged' ? `merged→${rep.merged_into_id}` : rep.status}
                          </span>
                          {analystView && rep.status !== 'rejected' && (
                            <button
                              type="button"
                              onClick={() => onRejectFieldReport(rep.id)}
                              className="px-2 py-0.5 rounded border border-red-200 text-red-700 hover:bg-red-50 flex items-center gap-1 text-[11px]"
                            >
                              <Trash2 className="w-3 h-3" /> Reject
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-slate-600 mt-1">{rep.summary}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {regionSubTab === 'graph' && (
          <RiskCharts
            zone={zone}
            rainSeries={caseFile.rain_summary.hourly_series}
            imdClass={caseFile.rain_summary.imd_class}
            disclaimer={caseFile.rain_summary.disclaimer}
          />
        )}

        {regionSubTab === 'alerts' && (
          <div className="space-y-2">
            {zoneAlerts.length === 0 ? (
              <p className="text-xs text-slate-500">No active alerts for {zone.zone_name}.</p>
            ) : (
              zoneAlerts.map((a) => (
                <div key={a.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${LEVEL_BADGE[a.severity]}`}>
                      {a.severity}
                    </span>
                    <span className="font-mono text-slate-500">{a.id}</span>
                  </div>
                  <p className="font-medium text-slate-900">
                    {lang === 'hi' ? a.hi : lang === 'ta' ? a.ta : a.en}
                  </p>
                  <p className="text-slate-600">{a.recommended_action}</p>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
