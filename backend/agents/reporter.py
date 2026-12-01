from __future__ import annotations

from typing import Any, Dict, List


def run_reporter_agent(case_file: Dict[str, Any]) -> Dict[str, Any]:
    """
    Reporter Agent: Generates rule-based alerts in English, Tamil, and Hindi
    plus the Top-5 Situation Report for officials.
    """
    zones = case_file.get("zones", [])
    roads = case_file.get("roads", [])
    facilities = case_file.get("facilities", [])
    rain_sum = case_file.get("rain_summary", {})
    ts = case_file["metadata"]["generated_at"]

    alerts: List[Dict[str, Any]] = []
    idx = 1

    for z in zones:
        if z["risk_pct"] >= 80:
            alerts.append({
                "id": f"ALT-{idx:03d}",
                "zone_id": z["zone_id"],
                "zone_name": z["zone_name"],
                "rule": "risk_threshold_crossed",
                "severity": "Critical",
                "timestamp": ts,
                "en": f"{z['zone_name']} crossed Critical threshold ({z['risk_pct']}%). Deploy {z['assigned_team']} immediately.",
                "ta": f"{z['zone_name']} அபாய அளவு {z['risk_pct']}% தாண்டியது. {z['assigned_team']} குழுவை உடனே அனுப்பவும்.",
                "hi": f"{z['zone_name']} गंभीर स्तर ({z['risk_pct']}%) पार कर गया है। {z['assigned_team']} को तुरंत भेजें।",
                "recommended_action": z["recommended_action"],
            })
            idx += 1

        if z["time_to_critical_minutes"] <= 60 and z["risk_pct"] < 80:
            alerts.append({
                "id": f"ALT-{idx:03d}",
                "zone_id": z["zone_id"],
                "zone_name": z["zone_name"],
                "rule": "time_to_critical_under_60m",
                "severity": "High",
                "timestamp": ts,
                "en": f"{z['zone_name']} projected to hit Critical within 60 min ({z['time_to_critical']}). Begin pre-evacuation.",
                "ta": f"{z['zone_name']} 60 நிமிடத்தில் அபாய நிலை அடையும் ({z['time_to_critical']}). முன்னெச்சரிக்கை வெளியேற்றம் தொடங்குக.",
                "hi": f"{z['zone_name']} 60 मिनट में गंभीर स्थिति ({z['time_to_critical']}) पर पहुंच सकता है। निकासी शुरू करें।",
                "recommended_action": f"Move vulnerable residents to {z['nearest_shelter']}.",
            })
            idx += 1

        if z["cut_off"]:
            alerts.append({
                "id": f"ALT-{idx:03d}",
                "zone_id": z["zone_id"],
                "zone_name": z["zone_name"],
                "rule": "facility_unreachable",
                "severity": "Critical",
                "timestamp": ts,
                "en": f"Road access to {z['zone_name']} cut off; wheeled ambulances cannot reach hospitals. Dispatch boats.",
                "ta": f"{z['zone_name']} சாலை துண்டிக்கப்பட்டது; மீட்பு படகுகளை மட்டும் பயன்படுத்தவும்.",
                "hi": f"{z['zone_name']} का सड़क संपर्क टूट गया है; एम्बुलेंस नहीं जा सकती। नाव भेजें।",
                "recommended_action": "Use inflatable boats via OMR-Taramani staging point.",
            })
            idx += 1

    if rain_sum.get("imd_class") in ("Heavy", "Very Heavy", "Extremely Heavy"):
        alerts.append({
            "id": f"ALT-{idx:03d}",
            "zone_id": zones[0]["zone_id"] if zones else "zone-velachery",
            "zone_name": "South Chennai Basin",
            "rule": "rain_class_up",
            "severity": "High",
            "timestamp": ts,
            "en": f"IMD rainfall class escalated to {rain_sum['imd_class']} ({rain_sum['rolling_24h_mm']} mm / 24h).",
            "ta": f"மழை அளவு {rain_sum['imd_class']} நிலையாக உயர்ந்துள்ளது ({rain_sum['rolling_24h_mm']} மிமீ / 24 மணி).",
            "hi": f"वर्षा श्रेणी बढ़कर {rain_sum['imd_class']} हो गई है ({rain_sum['rolling_24h_mm']} मिमी / 24 घंटे)।",
            "recommended_action": "Pre-position pumps and elevate shelter power backups.",
        })
        idx += 1

    for rd in roads:
        if rd["properties"]["status"] == "blocked":
            alerts.append({
                "id": f"ALT-{idx:03d}",
                "zone_id": rd["properties"]["from_node"],
                "zone_name": rd["properties"]["name"],
                "rule": "road_blocked",
                "severity": "High",
                "timestamp": ts,
                "en": f"Road blocked: {rd['properties']['name']} ({rd['properties']['effective_flood_depth_m']} m floodwater).",
                "ta": f"சாலை மூடப்பட்டது: {rd['properties']['name']} ({rd['properties']['effective_flood_depth_m']} மீ நீர்).",
                "hi": f"सड़क बंद: {rd['properties']['name']} ({rd['properties']['effective_flood_depth_m']} मी जलभराव)।",
                "recommended_action": "Divert convoys onto Guindy–OMR elevated bypass.",
            })
            idx += 1

    for fac in facilities:
        if fac["occupied"] / max(1, fac["capacity"]) >= 0.9:
            alerts.append({
                "id": f"ALT-{idx:03d}",
                "zone_id": fac["zone_id"],
                "zone_name": fac["name"],
                "rule": "facility_near_capacity",
                "severity": "Moderate",
                "timestamp": ts,
                "en": f"{fac['name']} at {round(fac['occupied']*100/fac['capacity'])}% capacity. Divert to Guindy King Institute / Anna Univ.",
                "ta": f"{fac['name']} {round(fac['occupied']*100/fac['capacity'])}% நிரம்பியது. கிண்டி மையத்திற்கு திருப்பவும்.",
                "hi": f"{fac['name']} {round(fac['occupied']*100/fac['capacity'])}% भर चुका है। गिंडी केंद्र पर भेजें।",
                "recommended_action": "Route incoming ambulances and evacuees to elevated Guindy facilities.",
            })
            idx += 1

    case_file["alerts"] = alerts
    case_file["situation_report"] = {
        "title": "ResQ-Eye Official Situation Brief (Screening Demo)",
        "generated_at": ts,
        "coverage": case_file.get("planner", {}).get("coverage_summary", ""),
        "georef_mean_error_m": case_file.get("georef_evaluation", {}).get("mean_error_m", 4.61),
        "top_5_priorities": [
            {
                "rank": z["rank"],
                "zone": z["zone_name"],
                "risk_pct": z["risk_pct"],
                "level": z["level"],
                "people_at_risk": z["people_at_risk_range"],
                "road_access": z["road_access"],
                "assigned_team": z["assigned_team"],
                "action": z["recommended_action"],
            }
            for z in zones[:5]
        ],
    }

    case_file["activity_log"].append({
        "agent": "Reporter",
        "timestamp": ts,
        "summary": f"Reporter Agent emitted {len(alerts)} multilingual alerts (EN/TA/HI) and compiled Top-5 Situation Report.",
    })
    return case_file
