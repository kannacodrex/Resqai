import type { GcpInputRecord, GeorefEval, TelemetryRow } from '../types/resq.ts';

const EARTH_R = 6378137.0;

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function createEmptyGeorefEval(): GeorefEval {
  return {
    loaded: false,
    is_sample: false,
    target_error_m: 10.0,
    mean_error_m: null,
    median_error_m: null,
    max_error_m: null,
    passes_target: null,
    gcp_results: [],
  };
}

export function evaluateGeorefRecords(records: GcpInputRecord[], isSample = false): GeorefEval {
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('Evaluation JSON must be a non-empty array of GCP records.');
  }

  const gcp_results = records.map((rec, idx) => {
    const est_lat = Number(rec.est_lat);
    const est_lon = Number(rec.est_lon);
    const true_lat = Number(rec.true_lat);
    const true_lon = Number(rec.true_lon);
    if ([est_lat, est_lon, true_lat, true_lon].some((v) => !Number.isFinite(v))) {
      throw new Error(`Invalid coordinates on GCP record #${idx + 1} (${rec.gcp_id || 'unknown'}).`);
    }
    const error_m = Number(haversineMeters(est_lat, est_lon, true_lat, true_lon).toFixed(2));
    return {
      gcp_id: String(rec.gcp_id || `GCP-${idx + 1}`),
      label: String(rec.label || rec.gcp_id || `Point ${idx + 1}`),
      est_lat,
      est_lon,
      true_lat,
      true_lon,
      error_m,
    };
  });

  const errors = gcp_results.map((r) => r.error_m).sort((a, b) => a - b);
  const mean = errors.reduce((s, v) => s + v, 0) / errors.length;
  const mid = Math.floor(errors.length / 2);
  const median = errors.length % 2 === 0 ? (errors[mid - 1] + errors[mid]) / 2 : errors[mid];
  const max = errors[errors.length - 1];

  return {
    loaded: true,
    is_sample: isSample,
    target_error_m: 10.0,
    mean_error_m: Number(mean.toFixed(2)),
    median_error_m: Number(median.toFixed(2)),
    max_error_m: Number(max.toFixed(2)),
    passes_target: mean <= 10.0,
    gcp_results,
  };
}

export function pixelToGroundLatLon(params: {
  u: number;
  v: number;
  uav_lat: number;
  uav_lon: number;
  uav_alt_m: number;
  yaw_deg: number;
  pitch_deg: number;
  roll_deg: number;
  focal_length_mm: number;
  sensor_width_mm: number;
  img_w: number;
  img_h: number;
  ground_elev_m: number;
}): { lat: number; lon: number; radius_m: number } {
  const fx = (params.focal_length_mm / Math.max(1, params.sensor_width_mm)) * params.img_w;
  const fy = fx;
  const cx = params.img_w / 2;
  const cy = params.img_h / 2;

  const xImg = (params.u - cx) / Math.max(1, fx);
  const yImg = (params.v - cy) / Math.max(1, fy);
  const norm = Math.sqrt(1 + xImg * xImg + yImg * yImg);
  const camX = 1 / norm;
  const camY = xImg / norm;
  const camZ = yImg / norm;

  const r = (params.roll_deg * Math.PI) / 180;
  const p = (params.pitch_deg * Math.PI) / 180;
  const y = (params.yaw_deg * Math.PI) / 180;

  const rx = camX;
  const ry = camY * Math.cos(r) - camZ * Math.sin(r);
  const rz = camY * Math.sin(r) + camZ * Math.cos(r);

  const dep = -p;
  const px = rx * Math.cos(dep) - rz * Math.sin(dep);
  const py = ry;
  const pz = rx * Math.sin(dep) + rz * Math.cos(dep);

  const north = px * Math.cos(y) - py * Math.sin(y);
  const east = px * Math.sin(y) + py * Math.cos(y);
  const down = Math.max(0.08, pz);

  const heightAgl = Math.max(5, params.uav_alt_m - params.ground_elev_m);
  const scale = heightAgl / down;
  const dNorth = north * scale;
  const dEast = east * scale;

  const dLat = (dNorth / EARTH_R) * (180 / Math.PI);
  const dLon = (dEast / (EARTH_R * Math.cos((params.uav_lat * Math.PI) / 180))) * (180 / Math.PI);
  const radius = Math.sqrt(2.2 ** 2 + ((heightAgl * 0.025) / Math.max(0.3, down)) ** 2 + 1.2 ** 2);

  return {
    lat: Number((params.uav_lat + dLat).toFixed(6)),
    lon: Number((params.uav_lon + dLon).toFixed(6)),
    radius_m: Number(radius.toFixed(2)),
  };
}

export function parseTelemetryCsv(csvText: string): TelemetryRow[] {
  const lines = csvText
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());

  const getCol = (cols: string[], names: string[], fallback = '') => {
    for (const n of names) {
      const i = headers.indexOf(n);
      if (i >= 0 && cols[i] !== undefined) return cols[i].trim();
    }
    return fallback;
  };

  return lines
    .slice(1)
    .map((line, idx) => {
      const cols = line.split(',');
      const lat = Number(getCol(cols, ['lat', 'latitude'], 'NaN'));
      const lon = Number(getCol(cols, ['lon', 'lng', 'longitude'], 'NaN'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return {
        frame_id: Number(getCol(cols, ['frame_id', 'frame'], String(idx + 1))) || idx + 1,
        filename: getCol(cols, ['filename'], `frame_${idx + 1}.jpg`),
        lat,
        lon,
        altitude_m: Number(getCol(cols, ['altitude_m', 'altitude', 'alt'], '65')) || 65,
        yaw_deg: Number(getCol(cols, ['yaw_deg', 'yaw', 'heading'], '180')) || 180,
        pitch_deg: Number(getCol(cols, ['pitch_deg', 'pitch'], '-60')) || -60,
        roll_deg: Number(getCol(cols, ['roll_deg', 'roll'], '0')) || 0,
        focal_length_mm: Number(getCol(cols, ['focal_length_mm', 'focal_length'], '24')) || 24,
        sensor_width_mm: Number(getCol(cols, ['sensor_width_mm', 'sensor_size', 'sensor_width'], '36')) || 36,
        img_w: Number(getCol(cols, ['img_w', 'width'], '1920')) || 1920,
        img_h: Number(getCol(cols, ['img_h', 'height'], '1080')) || 1080,
        timestamp: getCol(cols, ['timestamp', 'time'], new Date().toISOString()),
      };
    })
    .filter((r): r is TelemetryRow => r !== null);
}

export function matchTelemetryByTimeOrIndex(
  rows: TelemetryRow[],
  targetTimeSec?: number,
  targetIso?: string
): TelemetryRow | null {
  if (!rows.length) return null;
  if (targetTimeSec !== undefined) {
    const idx = Math.min(rows.length - 1, Math.max(0, Math.round(targetTimeSec)));
    return rows[idx];
  }
  if (targetIso) {
    const targetMs = Date.parse(targetIso);
    if (Number.isFinite(targetMs)) {
      let best = rows[0];
      let bestDiff = Infinity;
      for (const r of rows) {
        const ms = Date.parse(r.timestamp);
        if (Number.isFinite(ms)) {
          const diff = Math.abs(ms - targetMs);
          if (diff < bestDiff) {
            bestDiff = diff;
            best = r;
          }
        }
      }
      return best;
    }
  }
  return rows[0];
}
