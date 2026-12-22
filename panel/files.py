# -*- coding: utf-8 -*-
"""文件与路径工具：模型/工作流/输出图片的安全路径解析与读写。"""
from __future__ import annotations

import json
import os
import struct
from pathlib import Path

import config
from errors import ApiError


def _model_exists(subdirs, name):
    rel = name.replace("\\", "/")
    if not rel or rel.startswith("/") or ".." in rel.split("/"):
        return False
    for sd in subdirs:
        if (config.MODELS_DIR / sd / rel).is_file():
            return True
    return False

def _workflow_path(file_name):
    if (not isinstance(file_name, str) or not file_name.endswith("_api.json")
            or "/" in file_name or "\\" in file_name or ".." in file_name):
        raise ApiError(400, "无效的工作流文件名")
    p = config.WORKFLOW_DIR / file_name
    if not p.is_file():
        raise ApiError(404, "工作流不存在：%s" % file_name)
    return p

def _read_workflow_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:
        raise ApiError(500, "读取工作流失败：%s" % e)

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

def _resolve_output_file(rel):
    if not isinstance(rel, str) or not rel.strip():
        raise ApiError(400, "图片路径无效")
    rel_norm = rel.replace("\\", "/")
    parts = rel_norm.split("/")
    if rel_norm.startswith("/") or ".." in parts or ":" in parts[0]:
        raise ApiError(400, "图片路径无效")
    out_root = config.OUTPUT_DIR.resolve()
    p = (config.OUTPUT_DIR / Path(*parts)).resolve()
    try:
        p.relative_to(out_root)
    except ValueError:
        raise ApiError(400, "图片路径无效")
    if p.suffix.lower() not in config.IMAGE_EXTS or not p.is_file():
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

def _normalize_output_name(rel):
    if not isinstance(rel, str) or not rel.strip():
        return None
    rel_norm = rel.strip().replace("\\", "/")
    parts = rel_norm.split("/")
    if rel_norm.startswith("/") or ".." in parts or ":" in parts[0]:
        return None
    if Path(rel_norm).suffix.lower() not in config.IMAGE_EXTS:
        return None
    return "/".join(p for p in parts if p)

