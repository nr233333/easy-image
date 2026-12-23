# AGENTS.md

本文件面向在本仓库工作的 AI 编程代理。人类使用文档见 [README.md](README.md)；本文件说明代码结构、数据流、硬编码约定与修改验证方式。

## 1. 仓库定位与边界

- 本仓库是 **Easy Image** 本地生图面板：一个纯 Python 标准库 + 原生 HTML/CSS/JS 的本地 Web 应用，作为 ComfyUI 的前端，面向 Krea 2 / Krea 2 RedMix 3.0 文生图与 2K/4K 放大。
- 仓库只包含 `panel/`、示例 `workflows/*.json`、文档；**不包含** ComfyUI、模型、LoRA。不要向仓库添加模型文件、数据库、日志或生成图片。
- 用户环境与开发基准是 Windows 10/11 + AMD GPU（ROCm），但这只是文档基准；代码中的平台限制见第 6 节。
- `panel/server.py` 仅使用 Python 标准库（`http.server`、`sqlite3`、`urllib`、`socket` 等）。**未经明确要求不要引入第三方依赖或构建工具**；前端也没有打包步骤。
- UI 文案、错误提示、注释使用中文。

## 2. 运行与验证

依赖目录结构（`server.py` 用 `Path(__file__).parent.parent` 推导）：
- `<ROOT>/panel/`：本仓库 `panel/`
- `<ROOT>/ComfyUI/`：ComfyUI 安装目录（模型在 `ComfyUI/models/`，输出在 `ComfyUI/output/`）
- `<ROOT>/workflows/`：工作流预设 `*_api.json`
- `<ROOT>/temp/`：自动生成的日志目录

启动面板（无需安装依赖）：

```bat
ComfyUI\.venv\Scripts\python.exe panel\server.py --open
```

`panel/server.py` 默认监听 `127.0.0.1:8765`，连接 ComfyUI 的 `http://127.0.0.1:8188`（`config.COMFY_URL`）；`--port`、`--open` 为启动参数。

本项目有纯标准库的冒烟测试 `panel/test_smoke.py`（不启动 ComfyUI、不访问网络；测试临时目录建在 `temp/` 下并自动清理，不改 `panel/data/panel.db`）。修改后的验证：

1. 运行 `PYTHONUTF8=1 ComfyUI/.venv/Scripts/python.exe -m unittest discover -s panel -p "test_*.py" -v`（无 venv 时用任意 Python 3.10+）。
2. 语法检查：`python -m compileall -q panel`；前端 ES 模块用 `for f in panel/static/js/*.js; do node --input-type=module --check < "$f"; done`（或 PowerShell 等价的逐文件 `node --input-type=module --check`）。浏览器端可起服务后用 Chrome/Edge 无头加载页面并检查控制台异常。
3. 启动 `python panel/server.py`，逐项请求 `GET /api/state`、`/api/workflows`、`/api/models`、`/api/gallery`、`/api/status`，确认返回 `{"ok": true, ...}` 或预期结构。
4. 涉及生成的改动：需实际启动 ComfyUI 出图检查，或至少检查工作流 JSON 可被 `parse_workflow` 解析、提交 `/prompt` 成功；不要未经用户要求运行耗显存的大任务。
5. 手动回归关注：预设切换、LoRA 开关/权重、生成与进度/中断、刷新后的草稿恢复与任务续跑、2K/4K 放大（多轮+锐化+按钮隐藏）、参数快照与「放到创作台」、收藏、提示词库、LoRA/工作流隐藏与删除、图片对比与参数对比（含 LoRA 链）、批量收藏/下载 ZIP/删除/隐藏、深浅色、设置项。
6. 不要为了让检查通过而删除校验逻辑或降低错误处理标准。

## 3. 文件地图

后端已按职责拆分在 `panel/` 同目录模块中（`server.py` 以脚本运行，`sys.path[0]` 即 `panel/`，模块间用 `import config` 等普通 import）：

- `panel/server.py`：入口 `main()`（解析 `--port/--open`、`db.init_db()`、`comfy.ensure_progress_client()`、启动 `ThreadingHTTPServer` 并打印启动提示）。
- `panel/config.py`：路径与常量（`PANEL_DIR`、`ROOT`、`WORKFLOW_DIR`、`COMFY_DIR`、`MODELS_DIR`、`OUTPUT_DIR`、`INPUT_DIR`、`TEMP_DIR`、`VENV_PYTHON`、`DB_PATH`、`COMFY_URL`、`OPENER`、`MAX_REQUEST_BYTES`、`MAX_ZIP_BYTES`、`WORKFLOW_LOCK`、`JOB_TTL`、`IMAGE_EXTS`、`MODEL_EXTS`、`PROXY_ALLOW`、`STATIC_TYPES`、`SAMPLERS`、`SCHEDULERS`、`GROUP_ORDER`）。**测试会改 `config.DB_PATH/WORKFLOW_DIR/OUTPUT_DIR`**，各模块必须通过 `config.X` 动态读取这些路径，不要 `from config import DB_PATH`。
- `panel/defaults.py`：`PRESET_LABELS`、`DEFAULT_LORA_NAMES/NOTES/TRIGGERS/CATEGORIES`、`LEGACY_LORA_NOTES`、`LORA_CATEGORIES`。
- `panel/errors.py`：`ApiError`、`ComfyUnavailable`。
- `panel/files.py`：安全路径与文件工具 `_model_exists`、`_workflow_path`、`_read_workflow_json`、`_write_workflow`、`_resolve_output_file`、`_png_dims`、`_normalize_output_name`。
- `panel/comfy.py`：进度 WebSocket 客户端与状态（`_ProgressWsClient`、`PROGRESS*`、`ensure_progress_client`、`get_progress`）、`comfy_request`、`comfy_json`、`submit_prompt`、`comfy_error_message`、`api_status`、`api_comfy_start`、`_comfy_listening_pids`、`_comfy_stop`、`api_comfy_restart`。
- `panel/db.py`：SQLite 基础（`_open_db`、`init_db`、`_hidden_lora_set`、`_hidden_workflow_set`、`_hidden_image_set`）、`api_state`、收藏/偏好（`api_save_favorites`、`api_save_prefs`）、提示词库（`_prompt_row`、`api_prompts`、`api_save_prompt`、`api_delete_prompt`）、LoRA 元数据通用实现 `_save_lora_meta` + 薄封装（`api_save_lora_name/note/category/trigger`）、`_normalize_lora_key`。
- `panel/workflows.py`：工作流解析与编辑（`parse_workflow`、`_num/_clamp_num/_link/_resolve_text_node/_find_first/_base_model_name/_detect_group/_models_available/_clean_lora_chain/apply_edits`）、扫描与接口（`scan_loras`、`scan_upscale_models`、`_available_base_groups`、`_model_group_from_name`、`api_workflows`、`api_models`）、预设（`_preset_label`、`_num_prefix`、`api_save_preset_loras` 旧接口、`api_update_preset`、`_next_workflow_num`、`_default_sampler`、`_builtin_template`、`api_create_preset`）。
- `panel/snapshots.py`：参数快照与 PNG 元数据（`_snapshot_from_graph`、`_png_text_chunks`、`_snapshot_from_png`、`_save_pending_params`、`_bind_image_params`、`_history_output_images`、`_bind_pending_from_comfy`、`api_snapshot_bind`、`_resolve_snapshot`、`api_image_params`、`PENDING_PARAMS_TTL`）。
- `panel/jobs.py`：任务记录与恢复（`_clean_job_id`、`_job_meta_payload`、`_save_job`、`_delete_job`、`_queue_contains`、`api_active_job`、`api_job_clear`）。
- `panel/generation.py`：`api_generate`、`api_upscale`。
- `panel/gallery.py`：`_UPSCALE_NAME_RE`、`_image_upscale_level`、`_load_image_params_map`、`_annotate_upscale_levels`、`api_gallery`、`_image_names_from_body`、`api_image_delete`、`api_image_restore`、`api_images_zip`。
- `panel/manage.py`：`_remove_lora_from_workflows`、`api_lora_delete`、`api_lora_restore`、`_clear_default_workflow_pref`、`_delete_workflow_local_files`、`api_workflow_delete`、`api_workflow_restore`。
- `panel/handler.py`：`Handler`（静态文件、`/api/*` 路由、`/comfy/*` 代理）。
- `panel/static/index.html`：单页 DOM 结构，只加载 `/style.css` 与 `<script type="module" src="/js/main.js">`。
- `panel/static/style.css`：全部样式（主题变量在顶部 `:root` / `html[data-dark]`）。
- `panel/static/js/`：原生 ES 模块前端（无打包、无构建；`state.lorasAll` 随 `/api/models` 刷新同步，隐藏 LoRA 后立即从创作台与工作流添加列表移除）：
  - `core.js`：常量、工具（`$`/`esc`/`copyText` 等）、`fetchJson`/`postJson`、全局 `state`、主题、ComfyUI 状态、`savePref`/`saveFavorites`/`loadServerState`、`presetByFile`/`modelGroupName`/`formatDateTime`/`setNavActive`。
  - `studio.js`：创作台草稿、底模/预设选择、参数、LoRA 列表与提示词/参数事件（含 `loadPresets`、`renderPreset`、`applyWorkflowsData`、`tempPresetForGroup`、`activatePreset`、`saveDraft`/`restoreDraft`）。
  - `ui.js`：通用确认弹窗、捐赠、关于弹窗。
  - `gallery.js`：近期作品、隐藏作品、批量收藏/下载/删除、灯箱、生成参数弹窗、作品/参数对比（含当前作品区按钮事件）。
  - `manage.js`：模型库弹窗、LoRA 管理弹窗、提示词库、保存工作流弹窗、工作流编辑弹窗。
  - `jobs.js`：任务进度/中断、生成、每图一进程批次、刷新续跑、放大、侧边导航、搜索、设置弹窗与设置浮层。
  - `main.js`：全局键盘快捷键（Esc/←→/Ctrl+Enter）与页面初始化（填充尺寸/张数选项、加载状态/预设/画廊/任务恢复、每 5s 刷新状态）。
- `panel/static/donate-qr.svg`：捐赠弹窗占位图。
- `panel/test_smoke.py`：标准库 `unittest` 冒烟测试（工作流解析/编辑、模板下发、预设创建、路径校验、LoRA 元数据、提示词库、prefs、图片压缩/隐藏、任务状态机、放大级别）；通过 `temp/` 临时目录隔离数据。
- `workflows/*_api.json`：仅版本管理两个基础示例预设（`27_krea2_基础通用`、`28_krea2_redmix3_基础通用`）；`.gitignore` 忽略 `workflows/` 下其他文件及后续新增文件。
- `README.md`：面向使用者的安装、模型下载与使用说明；模型文件名/路径/链接以 README 为准，不要在两处复制维护模型表。

## 4. 运行时架构与数据流

### 启动

`main()` 调用 `init_db()`（建表并按需灌入默认 LoRA 元数据），`ensure_progress_client()`（后台线程连 ComfyUI `/ws` 收集进度），启动 `ThreadingHTTPServer(("127.0.0.1", port), Handler)`。前端加载后依次请求 `/api/state`、`/api/workflows`、`/api/gallery`、`/api/status`，并每 5 秒刷新状态。

### 工作流解析与预设

- `parse_workflow(graph)` 只接受 API 格式（节点 id 为键）文生图工作流：必须有 `KSampler`、可解析到 `CLIPTextEncode` 的 positive、`EmptyLatentImage`、`SaveImage`；模型链上的 `LoraLoader`/`LoraLoaderModelOnly` 会按顺序收集并反转；负向若解析到独立 `CLIPTextEncode` 则返回 `{node,text}`，否则为 `None`（Krea 2 用 `ConditioningZeroOut` 复用正向）。
- `_models_available(graph)` 检查 `UNETLoader`/`UnetLoaderGGUF`/`CheckpointLoaderSimple`/`CLIPLoader`/`VAELoader`/`LoraLoader*`/`UpscaleModelLoader` 引用的文件都在 `ComfyUI/models/<对应子目录>` 下；缺失则 `api_workflows()` **直接跳过**该预设（用户看不到）。示例预设依赖这一点。
- `_detect_group(graph)`：`UNETLoader` 的 `unet_name` 含 `redmix` → `Krea 2 RedMix 3.0`，含 `krea2` → `Krea 2`，`CheckpointLoaderSimple` → `Illustrious`，否则 `其他`。`_available_base_groups()` 扫描 `models/{diffusion_models,checkpoints,unet}` 的文件名，用 `_model_group_from_name` 做同样的子串判定，供左侧底模列表使用。
- `api_workflows()` 返回 `items`（含 `fields`，按 `GROUP_ORDER` 分组、同组按文件名数字前缀倒序）、`templates`（按分组的内置基础模板 fields，前端临时工作流草稿直接使用）、`hidden_workflows`、`loras`（posix 相对路径）、`samplers`、`schedulers`、`upscale_models`、`default_upscale_model`、`base_groups`。
- `apply_edits(graph, fields, edits)` 是写回/提交前的核心：提示词/负向提示词分别限制 20000/4000 字（`/api/generate` 同样生效）、latent（width/height 64–4096，batch 1–8）、采样参数（seed/steps 1–200/cfg 0–50/denoise 0–1、sampler/scheduler 白名单）、LoRA 链（经 `_clean_lora_chain` 校验存在性、去重、最多 24 支、强度 -10..10，再删除旧节点重建 `LoraLoader` 或 `LoraLoaderModelOnly`）、保存前缀（禁止 `..`、以斜杠开头和盘符）。`_write_workflow` 用同目录唯一随机 `.tmp` + `os.replace` 原子写入；`api_save_preset_loras`、`api_update_preset`、`api_create_preset`、`_remove_lora_from_workflows` 及工作流删除均在 `config.WORKFLOW_LOCK`（RLock）内进行。
- `api_create_preset` 从已有 `from` 工作流或 `_builtin_template(group)` 生成新文件 `NN_name_api.json`（编号 = 现有最大编号 + 1），先重置提示词为空、LoRA 为空、`prefix = name`、默认采样参数（`_default_sampler(group)`），再按可选 `edits`（经 `_clean_preset_edits` 校验）写入；全程在 `WORKFLOW_LOCK` 内 `mkdir` 并写入，校验或写入失败不会留下孤儿文件。
- 内置模板只在后端 `_builtin_template` 维护，经 `/api/workflows` 的 `templates` 下发；前端 `state.templates` 由 `applyWorkflowsData(data)` 更新，`tempPresetForGroup(group)` 从它深拷贝构造临时预设，`hasInlineTemplate(group)` 判断是否有内置模板，不再写死分组/默认参数。`Illustrious` 属历史兼容，README 文档不涉及。默认采样由 `_default_sampler(group)` 给出：Krea 2 / RedMix `euler/simple/8/cfg 1.0`；Illustrious `dpmpp_2m/karras/25/cfg 6.0`。

### 生成

1. 前端 `collectEdits(preset)` 从表单收集 edits（含已启用的 LoRA）；`POST /api/generate` 传 `{file, edits}` 或临时预设 `{group, edits}`。
2. `api_generate` 读取/构造图 → `parse_workflow` → `apply_edits` → `submit_prompt` 提交到 ComfyUI `/prompt`（失败返回 502 或 ComfyUI 错误信息）；成功后 `_snapshot_from_graph` 生成参数快照写入 `pending_params`。
3. 前端 `waitForJob` 每秒左右轮询 `/comfy/history/<prompt_id>`（代理）和 `/api/progress?prompt_id=`；`handleJobDone` 解析 `outputs.*.images`，调用 `POST /api/snapshot_bind` 把 `pending_params` 绑定到 `image_params` 表（key 为输出相对路径，如 `xxx.png` 或 `sub/xxx.png`）。
4. 兜底：`/api/gallery` 与 `/api/image_params` 会调用 `_bind_pending_from_comfy()` 从 ComfyUI history 认领已完成任务的输出图片。
5. 前端 `每图一进程`（prefs `restart_each=1`）：`startSplitGenerate` 按 `edits.batch` 拆成逐张串行，每张先 `POST /api/comfy/restart`（杀 8188 端口进程 → 重启），再提交 `batch=1`、`seed=base+index`。每次提交在请求体 `job` 中带 `id`（批次 ID）、`split{index,count}`、`plan{file,group,edits,total,count,batchId}`，后端 `_save_job` 写入 `jobs` 表。
6. 刷新/重开页面：`resumeActiveJob()` 先占住 `busy` 并查 `GET /api/active_job`；返回 `running` 恢复轮询，`done` 重放完成处理，`step_done` 继续下一张，`finished`/`lost` 结束批次，`unknown`（ComfyUI 连不上）不删任务记录、提示稍后刷新。后端判定 `lost`/`finished`/`step_done` 前要求 history 与 queue 两次请求都成功，避免临时断线误删任务。

### 放大

`api_upscale`: 源图必须在 `ComfyUI/output`（`_resolve_output_file` 防路径穿越），读 PNG 尺寸（仅 PNG 支持），将源图复制到 `ComfyUI/input/panel_src_<ts>_<hex>.<ext>`。默认模型优先文件名含 `ultrasharpv2_lite` 者，否则取第一个；从模型文件名匹配倍率（`4x`/`x4` 等，无匹配按 2x），按目标长边（默认 2560，2K=2560/4K=3840，按 8 对齐）最多做 2 轮 `UpscaleModelLoader`→`ImageUpscaleWithModel`，再 `ImageScale`（lanczos）到目标尺寸、`ImageSharpen`（radius=1, sigma=0.5, alpha=0.25）后 `SaveImage`。保存 `kind:"upscale"` 快照（含 `source/model/width/height/long_edge/prefix/passes/sharpen`）并写 `jobs`。`_resolve_snapshot(rel, depth)` 递归附带原图快照（最多 3 层）；`api_gallery` 用 `image_params`/文件名规则 `_(2k|4k)_upscaled` 计算 `upscale_max`（0/2/4），前端据此隐藏已完成的放大按钮与拦截重复放大。

### 作品隐藏/删除

`api_image_delete`：不勾选 `delete_file` 时只写 `hidden_images`（文件保留，可 `api_image_restore` 恢复）；勾选后删除 `ComfyUI/output` 中的文件，并清理 `image_params`、`favorites`、`hidden_images`。`api_lora_delete` 同理：隐藏写 `hidden_loras`；删除文件会先 `_remove_lora_from_workflows` 从所有引用它的 `workflows/*_api.json` 移除 LoRA，再删文件并清理 `lora_names/notes/categories/triggers/hidden_loras`。`api_workflow_delete`：隐藏写 `hidden_workflows` 并清理默认工作流 prefs；删除文件会删 `*_api.json` 及同名 `*_ui.json`。

### 前端状态

`panel/static/js/core.js` 导出的 `state` 对象是唯一可变状态（`export var state` 只读绑定，各模块只改属性不重新赋值）；`presets`、`presetFile`、`modelGroup`、`templates`、`tempPreset`、`loras`（表单 LoRA）、`gallery`/`galleryMap`、`hiddenImages`、`hiddenWorkflows`、`favorites`（Set）、`prefs`、LoRA 元数据四表、`busy`/`activeJob`、`comfyOnline`、`navBase` 等；多选状态由 `gallery.js` 内部的 `pickMode`（`compare`/`delete`/`fav`/`download`）与 `pickSel` 管理（`pickMode` 以只读绑定导出供搜索取消多选使用）。`prefs` 存在 `prefs` 表，前端键：`theme`、`preset`、`default_model`、`default_workflow:<group>`、`lock_seed`、`restart_each`、`step_limit`、`image_limit`（值都是字符串；`"1"` 表示开启）。`localStorage` 作缓存/草稿（键 `panel_favorites_v1`、`panel_preset_v1`、`easyforme_theme`、`panel_studio_draft_v1`）：创作台编辑 250ms 防抖写草稿，`pagehide`/`beforeunload` 同步落盘；`restoreDraft` 在 `loadPresets` 中恢复并优先于默认底模/默认工作流。所有动态 HTML 都通过 `esc()` 转义或用 `textContent`；新增渲染代码必须继续这样做。

## 5. HTTP API 一览

统一 JSON 错误格式：`{"ok": false, "error": "..."}`，`ApiError(status, message)` 转对应状态码，`ComfyUnavailable` → 502。请求体为 JSON（`Content-Length` 读取，`MAX_REQUEST_BYTES` 上限 64MB，超限 413）；`/api/images_zip` 总大小上限 `MAX_ZIP_BYTES` 512MB。

| 方法 | 路径 | 请求 / 查询 | 说明 |
|---|---|---|---|
| GET | `/`、`/index.html`、`/style.css`、`/js/*.js` | — | 静态文件（`Handler._static`；`/js/` 下 `.js` 模块均可访问，含 `core/studio/ui/gallery/manage/jobs/main.js`；新增静态目录需改路由） |
| GET | `/donate-qr` | — | 优先 png/jpg/jpeg/webp，否则占位 svg |
| GET | `/api/workflows` | — | 预设、`templates` 内置模板、可用 LoRA、采样器/调度器、放大模型、底模分组、隐藏工作流 |
| GET | `/api/models` | — | 扫描 `models` 下底模/编码器/VAE/放大/LoRA 及大小、隐藏 LoRA |
| GET | `/api/gallery` | — | 输出图片列表（含 `width/height/size/mtime/upscale_max`）与 `hidden` |
| GET | `/api/status` | — | ComfyUI 在线状态、队列数与设备名 |
| GET | `/api/progress` | `?prompt_id=` | `{ok, progress:{value,max,ts} \| null}` |
| GET | `/api/state` | — | favorites、prefs、lora_names/notes/categories/triggers |
| GET | `/api/prompts` | — | 提示词库 |
| GET | `/api/image_params` | `?path=` | 单图参数快照（含递归 `source`；无快照时回退 PNG tEXt/zTXt 的 `prompt` 元数据） |
| GET | `/api/image` | `?path=&download=1` | 返回 `ComfyUI/output` 中的图片（防路径穿越） |
| GET | `/api/active_job` | — | 查询最近任务（`jobs` 表最新一条）：`state` 为 `none/unknown/running/step_done/finished/done/lost`；`unknown` 表示 ComfyUI 不可达，此时不删除任务记录 |
| POST | `/api/favorites` | `{favorites:[names]}` | 全量替换收藏 |
| POST | `/api/prefs` | `{prefs:{k:v}}` | upsert 字符串偏好（key≤60、value≤300） |
| POST | `/api/preset_update` | `{file, edits}` | 校验、应用 edits 并写回 `workflows/*_api.json`，返回最新 `fields` |
| POST | `/api/preset_create` | `{from?, group?, name, edits?}` | 新建预设文件；`from` 为模板工作流或 `group` 用内置模板；可选 `edits` 一次校验并写入（失败不会生成文件），全程持有 `WORKFLOW_LOCK` |
| POST | `/api/preset_loras` | `{file, loras}` | 旧接口，仅更新 LoRA 链（前端已不使用，保留兼容） |
| POST | `/api/lora_names`、`/api/lora_notes`、`/api/lora_categories`、`/api/lora_triggers` | `{name, ...}` | 写 LoRA 自定义元数据；空值删除记录；分类须在 `LORA_CATEGORIES` 中 |
| POST | `/api/lora_delete` | `{name, delete_file}` | 隐藏或删除 LoRA 文件并从引用它的预设移除 |
| POST | `/api/lora_restore` | `{name}` | 取消隐藏 |
| POST | `/api/workflow_delete` | `{file, delete_file}` | 隐藏或删除预设（含同名 `_ui.json`）并清理默认 prefs |
| POST | `/api/workflow_restore` | `{file}` | 取消隐藏 |
| POST | `/api/image_delete` | `{names:[...], delete_file}` | 隐藏或永久删除输出图片（同时清理参数/收藏记录） |
| POST | `/api/image_restore` | `{names:[...]}` | 恢复被隐藏的图片 |
| POST | `/api/images_zip` | `{names:[...]}` | 把最多 500 个输出图片打包为 `EasyImage_YYYYmmdd_HHMMSS.zip` 返回（内存打包、ZIP_STORED） |
| POST | `/api/prompt_save` | `{id?, title, prompt, negative}` | 新增/更新提示词（prompt 必填，上限 20000/4000/80，最多 500 条） |
| POST | `/api/prompt_delete` | `{id}` | 删除提示词 |
| POST | `/api/snapshot_bind` | `{prompt_id, images}` | 把 `pending_params` 绑定到 `image_params` |
| POST | `/api/generate` | `{file?, group?, edits, client_id?, job?}` | 提交生成（`client_id` 当前未使用，服务端固定 `PROGRESS_CLIENT_ID`）；成功后保存快照并 `_save_job(body.job, prompt_id, "generate", total)`，返回 `{prompt_id, job_id, number}`；`job` 含 `id/split/plan` 供批量恢复 |
| POST | `/api/upscale` | `{filename, long_edge, model?, client_id?}` | 提交放大任务（多轮按模型倍率 + ImageSharpen），记录 `kind:"upscale"` 快照与 `jobs`，返回 `{prompt_id, job_id, width, height, model, prefix, passes, sharpen}` |
| POST | `/api/job_clear` | `{id}` | 删除指定任务记录（前端完成/失败/中断后调用） |
| POST | `/api/comfy/start` | — | 启动 ComfyUI（要求 `VENV_PYTHON` 存在，轮询 180s） |
| POST | `/api/comfy/restart` | — | 停止 8188 监听进程后重新启动 |
| ANY | `/comfy/*` | — | 代理到 `COMFY_URL`（仅允许 `PROXY_ALLOW` 首段，拒绝 `..`；`POST /comfy/interrupt` 被前端用于中断） |

## 6. SQLite（`panel/data/panel.db`）

`init_db()` 建表（全部 `CREATE TABLE IF NOT EXISTS`），表结构：

| 表 | 主键 / 列 | 用途 |
|---|---|---|
| `favorites` | `name PK, created_at` | 收藏图片相对路径 |
| `prefs` | `key PK, value` | 面板偏好（字符串） |
| `lora_names` / `lora_notes` / `lora_categories` / `lora_triggers` | `name PK, 对应列` | LoRA 自定义名称/说明/分类/触发词，key 为 posix 相对路径 |
| `prompts` | `id AUTOINCREMENT, title, prompt, negative, created_at, updated_at` | 提示词库 |
| `pending_params` | `prompt_id PK, params JSON, created_at` | 已提交未认领的参数快照（TTL 24h，惰性清理） |
| `image_params` | `name PK, params JSON, created_at` | 输出图片参数快照 |
| `jobs` | `id PK, prompt_id, kind, total, meta JSON, created_at, updated_at` | 最近生成/放大任务与批量续跑计划；保存时清理 24h 前记录 |
| `hidden_loras` | `name PK, hidden_at` | 被隐藏（不删文件）的 LoRA |
| `hidden_workflows` | `file PK, hidden_at` | 被隐藏的工作流文件名 |
| `hidden_images` | `name PK, hidden_at` | 被隐藏的输出图片路径 |

`init_db()` 在 `lora_names/notes/categories/triggers` 表为空时写入 `DEFAULT_LORA_*`（键为 `models/loras` 下 posix 相对路径）；`LEGACY_LORA_NOTES` 用于把旧默认说明替换为新版说明（仅当当前值等于旧文本）。这些默认元数据不会检查文件是否存在，用户下载同名 LoRA 后即可自动对应。

## 7. 硬编码约定与已知限制（改代码前必读）

- **路径校验**：`files._model_exists` 拒绝绝对路径、盘符/冒号、空段及 `.`/`..` 段，并在 `resolve()` 后确认仍在 `MODELS_DIR/<subdir>` 内；`files._workflow_path`、`files._normalize_output_name`、`files._resolve_output_file` 同样拒绝盘符与越界段。`files._delete_file_flag(body)` 要求 `delete_file` 严格为布尔值（缺少为 false，其他类型返回 400）。
- **路径**：统一定义在 `panel/config.py`（`PANEL_DIR`、`ROOT = PANEL_DIR.parent`、`WORKFLOW_DIR = ROOT/workflows`、`COMFY_DIR = ROOT/ComfyUI`、`DB_PATH = PANEL_DIR/data/panel.db`、`TEMP_DIR = ROOT/temp`）；模块内通过 `config.X` 访问，便于测试替换。
- **内置模板模型名**（`_builtin_template`）：Krea 2 用 `krea2_turbo_fp8_scaled.safetensors` + `qwen3vl_4b_fp8_scaled.safetensors` + `qwen_image_vae.safetensors`；RedMix 3.0 用 `Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors`；Illustrious 分支用 `Illustrious-XL-v2.0.safetensors`（历史兼容，文档不涉及，示例也不提供）。分组识别依赖这些文件名中的 `krea2`/`redmix` 子串。
- **Windows/AMD 假设**：`api_comfy_start` 要求 `VENV_PYTHON = COMFY_DIR/.venv/Scripts/python.exe`，设置 `PYTHONUTF8=1` 与 `HIP_VISIBLE_DEVICES=1`，启动 `main.py`；`_comfy_listening_pids` 调 `netstat -ano -p TCP`，`_comfy_stop` 调 `taskkill /PID ... /T /F`；`createflags` 为 Windows 专用。Linux/非 `.venv` 环境下这些功能会失败。
- **放大模型优先项**：`scan_upscale_models` 返回 `upscale_models/*.safetensors`；`api_workflows().default_upscale_model` 与 `api_upscale` 都优先文件名含 `ultrasharpv2_lite` 的项，否则第一个；倍率从文件名 (`4x`/`x4`) 推断，无匹配按 2x，最多 2 轮。
- **任务恢复判定**：`api_active_job` 只有 history 与 queue 两次请求都成功时才返回 `step_done`/`finished`/`lost` 并删除记录；任一失败返回 `unknown` 保留记录。前端 `resumeActiveJob` 开始时先置 `state.busy=true` 禁用生成按钮，避免恢复查询期间重复提交。
- **前端兼容性**：`index.html` 只加载 `/style.css` 与 `<script type="module" src="/js/main.js">`；`handler.py` 的 `_dispatch` 对 `/style.css` 与 `/js/*.js` 放行（经 `_static` 做目录越界校验），新增静态路径需同步改路由。模块存在循环依赖（`studio → gallery ↔ jobs → manage → studio`、`gallery ↔ jobs` 等），只允许在事件回调/运行时调用对方导出的函数，不要在模块顶层立即调用导入函数；各模块顶层只注册 DOM 事件与常量。`server.py` 的 `panel/static` 之外不暴露文件。
- **安全校验**：所有来自请求的文件名/路径都经过 `_normalize_output_name`、`_resolve_output_file`、`_workflow_path`、`_model_exists` 等，修改时不要绕过这些校验（禁止绝对路径、`..`、盘符、越界）。
- **服务只监听 127.0.0.1**；不要改为对外网卡，除非用户明确要求并评估风险。
- **示例工作流与默认元数据**：`workflows/` 里只有 `27_krea2_基础通用`、`28_krea2_redmix3_基础通用` 两个示例预设被 git 跟踪（其余工作流文件与后续新增文件被 `.gitignore` 忽略）；`DEFAULT_LORA_*` 中的键（`Krea2/...`、`WutheringWaves/...`、`MushokuTensei/...`）与 README 的 LoRA 目录表保持一致。
- **删除语义**：所有 `*_delete` 接口通过 `delete_file` 布尔值区分「隐藏」与「永久删除」，保持此约定，不要在未确认时执行 `delete_file: true`。
- **Krea 2 负向**：使用 `ConditioningZeroOut`，`parse_workflow` 返回 `negative: null`；前端 `renderPreset`/`collectEdits` 依赖这一点，不要强行给 Krea 2 流程加负向节点。

## 8. 修改指引

- **加后端接口**：写 `api_xxx(body)`（校验 `isinstance(body, dict)`，抛 `ApiError(400/404, 中文错误)`）→ 在 `Handler._dispatch` 的 GET/POST 分支加路由 → 前端用 `fetchJson`/`postJson`。新增表写进 `init_db()`。
- **加预设字段**：`parse_workflow` 返回 → `PRESET_EDIT_KEYS` 加键 → `apply_edits` 写回 → `_snapshot_from_graph` 记录 → 前端 `renderPreset`/`collectEdits`/工作流弹窗 `wfDraftFromPreset`/`readWfEdits` 同步。`api_update_preset` 只用 `PRESET_EDIT_KEYS` 过滤后的 edits。
- **加 UI**：`index.html` 加带唯一 `id` 的元素 → 在 `panel/static/js/` 对应模块（`studio.js` 创作台、`gallery.js` 画廊/参数、`manage.js` 管理弹窗、`jobs.js` 进度/生成）用 `$("id")` 绑定并补 `import`；跨模块导出用 `export function`/`export var`。渲染到 `innerHTML` 必须 `esc()`。样式放 `style.css`，优先复用现有变量与组件类。
- **改默认模板/LoRA 元数据**：默认模板只改 `_builtin_template`（经 `/api/workflows.templates` 下发）；`GROUP_SUBS` 的显示文案、README 示例预设表仍需按需同步；`PRESET_LABELS` 按文件名映射中文标签，否则 `_preset_label` 用 `编号 · 文件名`。
- **完成后**：按第 2 节检查；改动涉及文件读写/删除时确认在仓库目录或 `<ROOT>` 下且不覆盖用户未提交修改。
