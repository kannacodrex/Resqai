# ResQ-Eye — Agentic AI Disaster Assessment & Emergency Response PWA

ResQ-Eye fuses satellite optical/SAR imagery, UAV drone video + telemetry, OpenStreetMap road networks, population exposure grids, and storm rainfall forecasts across a 9-agent LangGraph pipeline reading and writing one shared GeoJSON Case File.

> **Demo Data Notice:** The default dataset models a cyclone flooding scenario in the South Chennai Basin (Velachery, Pallikaranai, Adyar, Mylapore, Saidapet, Guindy) using sample imagery, simulated UAV telemetry, and an optional live Open-Meteo rainfall feed.

## Quick Start (Single Command via Docker)

```bash
docker-compose up --build
```

- **Web PWA (Desktop, iOS, Android):** http://localhost:3000
- **Python FastAPI + LangGraph Backend:** http://localhost:8000/docs

## Local Node + Vite Development (AI Studio Runtime)

```bash
npm install
npm run dev
```

Runs the Express + Vite server on port `3000` with full `/api/*` agentic orchestration, `@google/genai` Field Reporter vision support (`GEMINI_API_KEY`), and Google Maps Platform (`VITE_GOOGLE_MAPS_API_KEY`).

## Scripts & Verification

1. **Georeferencing Accuracy Evaluation (vs 10 m target):**
   ```bash
   python3 scripts/evaluate_georef.py
   ```
   Evaluates 3D camera ray-ground intersection (`Pixel -> K^-1 -> R_gimbal * R_aircraft -> DEM plane -> GNSS WGS84`) against 8 surveyed Ground Control Points (`Mean Error = 4.61 m <= 10.0 m`).

2. **UAV Flight H.264 MP4 Stitcher:**
   ```bash
   python3 scripts/stitch_uav.py
   ```
   Generates `public/sample_data/uav_flight_raw.mp4` and `public/sample_data/uav_flight_annotated.mp4` with YOLOv8 + ByteTrack overlays.

3. **NVIDIA Jetson ONNX / TensorRT Export:**
   ```bash
   python3 scripts/export_jetson.py --weights models/resq_yolov8s.pt --imgsz 640 --fp16
   ```

## Multi-Agent Pipeline Order

`Orchestrator -> Vision -> Geo -> Damage -> Access -> Exposure -> Rain -> Risk -> Planner -> Reporter`

Any field photo upload, What-If rain slider change, or live Open-Meteo update triggers a downstream re-run (`Access -> Rain -> Risk -> Planner -> Reporter`) and logs every decision to the Activity Timeline.
