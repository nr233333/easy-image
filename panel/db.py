# -*- coding: utf-8 -*-
"""SQLite 存储：表初始化、收藏/偏好、提示词库、LoRA 元数据与隐藏名单。"""
from __future__ import annotations

import json
import re
import sqlite3
import time

import config
import defaults
import files
from errors import ApiError


def _open_db():
    conn = sqlite3.connect(str(config.DB_PATH), timeout=5)
    return conn

def init_db():
    config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = _open_db()
    try:
        with conn:
            conn.execute("CREATE TABLE IF NOT EXISTS favorites (name TEXT PRIMARY KEY, created_at REAL NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS lora_names (name TEXT PRIMARY KEY, display_name TEXT NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS lora_notes (name TEXT PRIMARY KEY, note TEXT NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS lora_categories (name TEXT PRIMARY KEY, category TEXT NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS lora_triggers (name TEXT PRIMARY KEY, trigger TEXT NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS lora_weights (name TEXT PRIMARY KEY, weight REAL NOT NULL)")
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
            if conn.execute("SELECT COUNT(*) FROM lora_names").fetchone()[0] == 0 and defaults.DEFAULT_LORA_NAMES:
                conn.executemany(
                    "INSERT OR IGNORE INTO lora_names(name, display_name) VALUES (?, ?)",
                    list(defaults.DEFAULT_LORA_NAMES.items()),
                )
            if conn.execute("SELECT COUNT(*) FROM lora_notes").fetchone()[0] == 0 and defaults.DEFAULT_LORA_NOTES:
                conn.executemany(
                    "INSERT OR IGNORE INTO lora_notes(name, note) VALUES (?, ?)",
                    list(defaults.DEFAULT_LORA_NOTES.items()),
                )
            for name, old in defaults.LEGACY_LORA_NOTES.items():
                new = defaults.DEFAULT_LORA_NOTES.get(name)
                if new and old != new:
                    conn.execute(
                        "UPDATE lora_notes SET note = ? WHERE name = ? AND note = ?",
                        (new, name, old),
                    )
            if conn.execute("SELECT COUNT(*) FROM lora_categories").fetchone()[0] == 0 and defaults.DEFAULT_LORA_CATEGORIES:
                conn.executemany(
                    "INSERT OR IGNORE INTO lora_categories(name, category) VALUES (?, ?)",
                    list(defaults.DEFAULT_LORA_CATEGORIES.items()),
                )
            if conn.execute("SELECT COUNT(*) FROM lora_triggers").fetchone()[0] == 0 and defaults.DEFAULT_LORA_TRIGGERS:
                conn.executemany(
                    "INSERT OR IGNORE INTO lora_triggers(name, trigger) VALUES (?, ?)",
                    list(defaults.DEFAULT_LORA_TRIGGERS.items()),
                )
            if conn.execute("SELECT COUNT(*) FROM lora_weights").fetchone()[0] == 0 and defaults.DEFAULT_LORA_WEIGHTS:
                conn.executemany(
                    "INSERT OR IGNORE INTO lora_weights(name, weight) VALUES (?, ?)",
                    list(defaults.DEFAULT_LORA_WEIGHTS.items()),
                )
    finally:
        conn.close()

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

def _hidden_image_set():
    conn = _open_db()
    try:
        return {r[0] for r in conn.execute("SELECT name FROM hidden_images")}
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
        lora_weights = {k: v for k, v in conn.execute("SELECT name, weight FROM lora_weights")}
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
        "lora_weights": lora_weights,
    }

def _save_lora_meta(body, field, table, label, max_len=None, transform=None, validate=None):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    raw_name = body.get("name")
    key = _normalize_lora_key(raw_name)
    if not files._model_exists(("loras",), key):
        raise ApiError(400, "找不到 LoRA 文件：%s" % raw_name)
    value = body.get(field, "")
    if not isinstance(value, str):
        raise ApiError(400, "%s必须是文本" % label)
    value = transform(value) if transform else value.strip()
    if max_len is not None and len(value) > max_len:
        raise ApiError(400, "%s过长（最多 %d 字）" % (label, max_len))
    if validate:
        validate(value)
    conn = _open_db()
    try:
        with conn:
            if value:
                conn.execute(
                    "INSERT INTO %s(name, %s) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET %s = excluded.%s"
                    % (table, field, field, field),
                    (key, value),
                )
            else:
                conn.execute("DELETE FROM %s WHERE name = ?" % table, (key,))
    finally:
        conn.close()
    return {"ok": True, "name": key, field: value}

def _validate_lora_category(value):
    if value and value not in defaults.LORA_CATEGORIES:
        raise ApiError(400, "无效的分类：%s" % value)

def api_save_lora_name(body):
    return _save_lora_meta(body, "display_name", "lora_names", "自定义名称", 60)

def api_save_lora_note(body):
    return _save_lora_meta(body, "note", "lora_notes", "说明", 500)

def api_save_lora_category(body):
    return _save_lora_meta(body, "category", "lora_categories", "分类", None, validate=_validate_lora_category)

def api_save_lora_trigger(body):
    return _save_lora_meta(
        body, "trigger", "lora_triggers", "触发词", 120,
        transform=lambda value: re.sub(r"\s+", " ", value).strip(),
    )

def api_save_lora_weight(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    raw_name = body.get("name")
    key = _normalize_lora_key(raw_name)
    if not files._model_exists(("loras",), key):
        raise ApiError(400, "找不到 LoRA 文件：%s" % raw_name)
    value = body.get("weight")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ApiError(400, "默认权重必须是数字")
    value = round(float(value), 2)
    if value != value or not (-2.0 <= value <= 2.0):
        raise ApiError(400, "默认权重需在 -2 到 2 之间")
    conn = _open_db()
    try:
        with conn:
            conn.execute(
                "INSERT INTO lora_weights(name, weight) VALUES (?, ?) "
                "ON CONFLICT(name) DO UPDATE SET weight = excluded.weight",
                (key, value),
            )
    finally:
        conn.close()
    return {"ok": True, "name": key, "weight": value}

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

def _normalize_lora_key(name):
    if not isinstance(name, str) or not name.strip():
        raise ApiError(400, "LoRA 名称无效")
    return name.strip().replace("\\", "/")

