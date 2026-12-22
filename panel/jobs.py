# -*- coding: utf-8 -*-
"""最近生成/放大任务记录与页面刷新后的恢复查询。"""
from __future__ import annotations

import json
import re
import time
import urllib.parse

import comfy
import config
import db
from errors import ApiError


def _clean_job_id(value, fallback):
    if isinstance(value, str):
        v = value.strip()
        if v and len(v) <= 96 and re.match(r"^[A-Za-z0-9_.:-]+$", v):
            return v
    return fallback

def _job_meta_payload(job_body):
    meta = {}
    if not isinstance(job_body, dict):
        return meta
    split = job_body.get("split")
    if isinstance(split, dict):
        try:
            idx = int(split.get("index"))
            cnt = int(split.get("count"))
        except Exception:
            idx = cnt = 0
        if idx >= 1 and cnt >= 1:
            meta["split"] = {"index": idx, "count": cnt}
    plan = job_body.get("plan")
    if isinstance(plan, dict):
        try:
            raw = json.dumps(plan, ensure_ascii=False).encode("utf-8")
        except Exception:
            raw = b""
        if raw and len(raw) <= 2 * 1024 * 1024:
            meta["plan"] = plan
    return meta

def _save_job(job_body, prompt_id, kind, total):
    """记录最近提交的生成/放大任务；每图一进程的批次共用同一个 job id。"""
    job_id = _clean_job_id(job_body.get("id") if isinstance(job_body, dict) else None, prompt_id)
    new_meta = _job_meta_payload(job_body)
    now = time.time()
    conn = db._open_db()
    try:
        row = conn.execute("SELECT meta, created_at FROM jobs WHERE id = ?", (job_id,)).fetchone()
        meta = {}
        created = now
        if row:
            created = row[1]
            try:
                old = json.loads(row[0] or "{}")
                if isinstance(old, dict):
                    meta = old
            except Exception:
                meta = {}
        meta.update(new_meta)
        with conn:
            conn.execute(
                "INSERT INTO jobs(id, prompt_id, kind, total, meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET prompt_id=excluded.prompt_id, kind=excluded.kind, "
                "total=excluded.total, meta=excluded.meta, updated_at=excluded.updated_at",
                (job_id, prompt_id, kind, int(total or 0), json.dumps(meta, ensure_ascii=False), created, now),
            )
            conn.execute("DELETE FROM jobs WHERE updated_at < ?", (now - config.JOB_TTL,))
    finally:
        conn.close()
    return job_id

def _delete_job(job_id):
    if not isinstance(job_id, str) or not job_id:
        return
    conn = db._open_db()
    try:
        with conn:
            conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
    finally:
        conn.close()

def _queue_contains(q, key, prompt_id):
    for item in q.get(key) or []:
        if isinstance(item, (list, tuple)) and len(item) > 1 and item[1] == prompt_id:
            return True
        if isinstance(item, dict) and item.get("prompt_id") == prompt_id:
            return True
    return False

def api_active_job():
    """页面重开时查询是否还有正在跑或刚完成的任务，用于恢复进度/中断与续跑批次。"""
    conn = db._open_db()
    try:
        row = conn.execute(
            "SELECT id, prompt_id, kind, total, meta, created_at, updated_at FROM jobs ORDER BY updated_at DESC LIMIT 1"
        ).fetchone()
    finally:
        conn.close()
    if not row:
        return {"ok": True, "job": None, "state": "none"}
    job_id, prompt_id, kind, total, meta_raw, created_at, updated_at = row
    try:
        meta = json.loads(meta_raw or "{}")
    except Exception:
        meta = {}
    if not isinstance(meta, dict):
        meta = {}
    job = {
        "id": job_id,
        "prompt_id": prompt_id,
        "kind": kind,
        "total": int(total or 0),
        "meta": meta,
        "created_at": created_at,
        "updated_at": updated_at,
    }
    rec = None
    history_ok = False
    try:
        hist = comfy.comfy_json("GET", "/history/" + urllib.parse.quote(prompt_id, safe=""), timeout=1.5)
        if isinstance(hist, dict):
            history_ok = True
            rec = hist.get(prompt_id)
    except Exception:
        rec = None
    if isinstance(rec, dict):
        return {"ok": True, "job": job, "state": "done", "record": rec}
    running = queued = False
    queue_ok = False
    try:
        q = comfy.comfy_json("GET", "/queue", timeout=1.5)
        if isinstance(q, dict):
            queue_ok = True
            running = _queue_contains(q, "queue_running", prompt_id)
            queued = _queue_contains(q, "queue_pending", prompt_id)
    except Exception:
        pass
    if running or queued:
        return {"ok": True, "job": job, "state": "running", "queue": "running" if running else "pending"}
    if not (history_ok and queue_ok):
        # ComfyUI 暂时连不上时不下结论、不删记录，等刷新后重试恢复
        return {"ok": True, "job": job, "state": "unknown"}
    split = meta.get("split") if isinstance(meta.get("split"), dict) else None
    plan = meta.get("plan") if isinstance(meta.get("plan"), dict) else None
    if split and plan:
        try:
            idx = int(split.get("index"))
            cnt = int(split.get("count"))
        except Exception:
            idx = cnt = 0
        if 1 <= idx < cnt:
            return {"ok": True, "job": job, "state": "step_done"}
        if idx >= cnt >= 1:
            _delete_job(job_id)
            return {"ok": True, "job": job, "state": "finished"}
    _delete_job(job_id)
    return {"ok": True, "job": job, "state": "lost"}

def api_job_clear(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    job_id = body.get("id")
    if not isinstance(job_id, str) or not job_id.strip():
        raise ApiError(400, "任务 id 无效")
    _delete_job(job_id.strip())
    return {"ok": True}

