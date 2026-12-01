import React, { useState } from 'react';
import { Bell, Check, Clock, Sparkles, Volume2 } from 'lucide-react';
import { LANGUAGES, type AlertLang, type AlertLatchState, type CaseFile, type RiskLevel } from '../types/resq.ts';

interface AlertsViewProps {
  caseFile: CaseFile;
  lang: AlertLang;
  onChangeLang: (l: AlertLang) => void;
  onSelectRegion: (zoneId: string) => void;
  alertLatches: Record<string, AlertLatchState>;
  onAcknowledgeAlert: (dedupeKey: string, level: RiskLevel) => void;
  onSnoozeAlert: (dedupeKey: string, level: RiskLevel) => void;
}

const SEV_STYLE: Record<RiskLevel, string> = {
  Critical: 'bg-red-600 text-white',
  High: 'bg-orange-600 text-white',
  Moderate: 'bg-amber-600 text-white',
  Low: 'bg-emerald-600 text-white',
};

export const AlertsView: React.FC<AlertsViewProps> = ({
  caseFile,
  lang,
  onChangeLang,
  onSelectRegion,
  alertLatches,
  onAcknowledgeAlert,
  onSnoozeAlert,
}) => {
  const [showAll, setShowAll] = useState(false);
  const [aiPhrasing, setAiPhrasing] = useState<Record<string, string>>({});
  const [aiLoadingId, setAiLoadingId] = useState<string | null>(null);
  const [aiNote, setAiNote] = useState<string | null>(null);

  const nowMs = Date.now();

  // Latch check: acknowledged or active snooze suppresses re-firing UNLESS the zone's Risk level changed
  const visibleAlerts = caseFile.alerts.filter((a) => {
    const latch = alertLatches[a.dedupe_key];
    if (!latch) return true;
    if (latch.latched_level !== a.zone_level) return true; // Risk level changed -> re-fire!
    if (latch.status === 'acknowledged') return false;
    if (latch.status === 'snoozed' && latch.snooze_until && nowMs < latch.snooze_until) return false;
    return true;
  });

  const suppressedCount = caseFile.alerts.length - visibleAlerts.length;
  const displayed = showAll ? visibleAlerts : visibleAlerts.slice(0, 5);

  const speakAlert = (text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === 'hi' ? 'hi-IN' : lang === 'ta' ? 'ta-IN' : 'en-IN';
    window.speechSynthesis.speak(u);
  };

  const requestSafePhrasing = async (alertId: string) => {
    const alert = caseFile.alerts.find((a) => a.id === alertId);
    if (!alert) return;
    setAiLoadingId(alertId);
    setAiNote(null);
    try {
      const compactPayload = {
        zone: alert.zone_name,
        severity: alert.severity,
        rule: alert.rule,
        action: alert.recommended_action,
        base_message: lang === 'hi' ? alert.hi : alert.en,
      };
      const resp = await fetch('/api/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'alert', lang, payload: compactPayload }),
      });
      const json = await resp.json();
      if (json.ok && json.text) {
        setAiPhrasing((prev) => ({ ...prev, [alertId]: json.text }));
      } else {
        setAiNote(json.reason || 'Using deterministic alert template.');
      }
    } catch {
      setAiNote('Offline or server unavailable; showing deterministic template.');
    } finally {
      setAiLoadingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2 font-display">
            <Bell className="w-4 h-4 text-red-600" />
            Prioritised Alerts (Top 5 active)
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Deduplicated & grouped by zone · Ranked by severity then shortest Time to Critical ·{' '}
            {suppressedCount > 0 ? `${suppressedCount} acknowledged/snoozed` : 'Latch active until band changes'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                type="button"
                onClick={() => onChangeLang(l.code)}
                className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-medium ${
                  lang === l.code ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {l.nativeLabel}
              </button>
            ))}
          </div>

          {visibleAlerts.length > 5 && (
            <button
              type="button"
              onClick={() => setShowAll(!showAll)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {showAll ? 'Show top 5' : `Show all (${visibleAlerts.length})`}
            </button>
          )}
        </div>
      </div>

      {lang !== 'en' && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
          Machine-translated alerts: needs review by a native speaker before public broadcast.
        </div>
      )}

      {aiNote && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
          {aiNote}
        </div>
      )}

      {displayed.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
          All current alerts are acknowledged or snoozed. Alerts will re-fire automatically if a zone changes Risk band.
        </div>
      ) : (
        <div className="space-y-2.5">
          {displayed.map((a) => {
            const baseText = lang === 'hi' ? a.hi : lang === 'ta' ? a.ta : a.en;
            const text = aiPhrasing[a.id] || baseText;
            return (
              <div key={a.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded text-xs font-bold ${SEV_STYLE[a.severity]}`}>
                      {a.severity}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectRegion(a.zone_id)}
                      className="text-sm font-semibold text-slate-900 hover:text-teal-700 text-left"
                    >
                      {a.zone_name}
                    </button>
                  </div>
                  <span className="text-xs font-mono text-slate-500">
                    {a.id} · {a.rule}
                  </span>
                </div>

                <p className="text-sm text-slate-900 leading-relaxed">{text}</p>
                <p className="text-xs text-slate-600">Action: {a.recommended_action}</p>

                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => onAcknowledgeAlert(a.dedupe_key, a.zone_level)}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    Acknowledge
                  </button>
                  <button
                    type="button"
                    onClick={() => onSnoozeAlert(a.dedupe_key, a.zone_level)}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-1.5"
                  >
                    <Clock className="w-3.5 h-3.5 text-amber-700" />
                    Snooze 30m
                  </button>
                  <button
                    type="button"
                    onClick={() => speakAlert(text)}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-1.5"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    Read aloud
                  </button>
                  <button
                    type="button"
                    disabled={aiLoadingId === a.id}
                    onClick={() => requestSafePhrasing(a.id)}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-teal-700" />
                    {aiLoadingId === a.id ? 'Refining...' : 'Plain-language check'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
