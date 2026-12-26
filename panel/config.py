# -*- coding: utf-8 -*-
"""路径与全局常量。测试可通过修改本模块属性替换 DB / workflows / output 目录。"""
from __future__ import annotations

import threading
import urllib.request
from pathlib import Path

PANEL_DIR = Path(__file__).resolve().parent
ROOT = PANEL_DIR.parent
STATIC_DIR = PANEL_DIR / "static"
WORKFLOW_DIR = ROOT / "workflows"
COMFY_DIR = ROOT / "ComfyUI"
MODELS_DIR = COMFY_DIR / "models"
OUTPUT_DIR = COMFY_DIR / "output"
INPUT_DIR = COMFY_DIR / "input"
TEMP_DIR = ROOT / "temp"
VENV_PYTHON = COMFY_DIR / ".venv" / "Scripts" / "python.exe"
DB_PATH = PANEL_DIR / "data" / "panel.db"

JOB_TTL = 24 * 3600
MAX_REQUEST_BYTES = 64 * 1024 * 1024
MAX_ZIP_BYTES = 512 * 1024 * 1024
WORKFLOW_LOCK = threading.RLock()

COMFY_URL = "http://127.0.0.1:8188"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
MODEL_EXTS = {".safetensors", ".gguf", ".ckpt", ".pt", ".pth", ".bin"}
PROXY_ALLOW = {"history", "queue", "interrupt", "prompt", "system_stats", "object_info", "upload", "view", "free", "models", "embeddings"}
STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
}

SAMPLERS = ["euler", "euler_ancestral", "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_sde", "dpmpp_2s_ancestral", "dpmpp_3m_sde", "dpmpp_fast", "uni_pc", "lcm", "heun", "ddim"]
SCHEDULERS = ["simple", "karras", "exponential", "sgm_uniform", "normal", "beta", "ddim_uniform", "linear_quadratic", "kl_optimal"]
GROUP_ORDER = {"Krea 2": 0, "Krea 2 RedMix 3.0": 1, "Krea 2 PornMaster": 2, "Illustrious": 3, "其他": 4}
