# -*- coding: utf-8 -*-
"""HTTP 服务：静态资源、/api/* 路由与 /comfy/* 代理。"""
from __future__ import annotations

import json
import mimetypes
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler

import comfy
import config
import db
import files
import gallery
import generation
import jobs
import manage
import snapshots
import workflows
from errors import ApiError, ComfyUnavailable

# 供自动重启（server.py --reload 后端监听）判断当前是否有请求进行中
ACTIVE_REQUESTS = 0
LAST_ACTIVE_AT = 0.0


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
        if length > config.MAX_REQUEST_BYTES:
            raise ApiError(413, "请求体过大（最多 %d MB）" % (config.MAX_REQUEST_BYTES // (1024 * 1024)))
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
        global ACTIVE_REQUESTS, LAST_ACTIVE_AT
        ACTIVE_REQUESTS += 1
        try:
            self._dispatch_inner(method)
        finally:
            ACTIVE_REQUESTS -= 1
            LAST_ACTIVE_AT = time.time()

    def _dispatch_inner(self, method):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        try:
            if path.startswith("/comfy/"):
                return self._proxy(method, path, parsed.query)
            if method == "GET":
                if path in ("/", "/index.html"):
                    return self._static("index.html")
                if path == "/style.css":
                    return self._static(path[1:])
                if path.startswith("/js/") and path.endswith(".js"):
                    return self._static(path[1:])
                if path == "/favicon.ico":
                    return self._send(204, b"", "image/x-icon")
                if path == "/donate-qr":
                    return self._donate_qr()
                if path == "/api/workflows":
                    return self._json(200, workflows.api_workflows())
                if path == "/api/models":
                    return self._json(200, workflows.api_models())
                if path == "/api/gallery":
                    return self._json(200, gallery.api_gallery())
                if path == "/api/status":
                    return self._json(200, comfy.api_status())
                if path == "/api/progress":
                    pid = (query.get("prompt_id") or [""])[0]
                    return self._json(200, {"ok": True, "progress": comfy.get_progress(pid)})
                if path == "/api/state":
                    return self._json(200, db.api_state())
                if path == "/api/prompts":
                    return self._json(200, db.api_prompts())
                if path == "/api/image_params":
                    rel = (query.get("path") or [""])[0]
                    return self._json(200, snapshots.api_image_params(rel))
                if path == "/api/image":
                    return self._image(query)
                if path == "/api/active_job":
                    return self._json(200, jobs.api_active_job())
            elif method == "POST":
                if path == "/api/favorites":
                    return self._json(200, db.api_save_favorites(self._read_json()))
                if path == "/api/prefs":
                    return self._json(200, db.api_save_prefs(self._read_json()))
                if path == "/api/preset_loras":
                    return self._json(200, workflows.api_save_preset_loras(self._read_json()))
                if path == "/api/preset_update":
                    return self._json(200, workflows.api_update_preset(self._read_json()))
                if path == "/api/preset_create":
                    return self._json(200, workflows.api_create_preset(self._read_json()))
                if path == "/api/lora_names":
                    return self._json(200, db.api_save_lora_name(self._read_json()))
                if path == "/api/lora_notes":
                    return self._json(200, db.api_save_lora_note(self._read_json()))
                if path == "/api/lora_categories":
                    return self._json(200, db.api_save_lora_category(self._read_json()))
                if path == "/api/lora_triggers":
                    return self._json(200, db.api_save_lora_trigger(self._read_json()))
                if path == "/api/lora_weights":
                    return self._json(200, db.api_save_lora_weight(self._read_json()))
                if path == "/api/lora_delete":
                    return self._json(200, manage.api_lora_delete(self._read_json()))
                if path == "/api/lora_restore":
                    return self._json(200, manage.api_lora_restore(self._read_json()))
                if path == "/api/workflow_delete":
                    return self._json(200, manage.api_workflow_delete(self._read_json()))
                if path == "/api/workflow_restore":
                    return self._json(200, manage.api_workflow_restore(self._read_json()))
                if path == "/api/image_delete":
                    return self._json(200, gallery.api_image_delete(self._read_json()))
                if path == "/api/image_restore":
                    return self._json(200, gallery.api_image_restore(self._read_json()))
                if path == "/api/prompt_save":
                    return self._json(200, db.api_save_prompt(self._read_json()))
                if path == "/api/prompt_delete":
                    return self._json(200, db.api_delete_prompt(self._read_json()))
                if path == "/api/snapshot_bind":
                    return self._json(200, snapshots.api_snapshot_bind(self._read_json()))
                if path == "/api/generate":
                    return self._json(200, generation.api_generate(self._read_json()))
                if path == "/api/upscale":
                    return self._json(200, generation.api_upscale(self._read_json()))
                if path == "/api/job_clear":
                    return self._json(200, jobs.api_job_clear(self._read_json()))
                if path == "/api/images_zip":
                    return self._zip(self._read_json())
                if path == "/api/comfy/start":
                    self._read_body()
                    return self._json(200, comfy.api_comfy_start())
                if path == "/api/comfy/restart":
                    self._read_body()
                    return self._json(200, comfy.api_comfy_restart())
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
            p = config.STATIC_DIR / name
            if p.is_file():
                try:
                    data = p.read_bytes()
                except OSError as e:
                    raise ApiError(500, "读取捐赠图片失败：%s" % e)
                return self._send(200, data, ctype)
        self._json(404, {"ok": False, "error": "未找到捐赠图片"})

    def _static(self, name):
        p = (config.STATIC_DIR / name).resolve()
        try:
            p.relative_to(config.STATIC_DIR.resolve())
        except ValueError:
            return self._json(404, {"ok": False, "error": "not found"})
        if not p.is_file():
            return self._json(404, {"ok": False, "error": "not found"})
        ctype = config.STATIC_TYPES.get(p.suffix.lower(), "application/octet-stream")
        self._send(200, p.read_bytes(), ctype)

    def _image(self, query):
        rel = (query.get("path") or [""])[0]
        p = files._resolve_output_file(rel)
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
        filename, data = gallery.api_images_zip(body)
        quoted = urllib.parse.quote(filename)
        self._send(200, data, "application/zip", headers={
            "Content-Disposition": 'attachment; filename="%s"; filename*=UTF-8\'\'%s' % (filename, quoted),
        })

    def _proxy(self, method, path, query):
        rest = path[len("/comfy/"):]
        first = rest.split("/", 1)[0]
        if first not in config.PROXY_ALLOW or ".." in rest:
            return self._json(403, {"ok": False, "error": "不允许代理该路径"})
        target = config.COMFY_URL + "/" + rest + ("?" + query if query else "")
        data = None
        headers = {}
        if method == "POST":
            data = self._read_body()
            ctype = self.headers.get("Content-Type")
            if ctype:
                headers["Content-Type"] = ctype
        req = urllib.request.Request(target, data=data, headers=headers, method=method)
        try:
            with config.OPENER.open(req, timeout=30) as r:
                body = r.read()
                self._send(r.status, body, r.headers.get("Content-Type", "application/json; charset=utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read()
            self._send(e.code, body, e.headers.get("Content-Type", "application/json; charset=utf-8"))
        except (urllib.error.URLError, OSError):
            self._json(502, {"ok": False, "error": "ComfyUI 未运行或无法连接"})

