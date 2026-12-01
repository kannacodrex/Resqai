export type RiskLevel = 'Critical' | 'High' | 'Moderate' | 'Low';
export type DamageLevel = 'none' | 'minor' | 'major' | 'destroyed';
export type RoadStatus = 'open' | 'partial' | 'blocked';
export type AppTab = 'map' | 'region' | 'priority' | 'detections' | 'graph' | 'alerts' | 'whatif' | 'how';
export type RegionSubTab = 'table' | 'graph' | 'alerts';
export type AlertLang = 'en' | 'hi' | 'ta';

export interface LanguageOption {
  code: AlertLang;
  label: string;
  nativeLabel: string;
  machineTranslated?: boolean;
}

// Configurable language list: Tamil ('ta') can be re-enabled in one line by uncommenting its entry.
export const LANGUAGES: LanguageOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'EN' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', machineTranslated: true },
  // { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', machineTranslated: true },
];

export interface RiskWeights {
  hazard: number;
  exposure: number;
  vulnerability: number;
  accessibility: number;
  time: number;
}

export const DEFAULT_RISK_WEIGHTS: RiskWeights = {
  hazard: 0.3,
  exposure: 0.22,
  vulnerability: 0.18,
  accessibility: 0.18,
  time: 0.12,
};

export interface Detection {
  id: string;
  class: string;
  confidence: number;
  bbox: [number, number, number, number]; // [x1, y1, x2, y2] in image/frame pixels
  frame_id: number;
  video_time?: number; // seconds if from video
  zone_id: string;
  lat: number | null;
  lon: number | null;
  error_radius_m: number | null;
  location_status?: 'georeferenced' | 'exif_gps' | 'manually_placed' | 'unlocated';
  count: number;
  engine: string;
  source: string;
  source_filename?: string;
  note?: string;
  low_confidence_flag: boolean;
  timestamp: string;
  ai_estimated?: boolean;
}

export interface FieldReport {
  id: string;
  zone_id: string;
  lat: number;
  lon: number;
  time: string;
  photo_count: number;
  reporter_trust_weight: number; // 0.3 - 1.0
  detected_class: string;
  summary: string;
  source: 'field_photo' | 'scene_analysis' | 'responder_note';
  status: 'active' | 'merged' | 'rejected';
  merged_into_id?: string;
  independent_group_id: string;
  exif_meta?: {
    camera?: string;
    timestamp?: string;
    orientation?: number;
    hasGps: boolean;
  };
}

export interface RoadFeature {
  type: 'Feature';
  properties: {
    id: string;
    name: string;
    from_node: string;
    to_node: string;
    length_km: number;
    speed_kmh: number;
    flooded_speed_penalty: number;
    base_flood_depth_m: number;
    effective_flood_depth_m: number;
    elevation_m: number;
    status: RoadStatus;
    reason: string;
    decision_explanation: string;
  };
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
}

export interface Facility {
  id: string;
  name: string;
  type: 'hospital' | 'shelter';
  zone_id: string;
  lat: number;
  lon: number;
  capacity: number;
  occupied: number;
  icu_free?: number;
  elevation_m: number;
  notes: string;
}

export interface HourlyProjection {
  offset_hr: number;
  time_label: string;
  rain_mm: number;
  projected_risk: number;
  projected_risk_low: number;
  projected_risk_high: number;
}

export interface ConfidenceDetails {
  score: number; // 0 - 100
  label: 'high confidence' | 'moderate confidence' | 'low confidence';
  sources_present: string[];
  sources_agreeing: number;
  avg_age_min: number;
  formula_text: string;
}

export interface SensitivityNote {
  rank_changes: boolean;
  details: string;
}

export interface ZoneAssessment {
  rank: number;
  zone_id: string;
  zone_name: string;
  lat: number;
  lon: number;
  risk_pct: number;
  range_low: number;
  range_high: number;
  uncertainty: number;
  confidence: ConfidenceDetails;
  confidence_tag: string;
  level: RiskLevel;
  band_raised_by_reports: boolean;
  unverified_field_flag: boolean;
  index_label: string;
  evidence_plain: string[];
  sensitivity: SensitivityNote;
  breakdown: {
    hazard: { score: number; weight: number };
    exposure: { score: number; weight: number };
    vulnerability: { score: number; weight: number };
    accessibility: { score: number; weight: number };
    time_pressure: { score: number; weight: number };
  };
  damage_level: DamageLevel;
  damage_evidence: string;
  structures: Record<DamageLevel, number>;
  people_at_risk_range: string;
  people_at_risk_mid: number;
  critical_facilities: string[];
  road_access: string;
  cut_off: boolean;
  nearest_hospital: string;
  nearest_shelter: string;
  safe_route_roads: string[];
  safe_route_coords: [number, number][];
  safe_route_eta_min: number | null;
  safe_route_passes_high_critical: boolean;
  route_risk_warning: boolean;
  time_to_high: string;
  time_to_critical: string;
  time_to_critical_minutes: number;
  hourly_projection: HourlyProjection[];
  assigned_team: string;
  recommended_action: string;
  timestamp: string;
}

export interface TeamAssignment {
  team_id: string;
  team_name: string;
  zone_id: string;
  zone_name: string;
  eta_min: number;
  capacity_people: number;
  people_covered: number;
  boats: number;
  medical_kits: number;
  route: string;
  reason: string;
  recommended_action: string;
}

export interface EvacuationStep {
  order: number;
  zone_id: string;
  zone_name: string;
  target_shelter: string;
  route: string;
  eta_min: number | null;
  urgency: string;
}

export interface AlertItem {
  id: string;
  dedupe_key: string;
  zone_id: string;
  zone_name: string;
  rule: string;
  severity: RiskLevel;
  zone_level: RiskLevel;
  time_to_critical_minutes: number;
  timestamp: string;
  en: string;
  hi: string;
  ta: string;
  recommended_action: string;
}

export interface AlertLatchState {
  status: 'active' | 'acknowledged' | 'snoozed';
  latched_level: RiskLevel;
  snooze_until?: number;
}

export interface ActivityEntry {
  agent: string;
  timestamp: string;
  summary: string;
  inputs?: string;
  outputs?: string;
  low_confidence_count?: number;
}

export interface GcpInputRecord {
  gcp_id: string;
  label?: string;
  est_lat: number;
  est_lon: number;
  true_lat: number;
  true_lon: number;
}

export interface GeorefEval {
  loaded: boolean;
  is_sample: boolean;
  target_error_m: number;
  mean_error_m: number | null;
  median_error_m: number | null;
  max_error_m: number | null;
  passes_target: boolean | null;
  gcp_results: Array<{
    gcp_id: string;
    label: string;
    est_lat: number;
    est_lon: number;
    true_lat: number;
    true_lon: number;
    error_m: number;
  }>;
}

export interface ResourceTeam {
  id: string;
  name: string;
  type: 'rescue_team' | 'boat_squad' | 'medical_unit';
  personnel: number;
  boats: number;
  medical_kits: number;
  capacity_people: number;
  base_zone_id: string;
  speed_kmh: number;
  water_speed_kmh: number;
  status: string;
}

export interface TelemetryRow {
  frame_id: number;
  filename: string;
  lat: number;
  lon: number;
  altitude_m: number;
  yaw_deg: number;
  pitch_deg: number;
  roll_deg: number;
  focal_length_mm: number;
  sensor_width_mm: number;
  img_w: number;
  img_h: number;
  timestamp: string;
}

export interface CaseFile {
  type: 'FeatureCollection';
  metadata: {
    case_id: string;
    locality: string;
    is_sample_demo: boolean;
    generated_at: string;
    last_updated_iso: string;
    what_if_rain_multiplier: number;
    use_live_open_meteo: boolean;
    sar_cloud_cover_active: boolean;
    freshness: {
      satellite: { label: string; age_min: number; timestamp: string };
      uav: { label: string; age_min: number; timestamp: string };
      rain: { label: string; age_min: number; timestamp: string };
    };
  };
  features: any[];
  detections: Detection[];
  field_reports: FieldReport[];
  roads: RoadFeature[];
  facilities: Facility[];
  resources: ResourceTeam[];
  zones: ZoneAssessment[];
  weights: RiskWeights;
  rain_summary: {
    rolling_1h_mm: number;
    rolling_3h_mm: number;
    rolling_6h_mm: number;
    rolling_24h_mm: number;
    imd_class: string;
    what_if_multiplier: number;
    disclaimer: string;
    hourly_series: Array<{ offset_hr: number; time_label: string; mm: number; scaled_mm: number }>;
  };
  planner: {
    assignments: TeamAssignment[];
    coverage_summary: string;
    pct_reached_30m: number;
    people_reached_30m: number;
    total_at_risk_people: number;
    evacuation_order: EvacuationStep[];
  };
  alerts: AlertItem[];
  activity_log: ActivityEntry[];
}

export interface AppSettings {
  analystView: boolean;
  yoloEndpointUrl: string;
  includeExifOnExport: boolean;
  riskWeights: RiskWeights;
}
