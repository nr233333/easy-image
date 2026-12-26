# -*- coding: utf-8 -*-
"""Easy Image 本地生图控制台入口。

启动：
    python panel/server.py [--port 8765] [--open] [--no-reload]

默认监听 panel/*.py 后端代码变更：检测到修改后在无请求、ComfyUI 无运行/排队任务时
自动重启（由父进程重新拉起子进程），不会中断正在跑图的任务；--no-reload 关闭该功能。

后端按职责拆分在同目录模块中：
- config.py      路径与全局常量
- defaults.py    预设标签与 LoRA 默认元数据
- errors.py      ApiError / ComfyUnavailable
- files.py       安全路径解析与文件读写
- comfy.py       ComfyUI 通信、进度 WebSocket 与进程启停
- db.py          SQLite 初始化与收藏/偏好/提示词/LoRA 元数据
- workflows.py   工作流解析、底模分组、内置模板与预设
- snapshots.py   生成参数快照与 PNG 元数据
- jobs.py        任务记录与刷新恢复查询
- generation.py  生成与放大提交
- gallery.py     作品画廊、隐藏/删除与批量打包
- manage.py      LoRA 与工作流的隐藏/恢复/删除
- handler.py     HTTP 路由、静态资源与代理
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import ThreadingHTTPServer
from pathlib import Path

import comfy
import config
import db
import handler
from handler import Handler

RELOAD_EXIT_CODE = 75
IDLE_SECONDS = 3.0


def _panel_py_snapshot():
    snap = {}
    for p in config.PANEL_DIR.glob("*.py"):
        if p.name.startswith("test_"):
            continue
        try:
            snap[p.name] = p.stat().st_mtime_ns
        except OSError:
            continue
    return snap


def _comfy_queue_idle():
    try:
        q = comfy.comfy_json("GET", "/queue", timeout=1.5)
    except Exception:
        return True
    if not isinstance(q, dict):
        return True
    return not (q.get("queue_running") or q.get("queue_pending"))


def _idle_for_reload():
    return (
        handler.ACTIVE_REQUESTS == 0
        and time.time() - handler.LAST_ACTIVE_AT >= IDLE_SECONDS
        and _comfy_queue_idle()
    )


def _start_reload_watcher(server, reload_state):
    def loop():
        last = _panel_py_snapshot()
        while True:
            time.sleep(1.0)
            cur = _panel_py_snapshot()
            if cur == last:
                continue
            # 等文件写入稳定后再触发重启
            while True:
                time.sleep(0.3)
                nxt = _panel_py_snapshot()
                if nxt == cur:
                    break
                cur = nxt
            last = cur
            print("[Easy Image] 检测到 panel 后端代码变更，等待空闲后自动重启…", flush=True)
            waiting = False
            while not _idle_for_reload():
                if not waiting:
                    print("[Easy Image] 当前有生成任务或请求进行中，任务结束后再重启…", flush=True)
                    waiting = True
                time.sleep(0.5)
            reload_state["pending"] = True
            server.shutdown()
            return

    threading.Thread(target=loop, daemon=True, name="panel-reload-watcher").start()


def _serve(args):
    db.init_db()
    comfy.ensure_progress_client()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    reload_state = {"pending": False}
    if not args.no_reload:
        _start_reload_watcher(server, reload_state)
    url = "http://127.0.0.1:%d/" % args.port
    print("面板启动成功：%s%s" % (url, "（已自动打开浏览器）" if args.open else ""), flush=True)
    print("ComfyUI: %s（%s）" % (config.COMFY_URL, "在线" if comfy.api_status().get("running") else "未运行，可在页面右上角点击「启动」"), flush=True)
    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止", flush=True)
        return 0
    finally:
        server.server_close()
    return RELOAD_EXIT_CODE if reload_state["pending"] else 0


def _supervise(args):
    child = None
    first = True
    try:
        while True:
            env = os.environ.copy()
            env["PANEL_RELOAD_CHILD"] = "1"
            cmd = [sys.executable, str(Path(__file__).resolve()), "--port", str(args.port)]
            if first and args.open:
                cmd.append("--open")
            first = False
            child = subprocess.Popen(cmd, env=env)
            rc = child.wait()
            child = None
            if rc == RELOAD_EXIT_CODE:
                print("[Easy Image] 后端代码已更新，正在重启面板…", flush=True)
                continue
            return rc
    except KeyboardInterrupt:
        if child is not None and child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=5)
            except Exception:
                child.kill()
        return 0


def main():
    parser = argparse.ArgumentParser(description="Easy Image 本地生图控制台")
    parser.add_argument("--port", type=int, default=8765, help="监听端口（默认 8765）")
    parser.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    parser.add_argument("--no-reload", action="store_true", help="关闭 panel 后端代码变更自动重启")
    args = parser.parse_args()

    if args.no_reload or os.environ.get("PANEL_RELOAD_CHILD") == "1":
        return _serve(args)
    return _supervise(args)


if __name__ == "__main__":
    sys.exit(main())
