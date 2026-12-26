将本项目克隆到本机之后，部署只需要跟AI说一句话: 请完整读取本目录下的AGENTS.md，严格按里面的规则一步步执行（先回答问题、每步先说明并等我确认、只在当前目录内操作、下载前先测连通性与速度、连不上先问我有没有梯子）；

以下内容为传统README内容

# Easy Image · 本地 AI 生图控制台

Easy Image 是一个运行在本机的 ComfyUI 网页控制台，面向 **Krea 2 / Krea 2 RedMix 3.0** 文生图工作流：把底模、工作流预设、LoRA、提示词与生成参数整理成一个页面，支持生成进度、2K/4K 放大、作品画廊、参数快照、提示词库与作品对比。

所有数据都保存在本机，服务只监听 `127.0.0.1`，不上传任何内容。

> 本仓库 **只有面板代码、文档和少量示例工作流**，不包含 ComfyUI、模型文件与 LoRA。模型与 LoRA 需要按下文自行下载，并遵守各自的许可协议。

## 功能

- **底模与工作流预设**：自动扫描 `ComfyUI/models` 下的底模与 `workflows/*_api.json`；同架构系列（如 Krea 2 / Krea 2 RedMix 3.0 / Krea 2 PornMaster 同属「Krea 2 系列」）共享工作流，切换底模时只替换底模，提示词、LoRA 与参数保持不变；不同系列互不通用。
- **LoRA 管理**：添加/停用/移除、调整权重，支持自定义名称、分类、触发词与说明；支持隐藏或删除。
- **提示词**：正向/负向提示词、一键补全已启用 LoRA 的触发词、提示词库（增删改查、搜索、填入创作区）。
- **生成参数**：画幅、步数、CFG、采样器、调度器、降噪、种子（可锁定）、每版张数、文件名前缀。
- **生成控制**：实时步数、耗时、超限提示、中断；可选「每图一进程」（批量时逐张串行、种子 +1）。自动保存创作台草稿；刷新/重开页面会恢复未完成任务与批量续跑。
- **放大**：把输出图片放大到 2K / 4K（需自备放大模型）；按模型文件名中的倍率（如 `4x`）自动多轮放大（最多 2 轮），再做 Lanczos 缩放与轻度锐化；已到 2K/4K 的作品自动隐藏对应按钮。
- **作品画廊**：收藏、搜索、灯箱浏览、下载、查看生成参数（可复制提示词、一键「放到创作台」）、2–4 张图片对比与参数对比（含 LoRA 链差异）、批量收藏/下载 ZIP/删除/隐藏与恢复。
- **工作流管理**：在页面里新建预设、编辑提示词/参数/LoRA 链并写回 `workflows/*_api.json`，支持设为默认、隐藏、恢复、删除。
- **其他**：模型库、深浅色主题、本地 SQLite 数据存储。

## 目录结构

`panel/server.py` 通过自身位置推导目录，要求 `ComfyUI/` 和 `workflows/` 与 `panel/` 同级：

```text
<工作目录>/
├─ panel/                 面板源码（本仓库）
│  ├─ server.py           后端入口（同目录按职责拆分：config/comfy/db/workflows/snapshots/jobs/generation/gallery/manage/handler 等）
│  ├─ static/             前端页面（index.html / style.css / js/ 原生 ES 模块，无构建）
│  └─ data/panel.db       运行时自动生成的数据库（收藏、设置、提示词库等）
├─ workflows/             工作流预设（*_api.json，API 格式），含示例
├─ python/               可选：启动脚本下载的便携版 Python（git 忽略）
├─ ComfyUI/               自行安装的 ComfyUI
│  └─ models/
│     ├─ diffusion_models/
│     ├─ text_encoders/
│     ├─ vae/
│     ├─ loras/
│     └─ upscale_models/
└─ temp/                  运行日志（自动生成，可忽略）
```

## 环境要求

| 项目 | 要求 |
|---|---|
| 操作系统 | Windows 10 / 11（面板的 ComfyUI 启动/重启与进程管理依赖 Windows 命令；其他系统未测试） |
| Python | 3.10+，推荐 3.12；面板只用标准库，**无需 `pip install`** |
| ComfyUI | 实测 `v0.49.0`，需要支持 `CLIPLoader` 的 `type=krea2`（建议使用较新版本） |
| 显卡/内存 | 作者环境为 RX 6800 XT 16GB + 32GB 内存；显存不足时容易触发换页变慢 |
| 磁盘 | 基础底模约 20 GB，另加 LoRA 与输出图片 |
| ComfyUI 端口 | `8188`（面板固定连接 `http://127.0.0.1:8188`） |
| 面板端口 | 默认 `8765` |

## 安装步骤

> 推荐直接让 AI 代为部署：按 `AGENTS.md` 第 3 节逐步引导，每一步先说明并等你确认，下载前先测连通性与速度，能自动完成的（克隆 ComfyUI、建虚拟环境、安装 PyTorch、下载模型、启动验收）都由 AI 在本目录内完成。下面是人工部署的参考步骤。

### 1. 获取本仓库

把本仓库克隆到任意目录，下文称这个目录为 `<工作目录>`：

```bash
git clone <你的仓库地址> EasyImage
```

仓库已经带有 `panel/` 和 `workflows/`（含示例预设）。

### 2. 安装 ComfyUI

在 `<工作目录>/ComfyUI` 安装 ComfyUI（不要改名，不要放到其他位置）：

- 官方安装文档：<https://docs.comfy.org/installation>
- 官方仓库：<https://github.com/Comfy-Org/ComfyUI>

手动安装的基本流程：克隆官方仓库到 `ComfyUI/`（实测 `v0.49.0`），用 Python 3.12 在 `ComfyUI/.venv` 建虚拟环境，按显卡安装对应的 PyTorch（AMD 参考官方文档 "AMD GPUs (Windows, ROCm 10.0)" 路线；NVIDIA 安装对应 CUDA 版；不要混装其他后端），再在 `.venv` 内安装 `ComfyUI/requirements.txt`。如果让 AI 部署，这些会由 AI 按 `AGENTS.md` 第 3 节自动检测显卡后完成。

安装完成后先自行启动一次，确认浏览器能打开 `http://127.0.0.1:8188`，并确认至少出过一张图，说明后端与模型加载链路正常。

> **关于面板的「启动」按钮**：面板自动启动/重启 ComfyUI 时要求存在 `ComfyUI/.venv/Scripts/python.exe`。作者环境为 AMD 多卡，因此 `start_comfyui.bat`、`启动EI面板.bat` 与 `panel/comfy.py` 默认设置 `HIP_VISIBLE_DEVICES=1`；只有一张 AMD 显卡时请把三处改为 `0` 或删除该设置，NVIDIA 机器可删除。如果你使用 ComfyUI 便携包或其他 Python 环境导致 `.venv` 路径不存在，请**自行手动启动 ComfyUI**，面板检测到 8188 在线后即可正常连接和使用；此时不要点击页面上的「启动」，也不要开启设置里的「每图一进程」。

### 3. 下载底模与配套模型

所有文件放到 `ComfyUI/models/` 下对应子目录，**文件名与相对路径必须与下表一致**。面板按文件名识别底模分组，示例预设也按这些路径引用模型；改名或放错目录会导致模型/预设不显示。优先下载下表前三项基础三件套（共约 17.4 GiB）；下载前建议先测连通性与速度（让 AI 部署时它会自动测速、告知大小与耗时并在你确认后再下载）。

| 放置路径（相对 `ComfyUI/models/`） | 用途 | 大小 | 下载 |
|---|---|---|---|
| `diffusion_models/krea2_turbo_fp8_scaled.safetensors` | Krea 2 主模型（Turbo，推荐 8 步） | 约 12.2 GiB | [Hugging Face · Comfy-Org/Krea-2](https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_turbo_fp8_scaled.safetensors) |
| `text_encoders/qwen3vl_4b_fp8_scaled.safetensors` | 文本编码器（`CLIPLoader type=krea2`） | 约 4.9 GiB | [Hugging Face · Comfy-Org/Krea-2](https://huggingface.co/Comfy-Org/Krea-2/resolve/main/text_encoders/qwen3vl_4b_fp8_scaled.safetensors) |
| `vae/qwen_image_vae.safetensors` | VAE | 约 242 MiB | [Hugging Face · Comfy-Org/Krea-2](https://huggingface.co/Comfy-Org/Krea-2/resolve/main/vae/qwen_image_vae.safetensors) |
| `diffusion_models/Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors` | Krea 2 RedMix 3.0 底模（可选；使用 RedMix 示例预设时需要） | 约 12.2 GiB | [Civitai · RedCraft 3.0 (Krea2)](https://civitai.com/models/958009?modelVersionId=3139241) |

- Hugging Face 打不开时，可把链接中的 `huggingface.co` 换成 `hf-mirror.com`。
- Civitai 下载部分文件需要登录账号；需要 API Token 时，可在账号设置生成 Token，用 `curl`/下载工具带 `Authorization: Bearer <token>` 下载。下载时选择与表格一致的文件名（RedMix 选择 `Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors`，不要选 GGUF / int4 / int8 变体）。
- 目录不存在时手动创建，例如 `ComfyUI/models/diffusion_models/`。

<details>
<summary>SHA256 校验值（可选，下载后核对）</summary>

```text
krea2_turbo_fp8_scaled.safetensors              eb4dd8c612cfd10f64f25b057e6e6bbcb5737c94a7372177e456dbf7579502f1
qwen3vl_4b_fp8_scaled.safetensors               54bd5144df0bbc25dd6ccadfcb826b521445a1b06ae5a42570bdd2974ca87094
qwen_image_vae.safetensors                      a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f
Krea2RedMix3.0-fp8-scaled-ComfyUI.safetensors   F6088960C0FEBD27CBD372FC758BB07D012F2D8AE3CD10C45C903D48B94409EA
```

Windows 可用 `certutil -hashfile <文件> SHA256` 核对。

</details>

### 4. 下载 LoRA（可选）

LoRA 放到 `ComfyUI/models/loras/` 下对应子目录，均为可选。本仓库的两个示例预设不依赖 LoRA；按需下载以下常用角色/风格 LoRA（面板内置了它们的中文名称、触发词与说明）：

| LoRA 路径（相对 `ComfyUI/models/loras/`） | 说明 | 大小 | 下载 |
|---|---|---|---|
| `WutheringWaves/feixue_k2_2250.safetensors` | 绯雪角色 LoRA（Krea 2） | 约 218 MiB | [Civitai](https://civitai.com/models/3073265?modelVersionId=3501413) |
| `Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.3.safetensors` | **★ 推荐** 极光旧梦 v1.3（完整权重，修复服饰缺陷与阴阳脸；面板已内置说明） | 约 872 MiB | [Civitai](https://civitai.com/api/download/models/3518667?fileId=3436343) / [Hugging Face](https://huggingface.co/wangyunf/AURORAL-Nostalgia) |
| `Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors` | 极光旧梦风格（旧版，推荐优先选 1.3） | 约 872 MiB | [Civitai](https://civitai.com/models/3001800?modelVersionId=3428650) / [Hugging Face](https://huggingface.co/wangyunf/AURORAL-Nostalgia) |
| `Krea2/krea2_auroraMist(极光雾梦)-AURORAL-1.0_r64.safetensors` | 极光雾梦 v1.0 r64（二次元特调、面光优化；无触发词，权重 1.0；不能与极光旧梦同用） | 约 436 MiB | [Civitai](https://civitai.com/models/3093360?modelVersionId=3531732) |
| `Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors` | Anime in Real 写实化风格 | 约 218 MiB | [Civitai](https://civitai.com/models/1979448?modelVersionId=3341474) |
| `Krea2/z3zz4-k2-4_c1-st5000.safetensors` | Z3ZZ4 二次元画风（选 `st5000` 文件） | 约 448 MiB | [Civitai](https://civitai.com/models/2771337?modelVersionId=3120222) |
| `Krea2/detail_slider_krea2_loraholic.safetensors` | 细节滑块 | 约 21 MiB | [Hugging Face](https://huggingface.co/INFOMSG/detail_slider_krea2_loraholic) |

**更多可选 LoRA**（面板内置了它们的中文名称、触发词与说明，下载后会自动对应；不下载不影响基础预设）：

| LoRA 路径（相对 `ComfyUI/models/loras/`） | 说明 | 大小 | 下载 |
|---|---|---|---|
| `Krea2/krea2-masterpieces-v51.safetensors` | 杰作风格 / 提升画面完成度 | 约 205 MiB | [Civitai](https://civitai.com/models/929497?modelVersionId=3077110) |
| `Krea2/K2-CG.safetensors` | 数字 CG（厚涂写实 CG 质感 + 原创角色） | 约 224 MiB | [Civitai](https://civitai.com/api/download/models/3430727?fileId=3326553) |
| `Krea2/Mrpopo's retro anime_s050.safetensors` | Mrpopo 复古动漫风格（触发词 `retro`） | 约 218 MiB | [Civitai](https://civitai.com/api/download/models/3412316?fileId=3304637) |
| `WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors` | 爱弥斯三形态角色 LoRA（Krea 2，触发词 `Aemeath, LittleAme, AcademyAme`） | 约 224 MiB | [Civitai](https://civitai.com/api/download/models/3519599?fileId=3437566) |
| `WutheringWaves/Cartethyia&Fleurdelys_krea2_fp8_tanger.safetensors` | 卡提希娅 & 芙露德莉斯双形态角色 LoRA（Krea 2） | 约 109 MiB | [Civitai](https://civitai.com/api/download/models/3436893?fileId=3334022) |
| `Krea2/m87_lora_v1.safetensors` | M87 通用审美增强 | 约 218 MiB | [Civitai](https://civitai.com/models/2761579?modelVersionId=3107943) |
| `Krea2/ba_style_krea2_v1.safetensors` | BA（蔚蓝档案）画风 | 约 219 MiB | [Civitai](https://civitai.com/models/2284180?modelVersionId=3093638) |
| `Krea2/rda v1.2.safetensors` | 真实细节二次元 | 约 224 MiB | [Civitai](https://civitai.com/models/2969802?modelVersionId=3381693) |
| `Krea2/fedor_bypass.safetensors` | Krea2 Filter Bypass（过滤绕过） | 约 1 MiB | [Civitai](https://civitai.com/models/2746817?modelVersionId=3089754) |
| `Krea2/Krea2_Lumen.safetensors` | Lumen 动漫赛璐珞 + 电影光效（无触发词；权重 1.0，叠风格 0.6–0.8，10 步） | 约 218 MiB | [Civitai](https://civitai.com/models/3089099?modelVersionId=3525429) |
| `WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors` | 绯雪 2D 皮肤（Krea 2） | 约 218 MiB | [Civitai](https://civitai.com/models/3072563?modelVersionId=3500365) |
| `WutheringWaves/shorekeeper_wuwa_lr14_mi308x.safetensors` | 守岸人角色 LoRA 原皮 + 私服（Krea 2；触发词 `shorekeeper_wuwa`） | 约 218 MiB | [Civitai](https://civitai.com/models/3091980?modelVersionId=3529664) |
| `WutheringWaves/anna_krea2_fp8_tanger.safetensors` | 安娜角色 LoRA 原皮 + 二阶段（Krea 2；触发词 `anna (wuthering waves), def style`） | 约 109 MiB | [Civitai](https://civitai.com/models/3089098?modelVersionId=3525426) |
| `WutheringWaves/qingxiao_krea2_v1.safetensors` | 清宵角色 LoRA 原皮 + 可换装（Krea 2；触发词 `qingxiaowuwa`；权重 1.0） | 约 218 MiB | [Civitai](https://civitai.com/models/2864632?modelVersionId=3263500) |
| `MushokuTensei/roxy-k2-01_c1-st5000.safetensors` | 洛琪希角色 LoRA（Krea 2） | 约 224 MiB | [Civitai](https://civitai.com/models/3065506?modelVersionId=3490221) |
| `MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors` | 希露菲叶特角色 LoRA（Krea 2） | 约 224 MiB | [Civitai](https://civitai.com/models/3065492?modelVersionId=3490202) |

> 把 LoRA 放进表格中的子目录（`Krea2/`、`WutheringWaves/`、`MushokuTensei/`），可自动匹配面板内置的中文说明与触发词；放在其他目录也能在面板里手动添加，只是示例预设引用的路径对不上，预设会被判定为“模型缺失”而不显示。
>
> 下载 LoRA 可以选择让 AI 代下或自己下载：让 AI 代下时，Civitai 文件需要 API Token（登录后点击右上角头像 → Account settings → API Keys 生成，Token 只用于当次下载，不会写入文件）；自己下载时，让 AI 把对应下载链接和保存路径发给你即可。

<details>
<summary>LoRA SHA256 校验值（可选）</summary>

```text
feixue_k2_2250.safetensors                                  C7EF3DB7FCB60206C11843A8CCE341C658CA9B72F986A3D602BEE6BA5E7CA86C
krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors      3E25BACBDF7754DCDEF750B16A79C76C1C095E7593C1DECAC9B0C8B8B5353238
krea2_auroraMist(极光雾梦)-AURORAL-1.0_r64.safetensors      021D50AE04BD5DBF4716E23E0B7300D2C9A8EC36D26D18B22D30F147350A876B
Krea_2_in_real_krea2_3320272_epoch_20.safetensors            3A7D75595231AE8221505C5FE92C3D51E868C2CECBC006791D27F4FBAD57C0D8
z3zz4-k2-4_c1-st5000.safetensors                             5BD9A77E2D5852795C61881B94BAA114CDEAAFDEF7AF06BEB96BE34281893827
detail_slider_krea2_loraholic.safetensors                    0A2F68B45D4EBA11B47E6381BF44446D561E70510CBDD6454365304C0881AA3B
krea2-masterpieces-v51.safetensors                           43C97C9EBFD6F7BBD78D93E15F9B70A7B03667698FB2A9CDEEF83FA84FA7D767
m87_lora_v1.safetensors                                      8454742F3B22B7DC3C42EFA6CE90B9B99512B49C33A489EB23460268D93306D7
ba_style_krea2_v1.safetensors                                B296E38864DCA18F3B4E435A6168CACD034FCABF50C8EB9CF78E244F4E60F7D9
rda v1.2.safetensors                                         6065A85A941846ABC3469C7377EBCA439B465FCA27F50BE808035FD962635E5B
fedor_bypass.safetensors                                     0F9E2350CE7D4DA5E0F0DC8AE02BBF99F2DB4C4143BEAE899F9F808FC26D7D2C
hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors               0B1B693F88EFC82104209D16F3171B9440292B30304648D720A730D77B433DEF
shorekeeper_wuwa_lr14_mi308x.safetensors                     F4C932D120AC3C01E6E031307E7D9CDD163D962191F80A7D2B599BDF3C03A92A
Krea2_Lumen.safetensors                                      BE4A945C47CE893CEE60DE3D9F60A23901D848E02EC4BD02923E5B531E40ECD1
anna_krea2_fp8_tanger.safetensors                            1E4FBB9E2F5F650D0BD0804BEDEF378A9DB95205D288FAA9DD05D93275D2930F
qingxiao_krea2_v1.safetensors                                 AE21AE07A3B64FB20055848136A334AB9F63DFFBAB3B4E86CB2248D0ADFDCCE2
roxy-k2-01_c1-st5000.safetensors                             7FC3C408BA41B71CD86BF777A41A184D5058B654723D173C437A880080707CA9
Sylphiette-k2-01_c1-st5000.safetensors                       046EA287944322D8D4DA2D8897A0EC0D7FE8FCF1B54FAEEE08E055BFCE168839
```

</details>

### 5. 放大模型（可选）

2K / 4K 放大功能需要 `ComfyUI/models/upscale_models/` 下存在 `.safetensors` 放大模型，面板会自动选用。没有放大模型时生成功能正常，只是放大不可用；按你的喜好自行选择并下载任意 ComfyUI 兼容的放大模型放入该目录即可。

### 6. 启动面板

仓库根目录自带 `启动EI面板.bat`，双击后：

1. **查找 Python**：依次使用 `ComfyUI/.venv` → `python/`（便携版）→ 系统 `python` / `py -3`（要求 3.10+）。都找不到时会询问是否下载便携版 Python 3.12 到 `python/`（约 11 MB，先试华为云镜像，失败回退 python.org）；输入 `y` 自动下载解压，输入其他则退出并显示手动安装链接。
2. **检查并启动 ComfyUI**：没有 `ComfyUI\main.py` 或 `.venv` 时提示“未检测到 ComfyUI”，以离线模式启动面板；已在运行则提示“已在运行”；未运行时最小化启动并等待 8188 就绪，显示“ComfyUI 启动成功”或失败/超时提示。
3. **启动面板**：控制台输出“面板启动成功：http://127.0.0.1:8765/（已自动打开浏览器）”。没装 ComfyUI 但电脑有 Python 时同样可以打开面板页面（状态显示离线）。

> 便携版 Python 保存在 `python/`，已加入 `.gitignore`，不含 tkinter，但面板后端只需要标准库，功能不受影响。`HIP_VISIBLE_DEVICES=1` 适用于作者的 AMD 多卡环境；只有一张 AMD 显卡时请把 `start_comfyui.bat`、`启动EI面板.bat` 与 `panel/comfy.py` 三处改为 `0` 或删除该设置，NVIDIA 机器可删除。

也可以直接启动面板服务。确认 ComfyUI 已启动（或在面板里手动点「启动」，见上文说明），然后在 `<工作目录>` 执行：

```bat
ComfyUI\.venv\Scripts\python.exe panel\server.py --open
```

也可以使用任意 Python 3.10+：

```bat
python panel\server.py --open
```

- `--open` 启动后自动打开浏览器；不加时手动访问 `http://127.0.0.1:8765/`。
- `--port 8799` 可修改面板端口。

面板首次启动会自动创建 `panel/data/panel.db`，扫描模型与 `workflows/` 中的预设，无需其他配置。

## 示例预设

仓库 `workflows/` 自带以下两个基础 API 格式工作流预设（其余工作流文件不纳入版本管理，后续新增的 `workflows/*.json` 也会被 git 忽略）；只有当预设引用的底模与 LoRA 全部存在时，预设才会出现在面板的「工作流预设」下拉列表中：

| 文件 | 底模 | 用到的 LoRA |
|---|---|---|
| `27_krea2_基础通用_api.json` | Krea 2 | 无，下载好基础三件套即可使用 |
| `28_krea2_redmix3_基础通用_api.json` | Krea 2 RedMix 3.0 | 无 |

## 使用教程

1. **确认连接**：打开页面后右上角显示「ComfyUI 在线」，左下角队列状态为「空闲」。
2. **选择底模与预设**：左侧「底模」列出扫描到的底模（Krea 2 / Krea 2 RedMix 3.0 / Krea 2 PornMaster），点击切换；同一系列内切换不会重置当前预设与参数（仅生成时替换底模模型），下方「工作流预设」列出该系列的全部预设。
3. **调整 LoRA**：「LoRA 管理」区可勾选启用/停用、拖动或输入权重、移除；点「＋ 添加」从库中添加。点「＋LoRA触发词」可把当前启用 LoRA 的触发词放到提示词最前面（正文里已有的同名触发词会一并移到最前，不重复）。
4. **提示词**：输入正向提示词；工作流没有独立负向分支时（Krea 2 默认使用 `ConditioningZeroOut`，且 CFG=1 时负向不生效）负向提示词不可用。可点「存入词库」保存，提示词库中可搜索、编辑、删除、点「填入」写回创作区。
5. **参数**：选择尺寸、步数、CFG、随机种子（可锁定，生成后不自动更换）、每版张数；展开「高级参数」可改采样器、调度器与降噪。Krea 2 默认推荐 8 步、CFG 1.0、`euler` / `simple`。
6. **开始生成**：点击「开始生成」（或 `Ctrl + Enter`）。作品区显示进度、本步耗时与总用时；超过设置里的单步/单图上限时会出现提示和「中断」按钮。面板会把未保存的创作台编辑存为浏览器草稿，刷新页面时优先恢复草稿；若生成/放大任务仍在运行或分步批量未完成，重开页面会自动恢复进度或续跑下一步（草稿优先于默认底模/默认工作流）。
7. **放大与下载**：当前作品或作品卡片上可「放大 2K / 4K」、下载或「查看参数」；参数弹窗可点「复制」复制提示词，底部「放到创作台」可把该图的提示词、尺寸、采样、LoRA 等回填到创作区（不修改预设文件）。放大按文件名中的模型倍率自动多轮并锐化；已放大到 2K 只保留「放大 4K」。
8. **近期作品**：悬停图片可收藏、查看参数、放大、下载、删除；支持搜索、全部/收藏筛选、点击查看大图（灯箱内可用 ←/→ 切换）；「图片对比」可选 2–4 张并排比较，并可打开「参数对比」查看参数与 LoRA 链差异；「批量收藏」「批量下载」（打包为 ZIP）「批量删除」可多选操作（永久删除会同时移除本地文件、收藏与参数记录）。隐藏的作品可在列表底部「查看已隐藏」中恢复。
9. **工作流弹窗**：左侧按系列列出预设，可「＋ 新建」预设（基于已有预设或内置基础模板）；右侧编辑提示词、尺寸、采样、LoRA 链并「保存到预设」；可「设为默认」（设为该系列默认工作流）、隐藏或删除。保存会直接改写 `workflows/*_api.json`。
10. **模型库**：查看扫描到的底模、编码器、VAE、放大模型与 LoRA 文件大小；可为某个底模「设为默认」。
11. **设置**：右上角齿轮 → 捐赠/关于；左侧「设置」中可开关「每图一进程」（每张图提交前重启 ComfyUI，避免连续出图显存换页变慢，每版多张时会逐张串行处理且种子依次 +1）、设置单步执行上限（默认 30 秒）与单图生成上限（默认 600 秒）。
12. **主题**：右上角月亮/太阳图标切换浅色/深色。

### 添加自己的预设 / 工作流

- 把自己的 ComfyUI 工作流导出为 **API 格式** JSON，重命名为 `*_api.json` 放入 `<工作目录>/workflows/`，重启面板或刷新页面即可被识别。至少包含 `KSampler`、`CLIPTextEncode`、`EmptyLatentImage`、`SaveImage`；LoRA 节点使用 `LoraLoaderModelOnly` 或 `LoraLoader` 串联。
- 也可以直接在面板「工作流」弹窗中新建并编辑预设，保存后会自动写入 `workflows/`。
- 工作流若引用了不存在的模型或 LoRA，会被自动过滤不显示，补齐文件后即可出现。

## 常见问题

- **底模分组不出现 / 预设不显示**：检查模型是否放在正确的子目录且文件名完全一致；预设引用的所有模型与 LoRA 必须都存在于磁盘上。
- **点击「启动」无效或 ComfyUI 启动失败**：多为没有 `ComfyUI/.venv/Scripts/python.exe`、端口被占用，或 AMD 设备索引不是 1。可直接手动启动 ComfyUI，面板仍可正常连接；日志见 `temp/comfyui_start_panel.log`。
- **连续生成越来越慢 / 显存不足**：Krea 2 在 16GB 显存下接近上限，建议单次画幅控制在约 1.0–1.2MP，并在设置中开启「每图一进程」；也可降低同时启用的 LoRA 数量。
- **Civitai 下载 401/403**：需要登录账号或该仓库/文件要求 Token / 权限；确认账号可访问模型页面后，在浏览器登录下载或配置 API Token。
- **端口冲突**：ComfyUI 固定使用 8188；面板可用 `--port` 修改端口。
- **负向提示词无法使用**：Krea 2 工作流以 `ConditioningZeroOut` 复用正向输出，且 CFG=1 时负向提示词不生效，属于正常现象。
- **数据重置**：收藏、设置、提示词库、LoRA 自定义信息、参数快照与任务恢复记录都在 `panel/data/panel.db`，删除该文件后重启面板会重新生成初始数据库（不会删除生成的图片）；浏览器草稿在 localStorage 的 `panel_studio_draft_v1`，关闭或刷新后会恢复。
- **刷新时 ComfyUI 连不上**：页面会提示「暂时无法连接 ComfyUI」，未完成任务不会被删除；等 ComfyUI 在线后刷新页面即可再次恢复。

## 数据与隐私

- 所有功能只在本机运行，面板只监听 `127.0.0.1:8765`，不上传数据。
- 面板会读写 `workflows/`（预设）、`ComfyUI/output`（作品）、`ComfyUI/input`（放大时复制的临时源图）、`ComfyUI/models`（扫描与删除 LoRA 时）以及 `temp/`（日志）。
- 勾选「同时删除本地文件」时执行的是不可恢复的永久删除，请确认后再操作。

## 许可与免责

- 本仓库仅包含面板程序与示例工作流。ComfyUI、模型、LoRA 及《鸣潮》/其他作品相关角色与素材均归各自作者与权利方所有，本仓库不提供也不分发这些文件。
- 下载和使用模型、LoRA 请遵守其来源站点与作者许可，仅用于个人学习与同人创作，不要用于商业用途或违法用途。
- 面板代码的开源许可证请以仓库根目录新增的 `LICENSE` 文件为准。
