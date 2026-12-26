# -*- coding: utf-8 -*-
"""LoRA 与工作流的隐藏、恢复和永久删除。"""
from __future__ import annotations

import json
import time
from pathlib import Path

import config
import db
import files
import workflows
from errors import ApiError


def _remove_lora_from_workflows(key):
    """从所有引用该 LoRA 的工作流预设中移除它并写回文件，返回被修改的文件名列表。"""
    changed = []
    norm_key = key.replace("\\", "/")
    with config.WORKFLOW_LOCK:
        if not config.WORKFLOW_DIR.is_dir():
            return changed
        for path in sorted(config.WORKFLOW_DIR.glob("*_api.json")):
            try:
                graph = json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                continue
            fields = workflows.parse_workflow(graph)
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
                workflows.apply_edits(graph, fields, {"loras": kept})
                files._write_workflow(path, graph)
                changed.append(path.name)
            except Exception:
                continue
    return changed

def api_lora_delete(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    key = db._normalize_lora_key(body.get("name"))
    delete_file = files._delete_file_flag(body)
    if not files._model_exists(("loras",), key):
        raise ApiError(404, "找不到 LoRA 文件：%s" % key)
    if not delete_file:
        conn = db._open_db()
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
    base = config.MODELS_DIR / "loras"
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
    conn = db._open_db()
    try:
        with conn:
            for table in ("lora_names", "lora_notes", "lora_categories", "lora_triggers", "lora_weights", "hidden_loras"):
                conn.execute("DELETE FROM %s WHERE name = ?" % table, (key,))
    finally:
        conn.close()
    return {"ok": True, "hidden": False, "removed_from_presets": removed_from}

def api_lora_restore(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    key = db._normalize_lora_key(body.get("name"))
    conn = db._open_db()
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
    path = files._workflow_path(body.get("file"))
    delete_file = files._delete_file_flag(body)
    if not delete_file:
        conn = db._open_db()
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

    with config.WORKFLOW_LOCK:
        deleted = _delete_workflow_local_files(path)
    conn = db._open_db()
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
    path = files._workflow_path(body.get("file"))
    conn = db._open_db()
    try:
        with conn:
            conn.execute("DELETE FROM hidden_workflows WHERE file = ?", (path.name,))
    finally:
        conn.close()
    return {"ok": True, "file": path.name}

