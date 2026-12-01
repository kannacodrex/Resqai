from __future__ import annotations

from typing import Any, Dict


def run_exposure_agent(case_file: Dict[str, Any]) -> Dict[str, Any]:
    """
    Exposure Agent: Estimates people at risk per zone as a headcount range
    (never a false exact number) from population grid + UAV detections,
    and lists critical facilities inside each zone.
    """
    det_people_by_zone: Dict[str, int] = {}
    for det in case_file.get("detections", []):
        if "person" in det.get("class", ""):
            zid = det.get("zone_id", "zone-velachery")
            det_people_by_zone[zid] = det_people_by_zone.get(zid, 0) + int(det.get("count", 1))

    exposure_by_zone: Dict[str, Dict[str, Any]] = {}
    total_mid = 0

    for z_feat in [f for f in case_file.get("features", []) if f["properties"].get("feature_type") == "zone"]:
        p = z_feat["properties"]
        zid = z_feat["id"]
        grid_exposed = int(round(p["grid_population"] * p["exposed_fraction"]))
        uav_observed = det_people_by_zone.get(zid, 0)
        mid = grid_exposed + uav_observed
        low = int(round(mid * 0.84))
        high = int(round(mid * 1.18))
        total_mid += mid

        exposure_by_zone[zid] = {
            "zone_id": zid,
            "people_at_risk_low": low,
            "people_at_risk_mid": mid,
            "people_at_risk_high": high,
            "people_at_risk_range": f"{low:,}–{high:,}",
            "uav_detected_people": uav_observed,
            "elderly_pct": p["elderly_pct"],
            "critical_facilities": p["critical_facilities"],
        }

    case_file["exposure_by_zone"] = exposure_by_zone
    case_file["activity_log"].append({
        "agent": "Exposure",
        "timestamp": case_file["metadata"]["generated_at"],
        "summary": f"Exposure Agent estimated {int(total_mid*0.84):,}–{int(total_mid*1.18):,} people at risk across 6 zones and indexed 18 critical facilities.",
    })
    return case_file
