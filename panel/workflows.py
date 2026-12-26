# -*- coding: utf-8 -*-
"""工作流解析、底模分组、内置模板与预设读写接口。"""
from __future__ import annotations

import json
import os
import re

import config
import db
import defaults
import files
from errors import ApiError


def _num(value, default, as_int=False):
    if isinstance(value, bool) or value is None:
        return default
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    if v != v or v in (float("inf"), float("-inf")):
        return default
    return int(round(v)) if as_int else v

def _clamp_num(value, default, lo, hi, as_int=False):
    v = _num(value, None, as_int)
    if v is None:
        return default
    v = max(lo, min(hi, v))
    return int(v) if as_int else float(v)

def _node_inputs(node):
    ins = node.get("inputs") if isinstance(node, dict) else None
    return ins if isinstance(ins, dict) else {}

def _link(inputs, key):
    v = inputs.get(key) if isinstance(inputs, dict) else None
    if isinstance(v, (list, tuple)) and len(v) == 2 and isinstance(v[0], (str, int)):
        return str(v[0])
    return None

def _resolve_text_node(graph, node_id):
    seen = set()
    while node_id and node_id not in seen and len(seen) < 16:
        seen.add(node_id)
        node = graph.get(node_id)
        if not isinstance(node, dict):
            return None
        if node.get("class_type") == "CLIPTextEncode":
            return node_id
        node_id = _link(node.get("inputs", {}) or {}, "conditioning")
    return None

def _find_first(graph, cls):
    for nid, node in graph.items():
        if isinstance(node, dict) and node.get("class_type") == cls:
            return str(nid)
    return None

def _models_available(graph):
    for node in graph.values():
        if not isinstance(node, dict):
            continue
        ct = node.get("class_type")
        ins = _node_inputs(node)
        checks = {
            "UNETLoader": ("unet_name", ("diffusion_models", "unet")),
            "UnetLoaderGGUF": ("unet_name", ("unet", "diffusion_models")),
            "CheckpointLoaderSimple": ("ckpt_name", ("checkpoints",)),
            "CLIPLoader": ("clip_name", ("text_encoders", "clip")),
            "VAELoader": ("vae_name", ("vae",)),
            "LoraLoader": ("lora_name", ("loras",)),
            "LoraLoaderModelOnly": ("lora_name", ("loras",)),
            "UpscaleModelLoader": ("model_name", ("upscale_models",)),
        }
        spec = checks.get(ct)
        if not spec:
            continue
        key, subdirs = spec
        name = ins.get(key)
        if isinstance(name, str) and not files._model_exists(subdirs, name):
            return False
    return True

def _base_model_name(graph):
    """从工作流图取底模文件名（UNETLoader / UnetLoaderGGUF / CheckpointLoaderSimple）。"""
    for node in graph.values():
        if not isinstance(node, dict):
            continue
        ct = node.get("class_type")
        ins = _node_inputs(node)
        if ct in ("UNETLoader", "UnetLoaderGGUF") and isinstance(ins.get("unet_name"), str) and ins.get("unet_name"):
            return ins["unet_name"]
        if ct == "CheckpointLoaderSimple" and isinstance(ins.get("ckpt_name"), str) and ins.get("ckpt_name"):
            return ins["ckpt_name"]
    return ""

def _detect_group(graph):
    for node in graph.values():
        if not isinstance(node, dict):
            continue
        ct = node.get("class_type")
        ins = _node_inputs(node)
        if ct == "UNETLoader":
            name = str(ins.get("unet_name", "")).lower()
            if "pornmaster" in name:
                return "Krea 2 PornMaster"
            if "redmix" in name:
                return "Krea 2 RedMix 3.0"
            if "krea2" in name:
                return "Krea 2"
        if ct == "CheckpointLoaderSimple":
            return "Illustrious"
    return "其他"

SERIES_KREA2 = "Krea 2 系列"

def _series_for_group(group):
    """底模分组所属的架构系列：Krea 2 / RedMix / PornMaster 同属 Krea 2 系列，其他分组各自独立。"""
    if group in ("Krea 2", "Krea 2 RedMix 3.0", "Krea 2 PornMaster") or str(group or "").startswith("Krea 2 "):
        return SERIES_KREA2
    return group or ""

def _detect_series(graph):
    return _series_for_group(_detect_group(graph))

def _base_model_for_group(group):
    tpl = _builtin_template(group)
    return _base_model_name(tpl) if tpl else ""

def _apply_base_group(graph, group):
    """把工作流的底模加载节点换成指定底模分组的模型；仅允许同系列之间替换。"""
    target_series = _series_for_group(group)
    if not target_series or target_series != _detect_series(graph):
        raise ApiError(400, "底模「%s」与工作流不属于同一系列，不能通用" % group)
    model_name = _base_model_for_group(group)
    if not model_name:
        raise ApiError(400, "该底模没有可用的基础模板：%s" % group)
    for node in graph.values():
        if not isinstance(node, dict):
            continue
        ct = node.get("class_type")
        ins = node.get("inputs")
        if not isinstance(ins, dict):
            continue
        if ct in ("UNETLoader", "UnetLoaderGGUF") and isinstance(ins.get("unet_name"), str):
            ins["unet_name"] = model_name
            return
        if ct == "CheckpointLoaderSimple" and isinstance(ins.get("ckpt_name"), str):
            ins["ckpt_name"] = model_name
            return
    raise ApiError(400, "工作流缺少底模加载节点")

def parse_workflow(graph):
    """把 API 格式工作流解析成可编辑字段；不是文生图工作流时返回 None。"""
    if not isinstance(graph, dict) or not graph:
        return None
    sampler_id = _find_first(graph, "KSampler")
    if not sampler_id:
        return None
    s_in = _node_inputs(graph[sampler_id])

    pos_id = _resolve_text_node(graph, _link(s_in, "positive"))
    if not pos_id:
        return None
    pos_text = _node_inputs(graph[pos_id]).get("text")
    if not isinstance(pos_text, str):
        return None

    neg_id = _resolve_text_node(graph, _link(s_in, "negative"))
    negative = None
    if neg_id and neg_id != pos_id:
        neg_text = _node_inputs(graph[neg_id]).get("text")
        if isinstance(neg_text, str):
            negative = {"node": neg_id, "text": neg_text}

    latent_id = _link(s_in, "latent_image")
    latent_node = graph.get(latent_id) if latent_id else None
    if not isinstance(latent_node, dict) or latent_node.get("class_type") != "EmptyLatentImage":
        return None
    lat_in = _node_inputs(latent_node)

    loras = []
    cur = _link(s_in, "model")
    seen = set()
    while cur and cur not in seen and cur in graph:
        seen.add(cur)
        node = graph[cur]
        if not isinstance(node, dict):
            break
        ct = node.get("class_type")
        if ct not in ("LoraLoader", "LoraLoaderModelOnly"):
            break
        ins = _node_inputs(node)
        raw_lora = ins.get("lora_name")
        loras.append({
            "node": cur,
            "class_type": ct,
            "lora_name": raw_lora.replace("\\", "/") if isinstance(raw_lora, str) else raw_lora,
            "strength_model": _num(ins.get("strength_model"), 1.0),
        })
        cur = _link(ins, "model")
    loras.reverse()

    save_id = _find_first(graph, "SaveImage")
    if not save_id:
        return None
    prefix = _node_inputs(graph[save_id]).get("filename_prefix")

    return {
        "prompt": {"node": pos_id, "text": pos_text},
        "negative": negative,
        "latent": {
            "node": latent_id,
            "width": _num(lat_in.get("width"), 1024, True),
            "height": _num(lat_in.get("height"), 1024, True),
            "batch_size": _num(lat_in.get("batch_size"), 1, True),
        },
        "sampler": {
            "node": sampler_id,
            "seed": _num(s_in.get("seed"), 0, True),
            "steps": _num(s_in.get("steps"), 20, True),
            "cfg": _num(s_in.get("cfg"), 1.0),
            "denoise": _num(s_in.get("denoise"), 1.0),
            "sampler_name": s_in.get("sampler_name"),
            "scheduler": s_in.get("scheduler"),
        },
        "loras": loras,
        "save": {"node": save_id, "filename_prefix": prefix if isinstance(prefix, str) else ""},
    }

def _preset_label(path):
    if path.name in defaults.PRESET_LABELS:
        return defaults.PRESET_LABELS[path.name]
    base = re.sub(r"_api$", "", path.stem)
    m = re.match(r"^(\d+)_(.+)$", base)
    if m:
        return "%s · %s" % (m.group(1), m.group(2).replace("_", " "))
    return base.replace("_", " ")

def _num_prefix(name):
    m = re.match(r"^(\d+)", name)
    return int(m.group(1)) if m else -1

def scan_loras():
    base = config.MODELS_DIR / "loras"
    out = []
    hidden = db._hidden_lora_set()
    if base.is_dir():
        for p in sorted(base.rglob("*.safetensors")):
            if p.is_file():
                rel = p.relative_to(base)
                if rel.as_posix() in hidden:
                    continue
                out.append(str(rel))
    return out

def scan_upscale_models():
    base = config.MODELS_DIR / "upscale_models"
    if not base.is_dir():
        return []
    return sorted(p.name for p in base.glob("*.safetensors") if p.is_file())

def api_workflows():
    items = []
    hidden_workflows = []
    hidden_set = db._hidden_workflow_set()
    if config.WORKFLOW_DIR.is_dir():
        for path in sorted(config.WORKFLOW_DIR.glob("*_api.json")):
            if path.name in hidden_set:
                hidden_workflows.append({"file": path.name, "label": _preset_label(path)})
                continue
            try:
                graph = json.loads(path.read_text(encoding="utf-8"))
                fields = parse_workflow(graph)
                available = bool(fields) and _models_available(graph)
                group = _detect_group(graph) if available else ""
            except Exception:
                continue
            if not available:
                continue
            items.append({"file": path.name, "label": _preset_label(path), "group": group, "series": _series_for_group(group), "fields": fields})
    items.sort(key=lambda it: (config.GROUP_ORDER.get(it["group"], 9), -_num_prefix(it["file"]), it["file"]))
    hidden_workflows.sort(key=lambda it: it["file"])
    upscale_models = scan_upscale_models()
    default_model = next((m for m in upscale_models if "ultrasharpv2_lite" in m.lower()), upscale_models[0] if upscale_models else "")
    templates = {}
    for group in ("Krea 2", "Krea 2 RedMix 3.0", "Krea 2 PornMaster", "Illustrious"):
        tpl = _builtin_template(group)
        tpl_fields = parse_workflow(tpl) if tpl else None
        if tpl_fields:
            templates[group] = tpl_fields
    base_groups = _available_base_groups()
    all_groups = set(base_groups) | set(templates) | {it["group"] for it in items}
    return {
        "items": items,
        "templates": templates,
        "hidden_workflows": hidden_workflows,
        "loras": scan_loras(),
        "samplers": config.SAMPLERS,
        "schedulers": config.SCHEDULERS,
        "upscale_models": upscale_models,
        "default_upscale_model": default_model,
        "base_groups": base_groups,
        "group_series": {g: _series_for_group(g) for g in sorted(all_groups)},
    }

def _model_group_from_name(name):
    """按模型文件名推断底模分组（供底模列表/模型库兜底使用）。"""
    n = str(name or "").lower()
    if "pornmaster" in n:
        return "Krea 2 PornMaster"
    if "redmix" in n:
        return "Krea 2 RedMix 3.0"
    if "krea2" in n:
        return "Krea 2"
    if "illustrious" in n:
        return "Illustrious"
    return None

def _available_base_groups():
    """扫描 ComfyUI/models 下实际存在的底模文件，返回可用的底模分组。"""
    groups = []
    for sd in ("diffusion_models", "checkpoints", "unet"):
        base = config.MODELS_DIR / sd
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*")):
            try:
                if not p.is_file() or p.suffix.lower() not in config.MODEL_EXTS:
                    continue
            except OSError:
                continue
            g = _model_group_from_name(p.name)
            if g and g not in groups:
                groups.append(g)
    groups.sort(key=lambda g: config.GROUP_ORDER.get(g, 9))
    return groups

def api_models():
    """扫描 ComfyUI/models 下的模型文件，并标注底模对应的工作流分组。"""
    group_of = {}
    if config.WORKFLOW_DIR.is_dir():
        for path in sorted(config.WORKFLOW_DIR.glob("*_api.json")):
            try:
                graph = json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                continue
            if not isinstance(graph, dict):
                continue
            try:
                used = _base_model_name(graph)
                group = _detect_group(graph) if used else None
            except Exception:
                continue
            if used and group:
                group_of.setdefault(used, group)

    def scan(subdirs):
        out = []
        for sd in subdirs:
            base = config.MODELS_DIR / sd
            if not base.is_dir():
                continue
            for p in sorted(base.rglob("*")):
                try:
                    if not p.is_file() or p.suffix.lower() not in config.MODEL_EXTS:
                        continue
                    st = p.stat()
                except OSError:
                    continue
                out.append({"name": p.relative_to(base).as_posix(), "dir": sd, "size": st.st_size})
        return out

    base_models = scan(("diffusion_models", "checkpoints", "unet"))
    for item in base_models:
        base_name = item["name"].split("/")[-1]
        group = group_of.get(base_name) or _model_group_from_name(base_name)
        if group:
            item["group"] = group
    hidden_loras = db._hidden_lora_set()
    visible_loras = []
    hidden_lora_items = []
    for item in scan(("loras",)):
        if item["name"] in hidden_loras:
            hidden_lora_items.append(item["name"])
        else:
            visible_loras.append(item)
    return {
        "ok": True,
        "base_models": base_models,
        "text_encoders": scan(("text_encoders", "clip")),
        "vae": scan(("vae",)),
        "upscale_models": scan(("upscale_models",)),
        "loras": visible_loras,
        "hidden_loras": sorted(hidden_lora_items),
    }

def _clean_lora_chain(raw):
    if not isinstance(raw, list):
        raise ApiError(400, "loras 必须是数组")
    if len(raw) > 24:
        raise ApiError(400, "LoRA 数量过多（最多 24 支）")
    loras = []
    seen = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = item.get("lora_name")
        if not isinstance(name, str) or not name.strip():
            continue
        name = name.strip()
        parts = files._safe_relative_parts(name)
        if not parts or not files._model_exists(("loras",), name):
            raise ApiError(400, "找不到 LoRA 文件：%s" % name)
        name = "/".join(parts)
        if name in seen:
            continue
        seen.add(name)
        loras.append({
            "lora_name": name,
            "strength_model": _clamp_num(item.get("strength_model", 1.0), 1.0, -10.0, 10.0),
        })
    return loras

def api_save_preset_loras(body):
    """把 LoRA 链写回工作流预设文件（仅改 LoRA 节点与 KSampler 的 model 连接）。"""
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    with config.WORKFLOW_LOCK:
        path = files._workflow_path(body.get("file"))
        loras = _clean_lora_chain(body.get("loras"))
        graph = files._read_workflow_json(path)
        fields = parse_workflow(graph)
        if not fields:
            raise ApiError(400, "无法解析该工作流")
        apply_edits(graph, fields, {"loras": loras})
        files._write_workflow(path, graph)
        saved = parse_workflow(graph)
    return {
        "ok": True,
        "file": path.name,
        "loras": [{"lora_name": l["lora_name"], "strength_model": l["strength_model"]} for l in (saved["loras"] if saved else [])],
    }

PRESET_EDIT_KEYS = ("prompt", "negative", "width", "height", "batch", "seed", "steps", "cfg", "denoise", "sampler_name", "scheduler", "prefix", "loras")


def _clean_preset_edits(edits):
    if not isinstance(edits, dict):
        raise ApiError(400, "edits 必须是对象")
    clean = {k: edits[k] for k in PRESET_EDIT_KEYS if k in edits}
    if "loras" in clean:
        clean["loras"] = _clean_lora_chain(clean["loras"])
    if isinstance(clean.get("prompt"), str) and len(clean["prompt"]) > 20000:
        raise ApiError(400, "提示词过长（最多 20000 字）")
    if isinstance(clean.get("negative"), str) and len(clean["negative"]) > 4000:
        raise ApiError(400, "负向提示词过长（最多 4000 字）")
    return clean


def _body_model_group(body):
    group = body.get("model_group")
    if group is None:
        group = body.get("group")
    if isinstance(group, str) and group.strip():
        return group.strip()
    return None


def api_update_preset(body):
    """修改工作流预设的提示词、画幅、采样与 LoRA 链等字段并写回文件；可选 model_group 同步保存底模。"""
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    with config.WORKFLOW_LOCK:
        path = files._workflow_path(body.get("file"))
        clean = _clean_preset_edits(body.get("edits"))
        target_group = _body_model_group(body)
        graph = files._read_workflow_json(path)
        fields = parse_workflow(graph)
        if not fields:
            raise ApiError(400, "无法解析该工作流")
        if target_group:
            _apply_base_group(graph, target_group)
            fields = parse_workflow(graph)
            if not fields:
                raise ApiError(400, "无法解析该工作流")
        apply_edits(graph, fields, clean)
        files._write_workflow(path, graph)
        saved = parse_workflow(graph)
        group = _detect_group(graph)
    return {"ok": True, "file": path.name, "group": group, "series": _series_for_group(group), "fields": saved}

def _next_workflow_num():
    mx = 0
    if config.WORKFLOW_DIR.is_dir():
        for p in config.WORKFLOW_DIR.glob("*_api.json"):
            m = re.match(r"^(\d+)", p.name)
            if m:
                mx = max(mx, int(m.group(1)))
    return mx + 1

def _default_sampler(group):
    if group == "Illustrious":
        return {"sampler_name": "dpmpp_2m", "scheduler": "karras", "steps": 25, "cfg": 6.0}
    return {"sampler_name": "euler", "scheduler": "simple", "steps": 8, "cfg": 1.0}

def _builtin_template(group):
    """没有模板工作流时，按底模分组生成一份基础 API 工作流图（Krea 2 / RedMix 3.0 / Illustrious）。"""
    if group == "Illustrious":
        smp = _default_sampler(group)
        return {
            "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "Illustrious-XL-v2.0.safetensors"}},
            "2": {"class_type": "CLIPTextEncode", "inputs": {"text": "", "clip": ["1", 1]}},
            "3": {"class_type": "CLIPTextEncode", "inputs": {"text": "lowres, bad anatomy, bad hands, text, error, missing finger, extra digits, fewer digits, cropped, worst quality, low quality, low score, bad score, average score, signature, watermark, username, blurry", "clip": ["1", 1]}},
            "4": {"class_type": "EmptyLatentImage", "inputs": {"width": 1024, "height": 1024, "batch_size": 1}},
            "5": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "seed": 0, "steps": smp["steps"], "cfg": smp["cfg"], "sampler_name": smp["sampler_name"], "scheduler": smp["scheduler"], "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0], "denoise": 1.0}},
            "6": {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
            "7": {"class_type": "SaveImage", "inputs": {"filename_prefix": "preset", "images": ["6", 0]}},
        }
    if group in ("Krea 2", "Krea 2 RedMix 3.0", "Krea 2 PornMaster"):
        smp = _default_sampler(group)
        if group == "Krea 2 RedMix 3.0":
            unet = "Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors"
        elif group == "Krea 2 PornMaster":
            unet = "Pornmaster_krea2_Turbo_int8_convrot_v4.safetensors"
        else:
            unet = "krea2_turbo_fp8_scaled.safetensors"
        return {
            "1": {"class_type": "UNETLoader", "inputs": {"unet_name": unet, "weight_dtype": "default"}},
            "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": "qwen3vl_4b_fp8_scaled.safetensors", "type": "krea2", "device": "default"}},
            "3": {"class_type": "VAELoader", "inputs": {"vae_name": "qwen_image_vae.safetensors"}},
            "4": {"class_type": "CLIPTextEncode", "inputs": {"text": "", "clip": ["2", 0]}},
            "5": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["4", 0]}},
            "6": {"class_type": "EmptyLatentImage", "inputs": {"width": 1024, "height": 1024, "batch_size": 1}},
            "7": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "seed": 0, "steps": smp["steps"], "cfg": smp["cfg"], "sampler_name": smp["sampler_name"], "scheduler": smp["scheduler"], "positive": ["4", 0], "negative": ["5", 0], "latent_image": ["6", 0], "denoise": 1.0}},
            "8": {"class_type": "VAEDecode", "inputs": {"samples": ["7", 0], "vae": ["3", 0]}},
            "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "preset", "images": ["8", 0]}},
        }
    return None

def api_create_preset(body):
    """按所选底模的基础模板生成新的预设文件；可同时传入 edits 一次写入。"""
    if not isinstance(body, dict):
        raise ApiError(400, "请求体格式错误")
    from_file = body.get("from")
    name = body.get("name")
    if not isinstance(name, str) or not name.strip():
        raise ApiError(400, "请输入新工作流名称")
    name = re.sub(r"[\\/:*?\"<>|\s]+", "_", name.strip())
    name = re.sub(r"[^0-9A-Za-z_\-\u4e00-\u9fff]+", "", name).strip("_")
    if not name:
        raise ApiError(400, "名称只能包含中英文、数字、下划线和短横线")
    if len(name) > 48:
        raise ApiError(400, "名称过长（最多 48 字）")
    with config.WORKFLOW_LOCK:
        target_group = _body_model_group(body)
        if isinstance(from_file, str) and from_file.strip():
            src = files._workflow_path(from_file.strip())
            graph = files._read_workflow_json(src)
            if target_group:
                _apply_base_group(graph, target_group)
        else:
            if not target_group:
                raise ApiError(400, "请选择底模，或指定模板工作流")
            graph = _builtin_template(target_group)
            if graph is None:
                raise ApiError(400, "该底模没有内置模板：%s" % target_group)
        fields = parse_workflow(graph)
        if not fields:
            raise ApiError(400, "无法解析该工作流")
        group = _detect_group(graph)
        sampler = _default_sampler(group)
        reset = {
            "prompt": "",
            "width": 1024,
            "height": 1024,
            "batch": 1,
            "denoise": 1.0,
            "prefix": name,
            "loras": [],
        }
        reset.update(sampler)
        apply_edits(graph, fields, reset)
        raw_edits = body.get("edits")
        if raw_edits is not None:
            clean_edits = _clean_preset_edits(raw_edits)
            fields = parse_workflow(graph)
            if not fields:
                raise ApiError(400, "无法解析该工作流")
            apply_edits(graph, fields, clean_edits)
        config.WORKFLOW_DIR.mkdir(parents=True, exist_ok=True)
        file_name = "%02d_%s_api.json" % (_next_workflow_num(), name)
        path = config.WORKFLOW_DIR / file_name
        if path.exists():
            raise ApiError(400, "工作流已存在：%s" % file_name)
        files._write_workflow(path, graph)
        saved = parse_workflow(graph)
    return {
        "ok": True,
        "file": file_name,
        "label": _preset_label(path),
        "group": group,
        "series": _series_for_group(group),
        "fields": saved,
    }

def _comfy_lora_name(name):
    """ComfyUI 按本机路径分隔符列出 LoRA，写回工作流时转成原生分隔符。"""
    parts = files._safe_relative_parts(name)
    return os.sep.join(parts) if parts else name

def apply_edits(graph, fields, edits):
    if not isinstance(edits, dict):
        edits = {}
    if isinstance(edits.get("prompt"), str) and len(edits["prompt"]) > 20000:
        raise ApiError(400, "提示词过长（最多 20000 字）")
    if isinstance(edits.get("negative"), str) and len(edits["negative"]) > 4000:
        raise ApiError(400, "负向提示词过长（最多 4000 字）")
    if isinstance(edits.get("prompt"), str):
        graph[fields["prompt"]["node"]]["inputs"]["text"] = edits["prompt"]
    if fields["negative"] and isinstance(edits.get("negative"), str):
        graph[fields["negative"]["node"]]["inputs"]["text"] = edits["negative"]

    lat = graph[fields["latent"]["node"]]["inputs"]
    lat["width"] = _clamp_num(edits.get("width"), fields["latent"]["width"], 64, 4096, True)
    lat["height"] = _clamp_num(edits.get("height"), fields["latent"]["height"], 64, 4096, True)
    lat["batch_size"] = _clamp_num(edits.get("batch"), fields["latent"]["batch_size"], 1, 8, True)

    s_in = graph[fields["sampler"]["node"]]["inputs"]
    s_in["seed"] = _clamp_num(edits.get("seed"), fields["sampler"]["seed"], 0, 2 ** 63 - 1, True)
    s_in["steps"] = _clamp_num(edits.get("steps"), fields["sampler"]["steps"], 1, 200, True)
    s_in["cfg"] = _clamp_num(edits.get("cfg"), fields["sampler"]["cfg"], 0.0, 50.0)
    s_in["denoise"] = _clamp_num(edits.get("denoise"), fields["sampler"]["denoise"], 0.0, 1.0)
    sn = edits.get("sampler_name")
    if isinstance(sn, str) and sn in config.SAMPLERS:
        s_in["sampler_name"] = sn
    sc = edits.get("scheduler")
    if isinstance(sc, str) and sc in config.SCHEDULERS:
        s_in["scheduler"] = sc

    if isinstance(edits.get("loras"), list):
        clean_loras = _clean_lora_chain(edits["loras"])
        orig = fields["loras"]
        old_ids = [l["node"] for l in orig]
        base_src = graph[old_ids[0]].get("inputs", {}).get("model") if old_ids else s_in.get("model")
        if not (isinstance(base_src, list) and len(base_src) == 2):
            raise ApiError(400, "工作流缺少模型连接，无法修改 LoRA")
        for nid in old_ids:
            graph.pop(nid, None)
        kind = "LoraLoader" if (any(l["class_type"] == "LoraLoader" for l in orig) or _find_first(graph, "CheckpointLoaderSimple")) else "LoraLoaderModelOnly"
        next_id = max([int(k) for k in graph.keys() if str(k).isdigit()] + [0]) + 1
        prev_id = str(base_src[0])
        prev_slot = base_src[1]
        for item in clean_loras:
            name = item["lora_name"]
            strength = item["strength_model"]
            nid = str(next_id)
            next_id += 1
            node_inputs = {"model": [prev_id, prev_slot], "lora_name": _comfy_lora_name(name), "strength_model": strength}
            if kind == "LoraLoader":
                node_inputs["strength_clip"] = strength
            graph[nid] = {"class_type": kind, "inputs": node_inputs}
            prev_id, prev_slot = nid, 0
        s_in["model"] = [prev_id, prev_slot]

    prefix = edits.get("prefix")
    if isinstance(prefix, str):
        prefix = prefix.strip()
        if prefix:
            if ".." in prefix or prefix.startswith(("/", "\\")) or ":" in prefix:
                raise ApiError(400, "保存前缀不能包含 ..、盘符或以斜杠开头")
            if len(prefix) > 80:
                raise ApiError(400, "保存前缀过长")
            graph[fields["save"]["node"]]["inputs"]["filename_prefix"] = prefix

