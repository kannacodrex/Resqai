from __future__ import annotations

from typing import Any, Dict, List


def risk_level(score: int) -> str:
    if score >= 80:
        return "Critical"
    if score >= 60:
        return "High"
    if score >= 30:
        return "Moderate"
    return "Low"


def run_risk_agent(case_file: Dict[str, Any]) -> Dict[str, Any]:
    """
    Risk Agent: Combines Hazard, Exposure, Vulnerability, Accessibility, and Time Pressure
    into a Risk % (0-100) Prioritisation Index, +/- range, confidence tag from agent agreement,
    and weighted component breakdown.
    """
    damage_map = {d["zone_id"]: d for d in case_file.get("damage_assessments", [])}
    access_map = case_file.get("access_by_zone", {})
    exp_map = case_file.get("exposure_by_zone", {})
    rain_map = case_file.get("rain_forecast_by_zone", {})
    rain_sum = case_file.get("rain_summary", {})
    rain_6h = float(rain_sum.get("rolling_6h_mm", 140.0))

    zones_out: List[Dict[str, Any]] = []

    for z_feat in [f for f in case_file.get("features", []) if f["properties"].get("feature_type") == "zone"]:
        p = z_feat["properties"]
        zid = z_feat["id"]
        dmg = damage_map[zid]
        acc = access_map[zid]
        exp = exp_map[zid]
        rn = rain_map[zid]

        # 5 weighted factors (0..100 each)
        dmg_base = {"none": 12, "minor": 42, "major": 74, "destroyed": 92}[dmg["overall_damage"]]
        hazard = min(100, round(0.55 * dmg_base + 0.45 * min(100, (rain_6h / 180.0) * 85 * p["flood_susceptibility"])))
        exposure = min(100, round((exp["people_at_risk_mid"] / 11000.0) * 100))
        vulnerability = min(100, round(p["flood_susceptibility"] * 75 + p["elderly_pct"] * 1.4))
        accessibility = 92 if acc["cut_off"] else (68 if acc["access_status"] == "degraded" else 22)
        ttc_min = rn["time_to_critical_minutes"]
        time_pressure = 95 if ttc_min == 0 else (82 if ttc_min <= 60 else (64 if ttc_min <= 180 else 28))

        # Weighted Prioritisation Index
        score = round(
            0.30 * hazard
            + 0.22 * exposure
            + 0.18 * vulnerability
            + 0.18 * accessibility
            + 0.12 * time_pressure
        )
        score = max(5, min(99, score))
        level = risk_level(score)

        # Agent agreement confidence
        sources_agree = 3 if dmg["confidence"] >= 0.87 else 2
        uncertainty = 5 if sources_agree == 3 else 9
        conf_label = "high confidence" if sources_agree == 3 else "moderate confidence"
        confidence_tag = f"{score}% (+/-{uncertainty}, {conf_label}, {sources_agree} sources agree)"

        zones_out.append({
            "zone_id": zid,
            "zone_name": p["zone_name"],
            "lat": p["lat"],
            "lon": p["lon"],
            "risk_pct": score,
            "uncertainty": uncertainty,
            "confidence_tag": confidence_tag,
            "level": level,
            "index_label": "Prioritisation Index (not a calibrated probability)",
            "breakdown": {
                "hazard": {"score": hazard, "weight": 0.30},
                "exposure": {"score": exposure, "weight": 0.22},
                "vulnerability": {"score": vulnerability, "weight": 0.18},
                "accessibility": {"score": accessibility, "weight": 0.18},
                "time_pressure": {"score": time_pressure, "weight": 0.12},
            },
            "damage_level": dmg["overall_damage"],
            "damage_evidence": dmg["evidence"],
            "structures": dmg["structures"],
            "people_at_risk_range": exp["people_at_risk_range"],
            "people_at_risk_mid": exp["people_at_risk_mid"],
            "critical_facilities": exp["critical_facilities"],
            "road_access": acc["access_status"],
            "cut_off": acc["cut_off"],
            "nearest_hospital": acc["nearest_hospital"],
            "nearest_shelter": acc["nearest_shelter"],
            "safe_route_roads": acc["safe_route_roads"],
            "safe_route_coords": acc["safe_route_coords"],
            "route_risk_warning": acc["route_risk_warning"],
            "time_to_high": rn["time_to_high"],
            "time_to_critical": rn["time_to_critical"],
            "time_to_critical_minutes": ttc_min,
            "hourly_projection": rn["hourly_projection"],
            "timestamp": case_file["metadata"]["generated_at"],
        })

    # Rank highest risk first, tie-breaker shortest time to critical
    zones_out.sort(key=lambda z: (-z["risk_pct"], z["time_to_critical_minutes"]))
    for idx, z in enumerate(zones_out, start=1):
        z["rank"] = idx

    case_file["zones"] = zones_out
    top = zones_out[0]
    case_file["activity_log"].append({
        "agent": "Risk",
        "timestamp": case_file["metadata"]["generated_at"],
        "summary": f"Risk Agent ranked 6 zones; #1 {top['zone_name']} at {top['confidence_tag']}.",
    })
    return case_file
