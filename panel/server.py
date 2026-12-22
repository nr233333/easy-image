# -*- coding: utf-8 -*-
"""Easy Image 本地生图控制台后端。

只用 Python 标准库，不新增依赖：
- 托管 panel/static 下的页面
- 代理 ComfyUI 的 HTTP 接口（避免浏览器跨域限制）
- 解析 workflows/*_api.json 为预设，按页面提交的修改重建并提交工作流
- 扫描 ComfyUI/output 提供画廊，提供 2K/4K 放大提交
- 管理 ComfyUI 进程的启动与重启（日志写入 temp/comfyui_start_panel.log）

启动：
    python panel/server.py [--port 8765] [--open]
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import mimetypes
import os
import re
import shutil
import socket
import sqlite3
import struct
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
import zipfile
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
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

GROUP_ORDER = {"Krea 2": 0, "Krea 2 RedMix 3.0": 1, "Illustrious": 2, "其他": 3}
PRESET_LABELS = {
    "01_base_test_api.json": "Illustrious · 基础测试",
    "02_changli_lora_api.json": "Illustrious · 长离 · LoRA",
    "03_changli_portrait_api.json": "Illustrious · 长离 · 竖屏壁纸",
    "04_changli_landscape_api.json": "Illustrious · 长离 · 横屏壁纸",
    "07_changli_upscale_landscape_api.json": "Illustrious · 长离 · 横屏壁纸（2 倍放大）",
    "16_krea2_hiyuki_test_api.json": "Krea 2 · 绯雪 · 基础测试",
    "21_krea2_hiyuki_recipe_weights_api.json": "Krea 2 · 绯雪 · 风格配方",
    "29_krea2_hiyuki_maid_cafe_16x9_api.json": "Krea 2 · 绯雪 · 女仆咖啡厅",
    "34_hiyuki_redcraft3_maid_cafe_16x9_api.json": "Krea 2 RedMix 3.0 · 绯雪 · 女仆咖啡厅",
    "32_krea2_photoreal_maid_cafe_api.json": "Krea 2 · 写实女仆咖啡厅",
    "33_krea2_photoreal_maid_cafe_hiyuki_vibe_api.json": "Krea 2 · 写实女仆咖啡厅（角色感）",
}

# LoRA 自定义显示名称的初始中文名（键为 models/loras 下的 posix 相对路径）；仅在 lora_names 表为空时写入
DEFAULT_LORA_NAMES = {
    "Krea2/K2-CG.safetensors": "数字 CG（K2-CG）",
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "写实增强",
    "Krea2/Mrpopo's retro anime_s050.safetensors": "复古动漫风格",
    "Krea2/ba_style_krea2_v1.safetensors": "BA 风格",
    "Krea2/detail_slider_krea2_loraholic.safetensors": "细节滑块",
    "Krea2/fedor_bypass.safetensors": "Fedor 过滤绕过",
    "Krea2/krea2-masterpieces-v51.safetensors": "杰作风格",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors": "极光旧梦",
    "Krea2/m87_lora_v1.safetensors": "M87 风格",
    "Krea2/rda v1.2.safetensors": "RDA 风格",
    "Krea2/z3zz4-k2-4_c1-st5000.safetensors": "Z3ZZ4 风格",
    "MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors": "希露菲叶特 · Krea 2",
    "MushokuTensei/roxy-k2-01_c1-st5000.safetensors": "洛琪希 · Krea 2",
    "WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors": "爱弥斯 · Krea 2（三形态）",
    "WutheringWaves/feixue_k2_2250.safetensors": "绯雪 · Krea 2",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "绯雪 · 2D 皮肤",
}

# LoRA 说明的初始内容（用途、使用方式与推荐权重）；仅在 lora_notes 表为空时写入
DEFAULT_LORA_NOTES = {
    "Krea2/K2-CG.safetensors": "数字 CG（Digital CG-K2）：厚涂写实 CG 质感 + 原创角色（白肤银发冷感少女、大翅膀、荆棘/星光光环、鎏金雕饰、透明薄纱长裙、柔焦与强光影）；无触发词，用外观描述词召唤，作者给出采样 Euler / CFG 1.0 / 8 步。推荐权重 0.8–1.0（作者未标注，先从 0.9 试）。",
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "写实化风格（Anime in Real）：把二次元角色放到真实摄影质感背景里（浅景深、虚化背景），适合实景街景/咖啡厅类场景；触发词 Kani2reR（Civitai 页面旧文写 Ani2rel，Krea 2 v2.0 以文件元数据 Kani2reR 为准）。推荐权重 0.6–1.0（工作流 29 用 1.0）；与其他风格 LoRA 叠加时可适当降低。",
    "Krea2/Mrpopo's retro anime_s050.safetensors": "Mrpopo 复古动漫画风：强化老派 / 90 年代复古动画质感，触发词 retro。文件 _s050 为 0.5 强度烘焙版（权重与原版字节一致，alpha=0.5×rank 32），权重 1.0 即作者默认强度，想更浓可试 1.2–1.5；作者推荐搭配 kegant LoRA。",
    "Krea2/ba_style_krea2_v1.safetensors": "BA（蔚蓝档案）画风：用 400+ 张 BA 官图训练的明亮通透二次元画风，适合日常、制服类题材；无触发词，可用 tag：blue archive、three quarter view、dark、red theme、warm colored、cold colored。作者建议权重 0.7–0.8（略降更好），叠在配方里 0.3–0.6（工作流 29 用 0.4）。",
    "Krea2/detail_slider_krea2_loraholic.safetensors": "细节滑块（Slider LoRA）：无触发词；增强衣料、发丝与背景的细节质感，不改变画风。权重范围 -2…+2（负值减细节、画面更干净，正值加细节），常用 +0.2~+0.4（工作流 29 用 0.3），过高容易显噪。",
    "Krea2/fedor_bypass.safetensors": "Krea2 Filter Bypass [Fedor]：过滤绕过类工具 LoRA（只改拒绝通道，不碰画风/人体先验），不是画风 LoRA、无触发词；作者用法：权重从 3–5 起，若强度 5 仍被拒可换 FilterBypass3。项目预设默认未启用。",
    "Krea2/krea2-masterpieces-v51.safetensors": "杰作风格（Aesthetic Quality Modifiers - Masterpiece v5.1 Krea2）：提升画面完成度与美学质感；触发词 masterpiece、very aesthetic，作者建议质量词放提示词开头：masterpiece, best quality, very aesthetic, …。作者在版本说明中推荐 Turbo 底模权重 1.5；多 LoRA 配方里用 0.4–0.6（工作流 29 用 0.6）。",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors": "极光旧梦（AURORAL Nostalgia v1.1）：冷调暮光 + 暖调肤色的厚涂半写实光影增强风格（暖调定向光、金色轮廓光、柔和泛光与胶片颗粒），不改变角色与构图；无需触发词，靠长段落提示词驱动。作者推荐权重 1.0（0.8 更收敛，1.3–1.5 光效更浓、画廊样图用 1.5）；叠在 8-LoRA 配方里 0.4–0.6（工作流 29 用 0.6）。",
    "Krea2/m87_lora_v1.safetensors": "M87 风格（MGWR: M87）：Krea 2 Turbo 的 early-preview 通用审美增强 LoRA，增强构图、电影感光影、柔和氛围与画面质感，不锁定具体题材或画风；无实际触发词（Civitai trainedWords 里的 --preview 只是预览占位，不需要写）。推荐权重 0.4–0.5。",
    "Krea2/rda v1.2.safetensors": "真实细节二次元（Realistic details anime v1.2）：较真实的服装细节、皮肤与背景光影，画面偏暗；无触发词。可能让角色 LoRA / 底模自带的人物特征变弱或失效；作者推荐搭配 Detailer - beauty for Krea2，低步数（4/8 步降步 LoRA）可能模糊、加速节点可能肢体错误。提示词避免真实/照片类词，否则易完全真人化。推荐权重 0.3–0.5（工作流 29 用 0.3）。",
    "Krea2/z3zz4-k2-4_c1-st5000.safetensors": "Z3ZZ4 风格（v1.0）：精致细腻的二次元画风，适合人物立绘；无触发词。作者推荐 5000 步版本（即当前文件，2000 步为备选；另有 v2.0/st6000 更新版）。推荐权重 0.3–0.5（工作流 29 用 0.4）。",
    "MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors": "《无职转生》希露菲叶特（Sylphiette）角色 LoRA（Krea 2 版）：触发词 sylphiette，提示词需写触发词并补发色、发型、服装等外观描述。示例权重 0.85（作者样例：10 步、CFG 1、euler / simple、1152×1920 或 1920×1080）；可与其他 Krea 2 风格 LoRA 叠用。",
    "MushokuTensei/roxy-k2-01_c1-st5000.safetensors": "《无职转生》洛琪希（Roxy Migurdia）角色 LoRA（Krea 2 版）：触发词 roxy，提示词需写触发词并补蓝发双麻花辫等外观描述。示例权重 0.9（作者样例：10 步、CFG 1、euler / simple、1152×1920，提示词以 masterpiece, best quality 开头）；可与其他 Krea 2 风格 LoRA 叠用。",
    "WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors": "《鸣潮》爱弥斯（Aemeath）Krea 2 三形态角色 LoRA（RAW BF16，rank 32，2400 步）：默认原皮歌姬 Aemeath、幼年小爱（冬装）LittleAme、学院服 AcademyAme。推荐权重 0.75–0.85（便服/换装 0.55–0.65）；作者推荐 Krea 2 Turbo + Euler / Euler a、7–8 步、CFG 1.0。",
    "WutheringWaves/feixue_k2_2250.safetensors": "《鸣潮》绯雪（Hiyuki / Feixue）角色 LoRA（Krea 2 版）：提示词以 Feixue (Hiyuki) from Wuthering Waves 开头（无独立触发词）；红白默认形态作者推荐权重 0.85，冰蓝形态 0.55–0.68（靠提示词切换）；服装未焊死可换现代装；与风格 LoRA 叠加总权重 ≤1.9（先锁角色权重）。工作流 01/29 用 1.0；采样 euler / simple / 8 步 / CFG 1。",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "《鸣潮》绯雪（Hiyuki）一阶段月沉霜 2D 皮肤 LoRA（Krea 2 版，kifee）：触发词 hiyuki_wuwa；作者推荐 Model 权重 0.75–1.0、CLIP 1.0（私服或叠强画风 0.80–1.0），负向留空（ConditioningZeroOut）。可选外观词：原皮 long loose silver hair，高马尾 silver high ponytail with red ribbons，红瞳补救 vivid luminous rose-crimson eyes with clear ruby-red irises；换私服时直接省略原皮饰品词，不要写 no headband 等否定词。工作流 18 用 0.9。",
}

# 旧版默认说明原文：启动时仅当数据库里的说明仍等于这段旧文本时才替换为 DEFAULT_LORA_NOTES，不覆盖用户手改内容
LEGACY_LORA_NOTES = {
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "写实化风格：把二次元线条往真实摄影质感拉，适合咖啡厅、街景等实景背景。推荐权重 0.6–1.0（工作流 29 用 1.0）；与其他风格 LoRA 叠加时可适当降低。",
    "Krea2/ba_style_krea2_v1.safetensors": "BA 画风：明亮通透的二次元插画感，适合日常、制服类题材。推荐权重 0.3–0.6（工作流 29 用 0.4）。",
    "Krea2/detail_slider_krea2_loraholic.safetensors": "细节滑块：增强衣料、发丝与背景的细节质感，不改变画风。推荐权重 0.2–0.4（常用 0.3），过高容易显噪。",
    "Krea2/fedor_bypass.safetensors": "Fedor 风格 LoRA：用于调整整体画风倾向，项目预设默认未启用。推荐权重 0.3–0.6，建议从小权重开始试。",
    "Krea2/krea2-masterpieces-v51.safetensors": "杰作风格：提升画面完成度与光影层次，接近海报级质感。推荐权重 0.4–0.6（工作流 29 用 0.6）。",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors": "极光旧梦：低饱和、柔和光影的怀旧氛围风格。推荐权重 0.4–0.6（工作流 29 用 0.6）。",
    "Krea2/m87_lora_v1.safetensors": "M87 风格：通用画风 LoRA，增强线条与色彩表现，常作风格基底。推荐权重 0.4–0.5。",
    "Krea2/rda v1.2.safetensors": "RDA 风格：清透干净的插画质感，适合人物特写。推荐权重 0.3–0.5（工作流 29 用 0.3）。",
    "Krea2/z3zz4-k2-4_c1-st5000.safetensors": "Z3ZZ4 风格：精致细腻的二次元画风，适合人物立绘。推荐权重 0.3–0.5（工作流 29 用 0.4）。",
    "WutheringWaves/feixue_k2_2250.safetensors": "《鸣潮》绯雪角色 LoRA（Krea 2 版）：配合角色触发词（如 Kani2reR / Hiyuki）使用，可与 Krea2 风格 LoRA 叠加。推荐权重 0.95–1.0。",
    "WutheringWaves/hiyuki_illustrious_v1.safetensors": "《鸣潮》绯雪角色 LoRA（Illustrious / SDXL 版）：配合绯雪角色 tag 使用。推荐权重 0.7 左右。",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "绯雪 2D 皮肤：偏平面立绘的皮肤风格 LoRA。推荐权重 0.6–0.8；与 hiyuki_illustrious_v1 叠加时注意总权重不要过高。",
    "WutheringWaves/wuwa_changli_illustriousXL.safetensors": "《鸣潮》长离角色 LoRA（Illustrious / SDXL 版）：配合 ch4ngli 等角色 tag 使用。推荐权重 0.7 左右。",
}

# LoRA 触发词的初始值（逗号分隔表示多个词/短语）；仅在 lora_triggers 表为空时写入，无触发词的 LoRA 不在此列
DEFAULT_LORA_TRIGGERS = {
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "Kani2reR",
    "Krea2/Mrpopo's retro anime_s050.safetensors": "retro",
    "Krea2/krea2-masterpieces-v51.safetensors": "masterpiece, very aesthetic",
    "MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors": "sylphiette",
    "MushokuTensei/roxy-k2-01_c1-st5000.safetensors": "roxy",
    "WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors": "Aemeath, LittleAme, AcademyAme",
    "WutheringWaves/feixue_k2_2250.safetensors": "Feixue (Hiyuki) from Wuthering Waves",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "hiyuki_wuwa",
}

# LoRA 分类的初始值；可选分类见 LORA_CATEGORIES
LORA_CATEGORIES = ["角色", "风格", "细节", "真实感", "其他"]
DEFAULT_LORA_CATEGORIES = {
    "Krea2/K2-CG.safetensors": "角色",
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "真实感",
    "Krea2/Mrpopo's retro anime_s050.safetensors": "风格",
    "Krea2/ba_style_krea2_v1.safetensors": "风格",
    "Krea2/detail_slider_krea2_loraholic.safetensors": "细节",
    "Krea2/fedor_bypass.safetensors": "其他",
    "Krea2/krea2-masterpieces-v51.safetensors": "风格",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors": "风格",
    "Krea2/m87_lora_v1.safetensors": "风格",
    "Krea2/rda v1.2.safetensors": "风格",
    "Krea2/z3zz4-k2-4_c1-st5000.safetensors": "风格",
    "MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors": "角色",
    "MushokuTensei/roxy-k2-01_c1-st5000.safetensors": "角色",
    "WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors": "角色",
    "WutheringWaves/feixue_k2_2250.safetensors": "角色",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "角色",
}

COMFY_START_LOCK = threading.RLock()
COMFY_PROC = None

# ---------------------------------------------------------------- 任务进度（服务端 WebSocket 客户端）
# ComfyUI 会校验 Host/Origin：浏览器直连 8188 的 WebSocket 会被 403 拒绝，
# 所以由后端用固定 client_id 连 /ws 收集 progress 事件，页面再轮询 /api/progress。
PROGRESS_CLIENT_ID = "easy-image-panel"
PROGRESS_LOCK = threading.Lock()
PROGRESS = {}
PROGRESS_THREAD = None


class _ProgressWsClient(threading.Thread):
    def __init__(self, host, port, client_id):
        super().__init__(daemon=True, name="comfy-progress-ws")
        self.host = host
        self.port = port
        self.client_id = client_id
        self.sock = None

    def _connect(self):
        sock = socket.create_connection((self.host, self.port), timeout=5)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        path = "/ws?clientId=" + urllib.parse.quote(self.client_id)
        req = (
            "GET %s HTTP/1.1\r\n"
            "Host: %s:%d\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            "Sec-WebSocket-Key: %s\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        ) % (path, self.host, self.port, key)
        sock.sendall(req.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = sock.recv(4096)
            if not chunk:
                raise OSError("WebSocket 握手被关闭")
            buf += chunk
            if len(buf) > 65536:
                raise OSError("WebSocket 握手响应过大")
        head, rest = buf.split(b"\r\n\r\n", 1)
        if b" 101 " not in head.split(b"\r\n", 1)[0]:
            raise OSError("WebSocket 握手失败")
        sock.settimeout(None)
        return sock, rest

    def _send_frame(self, opcode, payload):
        mask = os.urandom(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        n = len(payload)
        if n < 126:
            hdr = bytes([0x80 | opcode, 0x80 | n])
        elif n < 65536:
            hdr = bytes([0x80 | opcode, 0x80 | 126]) + struct.pack(">H", n)
        else:
            hdr = bytes([0x80 | opcode, 0x80 | 127]) + struct.pack(">Q", n)
        self.sock.sendall(hdr + mask + masked)

    def _on_text(self, text):
        try:
            msg = json.loads(text)
        except Exception:
            return
        if not isinstance(msg, dict) or msg.get("type") != "progress":
            return
        data = msg.get("data")
        if not isinstance(data, dict):
            return
        pid = data.get("prompt_id")
        if not isinstance(pid, str) or not pid:
            return
        val = int(_num(data.get("value"), 0, True))
        mx = int(_num(data.get("max"), 0, True))
        if mx <= 0:
            return
        now = time.time()
        with PROGRESS_LOCK:
            prev = PROGRESS.get(pid)
            if prev is not None and prev.get("value") == val and prev.get("max") == mx:
                return
            PROGRESS[pid] = {"value": val, "max": mx, "ts": now}
            if len(PROGRESS) > 200:
                for k in sorted(PROGRESS, key=lambda k: PROGRESS[k]["ts"])[:-100]:
                    PROGRESS.pop(k, None)

    def _recv(self, n, buf):
        while len(buf) < n:
            chunk = self.sock.recv(max(4096, n - len(buf)))
            if not chunk:
                raise OSError("WebSocket 连接已关闭")
            buf += chunk
        return buf[:n], buf[n:]

    def run(self):
        buf = b""
        while True:
            try:
                self.sock, buf = self._connect()
                while True:
                    hdr, buf = self._recv(2, buf)
                    opcode = hdr[0] & 0x0F
                    masked = hdr[1] & 0x80
                    length = hdr[1] & 0x7F
                    if length == 126:
                        ext, buf = self._recv(2, buf)
                        length = struct.unpack(">H", ext)[0]
                    elif length == 127:
                        ext, buf = self._recv(8, buf)
                        length = struct.unpack(">Q", ext)[0]
                    mask = b""
                    if masked:
                        mask, buf = self._recv(4, buf)
                    if length:
                        payload, buf = self._recv(length, buf)
                        if masked:
                            payload = bytes(payload[i] ^ mask[i % 4] for i in range(length))
                    else:
                        payload = b""
                    if opcode == 0x1:
                        self._on_text(payload.decode("utf-8", "replace"))
                    elif opcode == 0x9:
                        self._send_frame(0xA, payload)
                    elif opcode == 0x8:
                        raise OSError("WebSocket 被服务端关闭")
            except Exception:
                try:
                    if self.sock:
                        self.sock.close()
                except Exception:
                    pass
                self.sock = None
                buf = b""
                time.sleep(2.0)


def ensure_progress_client():
    global PROGRESS_THREAD
    if PROGRESS_THREAD is not None and PROGRESS_THREAD.is_alive():
        return
    parts = urllib.parse.urlsplit(COMFY_URL)
    host = parts.hostname or "127.0.0.1"
    port = parts.port or 8188
    PROGRESS_THREAD = _ProgressWsClient(host, port, PROGRESS_CLIENT_ID)
    PROGRESS_THREAD.start()


def get_progress(prompt_id):
    if not isinstance(prompt_id, str) or not prompt_id:
        return None
    with PROGRESS_LOCK:
        entry = PROGRESS.get(prompt_id)
        if not entry:
            return None
        if time.time() - entry["ts"] > 3600:
            PROGRESS.pop(prompt_id, None)
            return None
        return {"value": entry["value"], "max": entry["max"], "ts": entry["ts"]}


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


class ComfyUnavailable(Exception):
    pass


# ---------------------------------------------------------------- ComfyUI 通信
def comfy_request(method, path, payload=None, timeout=15.0):
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(COMFY_URL + path, data=data, headers=headers, method=method)
    return OPENER.open(req, timeout=timeout)


def comfy_json(method, path, payload=None, timeout=15.0):
    with comfy_request(method, path, payload=payload, timeout=timeout) as r:
        body = r.read()
    return json.loads(body.decode("utf-8")) if body else {}


def submit_prompt(graph, client_id):
    """提交工作流，返回 (status, data)；连接失败抛 ComfyUnavailable。"""
    payload = {"prompt": graph, "client_id": client_id}
    try:
        with comfy_request("POST", "/prompt", payload=payload, timeout=30.0) as r:
            return 200, json.loads(r.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            data = json.loads(raw)
        except Exception:
            data = {"error": raw[:500]}
        return e.code, data
    except (urllib.error.URLError, OSError) as e:
        raise ComfyUnavailable("ComfyUI 未运行或无法连接：%s" % e)


def comfy_error_message(data):
    if not isinstance(data, dict):
        return str(data)[:300]
    parts = []
    err = data.get("error")
    if isinstance(err, dict):
        msg = err.get("message") or err.get("type") or "ComfyUI 拒绝了请求"
        details = err.get("details")
        parts.append("%s%s" % (msg, "：" + str(details)[:200] if details else ""))
    elif err:
        parts.append(str(err)[:300])
    node_errors = data.get("node_errors")
    if isinstance(node_errors, dict):
        for nid, info in list(node_errors.items())[:2]:
            if not isinstance(info, dict):
                continue
            errs = info.get("errors")
            if isinstance(errs, list) and errs:
                e0 = errs[0] if isinstance(errs[0], dict) else {}
                parts.append("节点 %s(%s)：%s" % (nid, info.get("class_type", ""), e0.get("message") or e0.get("details") or str(e0)[:120]))
    return "；".join(p for p in parts if p) or "ComfyUI 拒绝了请求"


def api_status():
    try:
        stats = comfy_json("GET", "/system_stats", timeout=1.5)
    except Exception:
        return {"running": False, "running_count": 0, "pending_count": 0, "device": ""}
    running = pending = 0
    try:
        q = comfy_json("GET", "/queue", timeout=1.5)
        running = len(q.get("queue_running") or [])
        pending = len(q.get("queue_pending") or [])
    except Exception:
        pass
    device = ""
    try:
        devs = stats.get("devices") or []
        if devs and isinstance(devs[0], dict):
            device = str(devs[0].get("name") or "")
    except Exception:
        pass
    return {"running": True, "running_count": running, "pending_count": pending, "device": device}


def api_comfy_start():
    if api_status().get("running"):
        return {"ok": True, "running": True}
    global COMFY_PROC
    with COMFY_START_LOCK:
        if api_status().get("running"):
            return {"ok": True, "running": True}
        if COMFY_PROC is None or COMFY_PROC.poll() is not None:
            if not VENV_PYTHON.is_file():
                raise ApiError(400, "找不到 ComfyUI 的 Python 环境：%s" % VENV_PYTHON)
            env = os.environ.copy()
            env["PYTHONUTF8"] = "1"
            env["HIP_VISIBLE_DEVICES"] = "1"
            TEMP_DIR.mkdir(parents=True, exist_ok=True)
            log_path = TEMP_DIR / "comfyui_start_panel.log"
            try:
                log_file = open(log_path, "ab")
            except OSError as e:
                raise ApiError(500, "无法写入启动日志：%s" % e)
            try:
                flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                COMFY_PROC = subprocess.Popen(
                    [str(VENV_PYTHON), "main.py"],
                    cwd=str(COMFY_DIR),
                    env=env,
                    stdout=log_file,
                    stderr=subprocess.STDOUT,
                    creationflags=flags,
                )
            finally:
                log_file.close()
        t0 = time.time()
        while time.time() - t0 < 180:
            if api_status().get("running"):
                return {"ok": True, "running": True}
            if COMFY_PROC.poll() is not None:
                raise ApiError(500, "ComfyUI 启动后退出，请查看 temp/comfyui_start_panel.log")
            time.sleep(2)
        raise ApiError(504, "启动超时，请查看 temp/comfyui_start_panel.log")


def _comfy_listening_pids():
    """返回本机监听 ComfyUI 端口（8188）的进程号，面板启动的和手动启动的都算。"""
    port = urllib.parse.urlsplit(COMFY_URL).port or 80
    pids = set()
    try:
        # 不按 text=True 解码：中文系统 netstat 输出是 GBK，而面板进程带 PYTHONUTF8=1
        # 会按 UTF-8 解码失败导致 stdout 为 None；这里按字节读取后忽略无法解码的字符
        raw = subprocess.run(
            ["netstat", "-ano", "-p", "TCP"],
            capture_output=True, timeout=10,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout
        out = (raw or b"").decode("utf-8", "ignore")
    except Exception:
        return pids
    for line in out.splitlines():
        parts = line.split()
        if len(parts) < 5 or not parts[0].upper().startswith("TCP"):
            continue
        local, state, pid = parts[1], parts[3].upper(), parts[4]
        if state == "LISTENING" and local.rsplit(":", 1)[-1] == str(port) and pid.isdigit():
            pids.add(int(pid))
    return pids


def _comfy_stop():
    """结束正在运行的 ComfyUI（含手动启动的进程）并等待端口释放。"""
    global COMFY_PROC
    pids = _comfy_listening_pids()
    if COMFY_PROC is not None and COMFY_PROC.poll() is None:
        pids.add(COMFY_PROC.pid)
    pids.discard(os.getpid())
    for pid in pids:
        try:
            subprocess.run(
                ["taskkill", "/PID", str(pid), "/T", "/F"],
                capture_output=True, text=True, timeout=15,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except Exception:
            pass
    if not pids:
        COMFY_PROC = None
        return
    t0 = time.time()
    while time.time() - t0 < 20:
        if COMFY_PROC is not None:
            COMFY_PROC.poll()
        if not api_status().get("running") and not _comfy_listening_pids():
            COMFY_PROC = None
            return
        time.sleep(0.5)
    raise ApiError(500, "无法停止 ComfyUI，请手动结束占用 8188 端口的进程后重试")


def api_comfy_restart():
    with COMFY_START_LOCK:
        _comfy_stop()
        return api_comfy_start()


# ---------------------------------------------------------------- 工作流解析
def _num(value, default, as_int=False):
    if isinstance(value, bool) or value is None:
        return default
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    if v != v or v in (float("inf"), float("-inf")):
        return default
    return int(round(v)) if as_int else v


def _clamp_num(value, default, lo, hi, as_int=False):
    v = _num(value, None, as_int)
    if v is None:
        return default
    v = max(lo, min(hi, v))
    return int(v) if as_int else float(v)


def _link(inputs, key):
    v = inputs.get(key) if isinstance(inputs, dict) else None
    if isinstance(v, (list, tuple)) and len(v) == 2 and isinstance(v[0], (str, int)):
        return str(v[0])
    return None


def _resolve_text_node(graph, node_id):
    seen = set()
    while node_id and node_id not in seen and len(seen) < 16:
        seen.add(node_id)
        node = graph.get(node_id)
        if not isinstance(node, dict):
            return None
        if node.get("class_type") == "CLIPTextEncode":
            return node_id
        node_id = _link(node.get("inputs", {}) or {}, "conditioning")
    return None


def _find_first(graph, cls):
    for nid, node in graph.items():
        if isinstance(node, dict) and node.get("class_type") == cls:
            return str(nid)
    return None


def _model_exists(subdirs, name):
    rel = name.replace("\\", "/")
    if not rel or rel.startswith("/") or ".." in rel.split("/"):
        return False
    for sd in subdirs:
        if (MODELS_DIR / sd / rel).is_file():
            return True
    return False


def _models_available(graph):
    for node in graph.values():
        if not isinstance(node, dict):
            continue
        ct = node.get("class_type")
        ins = node.get("inputs", {}) or {}
        checks = {
            "UNETLoader": ("unet_name", ("diffusion_models", "unet")),
            "UnetLoaderGGUF": ("unet_name", ("unet", "diffusion_models")),
            "CheckpointLoaderSimple": ("ckpt_name", ("checkpoints",)),
            "CLIPLoader": ("clip_name", ("text_encoders", "clip")),
            "VAELoader": ("vae_name", ("vae",)),
            "LoraLoader": ("lora_name", ("loras",)),
            "LoraLoaderModelOnly": ("lora_name", ("loras",)),
            "UpscaleModelLoader": ("model_name", ("upscale_models",)),
        }
        spec = checks.get(ct)
        if not spec:
            continue
        key, subdirs = spec
        name = ins.get(key)
        if isinstance(name, str) and not _model_exists(subdirs, name):
            return False
    return True


def _detect_group(graph):
    for node in graph.values():
        if not isinstance(node, dict):
            continue
        ct = node.get("class_type")
        ins = node.get("inputs", {}) or {}
        if ct == "UNETLoader":
            name = str(ins.get("unet_name", "")).lower()
            if "redmix" in name:
                return "Krea 2 RedMix 3.0"
            if "krea2" in name:
                return "Krea 2"
        if ct == "CheckpointLoaderSimple":
            return "Illustrious"
    return "其他"


def parse_workflow(graph):
    """把 API 格式工作流解析成可编辑字段；不是文生图工作流时返回 None。"""
    if not isinstance(graph, dict) or not graph:
        return None
    sampler_id = _find_first(graph, "KSampler")
    if not sampler_id:
        return None
    s_in = graph[sampler_id].get("inputs", {}) or {}

    pos_id = _resolve_text_node(graph, _link(s_in, "positive"))
    if not pos_id:
        return None
    pos_text = graph[pos_id].get("inputs", {}).get("text")
    if not isinstance(pos_text, str):
        return None

    neg_id = _resolve_text_node(graph, _link(s_in, "negative"))
    negative = None
    if neg_id and neg_id != pos_id:
        neg_text = graph[neg_id].get("inputs", {}).get("text")
        if isinstance(neg_text, str):
            negative = {"node": neg_id, "text": neg_text}

    latent_id = _link(s_in, "latent_image")
    latent_node = graph.get(latent_id) if latent_id else None
    if not isinstance(latent_node, dict) or latent_node.get("class_type") != "EmptyLatentImage":
        return None
    lat_in = latent_node.get("inputs", {}) or {}

    loras = []
    cur = _link(s_in, "model")
    seen = set()
    while cur and cur not in seen and cur in graph:
        seen.add(cur)
        node = graph[cur]
        if not isinstance(node, dict):
            break
        ct = node.get("class_type")
        if ct not in ("LoraLoader", "LoraLoaderModelOnly"):
            break
        ins = node.get("inputs", {}) or {}
        loras.append({
            "node": cur,
            "class_type": ct,
            "lora_name": ins.get("lora_name"),
            "strength_model": _num(ins.get("strength_model"), 1.0),
        })
        cur = _link(ins, "model")
    loras.reverse()

    save_id = _find_first(graph, "SaveImage")
    if not save_id:
        return None
    prefix = graph[save_id].get("inputs", {}).get("filename_prefix")

    return {
        "prompt": {"node": pos_id, "text": pos_text},
        "negative": negative,
        "latent": {
            "node": latent_id,
            "width": _num(lat_in.get("width"), 1024, True),
            "height": _num(lat_in.get("height"), 1024, True),
            "batch_size": _num(lat_in.get("batch_size"), 1, True),
        },
        "sampler": {
            "node": sampler_id,
            "seed": _num(s_in.get("seed"), 0, True),
            "steps": _num(s_in.get("steps"), 20, True),
            "cfg": _num(s_in.get("cfg"), 1.0),
            "denoise": _num(s_in.get("denoise"), 1.0),
            "sampler_name": s_in.get("sampler_name"),
            "scheduler": s_in.get("scheduler"),
        },
        "loras": loras,
        "save": {"node": save_id, "filename_prefix": prefix if isinstance(prefix, str) else ""},
    }


def _preset_label(path):
    if path.name in PRESET_LABELS:
        return PRESET_LABELS[path.name]
    base = re.sub(r"_api$", "", path.stem)
    m = re.match(r"^(\d+)_(.+)$", base)
    if m:
        return "%s · %s" % (m.group(1), m.group(2).replace("_", " "))
    return base.replace("_", " ")


def _num_prefix(name):
    m = re.match(r"^(\d+)", name)
    return int(m.group(1)) if m else -1


def _hidden_lora_set():
    conn = _open_db()
    try:
        return {r[0] for r in conn.execute("SELECT name FROM hidden_loras")}
    finally:
        conn.close()


def _hidden_workflow_set():
    conn = _open_db()
    try:
        return {r[0] for r in conn.execute("SELECT file FROM hidden_workflows")}
    finally:
        conn.close()


def scan_loras():
    base = MODELS_DIR / "loras"
    out = []
    hidden = _hidden_lora_set()
    if base.is_dir():
        for p in sorted(base.rglob("*.safetensors")):
            if p.is_file():
                rel = p.relative_to(base)
                if rel.as_posix() in hidden:
                    continue
                out.append(str(rel))
    return out


def scan_upscale_models():
    base = MODELS_DIR / "upscale_models"
    if not base.is_dir():
        return []
    return sorted(p.name for p in base.glob("*.safetensors") if p.is_file())


def api_workflows():
    items = []
    hidden_workflows = []
    hidden_set = _hidden_workflow_set()
    if WORKFLOW_DIR.is_dir():
        for path in sorted(WORKFLOW_DIR.glob("*_api.json")):
            if path.name in hidden_set:
                hidden_workflows.append({"file": path.name, "label": _preset_label(path)})
                continue
            try:
                graph = json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                continue
            fields = parse_workflow(graph)
            if not fields or not _models_available(graph):
                continue
            group = _detect_group(graph)
            items.append({"file": path.name, "label": _preset_label(path), "group": group, "fields": fields})
    items.sort(key=lambda it: (GROUP_ORDER.get(it["group"], 9), -_num_prefix(it["file"]), it["file"]))
    hidden_workflows.sort(key=lambda it: it["file"])
    upscale_models = scan_upscale_models()
    default_model = next((m for m in upscale_models if "ultrasharpv2_lite" in m.lower()), upscale_models[0] if upscale_models else "")
    return {
        "items": items,
        "hidden_workflows": hidden_workflows,
        "loras": scan_loras(),
        "samplers": SAMPLERS,
        "schedulers": SCHEDULERS,
        "upscale_models": upscale_models,
        "default_upscale_model": default_model,
        "base_groups": _available_base_groups(),
    }


def _model_group_from_name(name):
    """按模型文件名推断底模分组（供底模列表/模型库兜底使用）。"""
    n = str(name or "").lower()
    if "redmix" in n:
        return "Krea 2 RedMix 3.0"
    if "krea2" in n:
        return "Krea 2"
    if "illustrious" in n:
        return "Illustrious"
    return None


def _available_base_groups():
    """扫描 ComfyUI/models 下实际存在的底模文件，返回可用的底模分组。"""
    groups = []
    for sd in ("diffusion_models", "checkpoints", "unet"):
        base = MODELS_DIR / sd
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*")):
            try:
                if not p.is_file() or p.suffix.lower() not in MODEL_EXTS:
                    continue
            except OSError:
                continue
            g = _model_group_from_name(p.name)
            if g and g not in groups:
                groups.append(g)
    groups.sort(key=lambda g: GROUP_ORDER.get(g, 9))
    return groups


def api_models():
    """扫描 ComfyUI/models 下的模型文件，并标注底模对应的工作流分组。"""
    group_of = {}
    if WORKFLOW_DIR.is_dir():
        for path in sorted(WORKFLOW_DIR.glob("*_api.json")):
            try:
                graph = json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                continue
            if not isinstance(graph, dict):
                continue
            used = None
            for node in graph.values():
                if not isinstance(node, dict):
                    continue
                ct = node.get("class_type")
                ins = node.get("inputs", {}) or {}
                if ct == "UNETLoader" and isinstance(ins.get("unet_name"), str) and ins.get("unet_name"):
                    used = ins["unet_name"]
                    break
                if ct == "CheckpointLoaderSimple" and isinstance(ins.get("ckpt_name"), str) and ins.get("ckpt_name"):
                    used = ins["ckpt_name"]
                    break
            if used:
                group_of.setdefault(used, _detect_group(graph))

    def scan(subdirs):
        out = []
        for sd in subdirs:
            base = MODELS_DIR / sd
            if not base.is_dir():
                continue
            for p in sorted(base.rglob("*")):
                try:
                    if not p.is_file() or p.suffix.lower() not in MODEL_EXTS:
                        continue
                    st = p.stat()
                except OSError:
                    continue
                out.append({"name": p.relative_to(base).as_posix(), "dir": sd, "size": st.st_size})
        return out

    base_models = scan(("diffusion_models", "checkpoints", "unet"))
    for item in base_models:
        base_name = item["name"].split("/")[-1]
        group = group_of.get(base_name) or _model_group_from_name(base_name)
        if group:
            item["group"] = group
    hidden_loras = _hidden_lora_set()
    visible_loras = []
    hidden_lora_items = []
    for item in scan(("loras",)):
        if item["name"] in hidden_loras:
            hidden_lora_items.append(item["name"])
        else:
            visible_loras.append(item)
    return {
        "ok": True,
        "base_models": base_models,
        "text_encoders": scan(("text_encoders", "clip")),
        "vae": scan(("vae",)),
        "upscale_models": scan(("upscale_models",)),
        "loras": visible_loras,
        "hidden_loras": sorted(hidden_lora_items),
    }


def _clean_lora_chain(raw):
    if not isinstance(raw, list):
        raise ApiError(400, "loras 必须是数组")
    if len(raw) > 24:
        raise ApiError(400, "LoRA 数量过多（最多 24 支）")
    loras = []
    seen = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = item.get("lora_name")
        if not isinstance(name, str) or not name.strip():
            continue
        name = name.strip()
        if name in seen:
            continue
        seen.add(name)
        if not _model_exists(("loras",), name):
            raise ApiError(400, "找不到 LoRA 文件：%s" % name)
        loras.append({
            "lora_name": name,
            "strength_model": _clamp_num(item.get("strength_model", 1.0), 1.0, -10.0, 10.0),
        })
    return loras


def api_save_preset_loras(body):
    """把 LoRA 链写回工作流预设文件（仅改 LoRA 节点与 KSampler 的 model 连接）。"""
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    path = _workflow_path(body.get("file"))
    loras = _clean_lora_chain(body.get("loras"))
    try:
        graph = json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:
        raise ApiError(500, "读取工作流失败：%s" % e)
    fields = parse_workflow(graph)
    if not fields:
        raise ApiError(400, "无法解析该工作流")
    apply_edits(graph, fields, {"loras": loras})
    _write_workflow(path, graph)
    saved = parse_workflow(graph)
    return {
        "ok": True,
        "file": path.name,
        "loras": [{"lora_name": l["lora_name"], "strength_model": l["strength_model"]} for l in (saved["loras"] if saved else [])],
    }


def _write_workflow(path, graph):
    text = json.dumps(graph, ensure_ascii=False, indent=2) + "\n"
    tmp = path.with_name(path.name + ".tmp")
    try:
        tmp.write_text(text, encoding="utf-8")
        os.replace(str(tmp), str(path))
    except OSError as e:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise ApiError(500, "保存工作流失败：%s" % e)


PRESET_EDIT_KEYS = ("prompt", "negative", "width", "height", "batch", "seed", "steps", "cfg", "denoise", "sampler_name", "scheduler", "prefix", "loras")


def api_update_preset(body):
    """修改工作流预设的提示词、画幅、采样与 LoRA 链等字段并写回文件。"""
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    path = _workflow_path(body.get("file"))
    edits = body.get("edits")
    if not isinstance(edits, dict):
        raise ApiError(400, "edits 必须是对象")
    clean = {k: edits[k] for k in PRESET_EDIT_KEYS if k in edits}
    if "loras" in clean:
        clean["loras"] = _clean_lora_chain(clean["loras"])
    if isinstance(clean.get("prompt"), str) and len(clean["prompt"]) > 20000:
        raise ApiError(400, "提示词过长（最多 20000 字）")
    if isinstance(clean.get("negative"), str) and len(clean["negative"]) > 4000:
        raise ApiError(400, "负向提示词过长（最多 4000 字）")
    try:
        graph = json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:
        raise ApiError(500, "读取工作流失败：%s" % e)
    fields = parse_workflow(graph)
    if not fields:
        raise ApiError(400, "无法解析该工作流")
    apply_edits(graph, fields, clean)
    _write_workflow(path, graph)
    saved = parse_workflow(graph)
    return {"ok": True, "file": path.name, "fields": saved}


def _next_workflow_num():
    mx = 0
    if WORKFLOW_DIR.is_dir():
        for p in WORKFLOW_DIR.glob("*_api.json"):
            m = re.match(r"^(\d+)", p.name)
            if m:
                mx = max(mx, int(m.group(1)))
    return mx + 1


def _builtin_template(group):
    """没有模板工作流时，按底模分组生成一份基础 API 工作流图（Krea 2 / RedMix 3.0 / Illustrious）。"""
    if group == "Illustrious":
        return {
            "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "Illustrious-XL-v2.0.safetensors"}},
            "2": {"class_type": "CLIPTextEncode", "inputs": {"text": "", "clip": ["1", 1]}},
            "3": {"class_type": "CLIPTextEncode", "inputs": {"text": "lowres, bad anatomy, bad hands, text, error, missing finger, extra digits, fewer digits, cropped, worst quality, low quality, low score, bad score, average score, signature, watermark, username, blurry", "clip": ["1", 1]}},
            "4": {"class_type": "EmptyLatentImage", "inputs": {"width": 1024, "height": 1024, "batch_size": 1}},
            "5": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "seed": 0, "steps": 25, "cfg": 6.0, "sampler_name": "dpmpp_2m", "scheduler": "karras", "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0], "denoise": 1.0}},
            "6": {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
            "7": {"class_type": "SaveImage", "inputs": {"filename_prefix": "preset", "images": ["6", 0]}},
        }
    if group in ("Krea 2", "Krea 2 RedMix 3.0"):
        unet = "Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors" if group == "Krea 2 RedMix 3.0" else "krea2_turbo_fp8_scaled.safetensors"
        return {
            "1": {"class_type": "UNETLoader", "inputs": {"unet_name": unet, "weight_dtype": "default"}},
            "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": "qwen3vl_4b_fp8_scaled.safetensors", "type": "krea2", "device": "default"}},
            "3": {"class_type": "VAELoader", "inputs": {"vae_name": "qwen_image_vae.safetensors"}},
            "4": {"class_type": "CLIPTextEncode", "inputs": {"text": "", "clip": ["2", 0]}},
            "5": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["4", 0]}},
            "6": {"class_type": "EmptyLatentImage", "inputs": {"width": 1024, "height": 1024, "batch_size": 1}},
            "7": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "seed": 0, "steps": 8, "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "positive": ["4", 0], "negative": ["5", 0], "latent_image": ["6", 0], "denoise": 1.0}},
            "8": {"class_type": "VAEDecode", "inputs": {"samples": ["7", 0], "vae": ["3", 0]}},
            "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "preset", "images": ["8", 0]}},
        }
    return None


def api_create_preset(body):
    """按所选底模的基础模板生成新的预设文件（默认参数、空提示词、无 LoRA）。"""
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    from_file = body.get("from")
    name = body.get("name")
    if not isinstance(name, str) or not name.strip():
        raise ApiError(400, "请输入新工作流名称")
    name = re.sub(r"[\\/:*?\"<>|\s]+", "_", name.strip())
    name = re.sub(r"[^0-9A-Za-z_\-\u4e00-\u9fff]+", "", name).strip("_")
    if not name:
        raise ApiError(400, "名称只能包含中英文、数字、下划线和短横线")
    if len(name) > 48:
        raise ApiError(400, "名称过长（最多 48 字）")
    if isinstance(from_file, str) and from_file.strip():
        src = _workflow_path(from_file.strip())
        try:
            graph = json.loads(src.read_text(encoding="utf-8"))
        except Exception as e:
            raise ApiError(500, "读取工作流失败：%s" % e)
    else:
        group = body.get("group")
        if not isinstance(group, str) or not group.strip():
            raise ApiError(400, "请选择底模，或指定模板工作流")
        graph = _builtin_template(group.strip())
        if graph is None:
            raise ApiError(400, "该底模没有内置模板：%s" % group)
    fields = parse_workflow(graph)
    if not fields:
        raise ApiError(400, "无法解析该工作流")
    group = _detect_group(graph)
    if group == "Illustrious":
        sampler = {"sampler_name": "dpmpp_2m", "scheduler": "karras", "steps": 25, "cfg": 6.0}
    else:
        sampler = {"sampler_name": "euler", "scheduler": "simple", "steps": 8, "cfg": 1.0}
    reset = {
        "prompt": "",
        "width": 1024,
        "height": 1024,
        "batch": 1,
        "denoise": 1.0,
        "prefix": name,
        "loras": [],
    }
    reset.update(sampler)
    apply_edits(graph, fields, reset)
    file_name = "%02d_%s_api.json" % (_next_workflow_num(), name)
    path = WORKFLOW_DIR / file_name
    if path.exists():
        raise ApiError(400, "工作流已存在：%s" % file_name)
    _write_workflow(path, graph)
    return {
        "ok": True,
        "file": file_name,
        "label": _preset_label(path),
        "group": group,
        "fields": parse_workflow(graph),
    }


# ---------------------------------------------------------------- 生成参数快照
def _snapshot_from_graph(graph, workflow_file=""):
    """从 API 工作流图提取生成参数快照；放大工作流返回放大参数，其他返回 None。"""
    fields = parse_workflow(graph)
    if fields:
        model = ""
        for node in graph.values():
            if not isinstance(node, dict):
                continue
            ct = node.get("class_type")
            ins = node.get("inputs", {}) or {}
            if ct in ("UNETLoader", "UnetLoaderGGUF") and isinstance(ins.get("unet_name"), str) and ins.get("unet_name"):
                model = ins["unet_name"]
                break
            if ct == "CheckpointLoaderSimple" and isinstance(ins.get("ckpt_name"), str) and ins.get("ckpt_name"):
                model = ins["ckpt_name"]
                break
        return {
            "kind": "generate",
            "workflow": workflow_file or "",
            "model": model,
            "prompt": fields["prompt"]["text"],
            "negative": fields["negative"]["text"] if fields["negative"] else None,
            "width": fields["latent"]["width"],
            "height": fields["latent"]["height"],
            "batch": fields["latent"]["batch_size"],
            "seed": fields["sampler"]["seed"],
            "steps": fields["sampler"]["steps"],
            "cfg": fields["sampler"]["cfg"],
            "denoise": fields["sampler"]["denoise"],
            "sampler_name": fields["sampler"]["sampler_name"],
            "scheduler": fields["sampler"]["scheduler"],
            "loras": [{"lora_name": l["lora_name"], "strength_model": l["strength_model"]} for l in fields["loras"]],
            "prefix": fields["save"]["filename_prefix"],
        }
    kinds = {node.get("class_type") for node in graph.values() if isinstance(node, dict)}
    if "UpscaleModelLoader" in kinds or "ImageUpscaleWithModel" in kinds:
        model = ""
        width = height = None
        prefix = ""
        input_name = ""
        for node in graph.values():
            if not isinstance(node, dict):
                continue
            ct = node.get("class_type")
            ins = node.get("inputs", {}) or {}
            if ct == "UpscaleModelLoader":
                model = str(ins.get("model_name") or "")
            elif ct == "ImageScale":
                width = _num(ins.get("width"), None, True)
                height = _num(ins.get("height"), None, True)
            elif ct == "SaveImage":
                prefix = str(ins.get("filename_prefix") or "")
            elif ct == "LoadImage":
                input_name = str(ins.get("image") or "")
        return {
            "kind": "upscale",
            "source": "",
            "model": model,
            "width": width,
            "height": height,
            "long_edge": max(width or 0, height or 0) or None,
            "prefix": prefix,
            "input_image": input_name,
        }
    return None


def _png_text_chunks(path, keys=("prompt",), max_chunk=16 * 1024 * 1024):
    out = {}
    try:
        with open(path, "rb") as f:
            if f.read(8) != b"\x89PNG\r\n\x1a\n":
                return out
            while True:
                head = f.read(8)
                if len(head) < 8:
                    break
                ln, typ = struct.unpack(">I4s", head)
                if typ == b"IDAT" or ln > max_chunk:
                    break
                data = f.read(ln)
                f.read(4)
                if typ == b"tEXt":
                    key, _, val = data.partition(b"\x00")
                    k = key.decode("latin-1", "ignore")
                    if k in keys and k not in out:
                        out[k] = val.decode("utf-8", "replace")
                elif typ == b"zTXt":
                    key, _, rest = data.partition(b"\x00")
                    k = key.decode("latin-1", "ignore")
                    if k in keys and k not in out and rest[:1] == b"\x00":
                        try:
                            out[k] = zlib.decompress(rest[1:]).decode("utf-8", "replace")
                        except Exception:
                            pass
                if all(k in out for k in keys):
                    break
    except OSError:
        pass
    return out


def _snapshot_from_png(path):
    """旧图或外部生成图的兜底：读取 PNG 内嵌的 ComfyUI prompt 元数据。"""
    raw = _png_text_chunks(path, ("prompt",)).get("prompt")
    if not raw:
        return None
    try:
        graph = json.loads(raw)
    except Exception:
        return None
    if not isinstance(graph, dict):
        return None
    snap = _snapshot_from_graph(graph)
    if snap is None:
        return None
    snap["from_metadata"] = True
    try:
        snap["generated_at"] = path.stat().st_mtime
    except OSError:
        pass
    return snap


PENDING_PARAMS_TTL = 24 * 3600


def _save_pending_params(prompt_id, params):
    if not isinstance(prompt_id, str) or not prompt_id or not isinstance(params, dict):
        return
    params = dict(params)
    params.setdefault("submitted_at", time.time())
    conn = _open_db()
    try:
        with conn:
            conn.execute(
                "INSERT INTO pending_params(prompt_id, params, created_at) VALUES (?, ?, ?) "
                "ON CONFLICT(prompt_id) DO UPDATE SET params = excluded.params, created_at = excluded.created_at",
                (prompt_id, json.dumps(params, ensure_ascii=False), time.time()),
            )
            conn.execute("DELETE FROM pending_params WHERE created_at < ?", (time.time() - PENDING_PARAMS_TTL,))
    finally:
        conn.close()


def _normalize_output_name(rel):
    if not isinstance(rel, str) or not rel.strip():
        return None
    rel_norm = rel.strip().replace("\\", "/")
    parts = rel_norm.split("/")
    if rel_norm.startswith("/") or ".." in parts or ":" in parts[0]:
        return None
    if Path(rel_norm).suffix.lower() not in IMAGE_EXTS:
        return None
    return "/".join(p for p in parts if p)


def _bind_image_params(prompt_id, images):
    """把某次提交的参数快照写入它的输出图片记录，并清理待认领项。"""
    if not isinstance(prompt_id, str) or not prompt_id or not isinstance(images, list):
        return 0
    conn = _open_db()
    try:
        row = conn.execute("SELECT params FROM pending_params WHERE prompt_id = ?", (prompt_id,)).fetchone()
        if not row:
            return 0
        params_json = row[0]
        now = time.time()
        bound = 0
        with conn:
            for name in images:
                clean = _normalize_output_name(name)
                if not clean:
                    continue
                conn.execute(
                    "INSERT INTO image_params(name, params, created_at) VALUES (?, ?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET params = excluded.params, created_at = excluded.created_at",
                    (clean, params_json, now),
                )
                bound += 1
            conn.execute("DELETE FROM pending_params WHERE prompt_id = ?", (prompt_id,))
        return bound
    finally:
        conn.close()


def _history_output_images(rec):
    images = []
    outputs = rec.get("outputs") if isinstance(rec, dict) else None
    if not isinstance(outputs, dict):
        return images
    for out in outputs.values():
        if not isinstance(out, dict):
            continue
        for im in out.get("images") or []:
            if isinstance(im, dict) and im.get("filename"):
                sub = str(im.get("subfolder") or "").replace("\\", "/").strip("/")
                images.append(sub + "/" + str(im["filename"]) if sub else str(im["filename"]))
    return images


def _bind_pending_from_comfy():
    """页面中途刷新时的兜底：从 ComfyUI history 认领已完成任务的输出图片。"""
    conn = _open_db()
    try:
        pids = [r[0] for r in conn.execute("SELECT prompt_id FROM pending_params ORDER BY created_at")]
    finally:
        conn.close()
    for pid in pids:
        try:
            rec = comfy_json("GET", "/history/" + urllib.parse.quote(pid, safe=""), timeout=1.5).get(pid)
        except Exception:
            continue
        if not isinstance(rec, dict):
            continue
        _bind_image_params(pid, _history_output_images(rec))


def _clean_job_id(value, fallback):
    if isinstance(value, str):
        v = value.strip()
        if v and len(v) <= 96 and re.match(r"^[A-Za-z0-9_.:-]+$", v):
            return v
    return fallback


def _job_meta_payload(job_body):
    meta = {}
    if not isinstance(job_body, dict):
        return meta
    split = job_body.get("split")
    if isinstance(split, dict):
        try:
            idx = int(split.get("index"))
            cnt = int(split.get("count"))
        except Exception:
            idx = cnt = 0
        if idx >= 1 and cnt >= 1:
            meta["split"] = {"index": idx, "count": cnt}
    plan = job_body.get("plan")
    if isinstance(plan, dict):
        try:
            raw = json.dumps(plan, ensure_ascii=False).encode("utf-8")
        except Exception:
            raw = b""
        if raw and len(raw) <= 2 * 1024 * 1024:
            meta["plan"] = plan
    return meta


def _save_job(job_body, prompt_id, kind, total):
    """记录最近提交的生成/放大任务；每图一进程的批次共用同一个 job id。"""
    job_id = _clean_job_id(job_body.get("id") if isinstance(job_body, dict) else None, prompt_id)
    new_meta = _job_meta_payload(job_body)
    now = time.time()
    conn = _open_db()
    try:
        row = conn.execute("SELECT meta, created_at FROM jobs WHERE id = ?", (job_id,)).fetchone()
        meta = {}
        created = now
        if row:
            created = row[1]
            try:
                old = json.loads(row[0] or "{}")
                if isinstance(old, dict):
                    meta = old
            except Exception:
                meta = {}
        meta.update(new_meta)
        with conn:
            conn.execute(
                "INSERT INTO jobs(id, prompt_id, kind, total, meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET prompt_id=excluded.prompt_id, kind=excluded.kind, "
                "total=excluded.total, meta=excluded.meta, updated_at=excluded.updated_at",
                (job_id, prompt_id, kind, int(total or 0), json.dumps(meta, ensure_ascii=False), created, now),
            )
            conn.execute("DELETE FROM jobs WHERE updated_at < ?", (now - JOB_TTL,))
    finally:
        conn.close()
    return job_id


def _delete_job(job_id):
    if not isinstance(job_id, str) or not job_id:
        return
    conn = _open_db()
    try:
        with conn:
            conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
    finally:
        conn.close()


def _queue_contains(q, key, prompt_id):
    for item in q.get(key) or []:
        if isinstance(item, (list, tuple)) and len(item) > 1 and item[1] == prompt_id:
            return True
        if isinstance(item, dict) and item.get("prompt_id") == prompt_id:
            return True
    return False


def api_active_job():
    """页面重开时查询是否还有正在跑或刚完成的任务，用于恢复进度/中断与续跑批次。"""
    conn = _open_db()
    try:
        row = conn.execute(
            "SELECT id, prompt_id, kind, total, meta, created_at, updated_at FROM jobs ORDER BY updated_at DESC LIMIT 1"
        ).fetchone()
    finally:
        conn.close()
    if not row:
        return {"ok": True, "job": None, "state": "none"}
    job_id, prompt_id, kind, total, meta_raw, created_at, updated_at = row
    try:
        meta = json.loads(meta_raw or "{}")
    except Exception:
        meta = {}
    if not isinstance(meta, dict):
        meta = {}
    job = {
        "id": job_id,
        "prompt_id": prompt_id,
        "kind": kind,
        "total": int(total or 0),
        "meta": meta,
        "created_at": created_at,
        "updated_at": updated_at,
    }
    rec = None
    history_ok = False
    try:
        hist = comfy_json("GET", "/history/" + urllib.parse.quote(prompt_id, safe=""), timeout=1.5)
        if isinstance(hist, dict):
            history_ok = True
            rec = hist.get(prompt_id)
    except Exception:
        rec = None
    if isinstance(rec, dict):
        return {"ok": True, "job": job, "state": "done", "record": rec}
    running = queued = False
    queue_ok = False
    try:
        q = comfy_json("GET", "/queue", timeout=1.5)
        if isinstance(q, dict):
            queue_ok = True
            running = _queue_contains(q, "queue_running", prompt_id)
            queued = _queue_contains(q, "queue_pending", prompt_id)
    except Exception:
        pass
    if running or queued:
        return {"ok": True, "job": job, "state": "running", "queue": "running" if running else "pending"}
    if not (history_ok and queue_ok):
        # ComfyUI 暂时连不上时不下结论、不删记录，等刷新后重试恢复
        return {"ok": True, "job": job, "state": "unknown"}
    split = meta.get("split") if isinstance(meta.get("split"), dict) else None
    plan = meta.get("plan") if isinstance(meta.get("plan"), dict) else None
    if split and plan:
        try:
            idx = int(split.get("index"))
            cnt = int(split.get("count"))
        except Exception:
            idx = cnt = 0
        if 1 <= idx < cnt:
            return {"ok": True, "job": job, "state": "step_done"}
        if idx >= cnt >= 1:
            _delete_job(job_id)
            return {"ok": True, "job": job, "state": "finished"}
    _delete_job(job_id)
    return {"ok": True, "job": job, "state": "lost"}


def api_job_clear(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    job_id = body.get("id")
    if not isinstance(job_id, str) or not job_id.strip():
        raise ApiError(400, "任务 id 无效")
    _delete_job(job_id.strip())
    return {"ok": True}


def api_snapshot_bind(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    prompt_id = body.get("prompt_id")
    images = body.get("images")
    if not isinstance(prompt_id, str) or not prompt_id.strip():
        raise ApiError(400, "prompt_id 无效")
    if not isinstance(images, list):
        raise ApiError(400, "images 必须是数组")
    names = []
    for name in images[:32]:
        clean = _normalize_output_name(name)
        if clean:
            names.append(clean)
    bound = _bind_image_params(prompt_id.strip(), names)
    return {"ok": True, "bound": bound}


def _resolve_snapshot(rel, depth=0):
    clean = _normalize_output_name(rel)
    if not clean:
        return None
    try:
        p = _resolve_output_file(clean)
    except ApiError:
        return None
    actual = p.relative_to(OUTPUT_DIR.resolve()).as_posix()
    params = None
    conn = _open_db()
    try:
        row = conn.execute("SELECT params FROM image_params WHERE name = ?", (actual,)).fetchone()
    finally:
        conn.close()
    if row:
        try:
            params = json.loads(row[0])
        except Exception:
            params = None
    if not isinstance(params, dict):
        params = _snapshot_from_png(p)
    item = {"name": actual, "params": params if isinstance(params, dict) else None, "source": None}
    if isinstance(params, dict) and params.get("kind") == "upscale" and params.get("source") and depth < 3:
        item["source"] = _resolve_snapshot(params["source"], depth + 1)
    return item


def api_image_params(rel):
    clean = _normalize_output_name(rel)
    if not clean:
        raise ApiError(400, "图片路径无效")
    _resolve_output_file(clean)
    try:
        _bind_pending_from_comfy()
    except Exception:
        pass
    item = _resolve_snapshot(clean)
    if not item:
        raise ApiError(404, "图片不存在：%s" % rel)
    return {"ok": True, "item": item}


# ---------------------------------------------------------------- 生成 / 放大
def _workflow_path(file_name):
    if (not isinstance(file_name, str) or not file_name.endswith("_api.json")
            or "/" in file_name or "\\" in file_name or ".." in file_name):
        raise ApiError(400, "无效的工作流文件名")
    p = WORKFLOW_DIR / file_name
    if not p.is_file():
        raise ApiError(404, "工作流不存在：%s" % file_name)
    return p


def apply_edits(graph, fields, edits):
    if not isinstance(edits, dict):
        edits = {}
    if isinstance(edits.get("prompt"), str):
        graph[fields["prompt"]["node"]]["inputs"]["text"] = edits["prompt"]
    if fields["negative"] and isinstance(edits.get("negative"), str):
        graph[fields["negative"]["node"]]["inputs"]["text"] = edits["negative"]

    lat = graph[fields["latent"]["node"]]["inputs"]
    lat["width"] = _clamp_num(edits.get("width"), fields["latent"]["width"], 64, 4096, True)
    lat["height"] = _clamp_num(edits.get("height"), fields["latent"]["height"], 64, 4096, True)
    lat["batch_size"] = _clamp_num(edits.get("batch"), fields["latent"]["batch_size"], 1, 8, True)

    s_in = graph[fields["sampler"]["node"]]["inputs"]
    s_in["seed"] = _clamp_num(edits.get("seed"), fields["sampler"]["seed"], 0, 2 ** 63 - 1, True)
    s_in["steps"] = _clamp_num(edits.get("steps"), fields["sampler"]["steps"], 1, 200, True)
    s_in["cfg"] = _clamp_num(edits.get("cfg"), fields["sampler"]["cfg"], 0.0, 50.0)
    s_in["denoise"] = _clamp_num(edits.get("denoise"), fields["sampler"]["denoise"], 0.0, 1.0)
    sn = edits.get("sampler_name")
    if isinstance(sn, str) and sn in SAMPLERS:
        s_in["sampler_name"] = sn
    sc = edits.get("scheduler")
    if isinstance(sc, str) and sc in SCHEDULERS:
        s_in["scheduler"] = sc

    if isinstance(edits.get("loras"), list):
        orig = fields["loras"]
        old_ids = [l["node"] for l in orig]
        base_src = graph[old_ids[0]].get("inputs", {}).get("model") if old_ids else s_in.get("model")
        if not (isinstance(base_src, list) and len(base_src) == 2):
            raise ApiError(400, "工作流缺少模型连接，无法修改 LoRA")
        for nid in old_ids:
            graph.pop(nid, None)
        kind = "LoraLoader" if (any(l["class_type"] == "LoraLoader" for l in orig) or _find_first(graph, "CheckpointLoaderSimple")) else "LoraLoaderModelOnly"
        next_id = max([int(k) for k in graph.keys() if str(k).isdigit()] + [0]) + 1
        prev_id = str(base_src[0])
        prev_slot = base_src[1]
        for item in edits["loras"]:
            if not isinstance(item, dict):
                continue
            name = item.get("lora_name")
            if not isinstance(name, str) or not name.strip():
                continue
            name = name.strip()
            if not _model_exists(("loras",), name):
                raise ApiError(400, "找不到 LoRA 文件：%s" % name)
            strength = _clamp_num(item.get("strength_model", 1.0), 1.0, -10.0, 10.0)
            nid = str(next_id)
            next_id += 1
            node_inputs = {"model": [prev_id, prev_slot], "lora_name": name, "strength_model": strength}
            if kind == "LoraLoader":
                node_inputs["strength_clip"] = strength
            graph[nid] = {"class_type": kind, "inputs": node_inputs}
            prev_id, prev_slot = nid, 0
        s_in["model"] = [prev_id, prev_slot]

    prefix = edits.get("prefix")
    if isinstance(prefix, str):
        prefix = prefix.strip()
        if prefix:
            if ".." in prefix or prefix.startswith(("/", "\\")) or ":" in prefix:
                raise ApiError(400, "保存前缀不能包含 ..、盘符或以斜杠开头")
            if len(prefix) > 80:
                raise ApiError(400, "保存前缀过长")
            graph[fields["save"]["node"]]["inputs"]["filename_prefix"] = prefix


def api_generate(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    file_name = body.get("file")
    workflow_name = ""
    if isinstance(file_name, str) and file_name.strip():
        path = _workflow_path(file_name.strip())
        try:
            graph = json.loads(path.read_text(encoding="utf-8"))
        except Exception as e:
            raise ApiError(500, "读取工作流失败：%s" % e)
        workflow_name = path.name
    else:
        # 没有工作流预设时使用内置模板临时出图（不写入 workflows/）
        group = body.get("group")
        if not isinstance(group, str) or not group.strip():
            raise ApiError(400, "请指定工作流文件名或底模分组")
        graph = _builtin_template(group.strip())
        if graph is None:
            raise ApiError(400, "该底模没有内置模板：%s" % group)
    fields = parse_workflow(graph)
    if not fields:
        raise ApiError(400, "无法解析该工作流")
    apply_edits(graph, fields, body.get("edits") or {})
    ensure_progress_client()
    status, data = submit_prompt(graph, PROGRESS_CLIENT_ID)
    if status == 200 and data.get("prompt_id"):
        snap = _snapshot_from_graph(graph, workflow_name)
        if snap:
            _save_pending_params(data["prompt_id"], snap)
        total = int(snap.get("steps") or 0) if isinstance(snap, dict) else 0
        job_id = _save_job(body.get("job"), data["prompt_id"], "generate", total)
        return {"ok": True, "prompt_id": data["prompt_id"], "job_id": job_id, "number": data.get("number")}
    raise ApiError(status if 400 <= status < 600 else 400, comfy_error_message(data))


def _resolve_output_file(rel):
    if not isinstance(rel, str) or not rel.strip():
        raise ApiError(400, "图片路径无效")
    rel_norm = rel.replace("\\", "/")
    parts = rel_norm.split("/")
    if rel_norm.startswith("/") or ".." in parts or ":" in parts[0]:
        raise ApiError(400, "图片路径无效")
    out_root = OUTPUT_DIR.resolve()
    p = (OUTPUT_DIR / Path(*parts)).resolve()
    try:
        p.relative_to(out_root)
    except ValueError:
        raise ApiError(400, "图片路径无效")
    if p.suffix.lower() not in IMAGE_EXTS or not p.is_file():
        raise ApiError(404, "图片不存在：%s" % rel)
    return p


def _png_dims(path):
    try:
        with open(path, "rb") as f:
            head = f.read(24)
    except OSError:
        return None
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        return None
    w, h = struct.unpack(">II", head[16:24])
    return (int(w), int(h)) if w and h else None


_UPSCALE_NAME_RE = re.compile(r"^(.*)_(2k|4k)_upscaled(?:_\d+_?)?$")


def _hidden_image_set():
    conn = _open_db()
    try:
        return {r[0] for r in conn.execute("SELECT name FROM hidden_images")}
    finally:
        conn.close()


def _image_upscale_level(params):
    """参数快照对应的放大级别：0 未放大，2 已到 2K，4 已到 4K。"""
    if not isinstance(params, dict) or params.get("kind") != "upscale":
        return 0
    le = params.get("long_edge")
    if not isinstance(le, (int, float)):
        w = params.get("width")
        h = params.get("height")
        le = max(w if isinstance(w, (int, float)) else 0, h if isinstance(h, (int, float)) else 0)
    if le >= 3840:
        return 4
    if le >= 2560:
        return 2
    return 0


def _load_image_params_map():
    conn = _open_db()
    try:
        rows = conn.execute("SELECT name, params FROM image_params").fetchall()
    finally:
        conn.close()
    out = {}
    for name, raw in rows:
        try:
            val = json.loads(raw)
        except Exception:
            continue
        if isinstance(val, dict):
            out[name] = val
    return out


def _annotate_upscale_levels(items):
    """标记每张图片已有的放大级别：图片自身是放大结果，或输出目录里已有它的放大图。"""
    params_map = _load_image_params_map()
    by_base = {}
    for it in items:
        dir_part, _, fname = it["name"].rpartition("/")
        by_base.setdefault((dir_part, Path(fname).stem.rstrip("_")), []).append(it["name"])
    self_level = {}
    source_level = {}
    for it in items:
        name = it["name"]
        params = params_map.get(name)
        lvl = _image_upscale_level(params)
        m = _UPSCALE_NAME_RE.match(Path(name).stem)
        if not lvl and m and not (isinstance(params, dict) and params.get("kind") == "generate"):
            lvl = 4 if m.group(2) == "4k" else 2
        self_level[name] = lvl
        source = None
        if isinstance(params, dict) and params.get("kind") == "upscale":
            source = _normalize_output_name(params.get("source"))
        if not source and lvl and m:
            cands = by_base.get((name.rpartition("/")[0], m.group(1)))
            if cands:
                source = cands[0]
        if source and lvl > source_level.get(source, 0):
            source_level[source] = lvl
    for it in items:
        it["upscale_max"] = max(self_level.get(it["name"], 0), source_level.get(it["name"], 0))


def api_gallery():
    try:
        _bind_pending_from_comfy()
    except Exception:
        pass
    hidden_set = _hidden_image_set()
    items = []
    hidden = []
    if OUTPUT_DIR.is_dir():
        for p in OUTPUT_DIR.rglob("*"):
            try:
                if not p.is_file() or p.suffix.lower() not in IMAGE_EXTS:
                    continue
                st = p.stat()
            except OSError:
                continue
            rel = p.relative_to(OUTPUT_DIR).as_posix()
            dims = _png_dims(p) if p.suffix.lower() == ".png" else None
            item = {
                "name": rel,
                "size": st.st_size,
                "mtime": st.st_mtime,
                "width": dims[0] if dims else None,
                "height": dims[1] if dims else None,
                "upscale_max": 0,
            }
            if rel in hidden_set:
                hidden.append(item)
            else:
                items.append(item)
    _annotate_upscale_levels(items + hidden)
    items.sort(key=lambda it: it["mtime"], reverse=True)
    hidden.sort(key=lambda it: it["mtime"], reverse=True)
    return {"items": items, "hidden": hidden, "count": len(items)}


def _image_names_from_body(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    raw = body.get("names")
    if raw is None and isinstance(body.get("name"), str):
        raw = [body.get("name")]
    if isinstance(raw, str):
        raw = [raw]
    if not isinstance(raw, list):
        raise ApiError(400, "请指定要操作的图片")
    names = []
    seen = set()
    for n in raw[:500]:
        clean = _normalize_output_name(n)
        if clean and clean not in seen:
            seen.add(clean)
            names.append(clean)
    if not names:
        raise ApiError(400, "请指定要操作的图片")
    return names


def api_image_delete(body):
    names = _image_names_from_body(body)
    delete_file = bool(body.get("delete_file"))
    resolved = []
    missing = []
    for n in names:
        try:
            resolved.append((n, _resolve_output_file(n)))
        except ApiError as e:
            if e.status == 404:
                missing.append(n)
            else:
                raise
    conn = _open_db()
    try:
        if not delete_file:
            if not resolved:
                raise ApiError(404, "图片不存在")
            now = time.time()
            with conn:
                conn.executemany(
                    "INSERT INTO hidden_images(name, hidden_at) VALUES (?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET hidden_at = excluded.hidden_at",
                    [(n, now) for n, _ in resolved],
                )
            return {"ok": True, "hidden": True, "deleted": [], "errors": []}
        deleted = []
        errors = []
        for n, p in resolved:
            try:
                p.unlink()
                deleted.append(n)
            except FileNotFoundError:
                deleted.append(n)
            except OSError as e:
                errors.append("%s：%s" % (n, e))
        deleted.extend(missing)
        with conn:
            for n in deleted:
                conn.execute("DELETE FROM image_params WHERE name = ?", (n,))
                conn.execute("DELETE FROM favorites WHERE name = ?", (n,))
                conn.execute("DELETE FROM hidden_images WHERE name = ?", (n,))
        if errors and not deleted:
            raise ApiError(500, "删除图片文件失败：%s" % "；".join(errors[:3]))
        return {"ok": True, "hidden": False, "deleted": deleted, "errors": errors}
    finally:
        conn.close()


def api_image_restore(body):
    names = _image_names_from_body(body)
    conn = _open_db()
    try:
        with conn:
            conn.executemany("DELETE FROM hidden_images WHERE name = ?", [(n,) for n in names])
    finally:
        conn.close()
    return {"ok": True, "restored": names}


def api_images_zip(body):
    names = _image_names_from_body(body)
    files = []
    for n in names:
        try:
            files.append((n, _resolve_output_file(n)))
        except ApiError as e:
            if e.status == 404:
                continue
            raise
    if not files:
        raise ApiError(404, "图片不存在")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as zf:
        for n, p in files:
            zf.write(p, n)
    filename = "EasyImage_%s.zip" % time.strftime("%Y%m%d_%H%M%S")
    return filename, buf.getvalue()


def api_upscale(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    src = _resolve_output_file(body.get("filename"))
    dims = _png_dims(src)
    if not dims:
        raise ApiError(400, "无法读取图片尺寸（目前只支持 PNG 输出）")
    w, h = dims
    long_edge = _clamp_num(body.get("long_edge"), 2560, 256, 8192, True)
    scale = long_edge / float(max(w, h))
    tw = max(8, int(round(w * scale / 8.0)) * 8)
    th = max(8, int(round(h * scale / 8.0)) * 8)

    models = scan_upscale_models()
    if not models:
        raise ApiError(400, "ComfyUI/models/upscale_models 下没有放大模型")
    model = body.get("model")
    if not isinstance(model, str) or model not in models:
        model = next((m for m in models if "ultrasharpv2_lite" in m.lower()), models[0])

    try:
        INPUT_DIR.mkdir(parents=True, exist_ok=True)
        input_name = "panel_src_%s_%s%s" % (int(time.time()), uuid.uuid4().hex[:6], src.suffix.lower())
        shutil.copyfile(src, INPUT_DIR / input_name)
    except OSError as e:
        raise ApiError(500, "准备放大输入图片失败：%s" % e)

    label = "4k" if long_edge >= 3840 else ("2k" if long_edge >= 2560 else "%dpx" % long_edge)
    prefix = "%s_%s_upscaled" % (src.stem.rstrip("_"), label)
    graph = {
        "1": {"class_type": "LoadImage", "inputs": {"image": input_name}},
        "2": {"class_type": "UpscaleModelLoader", "inputs": {"model_name": model}},
    }
    factor_match = re.search(r"(?i)(\d+(?:\.\d+)?)\s*x", model) or re.search(r"(?i)x\s*(\d+(?:\.\d+)?)", model)
    factor = float(factor_match.group(1)) if factor_match else 2.0
    if factor <= 1.0:
        factor = 2.0
    target_long = max(tw, th)
    cur_w, cur_h = w, h
    prev_id = "1"
    next_id = 3
    passes = 0
    while passes < 2 and (passes == 0 or max(cur_w, cur_h) < target_long):
        nid = str(next_id)
        graph[nid] = {"class_type": "ImageUpscaleWithModel", "inputs": {"upscale_model": ["2", 0], "image": [prev_id, 0]}}
        prev_id = nid
        next_id += 1
        cur_w = max(8, int(round(cur_w * factor)))
        cur_h = max(8, int(round(cur_h * factor)))
        passes += 1
    scale_id = str(next_id)
    next_id += 1
    graph[scale_id] = {"class_type": "ImageScale", "inputs": {"image": [prev_id, 0], "upscale_method": "lanczos", "width": tw, "height": th, "crop": "disabled"}}
    sharp_id = str(next_id)
    next_id += 1
    graph[sharp_id] = {"class_type": "ImageSharpen", "inputs": {"image": [scale_id, 0], "sharpen_radius": 1, "sigma": 0.5, "alpha": 0.25}}
    graph[str(next_id)] = {"class_type": "SaveImage", "inputs": {"images": [sharp_id, 0], "filename_prefix": prefix}}
    ensure_progress_client()
    status, data = submit_prompt(graph, PROGRESS_CLIENT_ID)
    if status == 200 and data.get("prompt_id"):
        _save_pending_params(data["prompt_id"], {
            "kind": "upscale",
            "source": src.relative_to(OUTPUT_DIR.resolve()).as_posix(),
            "model": model,
            "width": tw,
            "height": th,
            "long_edge": long_edge,
            "prefix": prefix,
            "passes": passes,
            "sharpen": {"radius": 1, "sigma": 0.5, "alpha": 0.25},
        })
        job_id = _save_job(body.get("job"), data["prompt_id"], "upscale", 0)
        return {"ok": True, "prompt_id": data["prompt_id"], "job_id": job_id, "width": tw, "height": th, "model": model, "prefix": prefix, "passes": passes, "sharpen": 0.25}
    raise ApiError(status if 400 <= status < 600 else 400, comfy_error_message(data))


# ---------------------------------------------------------------- SQLite 存储
def _open_db():
    conn = sqlite3.connect(str(DB_PATH), timeout=5)
    return conn


def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = _open_db()
    try:
        with conn:
            conn.execute("CREATE TABLE IF NOT EXISTS favorites (name TEXT PRIMARY KEY, created_at REAL NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS lora_names (name TEXT PRIMARY KEY, display_name TEXT NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS lora_notes (name TEXT PRIMARY KEY, note TEXT NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS lora_categories (name TEXT PRIMARY KEY, category TEXT NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS lora_triggers (name TEXT PRIMARY KEY, trigger TEXT NOT NULL)")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS prompts ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, prompt TEXT NOT NULL, "
                "negative TEXT NOT NULL DEFAULT '', created_at REAL NOT NULL, updated_at REAL NOT NULL)"
            )
            conn.execute("CREATE TABLE IF NOT EXISTS pending_params (prompt_id TEXT PRIMARY KEY, params TEXT NOT NULL, created_at REAL NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS image_params (name TEXT PRIMARY KEY, params TEXT NOT NULL, created_at REAL NOT NULL)")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS jobs ("
                "id TEXT PRIMARY KEY, prompt_id TEXT NOT NULL, kind TEXT NOT NULL, "
                "total INTEGER NOT NULL DEFAULT 0, meta TEXT NOT NULL DEFAULT '{}', "
                "created_at REAL NOT NULL, updated_at REAL NOT NULL)"
            )
            conn.execute("CREATE TABLE IF NOT EXISTS hidden_loras (name TEXT PRIMARY KEY, hidden_at REAL NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS hidden_workflows (file TEXT PRIMARY KEY, hidden_at REAL NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS hidden_images (name TEXT PRIMARY KEY, hidden_at REAL NOT NULL)")
            if conn.execute("SELECT COUNT(*) FROM lora_names").fetchone()[0] == 0 and DEFAULT_LORA_NAMES:
                conn.executemany(
                    "INSERT OR IGNORE INTO lora_names(name, display_name) VALUES (?, ?)",
                    list(DEFAULT_LORA_NAMES.items()),
                )
            if conn.execute("SELECT COUNT(*) FROM lora_notes").fetchone()[0] == 0 and DEFAULT_LORA_NOTES:
                conn.executemany(
                    "INSERT OR IGNORE INTO lora_notes(name, note) VALUES (?, ?)",
                    list(DEFAULT_LORA_NOTES.items()),
                )
            for name, old in LEGACY_LORA_NOTES.items():
                new = DEFAULT_LORA_NOTES.get(name)
                if new and old != new:
                    conn.execute(
                        "UPDATE lora_notes SET note = ? WHERE name = ? AND note = ?",
                        (new, name, old),
                    )
            if conn.execute("SELECT COUNT(*) FROM lora_categories").fetchone()[0] == 0 and DEFAULT_LORA_CATEGORIES:
                conn.executemany(
                    "INSERT OR IGNORE INTO lora_categories(name, category) VALUES (?, ?)",
                    list(DEFAULT_LORA_CATEGORIES.items()),
                )
            if conn.execute("SELECT COUNT(*) FROM lora_triggers").fetchone()[0] == 0 and DEFAULT_LORA_TRIGGERS:
                conn.executemany(
                    "INSERT OR IGNORE INTO lora_triggers(name, trigger) VALUES (?, ?)",
                    list(DEFAULT_LORA_TRIGGERS.items()),
                )
    finally:
        conn.close()


def api_state():
    conn = _open_db()
    try:
        favs = [row[0] for row in conn.execute("SELECT name FROM favorites ORDER BY created_at DESC, name")]
        prefs = {k: v for k, v in conn.execute("SELECT key, value FROM prefs")}
        lora_names = {k: v for k, v in conn.execute("SELECT name, display_name FROM lora_names")}
        lora_notes = {k: v for k, v in conn.execute("SELECT name, note FROM lora_notes")}
        lora_categories = {k: v for k, v in conn.execute("SELECT name, category FROM lora_categories")}
        lora_triggers = {k: v for k, v in conn.execute("SELECT name, trigger FROM lora_triggers")}
    finally:
        conn.close()
    return {
        "ok": True,
        "favorites": favs,
        "prefs": prefs,
        "lora_names": lora_names,
        "lora_notes": lora_notes,
        "lora_categories": lora_categories,
        "lora_triggers": lora_triggers,
    }


def api_save_lora_name(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    name = body.get("name")
    display = body.get("display_name", "")
    if not isinstance(name, str) or not name.strip():
        raise ApiError(400, "LoRA 名称无效")
    key = name.strip().replace("\\", "/")
    if not _model_exists(("loras",), key):
        raise ApiError(400, "找不到 LoRA 文件：%s" % name)
    if not isinstance(display, str):
        raise ApiError(400, "自定义名称必须是文本")
    display = display.strip()
    if len(display) > 60:
        raise ApiError(400, "自定义名称过长（最多 60 字）")
    conn = _open_db()
    try:
        with conn:
            if display:
                conn.execute(
                    "INSERT INTO lora_names(name, display_name) VALUES (?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET display_name = excluded.display_name",
                    (key, display),
                )
            else:
                conn.execute("DELETE FROM lora_names WHERE name = ?", (key,))
    finally:
        conn.close()
    return {"ok": True, "name": key, "display_name": display}


def api_save_lora_note(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    name = body.get("name")
    note = body.get("note", "")
    if not isinstance(name, str) or not name.strip():
        raise ApiError(400, "LoRA 名称无效")
    key = name.strip().replace("\\", "/")
    if not _model_exists(("loras",), key):
        raise ApiError(400, "找不到 LoRA 文件：%s" % name)
    if not isinstance(note, str):
        raise ApiError(400, "说明必须是文本")
    note = note.strip()
    if len(note) > 500:
        raise ApiError(400, "说明过长（最多 500 字）")
    conn = _open_db()
    try:
        with conn:
            if note:
                conn.execute(
                    "INSERT INTO lora_notes(name, note) VALUES (?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET note = excluded.note",
                    (key, note),
                )
            else:
                conn.execute("DELETE FROM lora_notes WHERE name = ?", (key,))
    finally:
        conn.close()
    return {"ok": True, "name": key, "note": note}


def api_save_lora_category(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    name = body.get("name")
    category = body.get("category", "")
    if not isinstance(name, str) or not name.strip():
        raise ApiError(400, "LoRA 名称无效")
    key = name.strip().replace("\\", "/")
    if not _model_exists(("loras",), key):
        raise ApiError(400, "找不到 LoRA 文件：%s" % name)
    if not isinstance(category, str):
        raise ApiError(400, "分类必须是文本")
    category = category.strip()
    if category and category not in LORA_CATEGORIES:
        raise ApiError(400, "无效的分类：%s" % category)
    conn = _open_db()
    try:
        with conn:
            if category:
                conn.execute(
                    "INSERT INTO lora_categories(name, category) VALUES (?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET category = excluded.category",
                    (key, category),
                )
            else:
                conn.execute("DELETE FROM lora_categories WHERE name = ?", (key,))
    finally:
        conn.close()
    return {"ok": True, "name": key, "category": category}


def api_save_lora_trigger(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    name = body.get("name")
    trigger = body.get("trigger", "")
    if not isinstance(name, str) or not name.strip():
        raise ApiError(400, "LoRA 名称无效")
    key = name.strip().replace("\\", "/")
    if not _model_exists(("loras",), key):
        raise ApiError(400, "找不到 LoRA 文件：%s" % name)
    if not isinstance(trigger, str):
        raise ApiError(400, "触发词必须是文本")
    trigger = re.sub(r"\s+", " ", trigger).strip()
    if len(trigger) > 120:
        raise ApiError(400, "触发词过长（最多 120 字）")
    conn = _open_db()
    try:
        with conn:
            if trigger:
                conn.execute(
                    "INSERT INTO lora_triggers(name, trigger) VALUES (?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET trigger = excluded.trigger",
                    (key, trigger),
                )
            else:
                conn.execute("DELETE FROM lora_triggers WHERE name = ?", (key,))
    finally:
        conn.close()
    return {"ok": True, "name": key, "trigger": trigger}


def api_save_favorites(body):
    favs = body.get("favorites") if isinstance(body, dict) else None
    if not isinstance(favs, list):
        raise ApiError(400, "favorites 必须是数组")
    cleaned = []
    for item in favs:
        if not isinstance(item, str):
            continue
        name = item.strip()
        if not name or len(name) > 300 or "\x00" in name or name in cleaned:
            continue
        cleaned.append(name)
    conn = _open_db()
    try:
        with conn:
            conn.execute("DELETE FROM favorites")
            now = time.time()
            conn.executemany(
                "INSERT OR IGNORE INTO favorites(name, created_at) VALUES (?, ?)",
                [(name, now - i * 0.001) for i, name in enumerate(cleaned)],
            )
    finally:
        conn.close()
    return {"ok": True, "favorites": cleaned}


def api_save_prefs(body):
    prefs = body.get("prefs") if isinstance(body, dict) else None
    if not isinstance(prefs, dict):
        raise ApiError(400, "prefs 必须是对象")
    rows = []
    for k, v in prefs.items():
        if isinstance(k, str) and k and len(k) <= 60 and isinstance(v, str) and len(v) <= 300:
            rows.append((k, v))
    if rows:
        conn = _open_db()
        try:
            with conn:
                conn.executemany(
                    "INSERT INTO prefs(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    rows,
                )
        finally:
            conn.close()
    return {"ok": True}


# ---------------------------------------------------------------- 提示词库
def _prompt_row(row):
    return {
        "id": row[0], "title": row[1], "prompt": row[2], "negative": row[3],
        "created_at": row[4], "updated_at": row[5],
    }


def api_prompts():
    conn = _open_db()
    try:
        rows = conn.execute(
            "SELECT id, title, prompt, negative, created_at, updated_at FROM prompts ORDER BY updated_at DESC, id DESC"
        ).fetchall()
    finally:
        conn.close()
    return {"ok": True, "items": [_prompt_row(r) for r in rows]}


def api_save_prompt(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    title = body.get("title", "")
    prompt = body.get("prompt", "")
    negative = body.get("negative", "")
    if not isinstance(title, str) or not isinstance(prompt, str) or not isinstance(negative, str):
        raise ApiError(400, "标题、提示词和负向提示词必须是文本")
    title = title.strip()
    prompt = prompt.strip()
    negative = negative.strip()
    if len(title) > 80:
        raise ApiError(400, "标题过长（最多 80 字）")
    if not prompt:
        raise ApiError(400, "提示词不能为空")
    if len(prompt) > 20000:
        raise ApiError(400, "提示词过长（最多 20000 字）")
    if len(negative) > 4000:
        raise ApiError(400, "负向提示词过长（最多 4000 字）")
    raw_id = body.get("id")
    pid = None
    if raw_id not in (None, ""):
        try:
            pid = int(raw_id)
        except (TypeError, ValueError):
            raise ApiError(400, "提示词 ID 无效")
        if pid <= 0:
            raise ApiError(400, "提示词 ID 无效")
    now = time.time()
    conn = _open_db()
    try:
        with conn:
            if pid is not None:
                cur = conn.execute(
                    "UPDATE prompts SET title = ?, prompt = ?, negative = ?, updated_at = ? WHERE id = ?",
                    (title, prompt, negative, now, pid),
                )
                if cur.rowcount == 0:
                    raise ApiError(404, "提示词不存在")
                saved_id = pid
            else:
                if conn.execute("SELECT COUNT(*) FROM prompts").fetchone()[0] >= 500:
                    raise ApiError(400, "提示词库已满（最多 500 条）")
                cur = conn.execute(
                    "INSERT INTO prompts(title, prompt, negative, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                    (title, prompt, negative, now, now),
                )
                saved_id = cur.lastrowid
        row = conn.execute(
            "SELECT id, title, prompt, negative, created_at, updated_at FROM prompts WHERE id = ?", (saved_id,)
        ).fetchone()
    finally:
        conn.close()
    return {"ok": True, "item": _prompt_row(row)}


def api_delete_prompt(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    try:
        pid = int(body.get("id"))
    except (TypeError, ValueError):
        raise ApiError(400, "提示词 ID 无效")
    conn = _open_db()
    try:
        with conn:
            cur = conn.execute("DELETE FROM prompts WHERE id = ?", (pid,))
            if cur.rowcount == 0:
                raise ApiError(404, "提示词不存在")
    finally:
        conn.close()
    return {"ok": True, "id": pid}


# ---------------------------------------------------------------- 隐藏 / 删除（LoRA 与工作流）
def _normalize_lora_key(name):
    if not isinstance(name, str) or not name.strip():
        raise ApiError(400, "LoRA 名称无效")
    return name.strip().replace("\\", "/")


def _remove_lora_from_workflows(key):
    """从所有引用该 LoRA 的工作流预设中移除它并写回文件，返回被修改的文件名列表。"""
    changed = []
    if not WORKFLOW_DIR.is_dir():
        return changed
    norm_key = key.replace("\\", "/")
    for path in sorted(WORKFLOW_DIR.glob("*_api.json")):
        try:
            graph = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        fields = parse_workflow(graph)
        if not fields:
            continue
        loras = fields.get("loras") or []
        if not any(str(l.get("lora_name") or "").replace("\\", "/") == norm_key for l in loras):
            continue
        kept = [
            {"lora_name": l["lora_name"], "strength_model": l.get("strength_model", 1.0)}
            for l in loras if str(l.get("lora_name") or "").replace("\\", "/") != norm_key
        ]
        try:
            apply_edits(graph, fields, {"loras": kept})
            _write_workflow(path, graph)
            changed.append(path.name)
        except Exception:
            continue
    return changed


def api_lora_delete(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    key = _normalize_lora_key(body.get("name"))
    delete_file = bool(body.get("delete_file"))
    if not _model_exists(("loras",), key):
        raise ApiError(404, "找不到 LoRA 文件：%s" % key)
    if not delete_file:
        conn = _open_db()
        try:
            with conn:
                conn.execute(
                    "INSERT INTO hidden_loras(name, hidden_at) VALUES (?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET hidden_at = excluded.hidden_at",
                    (key, time.time()),
                )
        finally:
            conn.close()
        return {"ok": True, "hidden": True, "removed_from_presets": []}

    removed_from = _remove_lora_from_workflows(key)
    base = MODELS_DIR / "loras"
    target = (base / Path(*key.split("/"))).resolve()
    try:
        target.relative_to(base.resolve())
    except ValueError:
        raise ApiError(400, "LoRA 路径无效")
    if target.is_file():
        try:
            target.unlink()
        except OSError as e:
            raise ApiError(500, "删除 LoRA 文件失败：%s" % e)
    conn = _open_db()
    try:
        with conn:
            for table in ("lora_names", "lora_notes", "lora_categories", "lora_triggers", "hidden_loras"):
                conn.execute("DELETE FROM %s WHERE name = ?" % table, (key,))
    finally:
        conn.close()
    return {"ok": True, "hidden": False, "removed_from_presets": removed_from}


def api_lora_restore(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    key = _normalize_lora_key(body.get("name"))
    conn = _open_db()
    try:
        with conn:
            conn.execute("DELETE FROM hidden_loras WHERE name = ?", (key,))
    finally:
        conn.close()
    return {"ok": True, "name": key}


def _clear_default_workflow_pref(conn, file_name):
    conn.execute("DELETE FROM prefs WHERE key LIKE 'default_workflow:%' AND value = ?", (file_name,))


def _delete_workflow_local_files(path):
    """删除工作流 _api.json 及同名 _ui.json（若存在），返回被删除的文件名列表。"""
    ui_path = path.with_name(path.name[:-len("_api.json")] + "_ui.json")
    deleted = []
    try:
        path.unlink()
        deleted.append(path.name)
        if ui_path.is_file():
            ui_path.unlink()
            deleted.append(ui_path.name)
    except OSError as e:
        raise ApiError(500, "删除工作流文件失败：%s" % e)
    return deleted


def api_workflow_delete(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    path = _workflow_path(body.get("file"))
    delete_file = bool(body.get("delete_file"))
    if not delete_file:
        conn = _open_db()
        try:
            with conn:
                conn.execute(
                    "INSERT INTO hidden_workflows(file, hidden_at) VALUES (?, ?) "
                    "ON CONFLICT(file) DO UPDATE SET hidden_at = excluded.hidden_at",
                    (path.name, time.time()),
                )
                _clear_default_workflow_pref(conn, path.name)
        finally:
            conn.close()
        return {"ok": True, "hidden": True, "deleted_files": []}

    deleted = _delete_workflow_local_files(path)
    conn = _open_db()
    try:
        with conn:
            conn.execute("DELETE FROM hidden_workflows WHERE file = ?", (path.name,))
            _clear_default_workflow_pref(conn, path.name)
    finally:
        conn.close()
    return {"ok": True, "hidden": False, "deleted_files": deleted}


def api_workflow_restore(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    path = _workflow_path(body.get("file"))
    conn = _open_db()
    try:
        with conn:
            conn.execute("DELETE FROM hidden_workflows WHERE file = ?", (path.name,))
    finally:
        conn.close()
    return {"ok": True, "file": path.name}


# ---------------------------------------------------------------- HTTP 服务
class Handler(BaseHTTPRequestHandler):
    server_version = "Panel/1.0"

    def log_message(self, fmt, *args):
        sys.stdout.write("%s %s %s\n" % (time.strftime("%H:%M:%S"), self.address_string(), fmt % args))
        sys.stdout.flush()

    def _send(self, code, body, content_type="application/json; charset=utf-8", headers=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False))

    def _read_body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        return self.rfile.read(length) if length > 0 else b""

    def _read_json(self):
        raw = self._read_body()
        if not raw:
            return {}
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            raise ApiError(400, "请求体不是有效的 JSON")

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def _dispatch(self, method):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        try:
            if path.startswith("/comfy/"):
                return self._proxy(method, path, parsed.query)
            if method == "GET":
                if path in ("/", "/index.html"):
                    return self._static("index.html")
                if path in ("/app.js", "/style.css"):
                    return self._static(path[1:])
                if path == "/favicon.ico":
                    return self._send(204, b"", "image/x-icon")
                if path == "/donate-qr":
                    return self._donate_qr()
                if path == "/api/workflows":
                    return self._json(200, api_workflows())
                if path == "/api/models":
                    return self._json(200, api_models())
                if path == "/api/gallery":
                    return self._json(200, api_gallery())
                if path == "/api/status":
                    return self._json(200, api_status())
                if path == "/api/progress":
                    pid = (query.get("prompt_id") or [""])[0]
                    return self._json(200, {"ok": True, "progress": get_progress(pid)})
                if path == "/api/state":
                    return self._json(200, api_state())
                if path == "/api/prompts":
                    return self._json(200, api_prompts())
                if path == "/api/image_params":
                    rel = (query.get("path") or [""])[0]
                    return self._json(200, api_image_params(rel))
                if path == "/api/image":
                    return self._image(query)
                if path == "/api/active_job":
                    return self._json(200, api_active_job())
            elif method == "POST":
                if path == "/api/favorites":
                    return self._json(200, api_save_favorites(self._read_json()))
                if path == "/api/prefs":
                    return self._json(200, api_save_prefs(self._read_json()))
                if path == "/api/preset_loras":
                    return self._json(200, api_save_preset_loras(self._read_json()))
                if path == "/api/preset_update":
                    return self._json(200, api_update_preset(self._read_json()))
                if path == "/api/preset_create":
                    return self._json(200, api_create_preset(self._read_json()))
                if path == "/api/lora_names":
                    return self._json(200, api_save_lora_name(self._read_json()))
                if path == "/api/lora_notes":
                    return self._json(200, api_save_lora_note(self._read_json()))
                if path == "/api/lora_categories":
                    return self._json(200, api_save_lora_category(self._read_json()))
                if path == "/api/lora_triggers":
                    return self._json(200, api_save_lora_trigger(self._read_json()))
                if path == "/api/lora_delete":
                    return self._json(200, api_lora_delete(self._read_json()))
                if path == "/api/lora_restore":
                    return self._json(200, api_lora_restore(self._read_json()))
                if path == "/api/workflow_delete":
                    return self._json(200, api_workflow_delete(self._read_json()))
                if path == "/api/workflow_restore":
                    return self._json(200, api_workflow_restore(self._read_json()))
                if path == "/api/image_delete":
                    return self._json(200, api_image_delete(self._read_json()))
                if path == "/api/image_restore":
                    return self._json(200, api_image_restore(self._read_json()))
                if path == "/api/prompt_save":
                    return self._json(200, api_save_prompt(self._read_json()))
                if path == "/api/prompt_delete":
                    return self._json(200, api_delete_prompt(self._read_json()))
                if path == "/api/snapshot_bind":
                    return self._json(200, api_snapshot_bind(self._read_json()))
                if path == "/api/generate":
                    return self._json(200, api_generate(self._read_json()))
                if path == "/api/upscale":
                    return self._json(200, api_upscale(self._read_json()))
                if path == "/api/job_clear":
                    return self._json(200, api_job_clear(self._read_json()))
                if path == "/api/images_zip":
                    return self._zip(self._read_json())
                if path == "/api/comfy/start":
                    self._read_body()
                    return self._json(200, api_comfy_start())
                if path == "/api/comfy/restart":
                    self._read_body()
                    return self._json(200, api_comfy_restart())
            self._json(404, {"ok": False, "error": "未找到接口：%s" % path})
        except ApiError as e:
            self._json(e.status, {"ok": False, "error": e.message})
        except ComfyUnavailable as e:
            self._json(502, {"ok": False, "error": str(e)})
        except Exception as e:
            traceback.print_exc()
            self._json(500, {"ok": False, "error": "服务器内部错误：%s" % e})

    def _donate_qr(self):
        """返回捐赠收款码：优先 panel/static/donate-qr.png，其次 jpg/jpeg/webp，最后占位 SVG。"""
        candidates = (
            ("donate-qr.png", "image/png"),
            ("donate-qr.jpg", "image/jpeg"),
            ("donate-qr.jpeg", "image/jpeg"),
            ("donate-qr.webp", "image/webp"),
            ("donate-qr.svg", "image/svg+xml"),
        )
        for name, ctype in candidates:
            p = STATIC_DIR / name
            if p.is_file():
                try:
                    data = p.read_bytes()
                except OSError as e:
                    raise ApiError(500, "读取捐赠图片失败：%s" % e)
                return self._send(200, data, ctype)
        self._json(404, {"ok": False, "error": "未找到捐赠图片"})

    def _static(self, name):
        p = (STATIC_DIR / name).resolve()
        try:
            p.relative_to(STATIC_DIR.resolve())
        except ValueError:
            return self._json(404, {"ok": False, "error": "not found"})
        if not p.is_file():
            return self._json(404, {"ok": False, "error": "not found"})
        ctype = STATIC_TYPES.get(p.suffix.lower(), "application/octet-stream")
        self._send(200, p.read_bytes(), ctype)

    def _image(self, query):
        rel = (query.get("path") or [""])[0]
        p = _resolve_output_file(rel)
        ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        headers = {}
        if (query.get("download") or [""])[0] in ("1", "true"):
            quoted = urllib.parse.quote(p.name)
            headers["Content-Disposition"] = "attachment; filename*=UTF-8''" + quoted
        try:
            data = p.read_bytes()
        except OSError as e:
            raise ApiError(500, "读取图片失败：%s" % e)
        self._send(200, data, ctype, headers=headers)

    def _zip(self, body):
        filename, data = api_images_zip(body)
        quoted = urllib.parse.quote(filename)
        self._send(200, data, "application/zip", headers={
            "Content-Disposition": 'attachment; filename="%s"; filename*=UTF-8\'\'%s' % (filename, quoted),
        })

    def _proxy(self, method, path, query):
        rest = path[len("/comfy/"):]
        first = rest.split("/", 1)[0]
        if first not in PROXY_ALLOW or ".." in rest:
            return self._json(403, {"ok": False, "error": "不允许代理该路径"})
        target = COMFY_URL + "/" + rest + ("?" + query if query else "")
        data = None
        headers = {}
        if method == "POST":
            data = self._read_body()
            ctype = self.headers.get("Content-Type")
            if ctype:
                headers["Content-Type"] = ctype
        req = urllib.request.Request(target, data=data, headers=headers, method=method)
        try:
            with OPENER.open(req, timeout=30) as r:
                body = r.read()
                self._send(r.status, body, r.headers.get("Content-Type", "application/json; charset=utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read()
            self._send(e.code, body, e.headers.get("Content-Type", "application/json; charset=utf-8"))
        except (urllib.error.URLError, OSError):
            self._json(502, {"ok": False, "error": "ComfyUI 未运行或无法连接"})


def main():
    parser = argparse.ArgumentParser(description="Easy Image 本地生图控制台")
    parser.add_argument("--port", type=int, default=8765, help="监听端口（默认 8765）")
    parser.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    args = parser.parse_args()

    init_db()
    ensure_progress_client()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = "http://127.0.0.1:%d/" % args.port
    print("面板启动成功：%s%s" % (url, "（已自动打开浏览器）" if args.open else ""), flush=True)
    print("ComfyUI: %s（%s）" % (COMFY_URL, "在线" if api_status().get("running") else "未运行，可在页面右上角点击「启动」"), flush=True)
    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止", flush=True)


if __name__ == "__main__":
    main()
