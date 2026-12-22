# -*- coding: utf-8 -*-
"""作品画廊扫描、隐藏/删除/恢复与批量 ZIP 下载。"""
from __future__ import annotations

import io
import json
import re
import time
import zipfile
from pathlib import Path

import config
import db
import files
import snapshots
from errors import ApiError


_UPSCALE_NAME_RE = re.compile(r"^(.*)_(2k|4k)_upscaled(?:_\d+_?)?$")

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
    conn = db._open_db()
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
            source = files._normalize_output_name(params.get("source"))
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
        snapshots._bind_pending_from_comfy()
    except Exception:
        pass
    hidden_set = db._hidden_image_set()
    items = []
    hidden = []
    if config.OUTPUT_DIR.is_dir():
        for p in config.OUTPUT_DIR.rglob("*"):
            try:
                if not p.is_file() or p.suffix.lower() not in config.IMAGE_EXTS:
                    continue
                st = p.stat()
            except OSError:
                continue
            rel = p.relative_to(config.OUTPUT_DIR).as_posix()
            dims = files._png_dims(p) if p.suffix.lower() == ".png" else None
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
        clean = files._normalize_output_name(n)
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
            resolved.append((n, files._resolve_output_file(n)))
        except ApiError as e:
            if e.status == 404:
                missing.append(n)
            else:
                raise
    conn = db._open_db()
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
    conn = db._open_db()
    try:
        with conn:
            conn.executemany("DELETE FROM hidden_images WHERE name = ?", [(n,) for n in names])
    finally:
        conn.close()
    return {"ok": True, "restored": names}

def api_images_zip(body):
    names = _image_names_from_body(body)
    items = []
    for n in names:
        try:
            items.append((n, files._resolve_output_file(n)))
        except ApiError as e:
            if e.status == 404:
                continue
            raise
    if not items:
        raise ApiError(404, "图片不存在")
    total = 0
    for _, p in items:
        try:
            total += p.stat().st_size
        except OSError:
            continue
        if total > config.MAX_ZIP_BYTES:
            raise ApiError(400, "打包图片过大（最多 %d MB），请分批下载" % (config.MAX_ZIP_BYTES // (1024 * 1024)))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as zf:
        for n, p in items:
            zf.write(p, n)
    filename = "EasyImage_%s.zip" % time.strftime("%Y%m%d_%H%M%S")
    return filename, buf.getvalue()

