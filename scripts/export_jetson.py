#!/usr/bin/env python3
"""
ResQ-Eye Edge Deployment Script: ONNX & TensorRT Export for NVIDIA Jetson
-------------------------------------------------------------------------
Exports a YOLOv8 disaster-detection PyTorch checkpoint (.pt) to:
  1. ONNX (opset 17, simplified, 640x640 / 1280x720)
  2. TensorRT FP16 / INT8 engine (.engine) for Jetson Orin Nano / AGX Orin

Usage:
  python scripts/export_jetson.py --weights models/resq_yolov8s.pt --imgsz 640 --fp16
"""

import argparse
import shutil
import subprocess
from pathlib import Path


def export_onnx(weights_path: Path, output_dir: Path, imgsz: int, opset: int = 17) -> Path:
    try:
        from ultralytics import YOLO
    except ImportError as exc:
        raise RuntimeError(
            "Install ultralytics (`pip install ultralytics onnx onnxsim`) on the build host or Jetson."
        ) from exc

    model = YOLO(str(weights_path))
    exported = model.export(
        format="onnx",
        imgsz=imgsz,
        opset=opset,
        simplify=True,
        dynamic=False,
        half=False,
    )
    onnx_src = Path(exported)
    onnx_dst = output_dir / f"{weights_path.stem}_{imgsz}.onnx"
    output_dir.mkdir(parents=True, exist_ok=True)
    shutil.move(str(onnx_src), str(onnx_dst))
    print(f"[ONNX] Exported simplified model -> {onnx_dst}")
    return onnx_dst


def build_tensorrt_engine(onnx_path: Path, fp16: bool = True, int8: bool = False, workspace_mb: int = 2048) -> Path:
    trtexec = shutil.which("trtexec") or "/usr/src/tensorrt/bin/trtexec"
    engine_path = onnx_path.with_suffix(".engine")

    cmd = [
        trtexec,
        f"--onnx={onnx_path}",
        f"--saveEngine={engine_path}",
        f"--memPoolSize=workspace:{workspace_mb}",
    ]
    if fp16:
        cmd.append("--fp16")
    if int8:
        cmd.append("--int8")

    print("[TensorRT] Running:", " ".join(cmd))
    subprocess.run(cmd, check=True)
    print(f"[TensorRT] Built Jetson engine -> {engine_path}")
    return engine_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Export ResQ-Eye Vision model to ONNX & TensorRT for Jetson")
    parser.add_argument("--weights", type=Path, default=Path("models/resq_yolov8s.pt"))
    parser.add_argument("--output-dir", type=Path, default=Path("dist_jetson"))
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--fp16", action="store_true", default=True)
    parser.add_argument("--int8", action="store_true", default=False)
    parser.add_argument("--skip-trt", action="store_true", help="Only export ONNX without calling trtexec")
    args = parser.parse_args()

    onnx_file = export_onnx(args.weights, args.output_dir, args.imgsz)
    if not args.skip_trt:
        build_tensorrt_engine(onnx_file, fp16=args.fp16, int8=args.int8)


if __name__ == "__main__":
    main()
