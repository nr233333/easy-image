# -*- coding: utf-8 -*-
"""文件与路径工具：模型/工作流/输出图片的安全路径解析与读写。"""
from __future__ import annotations

import json
import os
import struct
from pathlib import Path

import config
from errors import ApiError


def _safe_relative_parts(name):
    """把相对路径拆成安全片段；拒绝绝对路径、盘符、空段与 . / .. 段。"""
    if not isinstance(name, str):
        return None
    rel = name.replace("\\", "/")
    if not rel or rel.startswith("/") or ":" in rel or "\x00" in rel:
        return None
    parts = rel.split("/")
    if any(not p or p in (".", "..") for p in parts):
        return None
    return parts

def _model_exists(subdirs, name):
    parts = _safe_relative_parts(name)
    if not parts:
        return False
    rel_path = Path(*parts)
    for sd in subdirs:
        base = config.MODELS_DIR / sd
        try:
            base_res = base.resolve()
            target = (base / rel_path).resolve()
            target.relative_to(base_res)
        except (OSError, ValueError):
            continue
        if target.is_file():
            return True
    return False

def _workflow_path(file_name):
    if (not isinstance(file_name, str) or not file_name.endswith("_api.json")
            or any(ch in file_name for ch in ("/", "\\", ":", "\x00")) or ".." in file_name):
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
    tmp = path.with_name(path.name + ".%s.tmp" % os.urandom(4).hex())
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
    clean = _normalize_output_name(rel)
    if not clean:
        raise ApiError(400, "图片路径无效")
    out_root = config.OUTPUT_DIR.resolve()
    p = (config.OUTPUT_DIR / Path(*clean.split("/"))).resolve()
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

def _delete_file_flag(body):
    """delete_file 必须严格是布尔值（缺省 false），避免字符串 "false" 被当成 True。"""
    value = body.get("delete_file", False) if isinstance(body, dict) else False
    if not isinstance(value, bool):
        raise ApiError(400, "delete_file 必须是布尔值")
    return value

def _normalize_output_name(rel):
    if not isinstance(rel, str) or not rel.strip():
        return None
    rel_norm = rel.strip().replace("\\", "/")
    parts = _safe_relative_parts(rel_norm)
    if not parts:
        return None
    if Path(rel_norm).suffix.lower() not in config.IMAGE_EXTS:
        return None
    return "/".join(parts)

