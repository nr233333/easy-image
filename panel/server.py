# -*- coding: utf-8 -*-
"""Easy Image 本地生图控制台入口。

启动：
    python panel/server.py [--port 8765] [--open]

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
import threading
import time
import webbrowser
from http.server import ThreadingHTTPServer

import comfy
import config
import db
from handler import Handler


def main():
    parser = argparse.ArgumentParser(description="Easy Image 本地生图控制台")
    parser.add_argument("--port", type=int, default=8765, help="监听端口（默认 8765）")
    parser.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    args = parser.parse_args()

    db.init_db()
    comfy.ensure_progress_client()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = "http://127.0.0.1:%d/" % args.port
    print("面板启动成功：%s%s" % (url, "（已自动打开浏览器）" if args.open else ""), flush=True)
    print("ComfyUI: %s（%s）" % (config.COMFY_URL, "在线" if comfy.api_status().get("running") else "未运行，可在页面右上角点击「启动」"), flush=True)
    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止", flush=True)


if __name__ == "__main__":
    main()
