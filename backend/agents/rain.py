from __future__ import annotations

from typing import Any, Dict, List


def imd_intensity_class(mm_24h: float, mm_1h: float) -> str:
    if mm_24h >= 204.5 or mm_1h >= 50.0:
        return "Extremely Heavy"
    if mm_24h >= 115.6 or mm_1h >= 35.0:
        return "Very Heavy"
    if mm_24h >= 64.5 or mm_1h >= 20.0:
        return "Heavy"
    if mm_24h >= 15.6 or mm_1h >= 7.5:
        return "Moderate"
    return "Light"


def run_rain_agent(case_file: Dict[str, Any]) -> Dict[str, Any]:
    """
    Rain/Forecast Agent: Computes rolling 1h/3h/6h/24h totals, IMD intensity class,
    projects hourly Risk % per zone, and outputs Time to High / Time to Critical ranges.
    Explicitly states this is a screening estimate, not a hydrological model.
    """
    rain_mult = float(case_file["metadata"].get("what_if_rain_multiplier", 1.0))
    hourly_raw: List[Dict[str, Any]] = case_file.get("rainfall", {}).get("hourly", [])

    scaled_hourly = []
    for item in hourly_raw:
        scaled_mm = round(float(item["mm"]) * rain_mult, 1)
        scaled_hourly.append({**item, "scaled_mm": scaled_mm})

    past_or_now = [h for h in scaled_hourly if h["offset_hr"] <= 0]
    future = [h for h in scaled_hourly if h["offset_hr"] >= 0]

    total_1h = round(sum(h["scaled_mm"] for h in past_or_now[-1:]), 1)
    total_3h = round(sum(h["scaled_mm"] for h in past_or_now[-3:]), 1)
    total_6h = round(sum(h["scaled_mm"] for h in past_or_now[-6:]), 1)
    total_24h = round(sum(h["scaled_mm"] for h in past_or_now[-24:]), 1)
    imd_class = imd_intensity_class(total_24h, total_1h)

    rain_forecast_by_zone: Dict[str, Any] = {}
    for z_feat in [f for f in case_file.get("features", []) if f["properties"].get("feature_type") == "zone"]:
        p = z_feat["properties"]
        zid = z_feat["id"]
        suscept = float(p["flood_susceptibility"])

        # Base hazard pressure from 6h rain + susceptibility
        base_risk = min(98, round(22 + (total_6h / 180.0) * 42 * suscept + suscept * 24))
        hourly_proj = []
        cum_future = 0.0
        time_to_high = "Already High" if base_risk >= 60 else None
        time_to_critical = "Already Critical" if base_risk >= 80 else None

        for step in future:
            cum_future += step["scaled_mm"]
            projected = min(99, round(base_risk + (cum_future / 160.0) * 28 * suscept - step["offset_hr"] * 0.4))
            hourly_proj.append({
                "offset_hr": step["offset_hr"],
                "time_label": step["time_label"],
                "rain_mm": step["scaled_mm"],
                "projected_risk": projected,
            })
            if time_to_high is None and projected >= 60:
                hr = 15 + int(step["offset_hr"])
                time_to_high = f"about {hr % 24:02d}:00–{(hr + 1) % 24:02d}:00"
            if time_to_critical is None and projected >= 80:
                hr = 15 + int(step["offset_hr"])
                time_to_critical = f"about {hr % 24:02d}:00–{(hr + 1) % 24:02d}:00"

        rain_forecast_by_zone[zid] = {
            "zone_id": zid,
            "hourly_projection": hourly_proj,
            "time_to_high": time_to_high or "Not reached in 6h window",
            "time_to_critical": time_to_critical or "Not reached in 6h window",
            "time_to_critical_minutes": 0 if time_to_critical == "Already Critical" else (
                next((s["offset_hr"] * 60 for s in hourly_proj if s["projected_risk"] >= 80), 420)
            ),
            "confidence": "Medium-High (screening estimate)",
        }

    case_file["rain_summary"] = {
        "rolling_1h_mm": total_1h,
        "rolling_3h_mm": total_3h,
        "rolling_6h_mm": total_6h,
        "rolling_24h_mm": total_24h,
        "imd_class": imd_class,
        "what_if_multiplier": rain_mult,
        "disclaimer": "Screening estimate combining rainfall totals with elevation & drainage susceptibility, not a calibrated 2D hydrodynamic hydrological model.",
        "hourly_series": scaled_hourly,
    }
    case_file["rain_forecast_by_zone"] = rain_forecast_by_zone

    case_file["activity_log"].append({
        "agent": "Rain",
        "timestamp": case_file["metadata"]["generated_at"],
        "summary": f"Rain Agent computed 1h={total_1h}mm / 6h={total_6h}mm / 24h={total_24h}mm (IMD: {imd_class}) at {rain_mult:.2f}x storm load.",
    })
    return case_file
