import React, { useState } from 'react';
import { Activity, RefreshCw, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import type { CaseFile } from '../types/resq.ts';

interface HowDecidedViewProps {
  caseFile: CaseFile;
  onRerunAll: () => void;
  onRejectFieldReport: (reportId: string) => void;
  onRestoreFieldReport: (reportId: string) => void;
}

export const HowDecidedView: React.FC<HowDecidedViewProps> = ({
  caseFile,
  onRerunAll,
  onRejectFieldReport,
  onRestoreFieldReport,
}) => {
  const [aiAudit, setAiAudit] = useState<string | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);

  const runSafeOrchestratorSummary = async () => {
    setLoadingAi(true);
    try {
      const compact = {
        top_zone: caseFile.zones[0]?.zone_name,
        top_risk_pct: caseFile.zones[0]?.risk_pct,
        detections_total: caseFile.detections.length,
        active_reports: caseFile.field_reports.filter((r) => r.status === 'active').length,
        pct_reached_30m: caseFile.planner.pct_reached_30m,
      };
      const resp = await fetch('/api/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'orchestrator', lang: 'en', payload: compact }),
      });
      const json = await resp.json();
      setAiAudit(
        json.ok && json.text
          ? json.text
          : `Top priority: ${compact.top_zone} (${compact.top_risk_pct}%), ${compact.detections_total} detections, ${compact.pct_reached_30m}% reached within 30 min.`
      );
    } catch {
      setAiAudit('Deterministic audit active (offline).');
    } finally {
      setLoadingAi(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2 font-display">
            <Activity className="w-4 h-4 text-teal-700" />
            How This Was Decided (Analyst View)
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Full pipeline trace, inputs, outputs, timestamps, and field-report trust moderation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loadingAi}
            onClick={runSafeOrchestratorSummary}
            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5 text-teal-700" />
            {loadingAi ? 'Summarizing...' : 'Summarize audit'}
          </button>
          <button
            type="button"
            onClick={onRerunAll}
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Re-run pipeline
          </button>
        </div>
      </div>

      {aiAudit && (
        <div className="rounded-lg border border-teal-200 bg-teal-50/60 px-4 py-2.5 text-xs text-slate-800">
          {aiAudit}
        </div>
      )}

      {/* Agent / Pipeline Trail */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">Decision & Model Log</h3>
        <div className="space-y-2.5">
          {caseFile.activity_log.map((entry, idx) => (
            <div key={idx} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{entry.agent}</span>
                <span className="font-mono text-slate-500">{entry.timestamp}</span>
              </div>
              <p className="text-slate-700">{entry.summary}</p>
              {entry.inputs && (
                <div className="text-[11px] text-slate-500">
                  <strong>Inputs:</strong> {entry.inputs}
                </div>
              )}
              {entry.outputs && (
                <div className="text-[11px] text-slate-500">
                  <strong>Outputs:</strong> {entry.outputs}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Field Report Trust Moderation (Item 7) */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Field Report Trust & Deduplication Audit</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            2 independent reports within 500 m may raise a zone band by +1; duplicates (&lt;100 m &amp; &lt;15 min) merge automatically.
          </p>
        </div>
        <div className="space-y-2">
          {caseFile.field_reports.map((rep) => (
            <div
              key={rep.id}
              className="rounded-lg border border-slate-200 p-3 text-xs flex flex-wrap items-center justify-between gap-2"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="font-semibold text-slate-900">
                  {rep.id} · {rep.zone_id} · {rep.detected_class} · status: {rep.status}
                  {rep.merged_into_id ? ` (merged into ${rep.merged_into_id})` : ''}
                </div>
                <div className="text-slate-600">{rep.summary}</div>
                <div className="text-[11px] font-mono text-slate-500">
                  {rep.time} · ({rep.lat.toFixed(4)}, {rep.lon.toFixed(4)}) · photos={rep.photo_count} · trust={rep.reporter_trust_weight}
                </div>
              </div>
              {rep.status === 'rejected' ? (
                <button
                  type="button"
                  onClick={() => onRestoreFieldReport(rep.id)}
                  className="min-h-[34px] px-2.5 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Restore
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onRejectFieldReport(rep.id)}
                  className="min-h-[34px] px-2.5 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Reject report
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
