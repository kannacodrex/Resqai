import type {
  EvacuationStep,
  Facility,
  ResourceTeam,
  RiskLevel,
  RoadFeature,
  TeamAssignment,
  ZoneAssessment,
} from '../types/resq.ts';
import { haversineMeters } from './georef.ts';

export interface RoadPathResult {
  etaMin: number;
  roads: string[];
  coords: [number, number][];
  visitedZones: string[];
  hasPartialRoad: boolean;
  reachable: boolean;
}

interface GraphEdge {
  to: string;
  timeMin: number;
  rd: RoadFeature;
}

/**
 * Builds an undirected graph across zones (and any facilities mapped onto their zone node).
 * - Wheeled vehicles skip blocked roads and apply flooded_speed_penalty on partial/flooded links.
 * - Boat squads (isBoat = true) ignore blocked flags and traverse at water_speed_kmh across flooded links.
 */
function buildAdjacency(
  roads: RoadFeature[],
  isBoat: boolean,
  unitSpeedKmh: number,
  waterSpeedKmh: number
): Record<string, GraphEdge[]> {
  const adj: Record<string, GraphEdge[]> = {};
  for (const rd of roads) {
    const p = rd.properties;
    if (!isBoat && p.status === 'blocked') {
      continue;
    }

    let effSpeed = Math.min(unitSpeedKmh, p.speed_kmh || 30);
    if (isBoat && (p.status === 'blocked' || p.status === 'partial')) {
      effSpeed = Math.max(8, waterSpeedKmh || 15);
    } else if (p.status === 'partial') {
      effSpeed = Math.max(6, effSpeed * (p.flooded_speed_penalty || 0.45));
    }

    const timeMin = (p.length_km / Math.max(4, effSpeed)) * 60;
    const u = p.from_node;
    const v = p.to_node;
    adj[u] = adj[u] || [];
    adj[v] = adj[v] || [];
    adj[u].push({ to: v, timeMin, rd });
    adj[v].push({ to: u, timeMin, rd });
  }
  return adj;
}

export function dijkstraTravelTime(
  roads: RoadFeature[],
  srcZoneId: string,
  dstZoneId: string,
  options: { isBoat?: boolean; speedKmh?: number; waterSpeedKmh?: number } = {}
): RoadPathResult {
  if (srcZoneId === dstZoneId) {
    return {
      etaMin: 2,
      roads: ['Local dispatch within zone'],
      coords: [],
      visitedZones: [srcZoneId],
      hasPartialRoad: false,
      reachable: true,
    };
  }

  const adj = buildAdjacency(
    roads,
    Boolean(options.isBoat),
    options.speedKmh ?? 32,
    options.waterSpeedKmh ?? 16
  );

  const dist: Record<string, number> = { [srcZoneId]: 0 };
  const prev: Record<string, { node: string; rd: RoadFeature } | null> = { [srcZoneId]: null };
  const visited: Record<string, boolean> = {};
  const queue: string[] = [srcZoneId];

  while (queue.length > 0) {
    queue.sort((a, b) => (dist[a] ?? Infinity) - (dist[b] ?? Infinity));
    const u = queue.shift()!;
    if (visited[u]) continue;
    visited[u] = true;
    if (u === dstZoneId) break;
    for (const edge of adj[u] || []) {
      const alt = (dist[u] ?? Infinity) + edge.timeMin;
      if (alt < (dist[edge.to] ?? Infinity)) {
        dist[edge.to] = alt;
        prev[edge.to] = { node: u, rd: edge.rd };
        queue.push(edge.to);
      }
    }
  }

  if ((dist[dstZoneId] ?? Infinity) === Infinity) {
    return {
      etaMin: Infinity,
      roads: [],
      coords: [],
      visitedZones: [],
      hasPartialRoad: true,
      reachable: false,
    };
  }

  const rnames: string[] = [];
  const coords: [number, number][] = [];
  const visitedZones: string[] = [srcZoneId];
  let hasPartialRoad = false;
  let curr: string | null = dstZoneId;
  const steps: Array<{ node: string; rd: RoadFeature }> = [];

  while (curr && prev[curr]) {
    const step: { node: string; rd: RoadFeature } = prev[curr]!;
    steps.unshift({ node: curr, rd: step.rd });
    curr = step.node;
  }

  for (const s of steps) {
    rnames.push(s.rd.properties.name);
    visitedZones.push(s.node);
    if (s.rd.properties.status === 'partial' || s.rd.properties.status === 'blocked') {
      hasPartialRoad = true;
    }
    const seg = [...s.rd.geometry.coordinates];
    if (s.rd.properties.to_node !== s.node) seg.reverse();
    coords.push(...seg);
  }

  return {
    etaMin: Math.max(3, Math.round(dist[dstZoneId])),
    roads: rnames,
    coords,
    visitedZones,
    hasPartialRoad,
    reachable: true,
  };
}

export function computeZoneSafeRoutes(
  zoneIds: string[],
  zoneLevels: Record<string, RiskLevel>,
  roads: RoadFeature[],
  facilities: Facility[]
): Record<
  string,
  {
    access_status: string;
    cut_off: boolean;
    nearest_hospital: string;
    nearest_shelter: string;
    safe_route_roads: string[];
    safe_route_coords: [number, number][];
    safe_route_eta_min: number | null;
    safe_route_passes_high_critical: boolean;
    route_risk_warning: boolean;
  }
> {
  const result: Record<string, any> = {};

  for (const zid of zoneIds) {
    let bestHosp: Facility | null = null;
    let bestHospPath: RoadPathResult | null = null;
    let bestHospScore = Infinity;

    for (const fac of facilities.filter((f) => f.type === 'hospital')) {
      const path = dijkstraTravelTime(roads, zid, fac.zone_id, { isBoat: false, speedKmh: 34 });
      if (!path.reachable) continue;
      const capPenaltyMin = fac.capacity - fac.occupied < 15 ? 8 : 0;
      if (path.etaMin + capPenaltyMin < bestHospScore) {
        bestHospScore = path.etaMin + capPenaltyMin;
        bestHosp = fac;
        bestHospPath = path;
      }
    }

    let bestShel: Facility | null = null;
    let bestShelScore = Infinity;
    for (const fac of facilities.filter((f) => f.type === 'shelter')) {
      const path = dijkstraTravelTime(roads, zid, fac.zone_id, { isBoat: false, speedKmh: 30 });
      if (!path.reachable) continue;
      const capPenaltyMin = fac.capacity - fac.occupied < 40 ? 10 : 0;
      if (path.etaMin + capPenaltyMin < bestShelScore) {
        bestShelScore = path.etaMin + capPenaltyMin;
        bestShel = fac;
      }
    }

    const cutOff = !bestHosp || !bestHospPath;
    const openOutgoing = roads.filter(
      (r) =>
        (r.properties.from_node === zid || r.properties.to_node === zid) &&
        r.properties.status === 'open'
    ).length;

    const passesHighCritical = Boolean(
      bestHospPath?.visitedZones.some(
        (vz) => vz !== zid && (zoneLevels[vz] === 'High' || zoneLevels[vz] === 'Critical')
      )
    );

    result[zid] = {
      access_status: cutOff ? 'cut_off' : openOutgoing === 0 ? 'degraded' : 'reachable',
      cut_off: cutOff,
      nearest_hospital: bestHosp ? bestHosp.name : 'Unreachable by wheeled road',
      nearest_shelter: bestShel ? bestShel.name : 'Unreachable by wheeled road',
      safe_route_roads:
        bestHospPath && bestHospPath.roads.length ? bestHospPath.roads : ['Boat extraction required'],
      safe_route_coords: bestHospPath ? bestHospPath.coords : [],
      safe_route_eta_min: bestHospPath ? bestHospPath.etaMin : null,
      safe_route_passes_high_critical: passesHighCritical,
      route_risk_warning: Boolean(bestHospPath?.hasPartialRoad || passesHighCritical || cutOff),
    };
  }

  return result;
}

/**
 * Greedy travel-time planner (Item 5):
 * Highest risk zone first -> nearest available team by Dijkstra travel-time ETA,
 * respecting team capacity_people. Boats ignore blocked roads using water_speed_kmh.
 * "% of at-risk people reached within 30 minutes" is computed strictly from ETAs <= 30 and team capacities.
 */
export function runTravelTimePlanner(
  rankedZones: ZoneAssessment[],
  teams: ResourceTeam[],
  roads: RoadFeature[],
  zoneCoords: Record<string, [number, number]>
): {
  assignments: TeamAssignment[];
  coverage_summary: string;
  pct_reached_30m: number;
  people_reached_30m: number;
  total_at_risk_people: number;
  evacuation_order: EvacuationStep[];
} {
  const available = teams.map((t) => ({ ...t }));
  const assignments: TeamAssignment[] = [];
  const remainingNeed: Record<string, number> = {};
  for (const z of rankedZones) {
    remainingNeed[z.zone_id] = z.people_at_risk_mid;
  }

  // First pass: assign nearest capable team to highest-risk zones (skip Low unless spare teams)
  for (const z of rankedZones) {
    if (!available.length || z.level === 'Low') continue;

    let bestIdx = -1;
    let bestEta = Infinity;
    let bestPath: RoadPathResult | null = null;

    for (let idx = 0; idx < available.length; idx++) {
      const team = available[idx];
      const isBoat = team.boats > 0;
      const path = dijkstraTravelTime(roads, team.base_zone_id, z.zone_id, {
        isBoat,
        speedKmh: team.speed_kmh,
        waterSpeedKmh: team.water_speed_kmh,
      });

      let eta = path.etaMin;
      // If unreachable by road and team has no boats, team cannot reach cut-off zone
      if (!path.reachable) {
        if (!isBoat) continue;
        const [bLat, bLon] = zoneCoords[team.base_zone_id] || [13.0067, 80.2206];
        const distKm = haversineMeters(bLat, bLon, z.lat, z.lon) / 1000;
        eta = Math.max(8, Math.round((distKm / Math.max(8, team.water_speed_kmh)) * 60));
      }

      if (eta < bestEta) {
        bestEta = eta;
        bestIdx = idx;
        bestPath = path;
      }
    }

    if (bestIdx >= 0) {
      const [team] = available.splice(bestIdx, 1);
      const covered = Math.min(remainingNeed[z.zone_id] || 0, team.capacity_people);
      remainingNeed[z.zone_id] = Math.max(0, (remainingNeed[z.zone_id] || 0) - covered);

      const routeDesc =
        bestPath && bestPath.roads.length > 0
          ? bestPath.roads.join(' → ')
          : team.boats > 0
          ? 'Amphibious water corridor (bypassing blocked roads)'
          : 'Local staging';

      const reason = `Rank #${z.rank} (${z.level}, ${z.risk_pct}%) · nearest available unit (${bestEta} min ETA, capacity ${team.capacity_people.toLocaleString()})${
        team.boats > 0 && z.cut_off ? ' with boats to bypass flooded roads' : ''
      }.`;

      const action = `Deploy ${team.name} (${bestEta} min ETA, ${team.boats} boats, ${team.medical_kits} med kits) via ${routeDesc}; evacuate to ${z.nearest_shelter}.`;

      assignments.push({
        team_id: team.id,
        team_name: team.name,
        zone_id: z.zone_id,
        zone_name: z.zone_name,
        eta_min: bestEta,
        capacity_people: team.capacity_people,
        people_covered: covered,
        boats: team.boats,
        medical_kits: team.medical_kits,
        route: routeDesc,
        reason,
        recommended_action: action,
      });

      z.assigned_team = team.name;
      z.recommended_action = action;
    }
  }

  const totalAtRisk = Math.max(
    1,
    rankedZones.reduce((s, z) => s + z.people_at_risk_mid, 0)
  );
  const reached30 = assignments
    .filter((a) => a.eta_min <= 30)
    .reduce((s, a) => s + a.people_covered, 0);
  const pct30 = Math.min(100, Math.round((reached30 / totalAtRisk) * 100));

  const coverageSummary = `${pct30}% of at-risk people (${reached30.toLocaleString()} of ${totalAtRisk.toLocaleString()}) reached within 30 minutes across ${
    assignments.filter((a) => a.eta_min <= 30).length
  } assigned teams.`;

  const evacuationOrder: EvacuationStep[] = rankedZones
    .filter((z) => z.level !== 'Low')
    .slice(0, 4)
    .map((z, idx) => ({
      order: idx + 1,
      zone_id: z.zone_id,
      zone_name: z.zone_name,
      target_shelter: z.nearest_shelter,
      route: z.safe_route_roads.join(' → '),
      eta_min: z.safe_route_eta_min,
      urgency: `${z.level} (${z.time_to_critical})`,
    }));

  return {
    assignments,
    coverage_summary: coverageSummary,
    pct_reached_30m: pct30,
    people_reached_30m: reached30,
    total_at_risk_people: totalAtRisk,
    evacuation_order: evacuationOrder,
  };
}
