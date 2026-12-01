import {
  DAMAGE_EVIDENCE_TEXT,
  SAMPLE_DETECTIONS,
  SAMPLE_FACILITIES,
  SAMPLE_INITIAL_FIELD_REPORTS,
  SAMPLE_RAINFALL_HOURLY,
  SAMPLE_RESOURCES,
  SAMPLE_ROADS,
  SAMPLE_ZONE_SEEDS,
  type ZoneSeed,
} from '../data/sampleCaseData.ts';
import {
  DEFAULT_RISK_WEIGHTS,
  type ActivityEntry,
  type AlertItem,
  type CaseFile,
  type ConfidenceDetails,
  type DamageLevel,
  type Detection,
  type FieldReport,
  type HourlyProjection,
  type RiskLevel,
  type RiskWeights,
  type RoadFeature,
  type ZoneAssessment,
} from '../types/resq.ts';
import { haversineMeters } from './georef.ts';
import { computeZoneSafeRoutes, runTravelTimePlanner } from './planner.ts';

export function riskLevelFromScore(score: number): RiskLevel {
  if (score >= 80) return 'Critical';
  if (score >= 60) return 'High';
  if (score >= 30) return 'Moderate';
  return 'Low';
}

export function bandOrder(level: RiskLevel): number {
  if (level === 'Critical') return 3;
  if (level === 'High') return 2;
  if (level === 'Moderate') return 1;
  return 0;
}

export function nextHigherBand(level: RiskLevel): RiskLevel {
  if (level === 'Low') return 'Moderate';
  if (level === 'Moderate') return 'High';
  return 'Critical';
}

function imdClass(mm24: number, mm1: number): string {
  if (mm24 >= 204.5 || mm1 >= 50) return 'Extremely Heavy';
  if (mm24 >= 115.6 || mm1 >= 35) return 'Very Heavy';
  if (mm24 >= 64.5 || mm1 >= 20) return 'Heavy';
  if (mm24 >= 15.6 || mm1 >= 7.5) return 'Moderate';
  return 'Light';
}

/**
 * Field Reports Trust Rules (Item 7):
 * - Merge duplicates (< 100 m & < 15 min) while preserving original record traceability
 * - Count independent active report clusters per zone within 500 m
 * - 1 independent report -> unverified flag + small capped score boost (+3 max), cannot raise band
 * - >= 2 independent reports within 500 m -> corroborated! Allows zone Risk band to rise by +1 level
 */
export function processFieldReports(rawReports: FieldReport[]): {
  processed: FieldReport[];
  zoneTrust: Record<
    string,
    {
      activeCount: number;
      independentCount: number;
      corroborated: boolean;
      unverified: boolean;
      cappedBoost: number;
      avgTrust: number;
      newestAgeMin: number;
    }
  >;
} {
  const cloned = rawReports.map((r) => ({ ...r }));
  const nowMs = Date.parse('2026-11-30T15:15:00Z');

  // Deduplicate (< 100 m and < 15 min) among non-rejected reports
  for (let i = 0; i < cloned.length; i++) {
    const a = cloned[i];
    if (a.status === 'rejected') continue;
    a.status = 'active';
    a.merged_into_id = undefined;

    for (let j = 0; j < i; j++) {
      const b = cloned[j];
      if (b.status !== 'active') continue;
      if (a.zone_id !== b.zone_id) continue;
      const dist = haversineMeters(a.lat, a.lon, b.lat, b.lon);
      const tA = Date.parse(a.time) || nowMs;
      const tB = Date.parse(b.time) || nowMs;
      const diffMin = Math.abs(tA - tB) / 60000;
      if (dist <= 100 && diffMin <= 15) {
        a.status = 'merged';
        a.merged_into_id = b.id;
        break;
      }
    }
  }

  const zoneTrust: Record<
    string,
    {
      activeCount: number;
      independentCount: number;
      corroborated: boolean;
      unverified: boolean;
      cappedBoost: number;
      avgTrust: number;
      newestAgeMin: number;
    }
  > = {};

  for (const r of cloned) {
    if (r.status !== 'active') continue;
    if (!zoneTrust[r.zone_id]) {
      zoneTrust[r.zone_id] = {
        activeCount: 0,
        independentCount: 0,
        corroborated: false,
        unverified: false,
        cappedBoost: 0,
        avgTrust: 0,
        newestAgeMin: 999,
      };
    }
  }

  // Group active reports per zone and check if >= 2 independent reports sit within 500 m
  const byZone: Record<string, FieldReport[]> = {};
  for (const r of cloned) {
    if (r.status === 'active') {
      byZone[r.zone_id] = byZone[r.zone_id] || [];
      byZone[r.zone_id].push(r);
    }
  }

  for (const [zid, list] of Object.entries(byZone)) {
    const uniqueGroups = new Set(list.map((r) => r.independent_group_id || r.id));
    let hasPairWithin500m = false;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (
          (list[i].independent_group_id || list[i].id) !==
            (list[j].independent_group_id || list[j].id) &&
          haversineMeters(list[i].lat, list[i].lon, list[j].lat, list[j].lon) <= 500
        ) {
          hasPairWithin500m = true;
        }
      }
    }

    const avgTrust =
      list.reduce((s, r) => s + r.reporter_trust_weight, 0) / Math.max(1, list.length);
    const newestAgeMin = Math.min(
      ...list.map((r) => Math.max(1, Math.round(Math.abs(nowMs - (Date.parse(r.time) || nowMs)) / 60000)))
    );

    const corroborated = uniqueGroups.size >= 2 && hasPairWithin500m;
    const unverified = list.length >= 1 && !corroborated;
    const cappedBoost = corroborated ? Math.round(avgTrust * 7) : Math.min(3, Math.round(avgTrust * 3));

    zoneTrust[zid] = {
      activeCount: list.length,
      independentCount: uniqueGroups.size,
      corroborated,
      unverified,
      cappedBoost,
      avgTrust: Number(avgTrust.toFixed(2)),
      newestAgeMin,
    };
  }

  return { processed: cloned, zoneTrust };
}

/**
 * Computed Confidence (Item 3):
 * Derived from:
 * - sourceCount (out of 5: satellite, drone, rain, road_data, field_report)
 * - sourcesAgreeing within 1 Risk band of the combined Risk level
 * - average source age penalty
 * Formula:
 *   confidence = clamp(20, 96, 25 + sourceCoverage * 35 + agreementRatio * 30 - agePenalty)
 * Range width (uncertainty +/-):
 *   uncertainty = round(18 - (confidence / 100) * 14)   (yields +/-4 to +/-15)
 */
export function computeZoneConfidence(params: {
  seed: ZoneSeed;
  combinedLevel: RiskLevel;
  rainSubScore: number;
  roadSubScore: number;
  fieldInfo?: { activeCount: number; corroborated: boolean; newestAgeMin: number };
  rainAgeMin: number;
}): { confidence: ConfidenceDetails; uncertainty: number } {
  const { seed, combinedLevel, rainSubScore, roadSubScore, fieldInfo, rainAgeMin } = params;
  const dmgScoreMap: Record<DamageLevel, number> = { none: 12, minor: 42, major: 74, destroyed: 92 };

  const sourceBands: Array<{ name: string; band: RiskLevel; ageMin: number }> = [];
  if (seed.has_satellite) {
    sourceBands.push({
      name: 'satellite',
      band: riskLevelFromScore(dmgScoreMap[seed.satellite_damage]),
      ageMin: seed.satellite_age_min,
    });
  }
  if (seed.has_drone) {
    sourceBands.push({
      name: 'drone',
      band: riskLevelFromScore(dmgScoreMap[seed.drone_damage]),
      ageMin: seed.drone_age_min,
    });
  }
  sourceBands.push({
    name: 'rain',
    band: riskLevelFromScore(rainSubScore),
    ageMin: rainAgeMin,
  });
  sourceBands.push({
    name: 'road_data',
    band: riskLevelFromScore(roadSubScore),
    ageMin: 12,
  });
  if (fieldInfo && fieldInfo.activeCount > 0) {
    sourceBands.push({
      name: 'field_report',
      band: fieldInfo.corroborated ? combinedLevel : 'Moderate',
      ageMin: fieldInfo.newestAgeMin,
    });
  }

  const targetOrder = bandOrder(combinedLevel);
  const agreeing = sourceBands.filter((s) => Math.abs(bandOrder(s.band) - targetOrder) <= 1).length;
  const sourceCoverage = sourceBands.length / 5;
  const agreementRatio = agreeing / Math.max(1, sourceBands.length);
  const avgAgeMin = Math.round(
    sourceBands.reduce((s, x) => s + x.ageMin, 0) / Math.max(1, sourceBands.length)
  );
  const agePenalty = Math.min(18, Math.max(0, (avgAgeMin - 15) * 0.22));

  const score = Math.max(
    22,
    Math.min(96, Math.round(25 + sourceCoverage * 35 + agreementRatio * 30 - agePenalty))
  );
  const uncertainty = Math.max(4, Math.min(15, Math.round(18 - (score / 100) * 14)));
  const label: ConfidenceDetails['label'] =
    score >= 76 ? 'high confidence' : score >= 52 ? 'moderate confidence' : 'low confidence';

  const formulaText = `25 + (${sourceBands.length}/5)*35 + (${agreeing}/${sourceBands.length})*30 - ${agePenalty.toFixed(
    1
  )} age penalty = ${score}/100 -> ±${uncertainty}% range`;

  return {
    confidence: {
      score,
      label,
      sources_present: sourceBands.map((s) => s.name),
      sources_agreeing: agreeing,
      avg_age_min: avgAgeMin,
      formula_text: formulaText,
    },
    uncertainty,
  };
}

function projectWithMultiplier(
  seed: ZoneSeed,
  total6hBase: number,
  futureSeries: Array<{ offset_hr: number; time_label: string; scaled_mm: number }>,
  rainBandFactor: number
) {
  const scaled6h = total6hBase * rainBandFactor;
  const baseRisk = Math.min(
    98,
    Math.round(22 + (scaled6h / 180) * 42 * seed.flood_susceptibility + seed.flood_susceptibility * 24)
  );
  let cum = 0;
  let highIdx: number | null = baseRisk >= 60 ? 0 : null;
  let critIdx: number | null = baseRisk >= 80 ? 0 : null;

  const points = futureSeries.map((step) => {
    cum += step.scaled_mm * rainBandFactor;
    const projected = Math.min(
      99,
      Math.round(baseRisk + (cum / 160) * 28 * seed.flood_susceptibility - step.offset_hr * 0.35)
    );
    if (highIdx === null && projected >= 60) highIdx = step.offset_hr;
    if (critIdx === null && projected >= 80) critIdx = step.offset_hr;
    return { offset_hr: step.offset_hr, time_label: step.time_label, rain_mm: step.scaled_mm, projected };
  });

  return { points, highIdx, critIdx };
}

function formatCrossingRange(
  earliestHr: number | null,
  latestHr: number | null,
  alreadyText: string
): string {
  if (earliestHr === 0 && latestHr === 0) return alreadyText;
  if (earliestHr === null && latestHr === null) return 'Not reached in 6h window';
  const startHr = earliestHr ?? latestHr ?? 0;
  const endHr = latestHr ?? Math.min(6, startHr + 2);
  const fmt = (offset: number) => `${String((15 + offset) % 24).padStart(2, '0')}:00`;
  if (startHr === 0 && endHr > 0) return `Now – ${fmt(endHr)}`;
  if (startHr === endHr) return `about ${fmt(startHr)}–${fmt(startHr + 1)}`;
  return `about ${fmt(startHr)}–${fmt(endHr)}`;
}

export function buildCaseFile(params: {
  weights?: RiskWeights;
  rainMultiplier?: number;
  useLiveOpenMeteo?: boolean;
  customRainfallHourly?: Array<{ offset_hr: number; time_label: string; mm: number }>;
  rainFreshness?: { label: string; age_min: number; timestamp: string };
  userDetections?: Detection[];
  fieldReports?: FieldReport[];
  extraLogs?: ActivityEntry[];
}): CaseFile {
  const weights: RiskWeights = params.weights ?? DEFAULT_RISK_WEIGHTS;
  const weightSum = Math.max(
    0.01,
    weights.hazard + weights.exposure + weights.vulnerability + weights.accessibility + weights.time
  );
  const nw: RiskWeights = {
    hazard: weights.hazard / weightSum,
    exposure: weights.exposure / weightSum,
    vulnerability: weights.vulnerability / weightSum,
    accessibility: weights.accessibility / weightSum,
    time: weights.time / weightSum,
  };

  const rainMultiplier = params.rainMultiplier ?? 1.0;
  const useLiveOpenMeteo = params.useLiveOpenMeteo ?? false;
  const rawHourly = params.customRainfallHourly ?? SAMPLE_RAINFALL_HOURLY;
  const nowIso = new Date().toISOString();
  const ts = '2026-11-30T15:15:00Z';

  // Merge sample detections + user-supplied scene detections
  const detections: Detection[] = [...SAMPLE_DETECTIONS, ...(params.userDetections ?? [])];

  // Process field reports with trust + duplicate merge rules
  const { processed: fieldReports, zoneTrust } = processFieldReports(
    params.fieldReports ?? SAMPLE_INITIAL_FIELD_REPORTS
  );

  // Update roads based on rain multiplier
  const roads: RoadFeature[] = SAMPLE_ROADS.map((rd) => {
    const p = { ...rd.properties };
    const depth = Number((p.base_flood_depth_m * (0.6 + 0.4 * rainMultiplier)).toFixed(2));
    p.effective_flood_depth_m = depth;
    if (depth >= 0.65) {
      p.status = 'blocked';
      p.decision_explanation = `Blocked: ${depth} m floodwater exceeds 0.65 m cutoff.`;
    } else if (depth >= 0.3) {
      p.status = 'partial';
      p.decision_explanation = `Partial: ${depth} m standing water (${Math.round(p.flooded_speed_penalty * 100)}% speed).`;
    } else {
      p.status = 'open';
      p.decision_explanation = `Open: ${depth} m runoff within safe vehicle clearance.`;
    }
    return { ...rd, properties: p };
  });

  // Rain totals & Time-to-Critical x0.8 / x1.2 forecast uncertainty
  const scaledHourly = rawHourly.map((h) => ({
    ...h,
    scaled_mm: Number((h.mm * rainMultiplier).toFixed(1)),
  }));
  const pastOrNow = scaledHourly.filter((h) => h.offset_hr <= 0);
  const future = scaledHourly.filter((h) => h.offset_hr >= 0);
  const sumLast = (arr: typeof scaledHourly, n: number) =>
    Number(arr.slice(-n).reduce((s, x) => s + x.scaled_mm, 0).toFixed(1));
  const total1h = sumLast(pastOrNow, 1);
  const total3h = sumLast(pastOrNow, 3);
  const total6h = sumLast(pastOrNow, 6);
  const total24h = sumLast(pastOrNow, 24);
  const imd = imdClass(total24h, total1h);

  // People detected per zone
  const detPeople: Record<string, number> = {};
  const detCountsByZone: Record<string, number> = {};
  for (const d of detections) {
    detCountsByZone[d.zone_id] = (detCountsByZone[d.zone_id] || 0) + 1;
    if (d.class === 'person' || d.class.includes('person')) {
      detPeople[d.zone_id] = (detPeople[d.zone_id] || 0) + d.count;
    }
  }

  const dmgWeight: Record<DamageLevel, number> = { none: 12, minor: 42, major: 74, destroyed: 92 };

  // Pre-pass for zone levels so route warnings know which zones are High/Critical
  const roughLevels: Record<string, RiskLevel> = {};
  for (const z of SAMPLE_ZONE_SEEDS) {
    const rough = Math.round(
      0.5 * dmgWeight[z.satellite_damage] + 0.5 * Math.min(100, (total6h / 180) * 90 * z.flood_susceptibility)
    );
    roughLevels[z.zone_id] = riskLevelFromScore(rough);
  }

  const accessMap = computeZoneSafeRoutes(
    SAMPLE_ZONE_SEEDS.map((z) => z.zone_id),
    roughLevels,
    roads,
    SAMPLE_FACILITIES
  );

  // Compute component subscores & base weighted score per zone
  const computedRows = SAMPLE_ZONE_SEEDS.map((z) => {
    const acc = accessMap[z.zone_id];
    const trust = zoneTrust[z.zone_id];

    const lowRun = projectWithMultiplier(z, total6h, future, 0.8);
    const midRun = projectWithMultiplier(z, total6h, future, 1.0);
    const highRun = projectWithMultiplier(z, total6h, future, 1.2);

    const hourly_projection: HourlyProjection[] = midRun.points.map((pt, idx) => ({
      offset_hr: pt.offset_hr,
      time_label: pt.time_label,
      rain_mm: pt.rain_mm,
      projected_risk: pt.projected,
      projected_risk_low: lowRun.points[idx]?.projected ?? pt.projected,
      projected_risk_high: highRun.points[idx]?.projected ?? pt.projected,
    }));

    const timeToHigh = formatCrossingRange(highRun.highIdx, lowRun.highIdx, 'Already High');
    const timeToCrit = formatCrossingRange(highRun.critIdx, lowRun.critIdx, 'Already Critical');
    const ttcMin =
      midRun.critIdx === 0 ? 0 : midRun.critIdx !== null ? midRun.critIdx * 60 : 420;

    const peopleMid = Math.round(z.grid_population * z.exposed_fraction) + (detPeople[z.zone_id] || 0);
    const peopleRange = `${Math.round(peopleMid * 0.84).toLocaleString()}–${Math.round(
      peopleMid * 1.18
    ).toLocaleString()}`;

    const rainSub = Math.min(100, Math.round((total6h / 180) * 85 * z.flood_susceptibility));
    const hazard = Math.min(100, Math.round(0.55 * dmgWeight[z.satellite_damage] + 0.45 * rainSub));
    const exposure = Math.min(100, Math.round((peopleMid / 11000) * 100));
    const vulnerability = Math.min(100, Math.round(z.flood_susceptibility * 75 + z.elderly_pct * 1.4));
    const accessibility = acc.cut_off ? 92 : acc.access_status === 'degraded' ? 68 : 22;
    const timePressure = ttcMin === 0 ? 95 : ttcMin <= 60 ? 82 : ttcMin <= 180 ? 64 : 28;

    const rawWeighted =
      nw.hazard * hazard +
      nw.exposure * exposure +
      nw.vulnerability * vulnerability +
      nw.accessibility * accessibility +
      nw.time * timePressure;

    const reportBoost = trust ? trust.cappedBoost : 0;
    const score = Math.max(5, Math.min(99, Math.round(rawWeighted + reportBoost)));
    let level = riskLevelFromScore(score);
    let bandRaised = false;
    if (trust?.corroborated && bandOrder(level) < 3) {
      // 2 independent reports within 500 m corroborate and allow band to rise by 1 level
      const raised = nextHigherBand(level);
      if (raised !== level) {
        level = raised;
        bandRaised = true;
      }
    }

    const { confidence, uncertainty } = computeZoneConfidence({
      seed: z,
      combinedLevel: level,
      rainSubScore: rainSub,
      roadSubScore: accessibility,
      fieldInfo: trust
        ? { activeCount: trust.activeCount, corroborated: trust.corroborated, newestAgeMin: trust.newestAgeMin }
        : undefined,
      rainAgeMin: params.rainFreshness?.age_min ?? 5,
    });

    const range_low = Math.max(1, score - uncertainty);
    const range_high = Math.min(99, score + uncertainty);

    // Plain-language evidence (no agent jargon!)
    const evidence_plain: string[] = [];
    if (z.has_drone) evidence_plain.push(`${detCountsByZone[z.zone_id] || 0} drone detections`);
    if (z.has_satellite) evidence_plain.push('satellite flood/damage pass');
    const blockedLinks = roads.filter(
      (r) =>
        (r.properties.from_node === z.zone_id || r.properties.to_node === z.zone_id) &&
        r.properties.status === 'blocked'
    );
    blockedLinks.forEach((b) => evidence_plain.push(`${b.properties.name} blocked`));
    evidence_plain.push(`rain forecast (${total6h} mm / 6h)`);
    if (trust && trust.activeCount > 0) {
      evidence_plain.push(
        `${trust.activeCount} field report${trust.activeCount > 1 ? 's' : ''}${
          trust.corroborated ? ' (2+ corroborated within 500 m)' : ' (unverified, <2 within 500 m)'
        }`
      );
    }

    const assessment: ZoneAssessment = {
      rank: 0,
      zone_id: z.zone_id,
      zone_name: z.zone_name,
      lat: z.lat,
      lon: z.lon,
      risk_pct: score,
      range_low,
      range_high,
      uncertainty,
      confidence,
      confidence_tag: `${level}, ${score}% (${range_low}–${range_high})`,
      level,
      band_raised_by_reports: bandRaised,
      unverified_field_flag: Boolean(trust?.unverified),
      index_label: 'Prioritisation index, not a probability',
      evidence_plain,
      sensitivity: { rank_changes: false, details: 'Rank stable across ±20% weight shifts.' },
      breakdown: {
        hazard: { score: hazard, weight: Number(nw.hazard.toFixed(2)) },
        exposure: { score: exposure, weight: Number(nw.exposure.toFixed(2)) },
        vulnerability: { score: vulnerability, weight: Number(nw.vulnerability.toFixed(2)) },
        accessibility: { score: accessibility, weight: Number(nw.accessibility.toFixed(2)) },
        time_pressure: { score: timePressure, weight: Number(nw.time.toFixed(2)) },
      },
      damage_level: z.satellite_damage,
      damage_evidence: DAMAGE_EVIDENCE_TEXT[z.zone_id] || '',
      structures: {
        none: Math.round(z.grid_population * 0.05),
        minor: Math.round(z.grid_population * 0.012),
        major: z.satellite_damage === 'major' || z.satellite_damage === 'destroyed' ? 240 : 45,
        destroyed: z.satellite_damage === 'destroyed' ? 54 : z.satellite_damage === 'major' ? 18 : 2,
      },
      people_at_risk_range: peopleRange,
      people_at_risk_mid: peopleMid,
      critical_facilities: z.critical_facilities,
      road_access: acc.access_status,
      cut_off: acc.cut_off,
      nearest_hospital: acc.nearest_hospital,
      nearest_shelter: acc.nearest_shelter,
      safe_route_roads: acc.safe_route_roads,
      safe_route_coords: acc.safe_route_coords,
      safe_route_eta_min: acc.safe_route_eta_min,
      safe_route_passes_high_critical: acc.safe_route_passes_high_critical,
      route_risk_warning: acc.route_risk_warning,
      time_to_high: timeToHigh,
      time_to_critical: timeToCrit,
      time_to_critical_minutes: ttcMin,
      hourly_projection,
      assigned_team: 'Standby Pool',
      recommended_action: `Monitor drainage and prepare evacuation to ${acc.nearest_shelter}.`,
      timestamp: ts,
    };

    return assessment;
  });

  // Sort by Risk % descending, then shortest Time to Critical
  computedRows.sort(
    (a, b) => b.risk_pct - a.risk_pct || a.time_to_critical_minutes - b.time_to_critical_minutes
  );
  computedRows.forEach((z, idx) => {
    z.rank = idx + 1;
  });

  // Sensitivity Analysis (Item 2): move each of the 5 weights by +20% and -20% and check if any zone's rank changes
  const baseRankMap: Record<string, number> = {};
  computedRows.forEach((z) => (baseRankMap[z.zone_id] = z.rank));
  const weightKeys: Array<keyof RiskWeights> = [
    'hazard',
    'exposure',
    'vulnerability',
    'accessibility',
    'time',
  ];
  const zoneShifts: Record<string, Set<string>> = {};
  for (const z of computedRows) zoneShifts[z.zone_id] = new Set();

  for (const k of weightKeys) {
    for (const mult of [0.8, 1.2]) {
      const tw = { ...nw, [k]: nw[k] * mult };
      const sum = tw.hazard + tw.exposure + tw.vulnerability + tw.accessibility + tw.time;
      const scored = computedRows.map((z) => {
        const s =
          (tw.hazard * z.breakdown.hazard.score +
            tw.exposure * z.breakdown.exposure.score +
            tw.vulnerability * z.breakdown.vulnerability.score +
            tw.accessibility * z.breakdown.accessibility.score +
            tw.time * z.breakdown.time_pressure.score) /
          sum;
        return { zone_id: z.zone_id, s, ttc: z.time_to_critical_minutes };
      });
      scored.sort((a, b) => b.s - a.s || a.ttc - b.ttc);
      scored.forEach((row, idx) => {
        const newRank = idx + 1;
        if (newRank !== baseRankMap[row.zone_id]) {
          zoneShifts[row.zone_id].add(`${k} ${mult > 1 ? '+20%' : '-20%'} (#${baseRankMap[row.zone_id]}→#${newRank})`);
        }
      });
    }
  }

  computedRows.forEach((z) => {
    const reasons = Array.from(zoneShifts[z.zone_id]);
    z.sensitivity = reasons.length
      ? { rank_changes: true, details: `Rank shifts under ±20%: ${reasons.slice(0, 2).join(', ')}` }
      : { rank_changes: false, details: 'Rank stays unchanged under ±20% weight shifts.' };
  });

  // Travel-Time Planner (Dijkstra + Greedy Capacity)
  const zoneCoords: Record<string, [number, number]> = {};
  for (const z of computedRows) zoneCoords[z.zone_id] = [z.lat, z.lon];
  const planner = runTravelTimePlanner(computedRows, SAMPLE_RESOURCES, roads, zoneCoords);

  // Deduplicated Alerts (Item 8): group/dedupe by zone + rule, rank by severity then shortest TTC
  const rawAlerts: AlertItem[] = [];
  const seenKeys = new Set<string>();
  let altIdx = 1;

  const pushAlert = (item: Omit<AlertItem, 'id'>) => {
    if (seenKeys.has(item.dedupe_key)) return;
    seenKeys.add(item.dedupe_key);
    rawAlerts.push({ ...item, id: `ALT-${String(altIdx++).padStart(3, '0')}` });
  };

  for (const z of computedRows) {
    if (z.level === 'Critical') {
      pushAlert({
        dedupe_key: `${z.zone_id}:critical`,
        zone_id: z.zone_id,
        zone_name: z.zone_name,
        rule: 'risk_threshold_crossed',
        severity: 'Critical',
        zone_level: z.level,
        time_to_critical_minutes: z.time_to_critical_minutes,
        timestamp: ts,
        en: `${z.zone_name} is at ${z.level}, ${z.risk_pct}% (${z.range_low}–${z.range_high}). Deploy ${z.assigned_team}.`,
        hi: `${z.zone_name} ${z.level} स्तर (${z.risk_pct}%) पर है। ${z.assigned_team} को भेजें।`,
        ta: `${z.zone_name} ${z.level} நிலை (${z.risk_pct}%). ${z.assigned_team} அனுப்பவும்.`,
        recommended_action: z.recommended_action,
      });
    } else if (z.time_to_critical_minutes <= 120) {
      pushAlert({
        dedupe_key: `${z.zone_id}:ttc`,
        zone_id: z.zone_id,
        zone_name: z.zone_name,
        rule: 'time_to_critical',
        severity: 'High',
        zone_level: z.level,
        time_to_critical_minutes: z.time_to_critical_minutes,
        timestamp: ts,
        en: `${z.zone_name} screening estimate to Critical: ${z.time_to_critical}. Pre-evacuate to ${z.nearest_shelter}.`,
        hi: `${z.zone_name} के गंभीर स्तर पर पहुंचने का अनुमान: ${z.time_to_critical}। ${z.nearest_shelter} में निकासी शुरू करें।`,
        ta: `${z.zone_name} அபாய நிலை அடையும் நேரம்: ${z.time_to_critical}.`,
        recommended_action: `Move priority households to ${z.nearest_shelter}.`,
      });
    }

    if (z.cut_off) {
      pushAlert({
        dedupe_key: `${z.zone_id}:cutoff`,
        zone_id: z.zone_id,
        zone_name: z.zone_name,
        rule: 'road_cut_off',
        severity: 'Critical',
        zone_level: z.level,
        time_to_critical_minutes: z.time_to_critical_minutes,
        timestamp: ts,
        en: `Wheeled road access to ${z.zone_name} is cut off. Dispatch boats only.`,
        hi: `${z.zone_name} का सड़क मार्ग बंद है। केवल बचाव नाव भेजें।`,
        ta: `${z.zone_name} சாலை துண்டிக்கப்பட்டது. படகு மட்டும் அனுப்பவும்.`,
        recommended_action: 'Dispatch boat squad via nearest staging point.',
      });
    }
  }

  for (const rd of roads) {
    if (rd.properties.status === 'blocked') {
      const z = computedRows.find((r) => r.zone_id === rd.properties.from_node) || computedRows[0];
      pushAlert({
        dedupe_key: `${z.zone_id}:road:${rd.properties.id}`,
        zone_id: z.zone_id,
        zone_name: z.zone_name,
        rule: 'road_blocked',
        severity: 'High',
        zone_level: z.level,
        time_to_critical_minutes: z.time_to_critical_minutes,
        timestamp: ts,
        en: `Road blocked in ${z.zone_name}: ${rd.properties.name} (${rd.properties.effective_flood_depth_m} m floodwater).`,
        hi: `${z.zone_name} में सड़क बंद: ${rd.properties.name} (${rd.properties.effective_flood_depth_m} मी जलभराव)।`,
        ta: `சாலை மூடப்பட்டது: ${rd.properties.name}.`,
        recommended_action: 'Follow safe bypass route shown on map.',
      });
    }
  }

  for (const fac of SAMPLE_FACILITIES) {
    if (fac.occupied / Math.max(1, fac.capacity) >= 0.9) {
      const z = computedRows.find((r) => r.zone_id === fac.zone_id) || computedRows[0];
      const pct = Math.round((fac.occupied * 100) / fac.capacity);
      pushAlert({
        dedupe_key: `${fac.zone_id}:cap:${fac.id}`,
        zone_id: fac.zone_id,
        zone_name: z.zone_name,
        rule: 'facility_near_capacity',
        severity: 'Moderate',
        zone_level: z.level,
        time_to_critical_minutes: z.time_to_critical_minutes,
        timestamp: ts,
        en: `${fac.name} at ${pct}% capacity. Divert overflow to Guindy facilities.`,
        hi: `${fac.name} ${pct}% भर चुका है। अतिरिक्त लोगों को गिंडी भेजें।`,
        ta: `${fac.name} ${pct}% நிரம்பியது.`,
        recommended_action: 'Route incoming evacuees to Anna Univ / King Institute.',
      });
    }
  }

  rawAlerts.sort(
    (a, b) =>
      bandOrder(b.severity) - bandOrder(a.severity) ||
      a.time_to_critical_minutes - b.time_to_critical_minutes
  );

  const activity_log: ActivityEntry[] = [
    ...(params.extraLogs ?? []),
    {
      agent: 'Orchestrator',
      timestamp: ts,
      summary: `Pipeline executed at rain=${rainMultiplier.toFixed(2)}x (${useLiveOpenMeteo ? 'Live Open-Meteo' : 'Sample IMD series'}).`,
      inputs: `6 zones, ${detections.length} detections, ${fieldReports.filter((f) => f.status === 'active').length} active field reports`,
      outputs: `Top priority: #1 ${computedRows[0].zone_name} (${computedRows[0].confidence_tag})`,
    },
    {
      agent: 'Risk & Confidence',
      timestamp: ts,
      summary: `Computed weighted prioritisation index and dynamic source-agreement confidence for 6 zones.`,
      inputs: `Weights H=${nw.hazard.toFixed(2)}, E=${nw.exposure.toFixed(2)}, V=${nw.vulnerability.toFixed(2)}, A=${nw.accessibility.toFixed(2)}, T=${nw.time.toFixed(2)}`,
      outputs: `Sensitivity check completed across ±20% weight shifts; ${rawAlerts.length} deduplicated alerts emitted.`,
    },
    {
      agent: 'Travel-Time Planner',
      timestamp: ts,
      summary: planner.coverage_summary,
      inputs: `${SAMPLE_RESOURCES.length} response teams, ${roads.length} road graph edges (Dijkstra ETA)`,
      outputs: `${planner.assignments.length} teams assigned; ${planner.pct_reached_30m}% reached within 30 min.`,
    },
    {
      agent: 'Field Trust Filter',
      timestamp: ts,
      summary: `Evaluated ${fieldReports.length} field reports (${fieldReports.filter((f) => f.status === 'merged').length} duplicate merged, ${fieldReports.filter((f) => f.status === 'rejected').length} rejected).`,
      inputs: '500m corroboration radius, 100m/15m deduplication',
      outputs: `Corroborated zones: ${Object.entries(zoneTrust)
        .filter(([, v]) => v.corroborated)
        .map(([k]) => k)
        .join(', ') || 'none'}`,
    },
  ];

  const features = [
    ...computedRows.map((z) => ({
      type: 'Feature',
      id: z.zone_id,
      properties: { feature_type: 'zone', ...z },
      geometry: { type: 'Point', coordinates: [z.lon, z.lat] },
    })),
    ...detections.map((d) => ({
      type: 'Feature',
      id: d.id,
      properties: { feature_type: 'detection', ...d },
      geometry: d.lat !== null && d.lon !== null ? { type: 'Point', coordinates: [d.lon, d.lat] } : null,
    })),
  ];

  return {
    type: 'FeatureCollection',
    metadata: {
      case_id: 'RESQ-CHN-2026-1130',
      locality: 'South Chennai Basin (Velachery – Adyar – Pallikaranai)',
      is_sample_demo: true,
      generated_at: ts,
      last_updated_iso: nowIso,
      what_if_rain_multiplier: rainMultiplier,
      use_live_open_meteo: useLiveOpenMeteo,
      sar_cloud_cover_active: true,
      freshness: {
        satellite: { label: 'Sample Sentinel-2 + SAR', age_min: 38, timestamp: '2026-11-30T14:37:00Z' },
        uav: { label: 'Sample UAV Flight (16 frames)', age_min: 12, timestamp: '2026-11-30T15:13:45Z' },
        rain: params.rainFreshness ?? {
          label: 'Sample IMD Storm Series',
          age_min: 5,
          timestamp: '2026-11-30T15:10:00Z',
        },
      },
    },
    features,
    detections,
    field_reports: fieldReports,
    roads,
    facilities: SAMPLE_FACILITIES,
    resources: SAMPLE_RESOURCES,
    zones: computedRows,
    weights: nw,
    rain_summary: {
      rolling_1h_mm: total1h,
      rolling_3h_mm: total3h,
      rolling_6h_mm: total6h,
      rolling_24h_mm: total24h,
      imd_class: imd,
      what_if_multiplier: rainMultiplier,
      disclaimer:
        'Screening estimate using x0.8 and x1.2 rainfall forecast bands, not a calibrated 2D hydrodynamic model.',
      hourly_series: scaledHourly,
    },
    planner,
    alerts: rawAlerts,
    activity_log,
  };
}
