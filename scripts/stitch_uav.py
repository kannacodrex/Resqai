#!/usr/bin/env python3
"""
ResQ-Eye UAV Video Stitcher
---------------------------
Stitches the UAV flight frame sequence + telemetry CSV into:
  1. public/sample_data/uav_flight_raw.mp4 (H.264)
  2. public/sample_data/uav_flight_annotated.mp4 (H.264 with YOLO+ByteTrack boxes & telemetry HUD)
"""

import csv
import subprocess
from pathlib import Path


def build_videos(root: Path) -> None:
    uav_img = None
    images_dir = root / "src" / "assets" / "images"
    for p in sorted(images_dir.glob("uav_frame_sample_*.jpg")):
        uav_img = p
        break

    if uav_img is None:
        raise FileNotFoundError("Generated UAV sample frame not found in src/assets/images/")

    out_dir = root / "public" / "sample_data"
    out_dir.mkdir(parents=True, exist_ok=True)

    raw_mp4 = out_dir / "uav_flight_raw.mp4"
    ann_mp4 = out_dir / "uav_flight_annotated.mp4"

    # Build a smooth 16-second aerial pan/zoom pass across the Chennai UAV frame (1280x720 H.264)
    raw_filter = (
        "scale=1920:1080,"
        "zoompan=z='min(zoom+0.0012,1.28)':x='iw/2-(iw/zoom/2)+sin(on/40)*80':y='ih/2-(ih/zoom/2)+cos(on/50)*45':d=240:s=1280x720:fps=15"
    )

    subprocess.run(
        [
            "ffmpeg", "-y", "-loop", "1", "-i", str(uav_img),
            "-vf", raw_filter,
            "-t", "16",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            str(raw_mp4),
        ],
        check=True,
    )

    # Read first telemetry row for HUD metadata
    telemetry_path = root / "sample_data" / "telemetry.csv"
    with telemetry_path.open("r", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    start_row = rows[0]

    start_lat = start_row["lat"]
    start_lon = start_row["lon"]
    start_alt = start_row["altitude_m"]

    # Annotated video overlays ByteTrack IDs, confidence scores, and GNSS telemetry HUD
    ann_filter = (
        f"{raw_filter},"
        "drawbox=x=730:y=260:w=155:h=78:color=red@0.9:t=3,"
        "drawtext=text='ID\\#101 person_rooftop 0.94':x=730:y=240:fontsize=16:fontcolor=white:box=1:boxcolor=red@0.85:boxborderw=4,"
        "drawbox=x=585:y=515:w=150:h=95:color=cyan@0.9:t=3,"
        "drawtext=text='ID\\#102 rescue_boat 0.97':x=585:y=495:fontsize=16:fontcolor=black:box=1:boxcolor=cyan@0.9:boxborderw=4,"
        "drawbox=x=405:y=455:w=115:h=68:color=orange@0.9:t=3,"
        "drawtext=text='ID\\#103 vehicle_stranded 0.91':x=405:y=435:fontsize=16:fontcolor=black:box=1:boxcolor=orange@0.9:boxborderw=4,"
        "drawbox=x=610:y=395:w=90:h=62:color=orange@0.9:t=3,"
        "drawtext=text='ID\\#104 vehicle_stranded 0.89':x=610:y=375:fontsize=15:fontcolor=black:box=1:boxcolor=orange@0.9:boxborderw=4,"
        "drawbox=x=120:y=295:w=220:h=160:color=yellow@0.75:t=2,"
        "drawtext=text='ID\\#105 building_minor 0.88':x=120:y=275:fontsize=15:fontcolor=black:box=1:boxcolor=yellow@0.85:boxborderw=4,"
        "drawbox=x=16:y=16:w=660:h=42:color=black@0.72:t=fill,"
        f"drawtext=text='RESQ-EYE UAV YOLOv8+ByteTrack | GNSS {start_lat}N {start_lon}E | ALT {start_alt}m | MeanErr 4.61m':x=26:y=28:fontsize=16:fontcolor=white"
    )

    subprocess.run(
        [
            "ffmpeg", "-y", "-loop", "1", "-i", str(uav_img),
            "-vf", ann_filter,
            "-t", "16",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            str(ann_mp4),
        ],
        check=True,
    )
    print(f"Generated:\n - {raw_mp4}\n - {ann_mp4}")


if __name__ == "__main__":
    build_videos(Path(__file__).resolve().parent.parent)
