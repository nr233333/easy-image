# AGENTS.md

本文件面向在本仓库工作的**所有 AI 代理与模型**：Codex 等能直接读取 `AGENTS.md` 的代理可直接遵循；使用专属指令文件的工具（如 Claude Code、Cursor、GitHub Copilot 等）先按第 2 节把本文件转换到自己的指令文件再执行。人类使用文档见 [README.md](README.md)。本文件包含：AI 通用规则（第 2 节）、面向零基础用户的首次部署向导（第 3 节），以及代码结构、数据流、硬编码约定与修改验证方式（第 4–10 节）。

## 1. 仓库定位与边界

- 本仓库是 **Easy Image** 本地生图面板：一个纯 Python 标准库 + 原生 HTML/CSS/JS 的本地 Web 应用，作为 ComfyUI 的前端，面向 Krea 2 / Krea 2 RedMix 3.0 文生图与 2K/4K 放大。
- 仓库只包含 `panel/`、示例 `workflows/*.json`、文档；**不包含** ComfyUI、模型、LoRA。不要向仓库添加模型文件、数据库、日志或生成图片。
- 用户环境与开发基准是 Windows 10/11 + AMD GPU（ROCm），但这只是文档基准；首次部署时先检测用户实际硬件再适配（见第 2、3 节），代码中的平台限制见第 9 节。
- `panel/server.py` 仅使用 Python 标准库（`http.server`、`sqlite3`、`urllib`、`socket` 等）。**未经明确要求不要引入第三方依赖或构建工具**；前端也没有打包步骤。
- UI 文案、错误提示、注释使用中文。
- `AGENTS.md` 是唯一入库维护的代理说明；AI 专属指令文件（如 `CLAUDE.md`）由代理按第 2 节生成，位于 `.gitignore` 忽略范围内，不要提交。模型文件名、路径、下载链接、大小与 SHA256 以 `README.md` 为准，本文件第 3 节的 LoRA 清单与 README 保持同步。

## 2. 给 AI 代理的通用规则（所有 AI 适用）

无论你是 Codex、Claude Code、Cursor、GitHub Copilot 还是其他 AI 助手，在本仓库工作时都必须遵守以下规则：

- **转换为你的指令文件**：能直接读取 `AGENTS.md` 的代理（如 Codex）可直接遵循本文件。如果你的工具使用自己的指令文件（例如 Claude Code 读取仓库根目录的 `CLAUDE.md`、Cursor 读取 `.cursor/rules/`、GitHub Copilot 读取 `.github/copilot-instructions.md`），请先把本文件（至少本节与第 3 节）完整转换/写入对应位置，之后按转换后的文件执行；如果该文件已存在，保留已有内容并把本文件要点合并进去，不要直接覆盖。这些生成的专属文件已被 `.gitignore` 忽略，不要提交到 git。
- **优先回答用户的问题**：用户只是在提问（或消息带有问号）时，先直接回答，不要改动任何文件或执行操作。
- **面向小白、中文沟通**：假设用户不懂 ComfyUI、模型、LoRA、虚拟环境等概念，用通俗中文解释；每次只讲一件事，说明现在在做什么、为什么。
- **每一步操作先说明并等用户确认**：做任何安装、下载、修改之前，先说明要做什么、需要下载/安装哪些文件、各自大概多大、预计耗时多久，等用户明确确认后再动手（用户回复「继续」即视为确认本阶段）。阶段内的连续命令不必逐条打断，但以下情况必须再次确认：下载单个超过 1 GB 的文件、删除或覆盖已有文件、修改本目录之外的内容。
- **能自动做的不要让用户做**：搜索、下载、建目录、写文件、启停服务、运行测试等由 AI 在本目录内完成；只有必须由人操作的事（登录账号、扫码、开启梯子、输入 Token、安装系统级软件）才请用户操作，并给出具体步骤。
- **目录红线**：所有文件读写、下载、安装、命令执行都只能在本仓库根目录（`<ROOT>`，作者环境为 `d:\VibeCoding\image`）内进行。需要操作本目录之外（装全局软件、改系统环境变量、写 C 盘、操作其他目录）必须先征求用户同意。临时文件、下载缓存、日志一律放 `temp/`；下载工具的缓存目录也要指向 `temp/`（如 pip 用 `--no-cache-dir` 或 `PIP_CACHE_DIR=<ROOT>/temp/pip_cache`，Hugging Face 工具设 `HF_HOME=<ROOT>/temp/hf_home`）。
- **下载前先测连通性和速度**：先用 HEAD 或小范围请求测试目标地址（超时 10–15 秒），把连通情况、下载速度、文件大小、预计耗时告诉用户，等用户确认后再正式下载。下载使用支持断点续传的方式（如 `curl -L -C -`），完成后核对文件大小与 SHA256（校验值见 README）。
- **连不上时的处理顺序**：先提示用户可能需要「梯子」（代理/VPN），询问用户有没有、能否开启或提供代理地址；用户有梯子时用系统代理或用户提供的代理地址（只作为当次命令的环境变量，绝不写入仓库文件或日志）。用户没有梯子时再尝试国内镜像（Hugging Face 文件把 `huggingface.co` 换成 `hf-mirror.com`；Civitai 没有稳定的国内镜像，要如实告诉用户）。仍然不通就暂停并汇报尝试过的方法与报错，最多重试 2 次，不要反复尝试。
- **不臆造**：不确定的下载链接、版本号、文件大小、参数，先查 `README.md`、项目文件或模型页面；查不到就告诉用户「以模型页为准」或询问用户，不要编造。
- **安全与隐私**：API Token、代理地址、Cookie 等凭证只用于当次命令，不写入任何仓库文件、日志或提交；不运行来源不明的脚本；不上传用户的任何内容；面板只监听 `127.0.0.1`；不绕过项目已有的路径校验和错误处理。
- **按实际硬件适配**：先检测用户的显卡型号、显存与磁盘空间，再选择安装方案（AMD 显卡走 ROCm 路线的 PyTorch，NVIDIA 显卡走 CUDA 路线的 PyTorch），不要把作者环境（Windows + AMD RX 6800 XT）硬套给不匹配的机器。
- **阶段结束要汇报**：每完成一个阶段，向用户汇报做了什么、文件放在哪、大小、校验或测试结果、下一步要做什么以及需要用户决定的事项。

## 3. 首次部署向导（面向零基础用户）

用户第一次克隆本仓库后，按以下阶段逐步引导完成部署。每个阶段开始前都要按第 2 节规则先说明并等待用户确认。

### 3.1 目录布局（保持不变）

```text
<ROOT>/                     本仓库根目录（作者环境为 d:\VibeCoding\image）
├─ panel/                   面板源码（随仓库克隆自带）
├─ workflows/               工作流预设（随仓库克隆自带示例）
├─ ComfyUI/                 需要安装的 ComfyUI，不能改名、不能换位置
│  ├─ .venv/                Python 虚拟环境（面板「启动」与启动脚本依赖此路径）
│  └─ models/
│     ├─ diffusion_models/
│     ├─ text_encoders/
│     ├─ vae/
│     ├─ loras/
│     └─ upscale_models/
├─ temp/                    日志、下载缓存、临时文件
├─ start_comfyui.bat        启动 ComfyUI（Windows）
└─ 启动EI面板.bat           启动面板（Windows）
```

不要把 ComfyUI 或模型装到本目录之外；`ComfyUI/`、`models/`、`panel/data/`、`temp/`、`python/` 均被 `.gitignore` 忽略，不需要提交。

### 3.2 阶段 0：环境自检（只读，不修改任何东西）

先检查并向用户汇报：

- 操作系统（Windows 10/11 或其他）、CPU/内存；
- 显卡型号与显存（如 PowerShell `Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM`；NVIDIA 可试 `nvidia-smi`）；
- 磁盘剩余空间：基础部署约需 25–30 GB（ComfyUI 依赖约 5–8 GB + 基础模型约 17.5 GB），再选 LoRA/RedMix 还需更多，建议剩余 ≥ 40 GB；
- 是否已安装 Python 3.10+（推荐 3.12）与 git；
- `ComfyUI/` 下是否已有 `main.py`、`.venv`、模型文件（已存在则跳过对应步骤）；
- 当前能否联网。

然后给出推荐方案、需要下载的清单和总大小、预计耗时，等用户确认。

### 3.3 阶段 1：安装 ComfyUI

- 若 `ComfyUI/main.py` 已存在且 `.venv` 可用，直接跳到「启动验证」。
- 否则在 `<ROOT>` 内克隆官方仓库：`git clone https://github.com/Comfy-Org/ComfyUI.git ComfyUI`（实测版本 `v0.49.0`，需要支持 `CLIPLoader type=krea2`；最新版不兼容时检出 `v0.49.0`）。网络不通按第 2 节连通性/梯子/镜像规则处理。
- 在 `ComfyUI/.venv` 创建虚拟环境（推荐 Python 3.12；系统没有可用 Python 时可使用 `启动EI面板.bat` 下载的便携版 `python/`，或询问用户安装 Python）。
- 在 `.venv` 内按显卡安装 PyTorch，再安装 `ComfyUI/requirements.txt`：
  - **AMD 显卡**：参照 `ComfyUI/docs/installation.md` 的 "AMD GPUs (Windows, ROCm 10.0)" 路线。作者环境为 RX 6800 XT（RDNA2 / gfx1030）、Python 3.12.10、PyTorch `2.13.0+rocm10.0.0`；请按用户实际 AMD 型号与架构选择官方对应的 ROCm 轮子。禁止安装 NVIDIA 驱动/CUDA 版 PyTorch，也不要混装 DirectML / Vulkan 后端。
  - **NVIDIA 显卡**：按 ComfyUI 官方文档安装对应版本的 CUDA 版 PyTorch。
  - **其他硬件**：按 ComfyUI 官方文档选择 CPU 或 macOS 方案。
- 自定义节点（`ComfyUI/custom_nodes/`）：作者环境装有 ComfyUI-GGUF、ComfyUI-Lora-Manager、rgthree-comfy，均非必需，询问用户是否需要再安装。
- 根据实际显卡数量调整 `HIP_VISIBLE_DEVICES`（用户已授权）：多张 AMD 卡时设为要使用的卡号；只有一张 AMD 卡时改为 `0` 或删除该设置；NVIDIA 机器该变量无效，可删除。保持三处一致：`start_comfyui.bat`、`启动EI面板.bat`、`panel/comfy.py` 的 `api_comfy_start`。
- **启动验证**：在 `<ROOT>` 运行 `start_comfyui.bat`（或 `ComfyUI\.venv\Scripts\python.exe ComfyUI\main.py`，输出重定向到 `temp/comfyui_start_deploy.log`），等待 8188 就绪，检查日志出现设备信息（AMD 应含类似 `Device: cuda:0 AMD Radeon ... : native`、`AMD arch: gfx1030` 的行），并确认 `http://127.0.0.1:8188` 可访问。失败先读日志定位，最多修复尝试 2 次，仍失败就暂停汇报。

### 3.4 阶段 2：下载基础模型（优先，必装）

必须先把基础三件套下完，面板的 Krea 2 预设才能使用。文件名与相对路径必须完全一致，放到 `ComfyUI/models/` 对应目录；下载前按第 2 节先测速并告知用户大小与耗时：

| 放置路径（相对 `ComfyUI/models/`） | 用途 | 大小 | 下载 |
|---|---|---|---|
| `diffusion_models/krea2_turbo_fp8_scaled.safetensors` | Krea 2 主模型（Turbo，推荐 8 步） | 约 12.2 GiB | [Hugging Face · Comfy-Org/Krea-2](https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_turbo_fp8_scaled.safetensors) |
| `text_encoders/qwen3vl_4b_fp8_scaled.safetensors` | 文本编码器（`CLIPLoader type=krea2`） | 约 4.9 GiB | [Hugging Face · Comfy-Org/Krea-2](https://huggingface.co/Comfy-Org/Krea-2/resolve/main/text_encoders/qwen3vl_4b_fp8_scaled.safetensors) |
| `vae/qwen_image_vae.safetensors` | VAE | 约 242 MiB | [Hugging Face · Comfy-Org/Krea-2](https://huggingface.co/Comfy-Org/Krea-2/resolve/main/vae/qwen_image_vae.safetensors) |

- 三件合计约 17.4 GiB。SHA256 校验值见 README「下载底模与配套模型」，下载完成后用 `certutil -hashfile <文件> SHA256`（Windows）或 Python 核对。
- Hugging Face 打不开时按第 2 节规则处理（可换 `hf-mirror.com`）。
- **可选**：Krea 2 RedMix 3.0 底模 `diffusion_models/Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors`（约 12.2 GiB，Civitai 下载，可能需要登录/Token，[模型页](https://civitai.com/models/958009?modelVersionId=3139241)）；不下载不影响 Krea 2 基础预设。2K/4K 放大可选安装 `upscale_models/` 下任意 ComfyUI 兼容放大模型（如作者使用的 `2x-AnimeSharpV4_RCAN.safetensors`）。这两项都先询问用户是否需要。

### 3.5 阶段 3：LoRA（可选，由用户选择）

LoRA 均为可选，示例预设 `27_krea2_基础通用`、`28_krea2_redmix3_基础通用` 不依赖任何 LoRA。把下面完整清单展示给用户，让用户自行挑选后再下载；放好后放进 `ComfyUI/models/loras/` 对应子目录可自动匹配面板内置的中文名称、触发词与说明。

| 路径（相对 `ComfyUI/models/loras/`） | 名称/说明 | 大小 | 下载 |
|---|---|---|---|
| `Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.3.safetensors` | **★ 推荐** 极光旧梦 1.3（电影感暖调光影 + 半写实，v1.3 修复服饰缺陷与阴阳脸；无触发词，靠长段落提示词；推荐权重 1.0，1.0–1.5 微调） | 约 872 MiB | [Civitai](https://civitai.com/api/download/models/3518667?fileId=3436343) / [Hugging Face](https://huggingface.co/wangyunf/AURORAL-Nostalgia) |
| `Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors` | 极光旧梦 1.1（旧版；推荐优先选 1.3；权重 1.0） | 约 872 MiB | [Civitai](https://civitai.com/models/3001800?modelVersionId=3428650) / [Hugging Face](https://huggingface.co/wangyunf/AURORAL-Nostalgia) |
| `Krea2/krea2_auroraMist(极光雾梦)-AURORAL-1.0_r64.safetensors` | 极光雾梦 v1.0 r64（二次元特调 + 面光优化；无触发词；权重 1.0，0.8–1.5 微调；不能与极光旧梦同时加载） | 约 436 MiB | [Civitai](https://civitai.com/models/3093360?modelVersionId=3531732) |
| `Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors` | 写实增强 Anime in Real（二次元角色 + 真实摄影背景；触发词 `Kani2reR`；权重 0.6–1.0） | 约 218 MiB | [Civitai](https://civitai.com/models/1979448?modelVersionId=3341474) |
| `Krea2/ba_style_krea2_v1.safetensors` | BA（蔚蓝档案）画风（权重 0.7–0.8） | 约 219 MiB | [Civitai](https://civitai.com/models/2284180?modelVersionId=3093638) |
| `Krea2/z3zz4-k2-4_c1-st5000.safetensors` | Z3ZZ4 精致二次元画风（权重 0.3–0.5） | 约 448 MiB | [Civitai](https://civitai.com/models/2771337?modelVersionId=3120222) |
| `Krea2/krea2-masterpieces-v51.safetensors` | 杰作风格（触发词 `masterpiece, very aesthetic`；Turbo 推荐 1.5，配方 0.4–0.6） | 约 205 MiB | [Civitai](https://civitai.com/models/929497?modelVersionId=3077110) |
| `Krea2/detail_slider_krea2_loraholic.safetensors` | 细节滑块（无触发词；权重 -2…+2，常用 +0.2~+0.4） | 约 21 MiB | [Hugging Face](https://huggingface.co/INFOMSG/detail_slider_krea2_loraholic) |
| `Krea2/m87_lora_v1.safetensors` | M87 通用审美增强（无触发词；权重 0.4–0.5） | 约 218 MiB | [Civitai](https://civitai.com/models/2761579?modelVersionId=3107943) |
| `Krea2/rda v1.2.safetensors` | RDA 真实细节二次元（无触发词；权重 0.3–0.5） | 约 224 MiB | [Civitai](https://civitai.com/models/2969802?modelVersionId=3381693) |
| `Krea2/K2-CG.safetensors` | 数字 CG（厚涂写实 CG 质感 + 原创角色；无触发词；权重 0.8–1.0，先试 0.9） | 约 224 MiB | [Civitai](https://civitai.com/api/download/models/3430727?fileId=3326553) |
| `Krea2/Mrpopo's retro anime_s050.safetensors` | 复古动漫风格（触发词 `retro`；权重 1.0，可试 1.2–1.5） | 约 218 MiB | [Civitai](https://civitai.com/api/download/models/3412316?fileId=3304637) |
| `Krea2/fedor_bypass.safetensors` | Fedor 过滤绕过（工具类，非画风；无触发词；权重 3–5） | 约 1 MiB | [Civitai](https://civitai.com/models/2746817?modelVersionId=3089754) |
| `Krea2/Krea2_Lumen.safetensors` | Lumen 动漫赛璐珞 + 电影级光影（无触发词；单用 1.0，叠风格 0.6–0.8；euler/simple 10 步 CFG 1） | 约 218 MiB | [Civitai](https://civitai.com/models/3089099?modelVersionId=3525429) |
| `WutheringWaves/feixue_k2_2250.safetensors` | 绯雪角色（Krea 2；提示词以 `Feixue (Hiyuki) from Wuthering Waves` 开头；推荐权重 0.85） | 约 218 MiB | [Civitai](https://civitai.com/models/3073265?modelVersionId=3501413) |
| `WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors` | 绯雪 2D 皮肤（Krea 2；触发词 `hiyuki_wuwa`；权重 0.75–1.0） | 约 218 MiB | [Civitai](https://civitai.com/models/3072563?modelVersionId=3500365) |
| `WutheringWaves/shorekeeper_wuwa_lr14_mi308x.safetensors` | 守岸人（Krea 2；触发词 `shorekeeper_wuwa`；原皮权重 0.90–1.0，私服或叠强画风 0.85–0.95） | 约 218 MiB | [Civitai](https://civitai.com/models/3091980?modelVersionId=3529664) |
| `WutheringWaves/anna_krea2_fp8_tanger.safetensors` | 安娜原皮 + 二阶段（Krea 2；触发词 `anna (wuthering waves), def style`，二阶段改 `super style`；权重 0.8–1.0） | 约 109 MiB | [Civitai](https://civitai.com/models/3089098?modelVersionId=3525426) |
| `WutheringWaves/qingxiao_krea2_v1.safetensors` | 清宵（Krea 2；触发词 `qingxiaowuwa` 自带发色瞳色额印流云角；原皮 `white dress, white thighhighs, hair stick, hair ornament, earrings, sword, holding sword, sword fingers`；可换装；权重 1.0，0.85–1.0） | 约 218 MiB | [Civitai](https://civitai.com/models/2864632?modelVersionId=3263500) |
| `WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors` | 爱弥斯三形态（Krea 2；触发词 `Aemeath, LittleAme, AcademyAme`；权重 0.75–0.85） | 约 224 MiB | [Civitai](https://civitai.com/api/download/models/3519599?fileId=3437566) |
| `WutheringWaves/Cartethyia&Fleurdelys_krea2_fp8_tanger.safetensors` | 卡提希娅 & 芙露德莉斯（Krea 2；触发词 `Cartethyia (wuthering waves), Fleurdelys (wuthering waves)`；建议 0.8–1.0 起试） | 约 109 MiB | [Civitai](https://civitai.com/api/download/models/3436893?fileId=3334022) |
| `MushokuTensei/roxy-k2-01_c1-st5000.safetensors` | 洛琪希角色（Krea 2；触发词 `roxy`；权重 0.9） | 约 224 MiB | [Civitai](https://civitai.com/models/3065506?modelVersionId=3490221) |
| `MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors` | 希露菲叶特角色（Krea 2；触发词 `sylphiette`；权重 0.85） | 约 224 MiB | [Civitai](https://civitai.com/models/3065492?modelVersionId=3490202) |

- 极光旧梦有 1.1 与 1.3 两个版本，**默认推荐 1.3**；用户只要一个时选 1.3。
- 极光雾梦（AURORAL Mist）是极光系列二次元特调，画二次元/日系选它，要电影感/半写实选极光旧梦；两者**不能同时加载**。
- **让用户选择下载方式**：用户选定要装的 LoRA 后，询问「自己下载」还是「让 AI 下载」（可统一选择，也可逐个指定）：
  - **让 AI 下载**：Civitai 文件通常需要登录，先教用户获取 API Token：登录 [Civitai](https://civitai.com) → 点击右上角头像 → Account settings（账号设置）→ API Keys → 生成/复制 API Key。请用户提供 Token 后，仅在当次下载命令中以 `Authorization: Bearer <token>` 请求头使用（作为临时环境变量传入，绝不写入任何仓库文件、日志或提交，也不要让用户把 Token 发到公开场合）。Hugging Face 的公开文件不需要 Token。下载前按第 2 节测连通性、速度并等用户确认，下载后核对大小与 SHA256（README 的「LoRA SHA256 校验值」；1.3 等较新文件若无校验值，至少确认文件大小一致）。若 Civitai 返回 401/403，说明 Token 无效/缺失或该文件需要更高权限，请用户重新核对 Token 或改为自行下载。
  - **用户自己下载**：把所选 LoRA 的下载链接（上表的 Civitai / Hugging Face 页面或直接下载链接）、必须保持的文件名和放置路径 `ComfyUI/models/loras/<子目录>/<文件名>` 整理给用户；用户放好后回复 AI，AI 再检查文件是否存在、大小/SHA256 是否一致，并确认面板能识别。
- 下载/放入对应子目录（`Krea2/`、`WutheringWaves/`、`MushokuTensei/`）；其他目录也能在面板手动添加，但无法自动匹配内置元数据。

### 3.6 阶段 4：启动面板与验收

1. 运行冒烟测试（按第 4 节第 1 条），应为全部通过。
2. 运行 `启动EI面板.bat`（或 `ComfyUI\.venv\Scripts\python.exe panel\server.py --open`），确认浏览器打开 `http://127.0.0.1:8765/`，页面右上角显示「ComfyUI 在线」，左侧出现底模分组与可用预设（基础三件套就位后应有 `27_krea2_基础通用`）。
3. 询问用户是否要生成一张测试图（会占用显存与时间，先确认）；确认后使用默认参数生成，检查 `ComfyUI/output/` 出现图片且面板「近期作品」显示。
4. 告诉用户日常使用方式：以后只需双击 `启动EI面板.bat`；详细操作见 README「使用教程」。
5. 若失败，先看 `temp/comfyui_start_panel.log`、`temp/comfyui_start_deploy.log` 与 ComfyUI 控制台报错定位；最多修复尝试 2 次，仍失败就暂停并汇报。

## 4. 运行与验证

（以下为已完成部署后的运行与开发验证；首次部署按第 3 节操作。）

依赖目录结构（`server.py` 用 `Path(__file__).parent.parent` 推导）：
- `<ROOT>/panel/`：本仓库 `panel/`
- `<ROOT>/ComfyUI/`：ComfyUI 安装目录（模型在 `ComfyUI/models/`，输出在 `ComfyUI/output/`）
- `<ROOT>/workflows/`：工作流预设 `*_api.json`
- `<ROOT>/temp/`：自动生成的日志目录

启动面板（无需安装依赖）：

```bat
ComfyUI\.venv\Scripts\python.exe panel\server.py --open
```

`panel/server.py` 默认监听 `127.0.0.1:8765`，连接 ComfyUI 的 `http://127.0.0.1:8188`（`config.COMFY_URL`）；`--port`、`--open`、`--no-reload` 为启动参数。默认由父进程监督、子进程提供服务：监听 `panel/*.py`（不含 `test_*.py`）变更，在无进行中请求且 ComfyUI 队列空闲 3 秒后重启子进程，不中断正在跑图的任务；`--no-reload` 关闭。

本项目有纯标准库的冒烟测试 `panel/test_smoke.py`（不启动 ComfyUI、不访问网络；测试临时目录建在 `temp/` 下并自动清理，不改 `panel/data/panel.db`）。修改后的验证：

1. 运行 `PYTHONUTF8=1 ComfyUI/.venv/Scripts/python.exe -m unittest discover -s panel -p "test_*.py" -v`（无 venv 时用任意 Python 3.10+）。
2. 语法检查：`python -m compileall -q panel`；前端 ES 模块用 `for f in panel/static/js/*.js; do node --input-type=module --check < "$f"; done`（或 PowerShell 等价的逐文件 `node --input-type=module --check`）。浏览器端可起服务后用 Chrome/Edge 无头加载页面并检查控制台异常。
3. 启动 `python panel/server.py`，逐项请求 `GET /api/state`、`/api/workflows`、`/api/models`、`/api/gallery`、`/api/status`，确认返回 `{"ok": true, ...}` 或预期结构。
4. 涉及生成的改动：需实际启动 ComfyUI 出图检查，或至少检查工作流 JSON 可被 `parse_workflow` 解析、提交 `/prompt` 成功；不要未经用户要求运行耗显存的大任务。
5. 手动回归关注：预设切换、LoRA 开关/权重、生成与进度/中断、刷新后的草稿恢复与任务续跑、2K/4K 放大（多轮+锐化+按钮隐藏）、参数快照与「放到创作台」、收藏、提示词库、LoRA/工作流隐藏与删除、图片对比与参数对比（含 LoRA 链）、批量收藏/下载 ZIP/删除/隐藏、深浅色、设置项。
6. 不要为了让检查通过而删除校验逻辑或降低错误处理标准。

## 5. 文件地图

后端已按职责拆分在 `panel/` 同目录模块中（`server.py` 以脚本运行，`sys.path[0]` 即 `panel/`，模块间用 `import config` 等普通 import）：

- `panel/server.py`：入口 `main()`（解析 `--port/--open/--no-reload`；默认 `_supervise` 父进程拉起 `_serve` 子进程，`_start_reload_watcher` 监听 `panel/*.py` 变更，经 `handler.ACTIVE_REQUESTS` / `handler.LAST_ACTIVE_AT` 与 ComfyUI `/queue` 判定空闲后以退出码 75 触发重启；子进程执行 `db.init_db()`、`comfy.ensure_progress_client()`、启动 `ThreadingHTTPServer` 并打印启动提示）。
- `panel/config.py`：路径与常量（`PANEL_DIR`、`ROOT`、`WORKFLOW_DIR`、`COMFY_DIR`、`MODELS_DIR`、`OUTPUT_DIR`、`INPUT_DIR`、`TEMP_DIR`、`VENV_PYTHON`、`DB_PATH`、`COMFY_URL`、`OPENER`、`MAX_REQUEST_BYTES`、`MAX_ZIP_BYTES`、`WORKFLOW_LOCK`、`JOB_TTL`、`IMAGE_EXTS`、`MODEL_EXTS`、`PROXY_ALLOW`、`STATIC_TYPES`、`SAMPLERS`、`SCHEDULERS`、`GROUP_ORDER`）。**测试会改 `config.DB_PATH/WORKFLOW_DIR/OUTPUT_DIR`**，各模块必须通过 `config.X` 动态读取这些路径，不要 `from config import DB_PATH`。
- `panel/defaults.py`：`PRESET_LABELS`、`DEFAULT_LORA_NAMES/NOTES/TRIGGERS/CATEGORIES`、`LEGACY_LORA_NOTES`、`LORA_CATEGORIES`。
- `panel/errors.py`：`ApiError`、`ComfyUnavailable`。
- `panel/files.py`：安全路径与文件工具 `_model_exists`、`_workflow_path`、`_read_workflow_json`、`_write_workflow`、`_resolve_output_file`、`_png_dims`、`_normalize_output_name`。
- `panel/comfy.py`：进度 WebSocket 客户端与状态（`_ProgressWsClient`、`PROGRESS*`、`ensure_progress_client`、`get_progress`）、`comfy_request`、`comfy_json`、`submit_prompt`、`comfy_error_message`、`api_status`、`api_comfy_start`、`_comfy_listening_pids`、`_comfy_stop`、`api_comfy_restart`。
- `panel/db.py`：SQLite 基础（`_open_db`、`init_db`、`_hidden_lora_set`、`_hidden_workflow_set`、`_hidden_image_set`）、`api_state`、收藏/偏好（`api_save_favorites`、`api_save_prefs`）、提示词库（`_prompt_row`、`api_prompts`、`api_save_prompt`、`api_delete_prompt`）、LoRA 元数据通用实现 `_save_lora_meta` + 薄封装（`api_save_lora_name/note/category/trigger`）、`_normalize_lora_key`。
- `panel/workflows.py`：工作流解析与编辑（`parse_workflow`、`_num/_clamp_num/_link/_resolve_text_node/_find_first/_base_model_name/_detect_group/_detect_series/_series_for_group/_apply_base_group/_models_available/_clean_lora_chain/apply_edits`）、扫描与接口（`scan_loras`、`scan_upscale_models`、`_available_base_groups`、`_model_group_from_name`、`api_workflows`、`api_models`）、预设（`_preset_label`、`_num_prefix`、`api_save_preset_loras` 旧接口、`api_update_preset`、`_next_workflow_num`、`_default_sampler`、`_builtin_template`、`api_create_preset`）。
- `panel/snapshots.py`：参数快照与 PNG 元数据（`_snapshot_from_graph`、`_png_text_chunks`、`_snapshot_from_png`、`_save_pending_params`、`_bind_image_params`、`_history_output_images`、`_bind_pending_from_comfy`、`api_snapshot_bind`、`_resolve_snapshot`、`api_image_params`、`PENDING_PARAMS_TTL`）。
- `panel/jobs.py`：任务记录与恢复（`_clean_job_id`、`_job_meta_payload`、`_save_job`、`_delete_job`、`_queue_contains`、`api_active_job`、`api_job_clear`）。
- `panel/generation.py`：`api_generate`（可选 `model_group`，同系列内替换底模后再提交）、`api_upscale`。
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
- `panel/static/donate-qr.png`：捐赠弹窗收款码（优先 png/jpg/jpeg/webp，缺失时回退占位 `donate-qr.svg`）。
- `panel/test_smoke.py`：标准库 `unittest` 冒烟测试（工作流解析/编辑、模板下发、预设创建、路径校验、LoRA 元数据、提示词库、prefs、图片压缩/隐藏、任务状态机、放大级别）；通过 `temp/` 临时目录隔离数据。
- `workflows/*_api.json`：仅版本管理两个基础示例预设（`27_krea2_基础通用`、`28_krea2_redmix3_基础通用`）；`.gitignore` 忽略 `workflows/` 下其他文件及后续新增文件。
- `README.md`：面向使用者的安装、模型下载与使用说明；模型文件名/路径/链接/SHA256 以 README 为准，第 3 节的基础模型与 LoRA 清单需与 README 对应表格保持同步。

## 6. 运行时架构与数据流

### 启动

`main()` 调用 `init_db()`（建表并按需灌入默认 LoRA 元数据），`ensure_progress_client()`（后台线程连 ComfyUI `/ws` 收集进度），启动 `ThreadingHTTPServer(("127.0.0.1", port), Handler)`。前端加载后依次请求 `/api/state`、`/api/workflows`、`/api/gallery`、`/api/status`，并每 5 秒刷新状态。

### 工作流解析与预设

- `parse_workflow(graph)` 只接受 API 格式（节点 id 为键）文生图工作流：必须有 `KSampler`、可解析到 `CLIPTextEncode` 的 positive、`EmptyLatentImage`、`SaveImage`；模型链上的 `LoraLoader`/`LoraLoaderModelOnly` 会按顺序收集并反转；负向若解析到独立 `CLIPTextEncode` 则返回 `{node,text}`，否则为 `None`（Krea 2 用 `ConditioningZeroOut` 复用正向）。
- `_models_available(graph)` 检查 `UNETLoader`/`UnetLoaderGGUF`/`CheckpointLoaderSimple`/`CLIPLoader`/`VAELoader`/`LoraLoader*`/`UpscaleModelLoader` 引用的文件都在 `ComfyUI/models/<对应子目录>` 下；缺失则 `api_workflows()` **直接跳过**该预设（用户看不到）。示例预设依赖这一点。
- `_detect_group(graph)`：`UNETLoader` 的 `unet_name` 含 `pornmaster` → `Krea 2 PornMaster`，含 `redmix` → `Krea 2 RedMix 3.0`，含 `krea2` → `Krea 2`，`CheckpointLoaderSimple` → `Illustrious`，否则 `其他`。`_available_base_groups()` 扫描 `models/{diffusion_models,checkpoints,unet}` 的文件名，用 `_model_group_from_name` 做同样的子串判定，供左侧底模列表使用。
- **系列（series）**：`_series_for_group(group)` 把 `Krea 2` / `Krea 2 RedMix 3.0` / `Krea 2 PornMaster`（以及 `Krea 2 ` 开头的分组）归为 `Krea 2 系列`，其他分组各自成系列（`Illustrious` 等）；工作流与预设按系列归类，不再归属单个底模。同系列内切换底模时前端保持当前工作流与全部参数，`api_generate` 的 `model_group` 经 `_apply_base_group(graph, group)` 只替换工作流里的 UNET/Checkpoint 底模文件名；跨系列会报 400。
- `api_workflows()` 返回 `items`（含 `group`、`series`、`fields`，按 `GROUP_ORDER` 分组、同组按文件名数字前缀倒序）、`templates`（按分组的内置基础模板 fields，前端临时工作流草稿直接使用）、`hidden_workflows`、`loras`（posix 相对路径）、`samplers`、`schedulers`、`upscale_models`、`default_upscale_model`、`base_groups`、`group_series`（底模分组 → 系列）。
- `apply_edits(graph, fields, edits)` 是写回/提交前的核心：提示词/负向提示词分别限制 20000/4000 字（`/api/generate` 同样生效）、latent（width/height 64–4096，batch 1–8）、采样参数（seed/steps 1–200/cfg 0–50/denoise 0–1、sampler/scheduler 白名单）、LoRA 链（经 `_clean_lora_chain` 校验存在性、去重、最多 24 支、强度 -10..10，再删除旧节点重建 `LoraLoader` 或 `LoraLoaderModelOnly`）、保存前缀（禁止 `..`、以斜杠开头和盘符）。`_write_workflow` 用同目录唯一随机 `.tmp` + `os.replace` 原子写入；`api_save_preset_loras`、`api_update_preset`、`api_create_preset`、`_remove_lora_from_workflows` 及工作流删除均在 `config.WORKFLOW_LOCK`（RLock）内进行。
- `api_create_preset` 从已有 `from` 工作流或 `_builtin_template(group)` 生成新文件 `NN_name_api.json`（编号 = 现有最大编号 + 1），先重置提示词为空、LoRA 为空、`prefix = name`、默认采样参数（`_default_sampler(group)`），再按可选 `edits`（经 `_clean_preset_edits` 校验）写入；全程在 `WORKFLOW_LOCK` 内 `mkdir` 并写入，校验或写入失败不会留下孤儿文件。
- 内置模板只在后端 `_builtin_template` 维护，经 `/api/workflows` 的 `templates` 下发；前端 `state.templates` 由 `applyWorkflowsData(data)` 更新，`tempPresetForGroup(group)` 从它深拷贝构造临时预设，`hasInlineTemplate(group)` 判断是否有内置模板，不再写死分组/默认参数。`Illustrious` 属历史兼容，README 文档不涉及。默认采样由 `_default_sampler(group)` 给出：Krea 2 / RedMix / PornMaster `euler/simple/8/cfg 1.0`；Illustrious `dpmpp_2m/karras/25/cfg 6.0`。

### 生成

1. 前端 `collectEdits(preset)` 从表单收集 edits（含已启用的 LoRA）；`POST /api/generate` 传 `{file, model_group, edits}`（`model_group` 为创作台当前选中的底模分组，仅同系列允许）或临时预设 `{group, edits}`（`group` 传当前底模分组）。
2. `api_generate` 读取/构造图 →（可选 `model_group`，同系列时 `_apply_base_group` 替换 UNET/Checkpoint 底模，跨系列报 400）→ `parse_workflow` → `apply_edits` → `submit_prompt` 提交到 ComfyUI `/prompt`（失败返回 502 或 ComfyUI 错误信息）；成功后 `_snapshot_from_graph` 生成参数快照写入 `pending_params`。
3. 前端 `waitForJob` 每秒左右轮询 `/comfy/history/<prompt_id>`（代理）和 `/api/progress?prompt_id=`；`handleJobDone` 解析 `outputs.*.images`，调用 `POST /api/snapshot_bind` 把 `pending_params` 绑定到 `image_params` 表（key 为输出相对路径，如 `xxx.png` 或 `sub/xxx.png`）。
4. 兜底：`/api/gallery` 与 `/api/image_params` 会调用 `_bind_pending_from_comfy()` 从 ComfyUI history 认领已完成任务的输出图片。
5. 前端 `每图一进程`（prefs `restart_each=1`）：`startSplitGenerate` 按 `edits.batch` 拆成逐张串行，每张先 `POST /api/comfy/restart`（杀 8188 端口进程 → 重启），再提交 `batch=1`、`seed=base+index`。每次提交在请求体 `job` 中带 `id`（批次 ID）、`split{index,count}`、`plan{file,group,edits,total,count,batchId}`，后端 `_save_job` 写入 `jobs` 表。
6. 刷新/重开页面：`resumeActiveJob()` 先占住 `busy` 并查 `GET /api/active_job`；返回 `running` 恢复轮询，`done` 重放完成处理，`step_done` 继续下一张，`finished`/`lost` 结束批次，`unknown`（ComfyUI 连不上）不删任务记录、提示稍后刷新。后端判定 `lost`/`finished`/`step_done` 前要求 history 与 queue 两次请求都成功，避免临时断线误删任务。

### 放大

`api_upscale`: 源图必须在 `ComfyUI/output`（`_resolve_output_file` 防路径穿越），读 PNG 尺寸（仅 PNG 支持），将源图复制到 `ComfyUI/input/panel_src_<ts>_<hex>.<ext>`。默认模型优先文件名含 `ultrasharpv2_lite` 者，否则取第一个；从模型文件名匹配倍率（`4x`/`x4` 等，无匹配按 2x），按目标长边（默认 2560，2K=2560/4K=3840，按 8 对齐）最多做 2 轮 `UpscaleModelLoader`→`ImageUpscaleWithModel`，再 `ImageScale`（lanczos）到目标尺寸、`ImageSharpen`（radius=1, sigma=0.5, alpha=0.25）后 `SaveImage`。保存 `kind:"upscale"` 快照（含 `source/model/width/height/long_edge/prefix/passes/sharpen`）并写 `jobs`。`_resolve_snapshot(rel, depth)` 递归附带原图快照（最多 3 层）；`api_gallery` 用 `image_params`/文件名规则 `_(2k|4k)_upscaled` 计算 `upscale_max`（0/2/4），前端据此隐藏已完成的放大按钮与拦截重复放大。

### 作品隐藏/删除

`api_image_delete`：不勾选 `delete_file` 时只写 `hidden_images`（文件保留，可 `api_image_restore` 恢复）；勾选后删除 `ComfyUI/output` 中的文件，并清理 `image_params`、`favorites`、`hidden_images`。`api_lora_delete` 同理：隐藏写 `hidden_loras`；删除文件会先 `_remove_lora_from_workflows` 从所有引用它的 `workflows/*_api.json` 移除 LoRA，再删文件并清理 `lora_names/notes/categories/triggers/weights/hidden_loras`。`api_workflow_delete`：隐藏写 `hidden_workflows` 并清理默认工作流 prefs；删除文件会删 `*_api.json` 及同名 `*_ui.json`。

### 前端状态

`panel/static/js/core.js` 导出的 `state` 对象是唯一可变状态（`export var state` 只读绑定，各模块只改属性不重新赋值）；`presets`、`presetFile`、`modelGroup`、`groupSeries`（底模分组 → 系列）、`templates`、`tempPreset`、`loras`（表单 LoRA）、`gallery`/`galleryMap`、`hiddenImages`、`hiddenWorkflows`、`favorites`（Set）、`prefs`、LoRA 元数据四表、`busy`/`activeJob`、`comfyOnline`、`navBase` 等；多选状态由 `gallery.js` 内部的 `pickMode`（`compare`/`delete`/`fav`/`download`）与 `pickSel` 管理（`pickMode` 以只读绑定导出供搜索取消多选使用）。`prefs` 存在 `prefs` 表，前端键：`theme`、`preset`、`default_model`、`default_workflow:<series>`（兼容读取旧的 `default_workflow:<底模分组>`）、`studio_panel_cols`、`lock_seed`、`restart_each`、`step_limit`、`image_limit`（值都是字符串；`"1"` 表示开启）。`localStorage` 作缓存/草稿（键 `panel_favorites_v1`、`panel_preset_v1`、`easyforme_theme`、`panel_studio_draft_v1`）：创作台编辑 250ms 防抖写草稿，`pagehide`/`beforeunload` 同步落盘；`restoreDraft` 在 `loadPresets` 中恢复并优先于默认底模/默认工作流。所有动态 HTML 都通过 `esc()` 转义或用 `textContent`；新增渲染代码必须继续这样做。

## 7. HTTP API 一览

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
| GET | `/api/state` | — | favorites、prefs、lora_names/notes/categories/triggers/weights |
| GET | `/api/prompts` | — | 提示词库 |
| GET | `/api/image_params` | `?path=` | 单图参数快照（含递归 `source`；无快照时回退 PNG tEXt/zTXt 的 `prompt` 元数据） |
| GET | `/api/image` | `?path=&download=1` | 返回 `ComfyUI/output` 中的图片（防路径穿越） |
| GET | `/api/active_job` | — | 查询最近任务（`jobs` 表最新一条）：`state` 为 `none/unknown/running/step_done/finished/done/lost`；`unknown` 表示 ComfyUI 不可达，此时不删除任务记录 |
| POST | `/api/favorites` | `{favorites:[names]}` | 全量替换收藏 |
| POST | `/api/prefs` | `{prefs:{k:v}}` | upsert 字符串偏好（key≤60、value≤300） |
| POST | `/api/preset_update` | `{file, edits, model_group?}` | 校验、应用 edits 并写回 `workflows/*_api.json`；可选 `model_group` 把底模加载节点同步为所选底模（仅同系列），返回最新 `fields`/`group`/`series` |
| POST | `/api/preset_create` | `{from?, group?, model_group?, name, edits?}` | 新建预设文件；`from` 为模板工作流或 `group` 用内置模板，`model_group`/`group` 指定要保存的底模；可选 `edits` 一次校验并写入（失败不会生成文件），全程持有 `WORKFLOW_LOCK` |
| POST | `/api/preset_loras` | `{file, loras}` | 旧接口，仅更新 LoRA 链（前端已不使用，保留兼容） |
| POST | `/api/lora_names`、`/api/lora_notes`、`/api/lora_categories`、`/api/lora_triggers` | `{name, ...}` | 写 LoRA 自定义元数据；空值删除记录；分类须在 `LORA_CATEGORIES` 中 |
| POST | `/api/lora_weights` | `{name, weight}` | 写 LoRA 默认权重（数字，-2..2）；「LoRA 管理」弹窗滑块保存，创作台/工作流编辑添加 LoRA 时取用（未设置分别回退 0.5 / 1.0） |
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

## 8. SQLite（`panel/data/panel.db`）

`init_db()` 建表（全部 `CREATE TABLE IF NOT EXISTS`），表结构：

| 表 | 主键 / 列 | 用途 |
|---|---|---|
| `favorites` | `name PK, created_at` | 收藏图片相对路径 |
| `prefs` | `key PK, value` | 面板偏好（字符串） |
| `lora_names` / `lora_notes` / `lora_categories` / `lora_triggers` / `lora_weights` | `name PK, 对应列` | LoRA 自定义名称/说明/分类/触发词/默认权重，key 为 posix 相对路径 |
| `prompts` | `id AUTOINCREMENT, title, prompt, negative, created_at, updated_at` | 提示词库 |
| `pending_params` | `prompt_id PK, params JSON, created_at` | 已提交未认领的参数快照（TTL 24h，惰性清理） |
| `image_params` | `name PK, params JSON, created_at` | 输出图片参数快照 |
| `jobs` | `id PK, prompt_id, kind, total, meta JSON, created_at, updated_at` | 最近生成/放大任务与批量续跑计划；保存时清理 24h 前记录 |
| `hidden_loras` | `name PK, hidden_at` | 被隐藏（不删文件）的 LoRA |
| `hidden_workflows` | `file PK, hidden_at` | 被隐藏的工作流文件名 |
| `hidden_images` | `name PK, hidden_at` | 被隐藏的输出图片路径 |

`init_db()` 在 `lora_names/notes/categories/triggers/weights` 表为空时写入 `DEFAULT_LORA_*`（键为 `models/loras` 下 posix 相对路径）；`LEGACY_LORA_NOTES` 用于把旧默认说明替换为新版说明（仅当当前值等于旧文本）。这些默认元数据不会检查文件是否存在，用户下载同名 LoRA 后即可自动对应。

## 9. 硬编码约定与已知限制（改代码前必读）

- **路径校验**：`files._model_exists` 拒绝绝对路径、盘符/冒号、空段及 `.`/`..` 段，并在 `resolve()` 后确认仍在 `MODELS_DIR/<subdir>` 内；`files._workflow_path`、`files._normalize_output_name`、`files._resolve_output_file` 同样拒绝盘符与越界段。`files._delete_file_flag(body)` 要求 `delete_file` 严格为布尔值（缺少为 false，其他类型返回 400）。
- **路径**：统一定义在 `panel/config.py`（`PANEL_DIR`、`ROOT = PANEL_DIR.parent`、`WORKFLOW_DIR = ROOT/workflows`、`COMFY_DIR = ROOT/ComfyUI`、`DB_PATH = PANEL_DIR/data/panel.db`、`TEMP_DIR = ROOT/temp`）；模块内通过 `config.X` 访问，便于测试替换。
- **内置模板模型名**（`_builtin_template`）：Krea 2 用 `krea2_turbo_fp8_scaled.safetensors` + `qwen3vl_4b_fp8_scaled.safetensors` + `qwen_image_vae.safetensors`；RedMix 3.0 用 `Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors`；PornMaster 用 `Pornmaster_krea2_Turbo_int8_convrot_v4.safetensors`；Illustrious 分支用 `Illustrious-XL-v2.0.safetensors`（历史兼容，文档不涉及，示例也不提供）。分组识别依赖这些文件名中的 `krea2`/`redmix`/`pornmaster` 子串。
- **Windows/AMD 假设**：`api_comfy_start` 要求 `VENV_PYTHON = COMFY_DIR/.venv/Scripts/python.exe`，设置 `PYTHONUTF8=1` 与 `HIP_VISIBLE_DEVICES=1`，启动 `main.py`；`_comfy_listening_pids` 调 `netstat -ano -p TCP`，`_comfy_stop` 调 `taskkill /PID ... /T /F`；`createflags` 为 Windows 专用。Linux/非 `.venv` 环境下这些功能会失败。首次部署时若用户只有一张 AMD 显卡或使用 NVIDIA 显卡，按第 3.3 节把 `HIP_VISIBLE_DEVICES` 改为 `0`/删除，并同步 `start_comfyui.bat`、`启动EI面板.bat`、`panel/comfy.py` 三处。
- **放大模型优先项**：`scan_upscale_models` 返回 `upscale_models/*.safetensors`；`api_workflows().default_upscale_model` 与 `api_upscale` 都优先文件名含 `ultrasharpv2_lite` 的项，否则第一个；倍率从文件名 (`4x`/`x4`) 推断，无匹配按 2x，最多 2 轮。
- **任务恢复判定**：`api_active_job` 只有 history 与 queue 两次请求都成功时才返回 `step_done`/`finished`/`lost` 并删除记录；任一失败返回 `unknown` 保留记录。前端 `resumeActiveJob` 开始时先置 `state.busy=true` 禁用生成按钮，避免恢复查询期间重复提交。
- **前端兼容性**：`index.html` 只加载 `/style.css` 与 `<script type="module" src="/js/main.js">`；`handler.py` 的 `_dispatch` 对 `/style.css` 与 `/js/*.js` 放行（经 `_static` 做目录越界校验），新增静态路径需同步改路由。模块存在循环依赖（`studio → gallery ↔ jobs → manage → studio`、`gallery ↔ jobs` 等），只允许在事件回调/运行时调用对方导出的函数，不要在模块顶层立即调用导入函数；各模块顶层只注册 DOM 事件与常量。`server.py` 的 `panel/static` 之外不暴露文件。
- **安全校验**：所有来自请求的文件名/路径都经过 `_normalize_output_name`、`_resolve_output_file`、`_workflow_path`、`_model_exists` 等，修改时不要绕过这些校验（禁止绝对路径、`..`、盘符、越界）。
- **服务只监听 127.0.0.1**；不要改为对外网卡，除非用户明确要求并评估风险。
- **示例工作流与默认元数据**：`workflows/` 里只有 `27_krea2_基础通用`、`28_krea2_redmix3_基础通用` 两个示例预设被 git 跟踪（其余工作流文件与后续新增文件被 `.gitignore` 忽略）；`DEFAULT_LORA_*` 中的键（`Krea2/...`、`WutheringWaves/...`、`MushokuTensei/...`）需与 README 的 LoRA 目录表及第 3.5 节 LoRA 清单保持一致（增删 LoRA 时三处同步）。
- **删除语义**：所有 `*_delete` 接口通过 `delete_file` 布尔值区分「隐藏」与「永久删除」，保持此约定，不要在未确认时执行 `delete_file: true`。
- **Krea 2 负向**：使用 `ConditioningZeroOut`，`parse_workflow` 返回 `negative: null`；前端 `renderPreset`/`collectEdits` 依赖这一点，不要强行给 Krea 2 流程加负向节点。

## 10. 修改指引

- **加后端接口**：写 `api_xxx(body)`（校验 `isinstance(body, dict)`，抛 `ApiError(400/404, 中文错误)`）→ 在 `Handler._dispatch` 的 GET/POST 分支加路由 → 前端用 `fetchJson`/`postJson`。新增表写进 `init_db()`。
- **加预设字段**：`parse_workflow` 返回 → `PRESET_EDIT_KEYS` 加键 → `apply_edits` 写回 → `_snapshot_from_graph` 记录 → 前端 `renderPreset`/`collectEdits`/工作流弹窗 `wfDraftFromPreset`/`readWfEdits` 同步。`api_update_preset` 只用 `PRESET_EDIT_KEYS` 过滤后的 edits。
- **加 UI**：`index.html` 加带唯一 `id` 的元素 → 在 `panel/static/js/` 对应模块（`studio.js` 创作台、`gallery.js` 画廊/参数、`manage.js` 管理弹窗、`jobs.js` 进度/生成）用 `$("id")` 绑定并补 `import`；跨模块导出用 `export function`/`export var`。渲染到 `innerHTML` 必须 `esc()`。样式放 `style.css`，优先复用现有变量与组件类。
- **改默认模板/LoRA 元数据**：默认模板只改 `_builtin_template`（经 `/api/workflows.templates` 下发）；`GROUP_SUBS` 的显示文案、README 示例预设表仍需按需同步；`PRESET_LABELS` 按文件名映射中文标签，否则 `_preset_label` 用 `编号 · 文件名`。
- **完成后**：按第 4 节检查；改动涉及文件读写/删除时确认在仓库目录或 `<ROOT>` 下且不覆盖用户未提交修改。
