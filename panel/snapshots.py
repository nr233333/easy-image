# -*- coding: utf-8 -*-
"""生成参数快照、PNG 元数据解析与待认领参数绑定。"""
from __future__ import annotations

import json
import struct
import time
import urllib.parse
import zlib

import comfy
import config
import db
import files
import workflows
from errors import ApiError


def _snapshot_from_graph(graph, workflow_file=""):
    """从 API 工作流图提取生成参数快照；放大工作流返回放大参数，其他返回 None。"""
    fields = workflows.parse_workflow(graph)
    if fields:
        model = workflows._base_model_name(graph)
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
                width = workflows._num(ins.get("width"), None, True)
                height = workflows._num(ins.get("height"), None, True)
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
    conn = db._open_db()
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

def _bind_image_params(prompt_id, images):
    """把某次提交的参数快照写入它的输出图片记录，并清理待认领项。"""
    if not isinstance(prompt_id, str) or not prompt_id or not isinstance(images, list):
        return 0
    conn = db._open_db()
    try:
        row = conn.execute("SELECT params FROM pending_params WHERE prompt_id = ?", (prompt_id,)).fetchone()
        if not row:
            return 0
        params_json = row[0]
        now = time.time()
        bound = 0
        with conn:
            for name in images:
                clean = files._normalize_output_name(name)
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
    conn = db._open_db()
    try:
        pids = [r[0] for r in conn.execute("SELECT prompt_id FROM pending_params ORDER BY created_at")]
    finally:
        conn.close()
    for pid in pids:
        try:
            rec = comfy.comfy_json("GET", "/history/" + urllib.parse.quote(pid, safe=""), timeout=1.5).get(pid)
        except Exception:
            continue
        if not isinstance(rec, dict):
            continue
        _bind_image_params(pid, _history_output_images(rec))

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
        clean = files._normalize_output_name(name)
        if clean:
            names.append(clean)
    bound = _bind_image_params(prompt_id.strip(), names)
    return {"ok": True, "bound": bound}

def _resolve_snapshot(rel, depth=0):
    clean = files._normalize_output_name(rel)
    if not clean:
        return None
    try:
        p = files._resolve_output_file(clean)
    except ApiError:
        return None
    actual = p.relative_to(config.OUTPUT_DIR.resolve()).as_posix()
    params = None
    conn = db._open_db()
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
    clean = files._normalize_output_name(rel)
    if not clean:
        raise ApiError(400, "图片路径无效")
    files._resolve_output_file(clean)
    try:
        _bind_pending_from_comfy()
    except Exception:
        pass
    item = _resolve_snapshot(clean)
    if not item:
        raise ApiError(404, "图片不存在：%s" % rel)
    return {"ok": True, "item": item}

