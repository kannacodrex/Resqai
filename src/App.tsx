import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Camera,
  Crosshair,
  Download,
  FileText,
  Layers,
  ListOrdered,
  MapPin,
  Settings,
  Sliders,
  WifiOff,
} from 'lucide-react';
import {
  loadCachedCaseFile,
  saveCachedCaseFile,
  useOnlineStatus,
  usePWAInstall,
} from './hooks/usePWA.ts';
import {
  DEFAULT_RISK_WEIGHTS,
  type ActivityEntry,
  type AlertLang,
  type AlertLatchState,
  type AppSettings,
  type AppTab,
  type CaseFile,
  type Detection,
  type FieldReport,
  type GeorefEval,
  type RegionSubTab,
  type RiskLevel,
} from './types/resq.ts';
import { SAMPLE_INITIAL_FIELD_REPORTS } from './data/sampleCaseData.ts';
import { createEmptyGeorefEval } from './engine/georef.ts';
import { buildCaseFile } from './engine/riskModel.ts';
import { exportSituationPdf } from './utils/exportReports.ts';
import { LeafletDisasterMap } from './components/LeafletDisasterMap.tsx';
import { RegionPanel } from './components/RegionPanel.tsx';
import { PriorityView } from './components/PriorityView.tsx';
import { DetectionsView } from './components/DetectionsView.tsx';
import { RiskCharts } from './components/RiskCharts.tsx';
import { AlertsView } from './components/AlertsView.tsx';
import { WhatIfPlannerView } from './components/WhatIfPlannerView.tsx';
import { HowDecidedView } from './components/HowDecidedView.tsx';
import { MethodAndSettingsModal } from './components/MethodAndSettingsModal.tsx';
import { SceneAnalyseModal } from './components/SceneAnalyseModal.tsx';

const SETTINGS_STORAGE_KEY = 'resq_eye_settings_v2';
const LATCH_STORAGE_KEY = 'resq_eye_alert_latches_v2';

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        analystView: Boolean(parsed.analystView),
        yoloEndpointUrl: String(parsed.yoloEndpointUrl || ''),
        includeExifOnExport: Boolean(parsed.includeExifOnExport),
        riskWeights: parsed.riskWeights ?? DEFAULT_RISK_WEIGHTS,
      };
    }
  } catch {
    // ignore
  }
  return {
    analystView: false,
    yoloEndpointUrl: '',
    includeExifOnExport: false,
    riskWeights: DEFAULT_RISK_WEIGHTS,
  };
}

function loadAlertLatches(): Record<string, AlertLatchState> {
  try {
    const raw = localStorage.getItem(LATCH_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, AlertLatchState>) : {};
  } catch {
    return {};
  }
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [alertLatches, setAlertLatches] = useState<Record<string, AlertLatchState>>(() =>
    loadAlertLatches()
  );

  // Scenario & User Inputs State
  const [rainMultiplier, setRainMultiplier] = useState<number>(1.0);
  const [useLiveOpenMeteo, setUseLiveOpenMeteo] = useState<boolean>(false);
  const [customHourly, setCustomHourly] = useState<
    Array<{ offset_hr: number; time_label: string; mm: number }> | undefined
  >(undefined);
  const [rainFreshness, setRainFreshness] = useState<
    { label: string; age_min: number; timestamp: string } | undefined
  >(undefined);
  const [userDetections, setUserDetections] = useState<Detection[]>([]);
  const [fieldReports, setFieldReports] = useState<FieldReport[]>(SAMPLE_INITIAL_FIELD_REPORTS);
  const [extraLogs, setExtraLogs] = useState<ActivityEntry[]>([]);
  const [georefEval, setGeorefEval] = useState<GeorefEval>(() => createEmptyGeorefEval());

  // Navigation & UI State
  const [activeTab, setActiveTab] = useState<AppTab>('map');
  const [selectedRegionId, setSelectedRegionId] = useState<string>('zone-velachery');
  const [regionSubTab, setRegionSubTab] = useState<RegionSubTab>('table');
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [sarEnabled, setSarEnabled] = useState(true);
  const [lang, setLang] = useState<AlertLang>('en');
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Modals & Map Pick State
  const [methodModalTab, setMethodModalTab] = useState<'method' | 'settings' | null>(null);
  const [sceneModalOpen, setSceneModalOpen] = useState(false);
  const [mapPickMode, setMapPickMode] = useState(false);
  const [pickedCoords, setPickedCoords] = useState<{ lat: number; lon: number } | null>(null);

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  // Compute deterministic CaseFile in browser (works 100% offline as well as online)
  const caseFile: CaseFile = useMemo(() => {
    try {
      const cf = buildCaseFile({
        weights: settings.riskWeights,
        rainMultiplier,
        useLiveOpenMeteo,
        customRainfallHourly: customHourly,
        rainFreshness,
        userDetections,
        fieldReports,
        extraLogs,
      });
      saveCachedCaseFile(cf);
      return cf;
    } catch {
      const cached = loadCachedCaseFile();
      if (cached) return cached;
      return buildCaseFile({});
    }
  }, [
    settings.riskWeights,
    rainMultiplier,
    useLiveOpenMeteo,
    customHourly,
    rainFreshness,
    userDetections,
    fieldReports,
    extraLogs,
  ]);

  // Persist settings & alert latches
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
    if (!settings.analystView && activeTab === 'how') {
      setActiveTab('map');
    }
  }, [settings, activeTab]);

  useEffect(() => {
    try {
      localStorage.setItem(LATCH_STORAGE_KEY, JSON.stringify(alertLatches));
    } catch {
      // ignore
    }
  }, [alertLatches]);

  const handleSelectRegion = (zoneId: string) => {
    setSelectedRegionId(zoneId);
    if (!zoneId) {
      setMobileSheetOpen(false);
      return;
    }
    if (window.innerWidth <= 768) {
      setMobileSheetOpen(true);
    } else if (activeTab === 'priority') {
      setActiveTab('region');
    }
  };

  const handleShowAllRegions = () => {
    setSelectedRegionId('');
    setMobileSheetOpen(false);
    setActiveTab('priority');
  };

  const handleUpdateWhatIf = async (nextMult: number, nextLive: boolean) => {
    setRainMultiplier(nextMult);
    setUseLiveOpenMeteo(nextLive);

    if (nextLive) {
      const resp = await fetch('/api/open-meteo');
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setCustomHourly(data.hourly);
      setRainFreshness(data.freshness);
    } else {
      setCustomHourly(undefined);
      setRainFreshness(undefined);
    }
  };

  const handleRejectFieldReport = (reportId: string) => {
    setFieldReports((prev) =>
      prev.map((r) => (r.id === reportId ? { ...r, status: 'rejected' } : r))
    );
    setExtraLogs((prev) => [
      {
        agent: 'Analyst Moderation',
        timestamp: new Date().toISOString(),
        summary: `Rejected field report ${reportId} and recalculated Risk & Priority.`,
      },
      ...prev,
    ]);
  };

  const handleRestoreFieldReport = (reportId: string) => {
    setFieldReports((prev) =>
      prev.map((r) => (r.id === reportId ? { ...r, status: 'active' } : r))
    );
  };

  const handleAcknowledgeAlert = (dedupeKey: string, level: RiskLevel) => {
    setAlertLatches((prev) => ({
      ...prev,
      [dedupeKey]: { status: 'acknowledged', latched_level: level },
    }));
  };

  const handleSnoozeAlert = (dedupeKey: string, level: RiskLevel) => {
    setAlertLatches((prev) => ({
      ...prev,
      [dedupeKey]: {
        status: 'snoozed',
        latched_level: level,
        snooze_until: Date.now() + 30 * 60 * 1000,
      },
    }));
  };

  const activeAlertsCount = useMemo(() => {
    const now = Date.now();
    return caseFile.alerts.filter((a) => {
      const latch = alertLatches[a.dedupe_key];
      if (!latch) return true;
      if (latch.latched_level !== a.zone_level) return true;
      if (latch.status === 'acknowledged') return false;
      if (latch.status === 'snoozed' && latch.snooze_until && now < latch.snooze_until) return false;
      return true;
    }).length;
  }, [caseFile.alerts, alertLatches]);

  const activeZone =
    caseFile.zones.find((z) => z.zone_id === selectedRegionId) || caseFile.zones[0] || null;

  const navItems: Array<{ id: AppTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'map', label: 'Map', icon: <MapPin className="w-4 h-4" /> },
    { id: 'region', label: 'Region', icon: <Layers className="w-4 h-4" /> },
    { id: 'priority', label: 'Priority', icon: <ListOrdered className="w-4 h-4" /> },
    { id: 'detections', label: 'Detections', icon: <Crosshair className="w-4 h-4" />, badge: caseFile.detections.length },
    { id: 'graph', label: 'Graph', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'alerts', label: 'Alerts', icon: <Bell className="w-4 h-4" />, badge: activeAlertsCount },
    { id: 'whatif', label: 'What-if', icon: <Sliders className="w-4 h-4" /> },
    ...(settings.analystView
      ? [{ id: 'how' as AppTab, label: 'How decided', icon: <Activity className="w-4 h-4" /> }]
      : []),
  ];

  const lastUpdatedLabel = new Date(caseFile.metadata.last_updated_iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Header */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-3 md:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display">
            ResQ-Eye
          </span>
          <span className="hidden lg:inline text-xs text-slate-500 truncate">
            Sample Chennai data · Last updated {lastUpdatedLabel}
          </span>
          {!isOnline && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 whitespace-nowrap">
              <WifiOff className="w-3.5 h-3.5" /> Offline
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setMethodModalTab('method')}
            className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Method</span>
          </button>

          <button
            type="button"
            onClick={() => setMethodModalTab('settings')}
            aria-label="Settings"
            className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Settings</span>
          </button>

          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={install}
              className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Install</span>
            </button>
          )}

          {!isInstalled && !isInstallable && isIOS && (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Install iOS
            </button>
          )}

          <button
            type="button"
            onClick={() => exportSituationPdf(caseFile, georefEval)}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Brief PDF</span>
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex">
        {/* Desktop / Tablet Sidebar */}
        <aside className="hidden md:flex md:w-60 md:flex-col border-r border-slate-200 bg-white p-3 shrink-0 justify-between">
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setSceneModalOpen(true)}
              className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center justify-center gap-2"
            >
              <Camera className="w-4 h-4" />
              Analyse a scene
            </button>

            <nav className="space-y-1" aria-label="Primary navigation">
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-lg text-sm font-medium flex items-center justify-between transition-colors ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      {item.icon}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`text-xs font-mono tabular-nums px-1.5 py-0.5 rounded ${
                          active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 text-xs space-y-1.5 text-slate-600 px-1">
            <div className="font-semibold text-slate-900">Case Summary (Sample data)</div>
            <div>{caseFile.metadata.locality}</div>
            <div className="font-mono tabular-nums">
              30-min reach: <span className="font-semibold text-teal-700">{caseFile.planner.pct_reached_30m}%</span>
            </div>
            <div>
              Georef check:{' '}
              {georefEval.loaded ? (
                <span className="font-mono font-semibold text-slate-900">
                  {georefEval.mean_error_m} m ({georefEval.passes_target ? 'pass' : 'fail'})
                </span>
              ) : (
                <span className="text-slate-500">Not loaded</span>
              )}
            </div>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 min-w-0 p-3.5 md:p-6 pb-24 md:pb-8 max-w-7xl">
          <div className="md:hidden text-[11px] text-slate-500 mb-3 flex items-center justify-between">
            <span>Sample Chennai data · Last updated {lastUpdatedLabel}</span>
            <button
              type="button"
              onClick={() => setMethodModalTab('method')}
              className="text-teal-700 font-medium underline"
            >
              Method
            </button>
          </div>

          {activeTab === 'map' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              <div className="xl:col-span-7">
                <LeafletDisasterMap
                  caseFile={caseFile}
                  selectedRegionId={selectedRegionId}
                  onSelectRegion={handleSelectRegion}
                  sarEnabled={sarEnabled}
                  onToggleSar={setSarEnabled}
                  isOnline={isOnline}
                  onOpenSceneAnalyse={() => setSceneModalOpen(true)}
                  mapPickMode={mapPickMode}
                  onMapPickLocation={(lat, lon) => {
                    setPickedCoords({ lat, lon });
                    setMapPickMode(false);
                    setSceneModalOpen(true);
                  }}
                  onCancelMapPick={() => {
                    setMapPickMode(false);
                    setSceneModalOpen(true);
                  }}
                />
              </div>
              <div className="hidden md:block xl:col-span-5">
                <RegionPanel
                  caseFile={caseFile}
                  selectedRegionId={selectedRegionId}
                  regionSubTab={regionSubTab}
                  onChangeSubTab={setRegionSubTab}
                  onShowAllRegions={handleShowAllRegions}
                  onSelectRegion={handleSelectRegion}
                  lang={lang}
                  analystView={settings.analystView}
                  onRejectFieldReport={handleRejectFieldReport}
                  onOpenMethod={() => setMethodModalTab('method')}
                />
              </div>
            </div>
          )}

          {activeTab === 'region' && (
            <RegionPanel
              caseFile={caseFile}
              selectedRegionId={selectedRegionId}
              regionSubTab={regionSubTab}
              onChangeSubTab={setRegionSubTab}
              onShowAllRegions={handleShowAllRegions}
              onSelectRegion={handleSelectRegion}
              lang={lang}
              analystView={settings.analystView}
              onRejectFieldReport={handleRejectFieldReport}
              onOpenMethod={() => setMethodModalTab('method')}
            />
          )}

          {activeTab === 'priority' && (
            <PriorityView
              caseFile={caseFile}
              selectedRegionId={selectedRegionId}
              onSelectRegion={handleSelectRegion}
              onOpenMethod={() => setMethodModalTab('method')}
            />
          )}

          {activeTab === 'detections' && (
            <DetectionsView
              caseFile={caseFile}
              georefEval={georefEval}
              onUpdateGeorefEval={setGeorefEval}
              includeExifOnExport={settings.includeExifOnExport}
              onOpenSceneAnalyse={() => setSceneModalOpen(true)}
            />
          )}

          {activeTab === 'graph' && activeZone && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">
                  Rainfall & Projected Prioritisation Index
                </h2>
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {caseFile.zones.map((z) => (
                    <button
                      key={z.zone_id}
                      type="button"
                      onClick={() => setSelectedRegionId(z.zone_id)}
                      className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium border whitespace-nowrap ${
                        z.zone_id === activeZone.zone_id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {z.zone_name.split('—')[0].trim()}
                    </button>
                  ))}
                </div>
              </div>
              <RiskCharts
                zone={activeZone}
                rainSeries={caseFile.rain_summary.hourly_series}
                imdClass={caseFile.rain_summary.imd_class}
                disclaimer={caseFile.rain_summary.disclaimer}
              />
            </div>
          )}

          {activeTab === 'alerts' && (
            <AlertsView
              caseFile={caseFile}
              lang={lang}
              onChangeLang={setLang}
              onSelectRegion={(zid) => {
                setSelectedRegionId(zid);
                setActiveTab('region');
              }}
              alertLatches={alertLatches}
              onAcknowledgeAlert={handleAcknowledgeAlert}
              onSnoozeAlert={handleSnoozeAlert}
            />
          )}

          {activeTab === 'whatif' && (
            <WhatIfPlannerView
              caseFile={caseFile}
              onUpdateWhatIf={handleUpdateWhatIf}
              onSelectRegion={(zid) => {
                setSelectedRegionId(zid);
                setActiveTab('region');
              }}
            />
          )}

          {activeTab === 'how' && settings.analystView && (
            <HowDecidedView
              caseFile={caseFile}
              onRerunAll={() =>
                setExtraLogs((prev) => [
                  {
                    agent: 'Analyst Manual Trigger',
                    timestamp: new Date().toISOString(),
                    summary: 'Manually re-evaluated Risk, Confidence, Travel-Time Planner, and Alerts.',
                  },
                  ...prev,
                ])
              }
              onRejectFieldReport={handleRejectFieldReport}
              onRestoreFieldReport={handleRestoreFieldReport}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Sheet for Region Details */}
      {mobileSheetOpen && (
        <div className="md:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end">
          <div className="w-full max-h-[82vh] bg-slate-50 rounded-t-3xl overflow-y-auto p-4 pb-safe shadow-2xl">
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto mb-3" />
            <RegionPanel
              caseFile={caseFile}
              selectedRegionId={selectedRegionId}
              regionSubTab={regionSubTab}
              onChangeSubTab={setRegionSubTab}
              onShowAllRegions={handleShowAllRegions}
              onSelectRegion={handleSelectRegion}
              lang={lang}
              analystView={settings.analystView}
              onRejectFieldReport={handleRejectFieldReport}
              onOpenMethod={() => setMethodModalTab('method')}
              isBottomSheet
              onCloseSheet={() => setMobileSheetOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Mobile Bottom Tab Bar (safe-area padding & >=44px touch targets) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe px-1 overflow-x-auto"
      >
        <div className="flex items-center justify-between min-w-max mx-auto">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMobileSheetOpen(false);
                  setActiveTab(item.id);
                }}
                className={`relative min-h-[48px] min-w-[52px] px-1.5 flex flex-col items-center justify-center py-1 text-[10px] font-medium transition-colors ${
                  active ? 'text-teal-700 font-semibold' : 'text-slate-600'
                }`}
              >
                {item.icon}
                <span className="mt-0.5 leading-none whitespace-nowrap">{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute top-1 right-1 bg-red-600 text-white text-[9px] font-mono rounded-full px-1 leading-tight">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Method & Settings Modal */}
      {methodModalTab && (
        <MethodAndSettingsModal
          initialTab={methodModalTab}
          caseFile={caseFile}
          settings={settings}
          onUpdateSettings={setSettings}
          onClose={() => setMethodModalTab(null)}
        />
      )}

      {/* Analyse a Scene Modal (mounted when open) */}
      {sceneModalOpen && (
        <SceneAnalyseModal
          caseFile={caseFile}
          yoloEndpointUrl={settings.yoloEndpointUrl}
          pickedCoords={pickedCoords}
          onRequestMapPick={() => {
            setSceneModalOpen(false);
            setActiveTab('map');
            setMapPickMode(true);
          }}
          onClearPickedCoords={() => setPickedCoords(null)}
          onCommitScene={({ detections, fieldReport, logSummary }) => {
            setUserDetections((prev) => [...prev, ...detections]);
            setFieldReports((prev) => [...prev, fieldReport]);
            setExtraLogs((prev) => [
              {
                agent: 'Scene Analysis',
                timestamp: new Date().toISOString(),
                summary: logSummary,
              },
              ...prev,
            ]);
            setSelectedRegionId(fieldReport.zone_id);
          }}
          onClose={() => setSceneModalOpen(false)}
        />
      )}

      {/* iOS Install Guide Modal */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Install ResQ-Eye on iPhone / iPad</h3>
            <p className="mt-2 text-xs text-slate-600 leading-relaxed">
              1. Tap the <strong>Share</strong> button in Safari toolbar.<br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-4 w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-xs font-medium"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
