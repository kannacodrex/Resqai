from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any, Dict, List

ROOT_DIR = Path(__file__).resolve().parent.parent
SAMPLE_DIR = ROOT_DIR / "sample_data"


def load_json(name: str) -> Any:
    return json.loads((SAMPLE_DIR / name).read_text(encoding="utf-8"))


def load_telemetry() -> List[Dict[str, Any]]:
    with (SAMPLE_DIR / "telemetry.csv").open("r", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def create_initial_case_file() -> Dict[str, Any]:
    zones = load_json("population_grid.json")
    facilities = load_json("facilities.json")
    roads = load_json("osm_roads.geojson")
    rainfall = load_json("rainfall_series.json")
    resources = load_json("resources.json")
    telemetry = load_telemetry()

    features: List[Dict[str, Any]] = []
    for z in zones:
        features.append({
            "type": "Feature",
            "id": z["zone_id"],
            "properties": {
                "feature_type": "zone",
                **z,
            },
            "geometry": {
                "type": "Point",
                "coordinates": [z["lon"], z["lat"]],
            },
        })

    return {
        "type": "FeatureCollection",
        "metadata": {
            "case_id": "RESQ-CHN-2026-1130",
            "locality": "South Chennai Basin (Velachery – Adyar – Pallikaranai)",
            "is_sample_demo": True,
            "generated_at": "2026-11-30T15:15:00Z",
            "what_if_rain_multiplier": 1.0,
            "use_live_open_meteo": False,
            "sar_cloud_cover_active": True,
            "freshness": {
                "satellite": {"label": "Sentinel-2 + Sentinel-1 SAR", "age_min": 38, "timestamp": "2026-11-30T14:37:00Z"},
                "uav": {"label": "UAV Flight #04 (16 frames)", "age_min": 12, "timestamp": "2026-11-30T15:13:45Z"},
                "rain": {"label": "IMD Simulated Series", "age_min": 5, "timestamp": "2026-11-30T15:10:00Z"},
            },
        },
        "features": features,
        "telemetry": telemetry,
        "detections": [],
        "damage_assessments": [],
        "roads": roads["features"],
        "facilities": facilities,
        "rainfall": rainfall,
        "resources": resources["teams"],
        "zones": [],
        "planner": {},
        "alerts": [],
        "situation_report": {},
        "georef_evaluation": {},
        "activity_log": [],
        "halted": False,
        "halt_reason": None,
    }
