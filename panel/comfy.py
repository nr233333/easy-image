# -*- coding: utf-8 -*-
"""ComfyUI 通信：进度 WebSocket 客户端、HTTP 提交与进程启停。"""
from __future__ import annotations

import base64
import json
import os
import socket
import struct
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import config
from errors import ApiError, ComfyUnavailable


def _progress_int(value, default=0):
    if isinstance(value, bool) or value is None:
        return default
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    if v != v or v in (float("inf"), float("-inf")):
        return default
    return int(round(v))


COMFY_START_LOCK = threading.RLock()

COMFY_PROC = None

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
        val = _progress_int(data.get("value"), 0)
        mx = _progress_int(data.get("max"), 0)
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
    parts = urllib.parse.urlsplit(config.COMFY_URL)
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

def comfy_request(method, path, payload=None, timeout=15.0):
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(config.COMFY_URL + path, data=data, headers=headers, method=method)
    return config.OPENER.open(req, timeout=timeout)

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
            if not config.VENV_PYTHON.is_file():
                raise ApiError(400, "找不到 ComfyUI 的 Python 环境：%s" % config.VENV_PYTHON)
            env = os.environ.copy()
            env["PYTHONUTF8"] = "1"
            env["HIP_VISIBLE_DEVICES"] = "1"
            config.TEMP_DIR.mkdir(parents=True, exist_ok=True)
            log_path = config.TEMP_DIR / "comfyui_start_panel.log"
            try:
                log_file = open(log_path, "ab")
            except OSError as e:
                raise ApiError(500, "无法写入启动日志：%s" % e)
            try:
                flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                COMFY_PROC = subprocess.Popen(
                    [str(config.VENV_PYTHON), "main.py"],
                    cwd=str(config.COMFY_DIR),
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
    port = urllib.parse.urlsplit(config.COMFY_URL).port or 80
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

