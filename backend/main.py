from __future__ import annotations

import csv
import io
import math
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from backend.agents.damage import run_damage_agent
from backend.agents.orchestrator import rerun_downstream, run_full_pipeline
from backend.case_file import load_json
from scripts.evaluate_georef import evaluate

app = FastAPI(title="ResQ-Eye FastAPI Backend", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

CASE_FILE: Dict[str, Any] = run_full_pipeline()


class WhatIfRequest(BaseModel):
    rain_multiplier: float = 1.0
    use_live_open_meteo: bool = False


class FieldReportRequest(BaseModel):
    lat: float | None = None
    lon: float | None = None
    note: str = "Citizen flood observation"
    detected_class: str = "flooded_road"
    confidence: float = 0.87
    image_base64: str | None = None


def nearest_zone_id(lat: float, lon: float) -> str:
    best_id = "zone-velachery"
    best_d = float("inf")
    for z in CASE_FILE.get("zones", []):
        d = math.hypot(z["lat"] - lat, z["lon"] - lon)
        if d < best_d:
            best_d = d
            best_id = z["zone_id"]
    return best_id


@app.get("/api/health")
def health():
    return {"status": "ok", "engine": "python-fastapi-langgraph", "case_id": CASE_FILE["metadata"]["case_id"]}


@app.get("/api/case-file")
def get_case_file():
    return CASE_FILE


@app.post("/api/orchestrator/run")
def rerun_all():
    global CASE_FILE
    CASE_FILE = run_full_pipeline()
    return CASE_FILE


@app.post("/api/what-if")
async def update_what_if(req: WhatIfRequest):
    global CASE_FILE
    mult = max(0.5, min(2.5, req.rain_multiplier))
    CASE_FILE["metadata"]["what_if_rain_multiplier"] = mult
    CASE_FILE["metadata"]["use_live_open_meteo"] = req.use_live_open_meteo

    if req.use_live_open_meteo:
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                r = await client.get(
                    "https://api.open-meteo.com/v1/forecast",
                    params={
                        "latitude": 13.0012,
                        "longitude": 80.2565,
                        "hourly": "rain",
                        "past_days": 1,
                        "forecast_days": 1,
                        "timezone": "UTC",
                    },
                )
                r.raise_for_status()
                om = r.json()
                rains = om.get("hourly", {}).get("rain", [])[:30]
                if len(rains) >= 24:
                    hourly = []
                    for i, mm in enumerate(rains):
                        offset = i - 23
                        hourly.append({
                            "offset_hr": offset,
                            "time_label": f"T{offset:+d}h" if offset != 0 else "Now (Live)",
                            "mm": float(mm or 0.0),
                        })
                    CASE_FILE["rainfall"]["hourly"] = hourly
                    CASE_FILE["rainfall"]["source"] = "Live Open-Meteo Forecast (Chennai)"
                    CASE_FILE["metadata"]["freshness"]["rain"] = {
                        "label": "Live Open-Meteo Feed",
                        "age_min": 0,
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    }
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Open-Meteo live fetch failed: {exc}")
    else:
        CASE_FILE["rainfall"] = load_json("rainfall_series.json")
        CASE_FILE["metadata"]["freshness"]["rain"] = {
            "label": "IMD Simulated Series",
            "age_min": 5,
            "timestamp": CASE_FILE["metadata"]["generated_at"],
        }

    CASE_FILE = rerun_downstream(CASE_FILE, f"what-if {mult:.2f}x / live={req.use_live_open_meteo}")
    return CASE_FILE


@app.post("/api/field-report")
def submit_field_report(req: FieldReportRequest):
    global CASE_FILE
    lat = req.lat if req.lat is not None else 12.9784
    lon = req.lon if req.lon is not None else 80.2221
    zid = nearest_zone_id(lat, lon)
    new_id = f"FLD-{len(CASE_FILE['detections']) + 101}"
    ts = datetime.now(timezone.utc).isoformat()

    det = {
        "id": new_id,
        "class": req.detected_class,
        "confidence": round(req.confidence, 2),
        "bbox": [120, 140, 420, 260],
        "frame_id": 10,
        "zone_id": zid,
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "error_radius_m": 4.2,
        "count": 4 if "person" in req.detected_class else 1,
        "source": "field_reporter",
        "note": req.note,
        "low_confidence_flag": req.confidence < 0.65,
        "timestamp": ts,
    }
    CASE_FILE["detections"].append(det)
    CASE_FILE["features"].append({
        "type": "Feature",
        "id": new_id,
        "properties": {"feature_type": "detection", **det},
        "geometry": {"type": "Point", "coordinates": [det["lon"], det["lat"]]},
    })
    CASE_FILE = run_damage_agent(CASE_FILE)
    CASE_FILE = rerun_downstream(CASE_FILE, f"field photo {new_id} in {zid}")
    return {"detection": det, "case_file": CASE_FILE}


@app.get("/api/georef/eval")
def georef_eval():
    return evaluate(Path(__file__).resolve().parent.parent)


@app.get("/api/export/geojson")
def export_geojson():
    return JSONResponse(
        content={"type": "FeatureCollection", "features": CASE_FILE["features"]},
        headers={"Content-Disposition": 'attachment; filename="resq_eye_case_file.geojson"'},
    )


@app.get("/api/export/csv")
def export_csv():
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["id", "class", "confidence", "bbox", "lat", "lon", "error_radius_m", "zone_id", "source", "timestamp"])
    for d in CASE_FILE["detections"]:
        writer.writerow([
            d["id"], d["class"], d["confidence"], str(d["bbox"]),
            d.get("lat"), d.get("lon"), d.get("error_radius_m"),
            d.get("zone_id"), d.get("source"), d.get("timestamp"),
        ])
    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="resq_eye_detections.csv"'},
    )
