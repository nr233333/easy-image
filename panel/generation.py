# -*- coding: utf-8 -*-
"""生成与 2K/4K 放大任务提交。"""
from __future__ import annotations

import re
import shutil
import time
import uuid

import comfy
import config
import files
import jobs
import snapshots
import workflows
from errors import ApiError


def api_generate(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    file_name = body.get("file")
    workflow_name = ""
    if isinstance(file_name, str) and file_name.strip():
        path = files._workflow_path(file_name.strip())
        graph = files._read_workflow_json(path)
        workflow_name = path.name
    else:
        # 没有工作流预设时使用内置模板临时出图（不写入 workflows/）
        group = body.get("group")
        if not isinstance(group, str) or not group.strip():
            raise ApiError(400, "请指定工作流文件名或底模分组")
        graph = workflows._builtin_template(group.strip())
        if graph is None:
            raise ApiError(400, "该底模没有内置模板：%s" % group)
    fields = workflows.parse_workflow(graph)
    if not fields:
        raise ApiError(400, "无法解析该工作流")
    model_group = body.get("model_group")
    if isinstance(model_group, str) and model_group.strip():
        workflows._apply_base_group(graph, model_group.strip())
        fields = workflows.parse_workflow(graph)
        if not fields:
            raise ApiError(400, "无法解析该工作流")
    workflows.apply_edits(graph, fields, body.get("edits") or {})
    comfy.ensure_progress_client()
    status, data = comfy.submit_prompt(graph, comfy.PROGRESS_CLIENT_ID)
    if status == 200 and data.get("prompt_id"):
        snap = snapshots._snapshot_from_graph(graph, workflow_name)
        if snap:
            snapshots._save_pending_params(data["prompt_id"], snap)
        total = int(snap.get("steps") or 0) if isinstance(snap, dict) else 0
        job_id = jobs._save_job(body.get("job"), data["prompt_id"], "generate", total)
        return {"ok": True, "prompt_id": data["prompt_id"], "job_id": job_id, "number": data.get("number")}
    raise ApiError(status if 400 <= status < 600 else 400, comfy.comfy_error_message(data))

def api_upscale(body):
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    src = files._resolve_output_file(body.get("filename"))
    dims = files._png_dims(src)
    if not dims:
        raise ApiError(400, "无法读取图片尺寸（目前只支持 PNG 输出）")
    w, h = dims
    long_edge = workflows._clamp_num(body.get("long_edge"), 2560, 256, 8192, True)
    scale = long_edge / float(max(w, h))
    tw = max(8, int(round(w * scale / 8.0)) * 8)
    th = max(8, int(round(h * scale / 8.0)) * 8)

    models = workflows.scan_upscale_models()
    if not models:
        raise ApiError(400, "ComfyUI/models/upscale_models 下没有放大模型")
    model = body.get("model")
    if not isinstance(model, str) or model not in models:
        model = next((m for m in models if "ultrasharpv2_lite" in m.lower()), models[0])

    try:
        config.INPUT_DIR.mkdir(parents=True, exist_ok=True)
        input_name = "panel_src_%s_%s%s" % (int(time.time()), uuid.uuid4().hex[:6], src.suffix.lower())
        shutil.copyfile(src, config.INPUT_DIR / input_name)
    except OSError as e:
        raise ApiError(500, "准备放大输入图片失败：%s" % e)

    label = "4k" if long_edge >= 3840 else ("2k" if long_edge >= 2560 else "%dpx" % long_edge)
    prefix = "%s_%s_upscaled" % (src.stem.rstrip("_"), label)
    graph = {
        "1": {"class_type": "LoadImage", "inputs": {"image": input_name}},
        "2": {"class_type": "UpscaleModelLoader", "inputs": {"model_name": model}},
    }
    factor_match = re.search(r"(?i)(\d+(?:\.\d+)?)\s*x", model) or re.search(r"(?i)x\s*(\d+(?:\.\d+)?)", model)
    factor = float(factor_match.group(1)) if factor_match else 2.0
    if factor <= 1.0:
        factor = 2.0
    target_long = max(tw, th)
    cur_w, cur_h = w, h
    prev_id = "1"
    next_id = 3
    passes = 0
    while passes < 2 and (passes == 0 or max(cur_w, cur_h) < target_long):
        nid = str(next_id)
        graph[nid] = {"class_type": "ImageUpscaleWithModel", "inputs": {"upscale_model": ["2", 0], "image": [prev_id, 0]}}
        prev_id = nid
        next_id += 1
        cur_w = max(8, int(round(cur_w * factor)))
        cur_h = max(8, int(round(cur_h * factor)))
        passes += 1
    scale_id = str(next_id)
    next_id += 1
    graph[scale_id] = {"class_type": "ImageScale", "inputs": {"image": [prev_id, 0], "upscale_method": "lanczos", "width": tw, "height": th, "crop": "disabled"}}
    sharp_id = str(next_id)
    next_id += 1
    graph[sharp_id] = {"class_type": "ImageSharpen", "inputs": {"image": [scale_id, 0], "sharpen_radius": 1, "sigma": 0.5, "alpha": 0.25}}
    graph[str(next_id)] = {"class_type": "SaveImage", "inputs": {"images": [sharp_id, 0], "filename_prefix": prefix}}
    comfy.ensure_progress_client()
    status, data = comfy.submit_prompt(graph, comfy.PROGRESS_CLIENT_ID)
    if status == 200 and data.get("prompt_id"):
        snapshots._save_pending_params(data["prompt_id"], {
            "kind": "upscale",
            "source": src.relative_to(config.OUTPUT_DIR.resolve()).as_posix(),
            "model": model,
            "width": tw,
            "height": th,
            "long_edge": long_edge,
            "prefix": prefix,
            "passes": passes,
            "sharpen": {"radius": 1, "sigma": 0.5, "alpha": 0.25},
        })
        job_id = jobs._save_job(body.get("job"), data["prompt_id"], "upscale", 0)
        return {"ok": True, "prompt_id": data["prompt_id"], "job_id": job_id, "width": tw, "height": th, "model": model, "prefix": prefix, "passes": passes, "sharpen": 0.25}
    raise ApiError(status if 400 <= status < 600 else 400, comfy.comfy_error_message(data))

