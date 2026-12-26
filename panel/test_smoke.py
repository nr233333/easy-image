# -*- coding: utf-8 -*-
"""面板纯逻辑冒烟测试（纯标准库 unittest，不启动 ComfyUI、不访问网络）。

运行（在仓库根目录）：
    ComfyUI/.venv/Scripts/python.exe -m unittest discover -s panel -p "test_*.py" -v

测试数据都写在 temp/ 下的临时目录，结束自动清理；不会改动 panel/data/panel.db。
"""
from __future__ import annotations

import io
import json
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from unittest import mock

PANEL_DIR = Path(__file__).resolve().parent
ROOT = PANEL_DIR.parent
sys.path.insert(0, str(PANEL_DIR))

import comfy  # noqa: E402
import config  # noqa: E402
import db  # noqa: E402
import errors  # noqa: E402
import files  # noqa: E402
import gallery  # noqa: E402
import jobs  # noqa: E402
import manage  # noqa: E402
import workflows  # noqa: E402


class TempEnvTestCase(unittest.TestCase):
    """把 DB / workflows / output 指向 temp/ 临时目录，避免碰真实数据。"""

    def setUp(self):
        (ROOT / "temp").mkdir(exist_ok=True)
        self._tmp = tempfile.TemporaryDirectory(dir=str(ROOT / "temp"), prefix="panel_test_")
        self.tmp = Path(self._tmp.name)
        self._orig = {
            "DB_PATH": config.DB_PATH,
            "WORKFLOW_DIR": config.WORKFLOW_DIR,
            "OUTPUT_DIR": config.OUTPUT_DIR,
            "MODELS_DIR": config.MODELS_DIR,
        }
        config.DB_PATH = self.tmp / "panel.db"
        config.WORKFLOW_DIR = self.tmp / "workflows"
        config.OUTPUT_DIR = self.tmp / "output"
        config.MODELS_DIR = self.tmp / "models"
        config.WORKFLOW_DIR.mkdir()
        config.OUTPUT_DIR.mkdir()
        config.MODELS_DIR.mkdir()
        db.init_db()

    def tearDown(self):
        for k, v in self._orig.items():
            setattr(config, k, v)
        self._tmp.cleanup()

    def db_scalar(self, sql, args=()):
        conn = sqlite3.connect(str(config.DB_PATH))
        try:
            return conn.execute(sql, args).fetchone()[0]
        finally:
            conn.close()


class WorkflowTests(TempEnvTestCase):
    def test_sample_workflow_parse_and_apply_edits(self):
        graph = json.loads(
            (ROOT / "workflows" / "27_krea2_基础通用_api.json").read_text(encoding="utf-8")
        )
        fields = workflows.parse_workflow(graph)
        self.assertIsNotNone(fields)
        self.assertEqual(workflows._detect_group(graph), "Krea 2")
        self.assertIsNone(fields["negative"])
        self.assertEqual(fields["sampler"]["steps"], 8)

        with mock.patch.object(files, "_model_exists", return_value=True):
            workflows.apply_edits(
                graph,
                fields,
                {
                    "prompt": "unit test prompt",
                    "width": 1344,
                    "height": 768,
                    "batch": 2,
                    "seed": 12345,
                    "steps": 10,
                    "cfg": 1.5,
                    "denoise": 0.8,
                    "sampler_name": "euler",
                    "scheduler": "simple",
                    "prefix": "unit_test",
                    "loras": [{"lora_name": "Krea2/foo.safetensors", "strength_model": 0.4}],
                },
            )
        saved = workflows.parse_workflow(graph)
        self.assertEqual(saved["prompt"]["text"], "unit test prompt")
        self.assertEqual((saved["latent"]["width"], saved["latent"]["height"]), (1344, 768))
        self.assertEqual(saved["latent"]["batch_size"], 2)
        self.assertEqual(saved["sampler"]["seed"], 12345)
        self.assertEqual(saved["sampler"]["steps"], 10)
        self.assertAlmostEqual(saved["sampler"]["cfg"], 1.5)
        self.assertAlmostEqual(saved["sampler"]["denoise"], 0.8)
        self.assertEqual(saved["save"]["filename_prefix"], "unit_test")
        self.assertEqual(len(saved["loras"]), 1)
        self.assertEqual(saved["loras"][0]["lora_name"], "Krea2/foo.safetensors")
        self.assertAlmostEqual(saved["loras"][0]["strength_model"], 0.4)
        raw_nodes = [n for n in graph.values() if isinstance(n, dict) and n.get("class_type") == "LoraLoaderModelOnly"]
        self.assertEqual(len(raw_nodes), 1)
        self.assertEqual(raw_nodes[0]["inputs"]["lora_name"], os.path.join("Krea2", "foo.safetensors"))

    def test_apply_edits_rejects_bad_prefix_and_clamps(self):
        graph = json.loads(
            (ROOT / "workflows" / "28_krea2_redmix3_基础通用_api.json").read_text(encoding="utf-8")
        )
        self.assertEqual(workflows._detect_group(graph), "Krea 2 RedMix 3.0")
        fields = workflows.parse_workflow(graph)
        with self.assertRaises(errors.ApiError):
            workflows.apply_edits(graph, fields, {"prefix": "../escape"})
        workflows.apply_edits(graph, fields, {"width": 1, "height": 99999, "cfg": 999})
        saved = workflows.parse_workflow(graph)
        self.assertEqual(saved["latent"]["width"], 64)
        self.assertEqual(saved["latent"]["height"], 4096)
        self.assertEqual(saved["sampler"]["cfg"], 50.0)

    def test_apply_edits_limits_and_lora_cleanup(self):
        graph = json.loads((ROOT / "workflows" / "27_krea2_基础通用_api.json").read_text(encoding="utf-8"))
        fields = workflows.parse_workflow(graph)
        with self.assertRaises(errors.ApiError):
            workflows.apply_edits(graph, fields, {"prompt": "x" * 20001})
        ill_graph = workflows._builtin_template("Illustrious")
        ill_fields = workflows.parse_workflow(ill_graph)
        with self.assertRaises(errors.ApiError):
            workflows.apply_edits(ill_graph, ill_fields, {"negative": "x" * 4001})
        too_many = [{"lora_name": "Krea2/l%d.safetensors" % i, "strength_model": 0.5} for i in range(25)]
        with mock.patch.object(files, "_model_exists", return_value=True):
            with self.assertRaises(errors.ApiError):
                workflows.apply_edits(graph, fields, {"loras": too_many})
            workflows.apply_edits(graph, fields, {"loras": [
                {"lora_name": "Krea2/a.safetensors", "strength_model": 0.5},
                {"lora_name": "Krea2/a.safetensors", "strength_model": 0.7},
                {"lora_name": "Krea2/b.safetensors", "strength_model": 0.3},
            ]})
        saved = workflows.parse_workflow(graph)
        self.assertEqual([l["lora_name"] for l in saved["loras"]], ["Krea2/a.safetensors", "Krea2/b.safetensors"])

    def test_clean_lora_chain(self):
        with mock.patch.object(files, "_model_exists", side_effect=lambda dirs, name: name != "missing.safetensors"):
            loras = workflows._clean_lora_chain([
                {"lora_name": "Krea2/a.safetensors", "strength_model": 0.456},
                {"lora_name": "Krea2/a.safetensors", "strength_model": 1.0},
                {"lora_name": "Krea2/b.safetensors", "strength_model": 100},
                {"lora_name": "  ", "strength_model": 1.0},
            ])
            self.assertEqual([l["lora_name"] for l in loras], ["Krea2/a.safetensors", "Krea2/b.safetensors"])
            self.assertAlmostEqual(loras[0]["strength_model"], 0.456)
            self.assertEqual(loras[1]["strength_model"], 10.0)
            with self.assertRaises(errors.ApiError):
                workflows._clean_lora_chain([{"lora_name": "missing.safetensors", "strength_model": 1}])

    def test_path_validation(self):
        self.assertEqual(files._normalize_output_name("sub/a.png"), "sub/a.png")
        for bad in ("", "../a.png", "..\\a.png", "/a.png", "C:/a.png", "a/C:/b.png", "a.txt", "a/b/../c.png", "./a.png", "a//b.png"):
            self.assertIsNone(files._normalize_output_name(bad), bad)
        self.assertFalse(files._model_exists(("loras",), "../secret.safetensors"))
        self.assertFalse(files._model_exists(("loras",), "/abs.safetensors"))
        self.assertFalse(files._model_exists(("loras",), "C:/Windows/win.ini"))
        self.assertFalse(files._model_exists(("loras",), "D:/VibeCoding/image/CLAUDE.md"))
        self.assertFalse(files._model_exists(("loras",), "a/../b.safetensors"))
        fake = config.MODELS_DIR / "loras" / "Krea2" / "ok.safetensors"
        fake.parent.mkdir(parents=True)
        fake.write_bytes(b"x")
        self.assertTrue(files._model_exists(("loras",), "Krea2/ok.safetensors"))
        self.assertTrue(files._model_exists(("loras",), "Krea2\\ok.safetensors"))
        with self.assertRaises(errors.ApiError) as cm:
            files._workflow_path("../01_api.json")
        self.assertEqual(cm.exception.status, 400)
        with self.assertRaises(errors.ApiError) as cm:
            files._workflow_path("C:foo_api.json")
        self.assertEqual(cm.exception.status, 400)
        with self.assertRaises(errors.ApiError) as cm:
            files._resolve_output_file("C:/x.png")
        self.assertEqual(cm.exception.status, 400)


class StorageTests(TempEnvTestCase):
    def test_prompt_crud(self):
        res = db.api_save_prompt({"title": "标题", "prompt": "正向", "negative": "负向"})
        pid = res["item"]["id"]
        self.assertGreater(pid, 0)
        items = db.api_prompts()["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["prompt"], "正向")
        res = db.api_save_prompt({"id": pid, "title": "改", "prompt": "正向2", "negative": ""})
        self.assertEqual(res["item"]["title"], "改")
        self.assertEqual(len(db.api_prompts()["items"]), 1)
        db.api_delete_prompt({"id": pid})
        self.assertEqual(db.api_prompts()["items"], [])
        with self.assertRaises(errors.ApiError):
            db.api_save_prompt({"title": "", "prompt": "", "negative": ""})

    def test_prefs_and_state(self):
        db.api_save_prefs({"prefs": {"theme": "dark", "bad": "x" * 400}})
        state = db.api_state()
        self.assertEqual(state["prefs"].get("theme"), "dark")
        self.assertNotIn("bad", state["prefs"])

    def test_images_zip_and_delete(self):
        (config.OUTPUT_DIR / "a.png").write_bytes(b"png-a")
        (config.OUTPUT_DIR / "b.png").write_bytes(b"png-b")
        filename, data = gallery.api_images_zip({"names": ["a.png", "b.png", "../bad.png"]})
        self.assertTrue(filename.startswith("EasyImage_"))
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            self.assertEqual(sorted(zf.namelist()), ["a.png", "b.png"])
            self.assertEqual(zf.read("a.png"), b"png-a")

        gallery.api_image_delete({"names": ["a.png"], "delete_file": False})
        gal = gallery.api_gallery()
        self.assertEqual([x["name"] for x in gal["items"]], ["b.png"])
        self.assertEqual([x["name"] for x in gal["hidden"]], ["a.png"])
        gallery.api_image_restore({"names": ["a.png"]})
        self.assertEqual(len(gallery.api_gallery()["items"]), 2)

        with self.assertRaises(errors.ApiError) as cm:
            gallery.api_image_delete({"names": ["b.png"], "delete_file": "false"})
        self.assertEqual(cm.exception.status, 400)
        self.assertTrue((config.OUTPUT_DIR / "b.png").exists())

        wf = config.WORKFLOW_DIR / "01_wf_api.json"
        wf.write_text('{"1": {}}', encoding="utf-8")
        with self.assertRaises(errors.ApiError) as cm:
            manage.api_workflow_delete({"file": wf.name, "delete_file": "false"})
        self.assertEqual(cm.exception.status, 400)
        self.assertTrue(wf.is_file())

        gallery.api_image_delete({"names": ["a.png"], "delete_file": True})
        self.assertFalse((config.OUTPUT_DIR / "a.png").exists())
        self.assertEqual(len(gallery.api_gallery()["items"]), 1)


class JobTests(TempEnvTestCase):
    def _save(self, job_id, prompt_id, split=None, count=None, index=None):
        meta = {}
        if split:
            meta = {
                "split": {"index": index, "count": count},
                "plan": {
                    "file": "27_krea2_基础通用_api.json",
                    "group": None,
                    "edits": {"prompt": "p", "seed": 1},
                    "total": 8,
                    "count": count,
                    "batchId": job_id,
                },
            }
        body = {"id": job_id}
        body.update({k: v for k, v in meta.items()})
        return jobs._save_job(body, prompt_id, "generate", 8)

    def test_unknown_keeps_job(self):
        self._save("batch-1", "p-1", split=True, count=2, index=1)
        with mock.patch.object(comfy, "comfy_json", side_effect=OSError("offline")):
            res = jobs.api_active_job()
        self.assertEqual(res["state"], "unknown")
        self.assertEqual(res["job"]["id"], "batch-1")
        self.assertEqual(self.db_scalar("SELECT COUNT(*) FROM jobs"), 1)

    def test_step_done_running_done_finished_lost(self):
        self._save("batch-1", "p-1", split=True, count=2, index=1)

        def reachable(method, path, timeout=15.0):
            if path.startswith("/history/"):
                return {}
            return {"queue_running": [], "queue_pending": []}

        with mock.patch.object(comfy, "comfy_json", side_effect=reachable):
            res = jobs.api_active_job()
        self.assertEqual(res["state"], "step_done")
        self.assertEqual(self.db_scalar("SELECT COUNT(*) FROM jobs"), 1)

        self._save("batch-1", "p-2", split=True, count=2, index=2)
        with mock.patch.object(comfy, "comfy_json", side_effect=reachable):
            res = jobs.api_active_job()
        self.assertEqual(res["state"], "finished")
        self.assertEqual(self.db_scalar("SELECT COUNT(*) FROM jobs"), 0)

        self._save("job-run", "p-run")

        def running(method, path, timeout=15.0):
            if path.startswith("/history/"):
                return {}
            return {"queue_running": [[1, "p-run", {}, {}, []]], "queue_pending": []}

        with mock.patch.object(comfy, "comfy_json", side_effect=running):
            res = jobs.api_active_job()
        self.assertEqual(res["state"], "running")

        def done(method, path, timeout=15.0):
            if path.startswith("/history/"):
                return {"p-run": {"status": {"completed": True}}}
            return {}

        with mock.patch.object(comfy, "comfy_json", side_effect=done):
            res = jobs.api_active_job()
        self.assertEqual(res["state"], "done")
        self.assertIn("record", res)

        self._save("job-lost", "p-lost")
        with mock.patch.object(comfy, "comfy_json", side_effect=reachable):
            res = jobs.api_active_job()
        self.assertEqual(res["state"], "lost")
        self.assertEqual(self.db_scalar("SELECT COUNT(*) FROM jobs WHERE id = ?", ("job-lost",)), 0)

    def test_progress_ws_event_parsing(self):
        server_client = comfy._ProgressWsClient("127.0.0.1", 8188, "test-client")
        with comfy.PROGRESS_LOCK:
            comfy.PROGRESS.clear()
        try:
            server_client._on_text(json.dumps({
                "type": "progress",
                "data": {"prompt_id": "p-1", "value": 3, "max": 8},
            }))
            got = comfy.get_progress("p-1")
            self.assertIsNotNone(got)
            self.assertEqual((got["value"], got["max"]), (3, 8))
            # 相同进度不刷新 ts；异常值被忽略
            ts0 = got["ts"]
            server_client._on_text(json.dumps({"type": "progress", "data": {"prompt_id": "p-1", "value": 3, "max": 8}}))
            self.assertEqual(comfy.get_progress("p-1")["ts"], ts0)
            server_client._on_text(json.dumps({"type": "progress", "data": {"prompt_id": "p-1", "value": "bad", "max": 8}}))
            self.assertEqual(comfy.get_progress("p-1")["value"], 0)
            server_client._on_text(json.dumps({"type": "executing", "data": {"prompt_id": "p-1"}}))
        finally:
            with comfy.PROGRESS_LOCK:
                comfy.PROGRESS.clear()

    def test_upscale_level(self):
        self.assertEqual(gallery._image_upscale_level({"kind": "upscale", "long_edge": 3840}), 4)
        self.assertEqual(gallery._image_upscale_level({"kind": "upscale", "width": 2560, "height": 1440}), 2)
        self.assertEqual(gallery._image_upscale_level({"kind": "generate"}), 0)


class WorkflowApiTests(TempEnvTestCase):
    def test_templates_in_api_workflows(self):
        data = workflows.api_workflows()
        self.assertEqual(set(data["templates"].keys()), {"Krea 2", "Krea 2 RedMix 3.0", "Krea 2 PornMaster", "Illustrious"})
        self.assertEqual(
            workflows._detect_group({"1": {"class_type": "UNETLoader", "inputs": {"unet_name": "Pornmaster_krea2_Turbo_int8_convrot_v4.safetensors"}}}),
            "Krea 2 PornMaster",
        )
        pm = data["templates"]["Krea 2 PornMaster"]
        self.assertEqual(pm["sampler"]["steps"], 8)
        self.assertIsNone(pm["negative"])
        krea = data["templates"]["Krea 2"]
        self.assertEqual(krea["latent"]["width"], 1024)
        self.assertEqual(krea["sampler"]["steps"], 8)
        self.assertAlmostEqual(krea["sampler"]["cfg"], 1.0)
        self.assertIsNone(krea["negative"])
        ill = data["templates"]["Illustrious"]
        self.assertIsNotNone(ill["negative"])
        krea2_series = workflows.SERIES_KREA2
        for g in ("Krea 2", "Krea 2 RedMix 3.0", "Krea 2 PornMaster"):
            self.assertEqual(data["group_series"][g], krea2_series)
        self.assertNotEqual(data["group_series"]["Illustrious"], krea2_series)

    def test_apply_base_group_same_series(self):
        graph = json.loads(
            (ROOT / "workflows" / "27_krea2_基础通用_api.json").read_text(encoding="utf-8")
        )
        fields = workflows.parse_workflow(graph)
        workflows._apply_base_group(graph, "Krea 2 PornMaster")
        self.assertEqual(workflows._base_model_name(graph), "Pornmaster_krea2_Turbo_int8_convrot_v4.safetensors")
        self.assertEqual(workflows._detect_series(graph), workflows.SERIES_KREA2)
        self.assertIsNotNone(workflows.parse_workflow(graph))
        workflows._apply_base_group(graph, "Krea 2 RedMix 3.0")
        self.assertEqual(workflows._base_model_name(graph), "Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors")
        with self.assertRaises(errors.ApiError):
            workflows._apply_base_group(graph, "Illustrious")
        self.assertIsNotNone(fields)

    def test_create_preset_makes_missing_workflow_dir(self):
        config.WORKFLOW_DIR = self.tmp / "new_workflows"
        self.assertFalse(config.WORKFLOW_DIR.exists())
        res = workflows.api_create_preset({"group": "Krea 2", "name": "我的预设"})
        path = config.WORKFLOW_DIR / res["file"]
        self.assertTrue(path.is_file())
        self.assertTrue(res["file"].endswith("_我的预设_api.json"))
        self.assertEqual(res["group"], "Krea 2")
        self.assertEqual(res["fields"]["prompt"]["text"], "")
        self.assertEqual(res["fields"]["save"]["filename_prefix"], "我的预设")
        self.assertEqual(res["fields"]["loras"], [])
        self.assertEqual(res["fields"]["sampler"]["steps"], 8)

    def test_create_preset_with_edits_and_no_orphan_on_error(self):
        wf_dir = self.tmp / "wf_edits"
        config.WORKFLOW_DIR = wf_dir
        res = workflows.api_create_preset({
            "group": "Krea 2", "name": "编辑版",
            "edits": {"prompt": "hello", "width": 1344, "height": 768, "steps": 12, "prefix": "my_prefix"},
        })
        saved = json.loads((wf_dir / res["file"]).read_text(encoding="utf-8"))
        fields = workflows.parse_workflow(saved)
        self.assertEqual(fields["prompt"]["text"], "hello")
        self.assertEqual((fields["latent"]["width"], fields["latent"]["height"]), (1344, 768))
        self.assertEqual(fields["sampler"]["steps"], 12)
        self.assertEqual(fields["save"]["filename_prefix"], "my_prefix")

        with self.assertRaises(errors.ApiError):
            workflows.api_create_preset({"group": "Krea 2", "name": "坏前缀", "edits": {"prefix": "../bad"}})
        with self.assertRaises(errors.ApiError):
            workflows.api_create_preset({"group": "Krea 2", "name": "超长", "edits": {"prompt": "x" * 20001}})
        self.assertEqual(sorted(p.name for p in wf_dir.iterdir()), [res["file"]])

    def test_preset_save_keeps_selected_base_group(self):
        wf_dir = self.tmp / "wf_group"
        config.WORKFLOW_DIR = wf_dir
        base = workflows.api_create_preset({"group": "Krea 2", "name": "base"})
        created = workflows.api_create_preset({
            "from": base["file"], "name": "redmix", "model_group": "Krea 2 RedMix 3.0",
        })
        self.assertEqual(created["group"], "Krea 2 RedMix 3.0")
        self.assertEqual(created["series"], workflows.SERIES_KREA2)
        saved = json.loads((wf_dir / created["file"]).read_text(encoding="utf-8"))
        self.assertEqual(workflows._base_model_name(saved), "Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors")

        updated = workflows.api_update_preset({
            "file": base["file"], "model_group": "Krea 2 PornMaster", "edits": {"prompt": "hello"},
        })
        self.assertEqual(updated["group"], "Krea 2 PornMaster")
        saved = json.loads((wf_dir / base["file"]).read_text(encoding="utf-8"))
        self.assertEqual(workflows._base_model_name(saved), "Pornmaster_krea2_Turbo_int8_convrot_v4.safetensors")
        self.assertEqual(workflows.parse_workflow(saved)["prompt"]["text"], "hello")

        with self.assertRaises(errors.ApiError):
            workflows.api_update_preset({"file": base["file"], "model_group": "Illustrious"})
        saved = json.loads((wf_dir / base["file"]).read_text(encoding="utf-8"))
        self.assertEqual(workflows._base_model_name(saved), "Pornmaster_krea2_Turbo_int8_convrot_v4.safetensors")

    def test_concurrent_preset_updates_are_serialized(self):
        target = config.WORKFLOW_DIR / "01_lock_api.json"
        target.write_text((ROOT / "workflows" / "27_krea2_基础通用_api.json").read_text(encoding="utf-8"), encoding="utf-8")
        errs = []
        def worker(text):
            try:
                workflows.api_update_preset({"file": target.name, "edits": {"prompt": text}})
            except Exception as e:
                errs.append(e)
        threads = [threading.Thread(target=worker, args=("prompt-%d" % i,)) for i in range(4)]
        for t in threads: t.start()
        for t in threads: t.join()
        self.assertEqual(errs, [])
        data = json.loads(target.read_text(encoding="utf-8"))
        texts = [n["inputs"].get("text") for n in data.values() if isinstance(n, dict) and n.get("class_type") == "CLIPTextEncode"]
        self.assertIn(texts[0], {"prompt-0", "prompt-1", "prompt-2", "prompt-3"})
        self.assertEqual(list(config.WORKFLOW_DIR.glob("*.tmp")), [])

    def test_base_model_name(self):
        graph = json.loads(
            (ROOT / "workflows" / "27_krea2_基础通用_api.json").read_text(encoding="utf-8")
        )
        self.assertEqual(workflows._base_model_name(graph), "krea2_turbo_fp8_scaled.safetensors")
        self.assertEqual(workflows._base_model_name({}), "")
        self.assertEqual(workflows._base_model_name({"1": {"class_type": "UNETLoader", "inputs": ["bad"]}}), "")
        bad = config.WORKFLOW_DIR / "bad_api.json"
        bad.write_text(json.dumps({"1": {"class_type": "UNETLoader", "inputs": ["bad"]}}), encoding="utf-8")
        self.assertIsNone(workflows.parse_workflow({"1": {"class_type": "KSampler", "inputs": ["bad"]}}))
        self.assertTrue(workflows.api_models()["ok"])
        self.assertEqual(workflows.api_workflows()["items"], [])


class LoraMetaTests(TempEnvTestCase):
    def test_save_and_clear_lora_meta(self):
        with mock.patch.object(files, "_model_exists", return_value=True):
            self.assertEqual(db.api_save_lora_name({"name": "Krea2/a.safetensors", "display_name": " A "})["display_name"], "A")
            self.assertEqual(db.api_save_lora_note({"name": "Krea2/a.safetensors", "note": "说明"})["note"], "说明")
            self.assertEqual(db.api_save_lora_category({"name": "Krea2/a.safetensors", "category": "风格"})["category"], "风格")
            self.assertEqual(
                db.api_save_lora_trigger({"name": "Krea2/a.safetensors", "trigger": "  a   b  "})["trigger"],
                "a b",
            )
            self.assertEqual(db.api_save_lora_weight({"name": "Krea2/a.safetensors", "weight": 0.7})["weight"], 0.7)
            state = db.api_state()
            self.assertEqual(state["lora_names"]["Krea2/a.safetensors"], "A")
            self.assertEqual(state["lora_notes"]["Krea2/a.safetensors"], "说明")
            self.assertEqual(state["lora_categories"]["Krea2/a.safetensors"], "风格")
            self.assertEqual(state["lora_triggers"]["Krea2/a.safetensors"], "a b")
            self.assertEqual(state["lora_weights"]["Krea2/a.safetensors"], 0.7)
            with self.assertRaises(errors.ApiError):
                db.api_save_lora_category({"name": "Krea2/a.safetensors", "category": "无效"})
            with self.assertRaises(errors.ApiError):
                db.api_save_lora_weight({"name": "Krea2/a.safetensors", "weight": 3})
            db.api_save_lora_name({"name": "Krea2/a.safetensors", "display_name": ""})
            self.assertNotIn("Krea2/a.safetensors", db.api_state()["lora_names"])
        with self.assertRaises(errors.ApiError):
            db.api_save_lora_note({"name": "../x.safetensors", "note": "x"})


if __name__ == "__main__":
    unittest.main()
