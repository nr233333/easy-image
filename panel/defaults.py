# -*- coding: utf-8 -*-
"""预设标签与 LoRA 默认元数据（空库首次初始化时写入）。"""

PRESET_LABELS = {
    "01_base_test_api.json": "Illustrious · 基础测试",
    "02_changli_lora_api.json": "Illustrious · 长离 · LoRA",
    "03_changli_portrait_api.json": "Illustrious · 长离 · 竖屏壁纸",
    "04_changli_landscape_api.json": "Illustrious · 长离 · 横屏壁纸",
    "07_changli_upscale_landscape_api.json": "Illustrious · 长离 · 横屏壁纸（2 倍放大）",
    "16_krea2_hiyuki_test_api.json": "Krea 2 · 绯雪 · 基础测试",
    "21_krea2_hiyuki_recipe_weights_api.json": "Krea 2 · 绯雪 · 风格配方",
    "29_krea2_hiyuki_maid_cafe_16x9_api.json": "Krea 2 · 绯雪 · 女仆咖啡厅",
    "34_hiyuki_redcraft3_maid_cafe_16x9_api.json": "Krea 2 RedMix 3.0 · 绯雪 · 女仆咖啡厅",
    "32_krea2_photoreal_maid_cafe_api.json": "Krea 2 · 写实女仆咖啡厅",
    "33_krea2_photoreal_maid_cafe_hiyuki_vibe_api.json": "Krea 2 · 写实女仆咖啡厅（角色感）",
}

DEFAULT_LORA_NAMES = {
    "Krea2/K2-CG.safetensors": "数字 CG（K2-CG）",
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "写实增强",
    "Krea2/Mrpopo's retro anime_s050.safetensors": "复古动漫风格",
    "Krea2/ba_style_krea2_v1.safetensors": "BA 风格",
    "Krea2/detail_slider_krea2_loraholic.safetensors": "细节滑块",
    "Krea2/fedor_bypass.safetensors": "Fedor 过滤绕过",
    "Krea2/krea2-masterpieces-v51.safetensors": "杰作风格",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors": "极光旧梦",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.3.safetensors": "极光旧梦 1.3",
    "Krea2/m87_lora_v1.safetensors": "M87 风格",
    "Krea2/rda v1.2.safetensors": "RDA 风格",
    "Krea2/z3zz4-k2-4_c1-st5000.safetensors": "Z3ZZ4 风格",
    "MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors": "希露菲叶特 · Krea 2",
    "MushokuTensei/roxy-k2-01_c1-st5000.safetensors": "洛琪希 · Krea 2",
    "WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors": "爱弥斯 · Krea 2（三形态）",
    "WutheringWaves/Cartethyia&Fleurdelys_krea2_fp8_tanger.safetensors": "卡提希娅 & 芙露德莉斯 · Krea 2",
    "WutheringWaves/feixue_k2_2250.safetensors": "绯雪 · Krea 2",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "绯雪 · 2D 皮肤",
}

DEFAULT_LORA_NOTES = {
    "Krea2/K2-CG.safetensors": "数字 CG（Digital CG-K2）：厚涂写实 CG 质感 + 原创角色（白肤银发冷感少女、大翅膀、荆棘/星光光环、鎏金雕饰、透明薄纱长裙、柔焦与强光影）；无触发词，用外观描述词召唤，作者给出采样 Euler / CFG 1.0 / 8 步。推荐权重 0.8–1.0（作者未标注，先从 0.9 试）。",
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "写实化风格（Anime in Real）：把二次元角色放到真实摄影质感背景里（浅景深、虚化背景），适合实景街景/咖啡厅类场景；触发词 Kani2reR（Civitai 页面旧文写 Ani2rel，Krea 2 v2.0 以文件元数据 Kani2reR 为准）。推荐权重 0.6–1.0（工作流 29 用 1.0）；与其他风格 LoRA 叠加时可适当降低。",
    "Krea2/Mrpopo's retro anime_s050.safetensors": "Mrpopo 复古动漫画风：强化老派 / 90 年代复古动画质感，触发词 retro。文件 _s050 为 0.5 强度烘焙版（权重与原版字节一致，alpha=0.5×rank 32），权重 1.0 即作者默认强度，想更浓可试 1.2–1.5；作者推荐搭配 kegant LoRA。",
    "Krea2/ba_style_krea2_v1.safetensors": "BA（蔚蓝档案）画风：用 400+ 张 BA 官图训练的明亮通透二次元画风，适合日常、制服类题材；无触发词，可用 tag：blue archive、three quarter view、dark、red theme、warm colored、cold colored。作者建议权重 0.7–0.8（略降更好），叠在配方里 0.3–0.6（工作流 29 用 0.4）。",
    "Krea2/detail_slider_krea2_loraholic.safetensors": "细节滑块（Slider LoRA）：无触发词；增强衣料、发丝与背景的细节质感，不改变画风。权重范围 -2…+2（负值减细节、画面更干净，正值加细节），常用 +0.2~+0.4（工作流 29 用 0.3），过高容易显噪。",
    "Krea2/fedor_bypass.safetensors": "Krea2 Filter Bypass [Fedor]：过滤绕过类工具 LoRA（只改拒绝通道，不碰画风/人体先验），不是画风 LoRA、无触发词；作者用法：权重从 3–5 起，若强度 5 仍被拒可换 FilterBypass3。项目预设默认未启用。",
    "Krea2/krea2-masterpieces-v51.safetensors": "杰作风格（Aesthetic Quality Modifiers - Masterpiece v5.1 Krea2）：提升画面完成度与美学质感；触发词 masterpiece、very aesthetic，作者建议质量词放提示词开头：masterpiece, best quality, very aesthetic, …。作者在版本说明中推荐 Turbo 底模权重 1.5；多 LoRA 配方里用 0.4–0.6（工作流 29 用 0.6）。",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors": "极光旧梦（AURORAL Nostalgia v1.1）：冷调暮光 + 暖调肤色的厚涂半写实光影增强风格（暖调定向光、金色轮廓光、柔和泛光与胶片颗粒），不改变角色与构图；无需触发词，靠长段落提示词驱动。作者推荐权重 1.0（0.8 更收敛，1.3–1.5 光效更浓、画廊样图用 1.5）；叠在 8-LoRA 配方里 0.4–0.6（工作流 29 用 0.6）。",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.3.safetensors": "极光旧梦（AURORAL Nostalgia v1.3，r128 完整权重）：电影感光影 + 半写实风格（暖调定向光、金色轮廓光、柔和泛光、胶片颗粒），不改变人物与构图；v1.3 修复服饰缺陷与阴阳脸、画面更干净。无需触发词（文件元数据另列 AURORAL Retro / aurora dream / 极光旧梦，可不用），靠六段式长段落提示词驱动（主体→镜头→光线→背景→色调→风格），堆风格 tag 会稀释效果。作者推荐权重 1.0（1.0–1.5 微调）；Krea 2 Turbo、euler / simple / 10 步 / CFG 1.0、短边 1024、负向留空；结尾建议加 soft even frontal fill light on the face, both eyes clearly lit and visible, no shadow crossing the face。",
    "Krea2/m87_lora_v1.safetensors": "M87 风格（MGWR: M87）：Krea 2 Turbo 的 early-preview 通用审美增强 LoRA，增强构图、电影感光影、柔和氛围与画面质感，不锁定具体题材或画风；无实际触发词（Civitai trainedWords 里的 --preview 只是预览占位，不需要写）。推荐权重 0.4–0.5。",
    "Krea2/rda v1.2.safetensors": "真实细节二次元（Realistic details anime v1.2）：较真实的服装细节、皮肤与背景光影，画面偏暗；无触发词。可能让角色 LoRA / 底模自带的人物特征变弱或失效；作者推荐搭配 Detailer - beauty for Krea2，低步数（4/8 步降步 LoRA）可能模糊、加速节点可能肢体错误。提示词避免真实/照片类词，否则易完全真人化。推荐权重 0.3–0.5（工作流 29 用 0.3）。",
    "Krea2/z3zz4-k2-4_c1-st5000.safetensors": "Z3ZZ4 风格（v1.0）：精致细腻的二次元画风，适合人物立绘；无触发词。作者推荐 5000 步版本（即当前文件，2000 步为备选；另有 v2.0/st6000 更新版）。推荐权重 0.3–0.5（工作流 29 用 0.4）。",
    "MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors": "《无职转生》希露菲叶特（Sylphiette）角色 LoRA（Krea 2 版）：触发词 sylphiette，提示词需写触发词并补发色、发型、服装等外观描述。示例权重 0.85（作者样例：10 步、CFG 1、euler / simple、1152×1920 或 1920×1080）；可与其他 Krea 2 风格 LoRA 叠用。",
    "MushokuTensei/roxy-k2-01_c1-st5000.safetensors": "《无职转生》洛琪希（Roxy Migurdia）角色 LoRA（Krea 2 版）：触发词 roxy，提示词需写触发词并补蓝发双麻花辫等外观描述。示例权重 0.9（作者样例：10 步、CFG 1、euler / simple、1152×1920，提示词以 masterpiece, best quality 开头）；可与其他 Krea 2 风格 LoRA 叠用。",
    "WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors": "《鸣潮》爱弥斯（Aemeath）Krea 2 三形态角色 LoRA（RAW BF16，rank 32，2400 步）：默认原皮歌姬 Aemeath、幼年小爱（冬装）LittleAme、学院服 AcademyAme。推荐权重 0.75–0.85（便服/换装 0.55–0.65）；作者推荐 Krea 2 Turbo + Euler / Euler a、7–8 步、CFG 1.0。",
    "WutheringWaves/Cartethyia&Fleurdelys_krea2_fp8_tanger.safetensors": "《鸣潮》卡提希娅（Cartethyia）& 芙露德莉斯（Fleurdelys）双形态角色 LoRA（Krea 2 版，tanger）：少女形态用 Cartethyia (wuthering waves)（金发辫子、尖耳蓝眼、白裙、蓝白荆棘小冠、黑额印）；成年形态用 Fleurdelys (wuthering waves)（蓝色悬浮尖刺头环、黑白长裙、额角、赤脚、珠宝）；双人同框写 2girls 并同时写两人外观。无独立触发词，作者未标注权重，建议 0.8–1.0 起试。",
    "WutheringWaves/feixue_k2_2250.safetensors": "《鸣潮》绯雪（Hiyuki / Feixue）角色 LoRA（Krea 2 版）：提示词以 Feixue (Hiyuki) from Wuthering Waves 开头（无独立触发词）；红白默认形态作者推荐权重 0.85，冰蓝形态 0.55–0.68（靠提示词切换）；服装未焊死可换现代装；与风格 LoRA 叠加总权重 ≤1.9（先锁角色权重）。工作流 01/29 用 1.0；采样 euler / simple / 8 步 / CFG 1。",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "《鸣潮》绯雪（Hiyuki）一阶段月沉霜 2D 皮肤 LoRA（Krea 2 版，kifee）：触发词 hiyuki_wuwa；作者推荐 Model 权重 0.75–1.0、CLIP 1.0（私服或叠强画风 0.80–1.0），负向留空（ConditioningZeroOut）。可选外观词：原皮 long loose silver hair，高马尾 silver high ponytail with red ribbons，红瞳补救 vivid luminous rose-crimson eyes with clear ruby-red irises；换私服时直接省略原皮饰品词，不要写 no headband 等否定词。工作流 18 用 0.9。",
}

LEGACY_LORA_NOTES = {
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "写实化风格：把二次元线条往真实摄影质感拉，适合咖啡厅、街景等实景背景。推荐权重 0.6–1.0（工作流 29 用 1.0）；与其他风格 LoRA 叠加时可适当降低。",
    "Krea2/ba_style_krea2_v1.safetensors": "BA 画风：明亮通透的二次元插画感，适合日常、制服类题材。推荐权重 0.3–0.6（工作流 29 用 0.4）。",
    "Krea2/detail_slider_krea2_loraholic.safetensors": "细节滑块：增强衣料、发丝与背景的细节质感，不改变画风。推荐权重 0.2–0.4（常用 0.3），过高容易显噪。",
    "Krea2/fedor_bypass.safetensors": "Fedor 风格 LoRA：用于调整整体画风倾向，项目预设默认未启用。推荐权重 0.3–0.6，建议从小权重开始试。",
    "Krea2/krea2-masterpieces-v51.safetensors": "杰作风格：提升画面完成度与光影层次，接近海报级质感。推荐权重 0.4–0.6（工作流 29 用 0.6）。",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors": "极光旧梦：低饱和、柔和光影的怀旧氛围风格。推荐权重 0.4–0.6（工作流 29 用 0.6）。",
    "Krea2/m87_lora_v1.safetensors": "M87 风格：通用画风 LoRA，增强线条与色彩表现，常作风格基底。推荐权重 0.4–0.5。",
    "Krea2/rda v1.2.safetensors": "RDA 风格：清透干净的插画质感，适合人物特写。推荐权重 0.3–0.5（工作流 29 用 0.3）。",
    "Krea2/z3zz4-k2-4_c1-st5000.safetensors": "Z3ZZ4 风格：精致细腻的二次元画风，适合人物立绘。推荐权重 0.3–0.5（工作流 29 用 0.4）。",
    "WutheringWaves/feixue_k2_2250.safetensors": "《鸣潮》绯雪角色 LoRA（Krea 2 版）：配合角色触发词（如 Kani2reR / Hiyuki）使用，可与 Krea2 风格 LoRA 叠加。推荐权重 0.95–1.0。",
    "WutheringWaves/hiyuki_illustrious_v1.safetensors": "《鸣潮》绯雪角色 LoRA（Illustrious / SDXL 版）：配合绯雪角色 tag 使用。推荐权重 0.7 左右。",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "绯雪 2D 皮肤：偏平面立绘的皮肤风格 LoRA。推荐权重 0.6–0.8；与 hiyuki_illustrious_v1 叠加时注意总权重不要过高。",
    "WutheringWaves/wuwa_changli_illustriousXL.safetensors": "《鸣潮》长离角色 LoRA（Illustrious / SDXL 版）：配合 ch4ngli 等角色 tag 使用。推荐权重 0.7 左右。",
}

DEFAULT_LORA_TRIGGERS = {
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "Kani2reR",
    "Krea2/Mrpopo's retro anime_s050.safetensors": "retro",
    "Krea2/krea2-masterpieces-v51.safetensors": "masterpiece, very aesthetic",
    "MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors": "sylphiette",
    "MushokuTensei/roxy-k2-01_c1-st5000.safetensors": "roxy",
    "WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors": "Aemeath, LittleAme, AcademyAme",
    "WutheringWaves/Cartethyia&Fleurdelys_krea2_fp8_tanger.safetensors": "Cartethyia (wuthering waves), Fleurdelys (wuthering waves)",
    "WutheringWaves/feixue_k2_2250.safetensors": "Feixue (Hiyuki) from Wuthering Waves",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "hiyuki_wuwa",
}

LORA_CATEGORIES = ["角色", "风格", "细节", "真实感", "其他"]

DEFAULT_LORA_CATEGORIES = {
    "Krea2/K2-CG.safetensors": "角色",
    "Krea2/Krea_2_in_real_krea2_3320272_epoch_20.safetensors": "真实感",
    "Krea2/Mrpopo's retro anime_s050.safetensors": "风格",
    "Krea2/ba_style_krea2_v1.safetensors": "风格",
    "Krea2/detail_slider_krea2_loraholic.safetensors": "细节",
    "Krea2/fedor_bypass.safetensors": "其他",
    "Krea2/krea2-masterpieces-v51.safetensors": "风格",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.1.safetensors": "风格",
    "Krea2/krea2_auroraNostalgia(极光旧梦)-AURORAL-1.3.safetensors": "风格",
    "Krea2/m87_lora_v1.safetensors": "风格",
    "Krea2/rda v1.2.safetensors": "风格",
    "Krea2/z3zz4-k2-4_c1-st5000.safetensors": "风格",
    "MushokuTensei/Sylphiette-k2-01_c1-st5000.safetensors": "角色",
    "MushokuTensei/roxy-k2-01_c1-st5000.safetensors": "角色",
    "WutheringWaves/Aemeath_Trio_Krea2_RAW_r32_2400.safetensors": "角色",
    "WutheringWaves/Cartethyia&Fleurdelys_krea2_fp8_tanger.safetensors": "角色",
    "WutheringWaves/feixue_k2_2250.safetensors": "角色",
    "WutheringWaves/hiyuki_wuwa_skin1_2d_lr15_step2000.safetensors": "角色",
}

