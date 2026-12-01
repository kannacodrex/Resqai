from __future__ import annotations

import heapq
from typing import Any, Dict, List, Tuple


def run_access_agent(case_file: Dict[str, Any]) -> Dict[str, Any]:
    """
    Access Agent: Evaluates OSM roads against flood depth + rain multiplier,
    marks roads open/partial/blocked, computes safest routes via Dijkstra,
    and identifies nearest reachable hospital & shelter.
    """
    rain_mult = float(case_file["metadata"].get("what_if_rain_multiplier", 1.0))
    roads = case_file.get("roads", [])
    facilities = case_file.get("facilities", [])

    adj: Dict[str, List[Tuple[str, float, Dict[str, Any]]]] = {}
    blocked_count = 0
    partial_count = 0

    for rd in roads:
        p = rd["properties"]
        depth = round(float(p["base_flood_depth_m"]) * (0.6 + 0.4 * rain_mult), 2)
        p["effective_flood_depth_m"] = depth

        if depth >= 0.65:
            p["status"] = "blocked"
            blocked_count += 1
            p["decision_explanation"] = f"Blocked: estimated flood depth {depth} m exceeds 0.65 m vehicle cutoff."
        elif depth >= 0.30:
            p["status"] = "partial"
            partial_count += 1
            p["decision_explanation"] = f"Partial: {depth} m standing water; high-clearance trucks or boats required."
        else:
            p["status"] = "open"
            p["decision_explanation"] = f"Open: {depth} m surface runoff within safe emergency vehicle limits."

        if p["status"] != "blocked":
            penalty = 1.0 if p["status"] == "open" else 2.2
            cost = float(p["length_km"]) * penalty
            u, v = p["from_node"], p["to_node"]
            adj.setdefault(u, []).append((v, cost, rd))
            adj.setdefault(v, []).append((u, cost, rd))

    def shortest_safe_path(src: str, dst: str) -> Tuple[float, List[str], List[List[float]], bool]:
        if src == dst:
            return 0.0, [], [], False
        pq: List[Tuple[float, str, List[str], List[List[float]], bool]] = [(0.0, src, [], [], False)]
        visited = set()
        while pq:
            cost, node, rnames, coords, uses_partial = heapq.heappop(pq)
            if node in visited:
                continue
            visited.add(node)
            if node == dst:
                return cost, rnames, coords, uses_partial
            for nxt, w, rd in adj.get(node, []):
                if nxt not in visited:
                    seg_coords = list(rd["geometry"]["coordinates"])
                    if rd["properties"]["from_node"] != node:
                        seg_coords = list(reversed(seg_coords))
                    pq_uses_partial = uses_partial or (rd["properties"]["status"] == "partial")
                    heapq.heappush(pq, (cost + w, nxt, rnames + [rd["properties"]["name"]], coords + seg_coords, pq_uses_partial))
        return float("inf"), [], [], True

    access_by_zone: Dict[str, Dict[str, Any]] = {}
    zone_ids = [f["id"] for f in case_file.get("features", []) if f["properties"].get("feature_type") == "zone"]

    for zid in zone_ids:
        best_hosp = None
        best_hosp_cost = float("inf")
        best_hosp_route: List[str] = []
        best_hosp_coords: List[List[float]] = []
        hosp_warning = False

        for fac in [f for f in facilities if f["type"] == "hospital"]:
            c, rnames, coords, partial_warn = shortest_safe_path(zid, fac["zone_id"])
            # Prefer hospitals with free capacity
            cap_penalty = 2.5 if (fac["capacity"] - fac["occupied"]) < 15 else 0.0
            if c + cap_penalty < best_hosp_cost:
                best_hosp_cost = c + cap_penalty
                best_hosp = fac
                best_hosp_route = rnames
                best_hosp_coords = coords
                hosp_warning = partial_warn

        best_shel = None
        best_shel_cost = float("inf")
        best_shel_route: List[str] = []
        for fac in [f for f in facilities if f["type"] == "shelter"]:
            c, rnames, _, _ = shortest_safe_path(zid, fac["zone_id"])
            cap_penalty = 3.0 if (fac["capacity"] - fac["occupied"]) < 40 else 0.0
            if c + cap_penalty < best_shel_cost:
                best_shel_cost = c + cap_penalty
                best_shel = fac
                best_shel_route = rnames

        cut_off = best_hosp_cost == float("inf")
        open_links = sum(1 for _, _, rd in adj.get(zid, []) if rd["properties"]["status"] == "open")
        partial_links = sum(1 for _, _, rd in adj.get(zid, []) if rd["properties"]["status"] == "partial")

        access_status = "cut_off" if cut_off else ("degraded" if open_links == 0 else "reachable")
        access_by_zone[zid] = {
            "zone_id": zid,
            "access_status": access_status,
            "cut_off": cut_off,
            "open_links": open_links,
            "partial_links": partial_links,
            "nearest_hospital": best_hosp["name"] if best_hosp else "Unreachable by road",
            "nearest_hospital_id": best_hosp["id"] if best_hosp else None,
            "nearest_shelter": best_shel["name"] if best_shel else "Unreachable by road",
            "safe_route_roads": best_hosp_route or ["Boat extraction required"],
            "safe_route_coords": best_hosp_coords,
            "route_risk_warning": hosp_warning or cut_off,
        }

    case_file["access_by_zone"] = access_by_zone
    case_file["activity_log"].append({
        "agent": "Access",
        "timestamp": case_file["metadata"]["generated_at"],
        "summary": f"Access Agent analyzed {len(roads)} OSM corridors: {blocked_count} blocked, {partial_count} partial; computed safest flood-avoiding hospital/shelter routes.",
    })
    return case_file
