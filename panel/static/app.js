(function(){
  "use strict";

  /* ---------- 常量 ---------- */
  var SIZES = [
    [1024, 1024, "1024 × 1024"],
    [1344, 768, "1344 × 768 · 16:9"],
    [768, 1344, "768 × 1344 · 9:16"],
    [1216, 832, "1216 × 832 · 3:2"],
    [832, 1216, "832 × 1216 · 2:3"]
  ];
  var FAV_KEY = "panel_favorites_v1";
  var PRESET_KEY = "panel_preset_v1";
  var DRAFT_KEY = "panel_studio_draft_v1";
  var THEME_KEY = "easyforme_theme";
  var GROUP_SUBS = {
    "Krea 2": "Krea 2 Turbo · 8 步 / CFG 1.0 · 13.1 GB",
    "Krea 2 RedMix 3.0": "Krea 2 RedMix 3.0 · 8 步 / CFG 1.0 · 13.1 GB",
    "Illustrious": "Illustrious XL v2.0 · 25 步 / CFG 6.0 · 6.9 GB",
    "其他": "其他已配置的工作流"
  };
  var WF_INLINE_GROUPS = ["Krea 2", "Krea 2 RedMix 3.0", "Illustrious"];
  var TEMP_PRESET_FILE = "__temp__";

  /* ---------- 工具 ---------- */
  function $(id){ return document.getElementById(id); }
  function imageUrl(name){ return "/api/image?path=" + encodeURIComponent(name); }
  function stem(name){ return name.split("/").pop().replace(/\.[^.]+$/, ""); }
  function pad2(n){ return (n < 10 ? "0" : "") + n; }
  function esc(s){
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function makeClientId(){
    if(window.crypto && window.crypto.randomUUID) return "panel-" + window.crypto.randomUUID();
    return "panel-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function formatSize(n){
    if(!n) return "";
    return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  }
  function formatDate(sec){
    if(!sec) return "";
    var d = new Date(sec * 1000);
    return pad2(d.getMonth() + 1) + "." + pad2(d.getDate());
  }
  function shortLora(name){
    return String(name).split("\\").pop().split("/").pop().replace(/\.safetensors$/i, "");
  }
  function loraType(name){
    var n = String(name).toLowerCase();
    if(n.indexOf("wutheringwaves") !== -1 || /feixue|hiyuki|changli/.test(n)) return "角色";
    if(n.indexOf("detail") !== -1) return "细节";
    if(/real|photoreal/.test(n)) return "真实感";
    return "风格";
  }
  function loraKey(name){ return String(name).replace(/\\/g, "/"); }
  function loraDisplay(name){
    return state.loraNames[loraKey(name)] || shortLora(name);
  }
  function loraCategory(name){
    return state.loraCategories[loraKey(name)] || loraType(name);
  }
  function loadFavorites(){
    try {
      var arr = JSON.parse(localStorage.getItem(FAV_KEY) || "[]");
      return new Set(Array.isArray(arr) ? arr : []);
    } catch(e){ return new Set(); }
  }
  function writeLocalFavorites(){
    try { localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(state.favorites))); } catch(e){}
  }

  /* 收藏、深浅色、上次预设持久化到 SQLite（panel/data/panel.db）；localStorage 仅作缓存与离线回退 */
  function saveFavorites(){
    writeLocalFavorites();
    postJson("/api/favorites", { favorites: Array.from(state.favorites) }).catch(function(err){
      toast("收藏保存失败：" + (err.message || "未知错误"));
    });
  }
  function savePref(key, value){
    state.prefs[key] = value;
    var payload = {};
    payload[key] = String(value);
    postJson("/api/prefs", { prefs: payload }).catch(function(){});
  }
  function loadServerState(){
    return fetchJson("/api/state").then(function(data){
      var favs = Array.isArray(data.favorites) ? data.favorites : [];
      if(!favs.length && state.favorites.size){
        // 首次接入数据库：把 localStorage 里的旧收藏迁移上去
        saveFavorites();
      } else {
        state.favorites = new Set(favs);
        writeLocalFavorites();
      }
      state.prefs = data.prefs || {};
      state.loraNames = data.lora_names || {};
      state.loraNotes = data.lora_notes || {};
      state.loraCategories = data.lora_categories || {};
      state.loraTriggers = data.lora_triggers || {};
      if(state.prefs.theme === "dark" || state.prefs.theme === "light"){
        applyTheme(state.prefs.theme, false);
      }
      return data;
    }).catch(function(err){
      console.warn("读取面板数据库失败，使用本地缓存", err);
    });
  }

  var toastTimer = null;
  function toast(msg){
    var t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ t.classList.remove("show"); }, 3400);
  }
  function copyText(text, okMsg){
    if(!text){ toast("没有可复制的内容"); return; }
    function fallback(){
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch(e){ ok = false; }
      document.body.removeChild(ta);
      toast(ok ? (okMsg || "已复制") : "复制失败，请手动复制");
    }
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(function(){
        toast(okMsg || "已复制");
      }, fallback);
    } else {
      fallback();
    }
  }

  function fetchJson(url, opts){
    return fetch(url, opts).then(function(res){
      return res.text().then(function(text){
        var data = null;
        try { data = text ? JSON.parse(text) : {}; } catch(e){ data = null; }
        if(!res.ok || !data || data.ok === false){
          var msg = data && (data.error || data.message);
          throw new Error(typeof msg === "string" && msg ? msg : ("请求失败（HTTP " + res.status + "）"));
        }
        return data;
      });
    }, function(){
      throw new Error("无法连接面板服务，请确认 server.py 仍在运行");
    });
  }
  function postJson(url, body){
    return fetchJson(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
  }

  /* ---------- 状态 ---------- */
  var state = {
    presets: [],
    presetFile: null,
    modelGroup: null,
    modelGroups: [],         // 模型库里实际存在的底模分组（没有预设也显示）
    tempPreset: null,        // 没有预设的底模使用内置模板时的临时工作流草稿（不写入 workflows/）
    paramsItem: null,        // 当前参数弹窗的数据，供「放到创作台」使用
    loras: [],              // 当前表单中的 LoRA：[{lora_name, strength_model, on}]
    lorasAll: [],
    samplers: [],
    schedulers: [],
    models: null,
    loraNames: {},
    loraNotes: {},
    loraCategories: {},
    loraTriggers: {},
    gallery: [],
    galleryMap: {},
    hiddenImages: [],
    hiddenWorkflows: [],
    favorites: loadFavorites(),
    prefs: {},
    newestFile: null,
    currentFile: null,
    lbFile: null,
    worksFilter: "all",
    searchQuery: "",
    mode: "t2i",
    batch: 1,
    steps: 8,
    cfg: 1.0,
    denoise: 1.0,
    sizeW: 1024,
    sizeH: 1024,
    busy: false,
    activeJob: null,
    comfyOnline: false,
    starting: false,
    clientId: makeClientId()
  };

  /* ---------- 深浅色切换 ---------- */
  function applyTheme(key, persist){
    key = key === "dark" ? "dark" : "light";
    document.documentElement.toggleAttribute("data-dark", key === "dark");
    try { localStorage.setItem(THEME_KEY, key); } catch(e){}
    if(persist) savePref("theme", key);
  }
  var savedTheme = "light";
  try { savedTheme = localStorage.getItem(THEME_KEY) || "light"; } catch(e){}
  applyTheme(savedTheme, false);
  $("themeBtn").addEventListener("click", function(){
    applyTheme(document.documentElement.hasAttribute("data-dark") ? "light" : "dark", true);
  });

  /* ---------- 表单辅助 ---------- */
  function ensureOption(sel, value, label){
    value = String(value);
    if(!Array.prototype.some.call(sel.options, function(o){ return o.value === value; })){
      var o = document.createElement("option");
      o.value = value; o.textContent = label || value;
      sel.appendChild(o);
    }
  }

  /* ---------- ComfyUI 状态 ---------- */
  function refreshStatus(){
    return fetchJson("/api/status").then(function(s){
      state.comfyOnline = !!s.running;
      var conn = $("comfyStatus");
      conn.classList.toggle("off", !state.comfyOnline);
      $("comfyStatusText").textContent = state.starting
        ? "正在启动 ComfyUI…"
        : (state.comfyOnline ? "ComfyUI 在线" : "ComfyUI 离线");
      $("btnStartComfy").classList.toggle("hidden", state.comfyOnline || state.starting);
      $("openComfy").classList.toggle("hidden", !state.comfyOnline);
      if(state.comfyOnline){
        conn.title = s.device || "";
        var r = s.running_count || 0, p = s.pending_count || 0;
        $("queueState").textContent = (r === 0 && p === 0) ? "空闲" : ("运行中 " + r + (p ? " · 排队 " + p : ""));
      } else {
        conn.title = "";
        $("queueState").textContent = "—";
      }
      return s;
    }).catch(function(){
      state.comfyOnline = false;
      $("comfyStatus").classList.add("off");
      $("comfyStatusText").textContent = state.starting ? "正在启动 ComfyUI…" : "ComfyUI 离线";
      $("btnStartComfy").classList.toggle("hidden", state.starting);
      $("openComfy").classList.add("hidden");
      $("queueState").textContent = "—";
    });
  }

  $("btnStartComfy").addEventListener("click", function(){
    if(state.starting) return;
    state.starting = true;
    var btn = this;
    btn.disabled = true; btn.textContent = "启动中…";
    $("comfyStatusText").textContent = "正在启动 ComfyUI…";
    postJson("/api/comfy/start", {}).then(function(){
      toast("ComfyUI 已启动");
    }).catch(function(err){
      toast("启动失败：" + (err.message || "未知错误"));
    }).then(function(){
      state.starting = false;
      btn.disabled = false; btn.textContent = "启动";
      refreshStatus();
    });
  });

  /* ---------- 创作台草稿（localStorage，关闭页面后恢复未保存的编辑） ---------- */
  var draftTimer = null;
  function loadDraft(){
    try {
      var d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      return d && typeof d === "object" ? d : null;
    } catch(e){ return null; }
  }
  function writeDraftNow(){
    clearTimeout(draftTimer);
    if(!state.presetFile || !currentPreset()) return;
    var d = {
      v: 1,
      modelGroup: state.modelGroup,
      presetFile: state.presetFile,
      prompt: $("promptBox").value,
      negative: $("negBox").value,
      negOn: $("negCheck").checked,
      width: state.sizeW,
      height: state.sizeH,
      batch: state.batch,
      seed: $("seedIn").value,
      steps: state.steps,
      cfg: state.cfg,
      denoise: state.denoise,
      prefix: $("prefixIn").value,
      sampler_name: $("samplerSel").value,
      scheduler: $("schedSel").value,
      loras: state.loras.map(function(l){
        return { lora_name: l.lora_name, strength_model: Number(l.strength_model) || 0, on: !!l.on };
      })
    };
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch(e){}
  }
  function saveDraft(){
    clearTimeout(draftTimer);
    draftTimer = setTimeout(writeDraftNow, 250);
  }
  function clearDraft(){
    clearTimeout(draftTimer);
    try { localStorage.removeItem(DRAFT_KEY); } catch(e){}
  }
  window.addEventListener("pagehide", writeDraftNow);
  window.addEventListener("beforeunload", writeDraftNow);

  function applyDraftFields(d){
    var p = currentPreset();
    if(!p) return;
    var f = p.fields;
    if(typeof d.prompt === "string"){
      $("promptBox").value = d.prompt;
      $("promptCount").textContent = d.prompt.length + " / 20000";
    }
    if(f.negative){
      if(typeof d.negative === "string") $("negBox").value = d.negative;
      var negOn = d.negOn !== false;
      $("negCheck").checked = negOn;
      $("negWrap").classList.toggle("hidden", !negOn);
      $("negHint").textContent = negOn ? "已启用" : "已关闭";
    }
    var w = parseInt(d.width, 10), h = parseInt(d.height, 10);
    if(w > 0 && h > 0){
      var sizeVal = w + "x" + h;
      ensureOption($("sizeSel"), sizeVal, w + " × " + h);
      setSize(sizeVal);
    }
    if(d.steps != null) setSteps(d.steps);
    if(d.cfg != null) setCfg(d.cfg);
    if(d.denoise != null) setDenoise(d.denoise);
    if(d.seed != null && d.seed !== "") $("seedIn").value = d.seed;
    if(d.batch != null) setBatch(d.batch);
    if(typeof d.prefix === "string") $("prefixIn").value = d.prefix;
    if(d.sampler_name){
      ensureOption($("samplerSel"), d.sampler_name);
      $("samplerSel").value = d.sampler_name;
    }
    if(d.scheduler){
      ensureOption($("schedSel"), d.scheduler);
      $("schedSel").value = d.scheduler;
    }
    if(Array.isArray(d.loras)){
      var list = [];
      d.loras.forEach(function(l){
        if(!l || !l.lora_name || !loraExistsInLibrary(l.lora_name)) return;
        var v = Number(l.strength_model) || 0;
        list.push({
          lora_name: l.lora_name,
          strength_model: Math.max(-2, Math.min(2, Math.round(v * 100) / 100)),
          on: l.on !== false
        });
      });
      state.loras = list;
      renderLoras();
    }
    saveDraft();
  }
  /* 草稿优先于默认底模/默认工作流；草稿缺失或失效时返回 false，走默认选择 */
  function restoreDraft(d){
    if(!d || typeof d !== "object") return false;
    var group = d.modelGroup;
    var file = d.presetFile;
    var cur = file && file !== TEMP_PRESET_FILE ? presetByFile(file) : null;
    var groupOk = !!group && modelGroupsList().indexOf(group) !== -1;
    if(cur){
      state.modelGroup = cur.group;
      state.presetFile = cur.file;
      renderModels();
      renderPresetSelect();
      $("presetSel").value = cur.file;
      renderPreset();
    } else if(groupOk && file === TEMP_PRESET_FILE && tempPresetForGroup(group)){
      enterTempPreset(group);
    } else if(groupOk && pickGroupPresetFile(group)){
      var fallback = pickGroupPresetFile(group);
      state.modelGroup = group;
      state.presetFile = fallback;
      renderModels();
      renderPresetSelect();
      $("presetSel").value = fallback;
      renderPreset();
    } else if(groupOk && tempPresetForGroup(group)){
      enterTempPreset(group);
    } else {
      return false;
    }
    applyDraftFields(d);
    return true;
  }

  /* ---------- 底模与预设工作流 ---------- */
  function currentPreset(){
    for(var i = 0; i < state.presets.length; i++){
      if(state.presets[i].file === state.presetFile) return state.presets[i];
    }
    if(state.tempPreset && state.tempPreset.file === state.presetFile) return state.tempPreset;
    return null;
  }
  /* 没有工作流预设时，用与后端 _builtin_template 一致的默认参数构造临时工作流草稿 */
  function tempPresetForGroup(group){
    if(WF_INLINE_GROUPS.indexOf(group) === -1) return null;
    var isIll = group === "Illustrious";
    return {
      file: TEMP_PRESET_FILE,
      label: "临时工作流 · " + group,
      group: group,
      temp: true,
      fields: {
        prompt: { text: "" },
        negative: isIll ? { text: "lowres, bad anatomy, bad hands, text, error, missing finger, extra digits, fewer digits, cropped, worst quality, low quality, low score, bad score, average score, signature, watermark, username, blurry" } : null,
        latent: { width: 1024, height: 1024, batch_size: 1 },
        sampler: {
          seed: 0,
          steps: isIll ? 25 : 8,
          cfg: isIll ? 6.0 : 1.0,
          denoise: 1.0,
          sampler_name: isIll ? "dpmpp_2m" : "euler",
          scheduler: isIll ? "karras" : "simple"
        },
        loras: [],
        save: { filename_prefix: "临时" }
      }
    };
  }
  function presetGroups(){
    var out = [];
    state.presets.forEach(function(p){ if(out.indexOf(p.group) === -1) out.push(p.group); });
    return out;
  }
  /* ---------- 默认工作流（按底模分组）与默认底模 ---------- */
  function defaultWorkflowKey(group){ return "default_workflow:" + group; }
  function defaultWorkflowFile(group){
    var f = state.prefs[defaultWorkflowKey(group)];
    var p = f ? presetByFile(f) : null;
    return p && p.group === group ? p.file : null;
  }
  function pickGroupPresetFile(group){
    var def = defaultWorkflowFile(group);
    if(def) return def;
    var first = state.presets.filter(function(p){ return p.group === group; })[0];
    return first ? first.file : null;
  }
  function defaultModelGroup(){
    var key = state.prefs.default_model;
    if(!key) return Promise.resolve(null);
    function pick(data){
      var list = (data && data.base_models) || [];
      for(var i = 0; i < list.length; i++){
        var x = list[i];
        if(x.dir + "/" + x.name === key) return x.group || modelGroupName(x.name) || null;
      }
      return null;
    }
    if(state.models) return Promise.resolve(pick(state.models));
    return fetchJson("/api/models").then(function(data){
      state.models = data;
      return pick(data);
    }).catch(function(){ return null; });
  }
  function buildSamplerSelects(){
    var s1 = $("samplerSel"); s1.innerHTML = "";
    state.samplers.forEach(function(s){
      var o = document.createElement("option");
      o.value = s; o.textContent = s; s1.appendChild(o);
    });
    var s2 = $("schedSel"); s2.innerHTML = "";
    state.schedulers.forEach(function(s){
      var o = document.createElement("option");
      o.value = s; o.textContent = s; s2.appendChild(o);
    });
  }
  function modelGroupsList(){
    var out = [];
    (state.modelGroups || []).forEach(function(g){ if(g && out.indexOf(g) === -1) out.push(g); });
    presetGroups().forEach(function(g){ if(g && out.indexOf(g) === -1) out.push(g); });
    return out;
  }
  function updateModelMeta(){
    $("modelMeta").textContent = modelGroupsList().length + " 个底模 · " + state.presets.length + " 个预设";
  }
  function enterTempPreset(group){
    var t = tempPresetForGroup(group);
    if(!t){
      showNoPresetState(group);
      return;
    }
    state.tempPreset = t;
    state.presetFile = TEMP_PRESET_FILE;
    state.modelGroup = group;
    renderModels();
    renderPresetSelect();
    $("presetSel").value = TEMP_PRESET_FILE;
    renderPreset();
  }
  function showNoPresetState(group){
    if(group && tempPresetForGroup(group)){
      enterTempPreset(group);
      return;
    }
    clearDraft();
    state.tempPreset = null;
    state.presetFile = null;
    state.modelGroup = group || null;
    state.loras = [];
    renderModels();
    renderPresetSelect();
    $("promptBox").value = "";
    $("promptCount").textContent = "0 / 20000";
    $("promptBox").placeholder = group
      ? ("「" + group + "」还没有工作流预设，请到「工作流」里新建")
      : "workflows/ 下没有找到可用的生成工作流";
    $("negBox").value = "";
    $("negCheck").checked = false;
    $("negCheck").disabled = true;
    $("negWrap").classList.add("hidden");
    $("negHint").textContent = "该工作流不使用负向提示词";
    $("prefixIn").value = "";
    $("seedIn").value = "";
    renderLoras();
  }
  function loadPresets(){
    return fetchJson("/api/workflows").then(function(data){
      state.presets = data.items || [];
      state.lorasAll = data.loras || [];
      state.samplers = data.samplers || [];
      state.schedulers = data.schedulers || [];
      state.modelGroups = data.base_groups || [];
      state.hiddenWorkflows = data.hidden_workflows || [];
      buildSamplerSelects();
      updateModelMeta();
      if(restoreDraft(loadDraft())) return;
      return defaultModelGroup().then(function(defGroup){
        var file = null, group = null;
        if(defGroup && modelGroupsList().indexOf(defGroup) !== -1){
          group = defGroup;
          if(presetGroups().indexOf(defGroup) !== -1) file = pickGroupPresetFile(defGroup);
        } else {
          var saved = state.prefs.preset || null;
          if(!saved){
            try { saved = localStorage.getItem(PRESET_KEY); } catch(e){}
          }
          if(saved && presetByFile(saved)){
            file = saved;
            group = presetByFile(file).group;
          } else if(state.presets.length){
            file = state.presets[0].file;
            group = state.presets[0].group;
          } else if(modelGroupsList().length){
            group = modelGroupsList()[0];
          }
        }
        if(file){
          state.presetFile = file;
          state.modelGroup = group;
          renderModels();
          renderPresetSelect();
          $("presetSel").value = file;
          renderPreset();
        } else if(group){
          showNoPresetState(group);
        } else {
          state.presetFile = null;
          state.modelGroup = null;
          renderModels();
          renderPresetSelect();
          $("promptBox").placeholder = "workflows/ 下没有找到可用的生成工作流";
        }
      });
    }).catch(function(err){
      toast("加载工作流失败：" + err.message);
    });
  }
  function refreshPresetsList(){
    return fetchJson("/api/workflows").then(function(data){
      state.presets = data.items || [];
      state.lorasAll = data.loras || [];
      state.samplers = data.samplers || [];
      state.schedulers = data.schedulers || [];
      state.modelGroups = data.base_groups || [];
      state.hiddenWorkflows = data.hidden_workflows || [];
      updateModelMeta();
      var prev = state.presetFile ? presetByFile(state.presetFile) : null;
      var cur = prev;
      var group = state.modelGroup;
      if(!cur && group && presetGroups().indexOf(group) !== -1){
        var defFile = pickGroupPresetFile(group);
        cur = defFile ? presetByFile(defFile) : null;
      }
      if(!cur){
        if(group && modelGroupsList().indexOf(group) === -1) group = null;
        if(!group && state.presets.length) cur = state.presets[0];
      }
      if(cur){
        state.presetFile = cur.file;
        state.modelGroup = cur.group;
        renderModels();
        renderPresetSelect();
        $("presetSel").value = cur.file;
        if(!prev){
          $("promptBox").placeholder = "输入你的创意想法…\n例如：一位白发少女，站在樱花树下，微风吹拂，唯美的氛围";
          renderPreset();
        }
      } else if(group && modelGroupsList().indexOf(group) !== -1){
        if(state.presetFile === TEMP_PRESET_FILE && state.tempPreset && state.tempPreset.group === group){
          renderModels();
          renderPresetSelect();
        } else {
          showNoPresetState(group);
        }
      } else if(modelGroupsList().length){
        showNoPresetState(modelGroupsList()[0]);
      } else {
        state.modelGroup = null;
        state.presetFile = null;
        renderModels();
        renderPresetSelect();
        $("promptBox").placeholder = "workflows/ 下没有找到可用的生成工作流";
      }
    });
  }
  function renderModels(){
    var box = $("modelList"); box.innerHTML = "";
    var groups = modelGroupsList();
    if(!groups.length){
      box.innerHTML = '<div class="lora-empty">没有可用底模</div>';
      return;
    }
    groups.forEach(function(g){
      var count = state.presets.filter(function(p){ return p.group === g; }).length;
      var sub = (GROUP_SUBS[g] || "其他已配置的底模") + " · " +
        (count ? count + " 个预设" : (tempPresetForGroup(g) ? "临时工作流（无预设）" : "暂无工作流预设"));
      var b = document.createElement("button");
      b.type = "button";
      b.className = "model-opt" + (g === state.modelGroup ? " on" : "");
      b.innerHTML = '<span class="dot"></span><span class="tx"><b>' + esc(g) + '</b><span>' + esc(sub) + '</span></span>';
      b.addEventListener("click", function(){
        if(state.modelGroup === g) return;
        state.modelGroup = g;
        var file = pickGroupPresetFile(g);
        if(file){
          state.presetFile = file;
          renderModels();
          renderPresetSelect();
          $("presetSel").value = file;
          renderPreset();
        } else {
          showNoPresetState(g);
        }
        if(currentPreset()) saveDraft();
      });
      box.appendChild(b);
    });
  }
  function renderPresetSelect(){
    var sel = $("presetSel");
    var list = state.presets.filter(function(p){ return p.group === state.modelGroup; });
    if(!list.length){
      if(state.modelGroup && tempPresetForGroup(state.modelGroup)){
        sel.innerHTML = '<option value="' + TEMP_PRESET_FILE + '">临时工作流（内置模板，不保存）</option>';
      } else {
        sel.innerHTML = '<option value="">' + (state.modelGroup ? "该底模暂无工作流预设" : "无可用工作流") + '</option>';
      }
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    sel.innerHTML = "";
    list.forEach(function(p){
      var o = document.createElement("option");
      o.value = p.file; o.textContent = p.label;
      sel.appendChild(o);
    });
  }
  $("presetSel").addEventListener("change", function(){
    if(!this.value) return;
    state.presetFile = this.value;
    renderPreset();
    saveDraft();
  });

  function renderPreset(){
    var p = currentPreset();
    if(!p) return;
    var f = p.fields;

    $("promptBox").placeholder = "输入你的创意想法…\n例如：一位白发少女，站在樱花树下，微风吹拂，唯美的氛围";
    $("promptBox").value = f.prompt.text || "";
    $("promptCount").textContent = $("promptBox").value.length + " / 20000";

    var hasNeg = !!f.negative;
    $("negBox").value = hasNeg ? (f.negative.text || "") : "";
    $("negCheck").checked = hasNeg;
    $("negCheck").disabled = !hasNeg;
    $("negBox").placeholder = hasNeg ? "" : "无 — 该工作流复用正向输出";
    $("negWrap").classList.toggle("hidden", !hasNeg);
    $("negHint").textContent = hasNeg ? "已启用" : "该工作流不使用负向提示词";

    $("prefixIn").value = f.save.filename_prefix || "";
    setSteps(f.sampler.steps);
    setCfg(f.sampler.cfg);
    setDenoise(f.sampler.denoise);
    $("seedIn").value = f.sampler.seed;

    ensureOption($("sizeSel"), f.latent.width + "x" + f.latent.height, f.latent.width + " × " + f.latent.height);
    setSize(f.latent.width + "x" + f.latent.height);
    setBatch(f.latent.batch_size || 1);

    $("samplerSel").value = f.sampler.sampler_name || "";
    $("schedSel").value = f.sampler.scheduler || "";

    state.loras = (f.loras || []).map(function(l){
      return { lora_name: l.lora_name, strength_model: Number(l.strength_model) || 0, on: true };
    });
    renderLoras();

    if(!p.temp){
      try { localStorage.setItem(PRESET_KEY, p.file); } catch(e){}
      if(state.prefs.preset !== p.file) savePref("preset", p.file);
    }
  }

  function setSize(val){
    $("sizeSel").value = String(val);
    var parts = String(val).split("x");
    var w = parseInt(parts[0], 10), h = parseInt(parts[1], 10);
    if(w && h){ state.sizeW = w; state.sizeH = h; }
    $("sizeMeta").textContent = (w && h) ? (w + " × " + h) : "—";
    updateGenNote();
  }
  $("sizeSel").addEventListener("change", function(){ setSize(this.value); saveDraft(); });

  function setSteps(v){
    v = Math.max(1, Math.min(60, parseInt(v, 10) || 1));
    state.steps = v;
    $("stepsRange").value = Math.min(40, v);
    $("stepsNum").value = v;
    updateGenNote();
  }
  function setCfg(v){
    v = parseFloat(v);
    if(isNaN(v)) v = 1;
    v = Math.max(0, Math.min(20, Math.round(v * 10) / 10));
    state.cfg = v;
    $("cfgRange").value = Math.min(10, v);
    $("cfgNum").value = v.toFixed(1);
    updateGenNote();
  }
  function setDenoise(v){
    v = parseFloat(v);
    if(isNaN(v)) v = 1;
    v = Math.max(0, Math.min(1, Math.round(v * 20) / 20));
    state.denoise = v;
    $("denoiseRange").value = v;
    $("denoiseNum").value = v.toFixed(2);
  }
  function setBatch(n){
    n = Math.max(1, Math.min(8, parseInt(n, 10) || 1));
    state.batch = n;
    var seg = $("batchSeg");
    if(!Array.prototype.some.call(seg.children, function(b){ return parseInt(b.textContent, 10) === n; })){
      var nb = document.createElement("button");
      nb.type = "button"; nb.className = "seg-btn"; nb.textContent = String(n);
      nb.addEventListener("click", function(){ setBatch(n); saveDraft(); });
      seg.appendChild(nb);
    }
    Array.prototype.forEach.call(seg.children, function(b){
      b.classList.toggle("on", parseInt(b.textContent, 10) === n);
    });
    updateGenNote();
  }
  function updateGenNote(){
    $("genNote").textContent = state.steps + " 步 · CFG " + state.cfg.toFixed(1) + " · " +
      state.sizeW + " × " + state.sizeH + (state.batch > 1 ? " · " + state.batch + " 张" : "");
  }

  /* ---------- LoRA ---------- */
  function renderLoras(){
    var box = $("loraList"); box.innerHTML = "";
    if(!state.loras.length){
      box.innerHTML = '<div class="lora-empty">此预设不加载 LoRA</div>';
    }
    state.loras.forEach(function(l, i){
      var row = document.createElement("div");
      row.className = "lora-row" + (l.on ? "" : " off");
      var wv = Number(l.strength_model).toFixed(2);
      row.innerHTML =
        '<div class="lora-top">' +
          '<button type="button" class="chk' + (l.on ? " on" : "") + '" title="启用 / 停用" aria-label="启用或停用"><svg viewBox="0 0 12 12"><path d="M2 6.2l2.6 2.6L10 3.2"/></svg></button>' +
          '<span class="lr-name" title="' + esc((state.loraNames[loraKey(l.lora_name)] ? state.loraNames[loraKey(l.lora_name)] + " · " : "") + l.lora_name) + '">' + esc(loraDisplay(l.lora_name)) + '</span>' +
          '<span class="lr-type">' + esc(loraCategory(l.lora_name)) + '</span>' +
          '<input type="number" class="lr-num" min="-2" max="2" step="0.05" value="' + wv + '" aria-label="权重">' +
          '<button type="button" class="lr-rm" title="移除" aria-label="移除 LoRA">×</button>' +
        '</div>' +
        '<div class="lr-slider"><span class="wlab">权重</span><input type="range" min="-2" max="2" step="0.05" value="' + wv + '"></div>';
      var chk = row.querySelector(".chk");
      var slider = row.querySelector("input[type=range]");
      var num = row.querySelector(".lr-num");
      var rm = row.querySelector(".lr-rm");
      chk.addEventListener("click", function(){
        l.on = !l.on;
        row.classList.toggle("off", !l.on);
        chk.classList.toggle("on", l.on);
        slider.disabled = !l.on;
        num.disabled = !l.on;
        updateLoraMeta();
        saveDraft();
      });
      slider.addEventListener("input", function(){
        l.strength_model = parseFloat(this.value) || 0;
        num.value = l.strength_model.toFixed(2);
        saveDraft();
      });
      num.addEventListener("change", function(){
        var v = parseFloat(this.value);
        if(isNaN(v)) v = 0;
        v = Math.max(-2, Math.min(2, v));
        l.strength_model = v;
        this.value = v.toFixed(2);
        slider.value = v;
        saveDraft();
      });
      rm.addEventListener("click", function(){
        state.loras.splice(i, 1);
        renderLoras();
        saveDraft();
      });
      slider.disabled = !l.on;
      num.disabled = !l.on;
      box.appendChild(row);
    });
    updateLoraMeta();
  }
  function updateLoraMeta(){
    var on = state.loras.filter(function(l){ return l.on; }).length;
    $("loraMeta").textContent = state.loras.length ? (state.loras.length + " 支 · 已启用 " + on) : "未加载";
  }
  function renderLoraPop(){
    var pop = $("loraPop"); pop.innerHTML = "";
    if(!state.lorasAll.length){
      pop.innerHTML = '<div class="lora-empty" style="padding:12px 16px;border:0">ComfyUI/models/loras 下没有 LoRA 文件</div>';
      return;
    }
    var existing = state.loras.map(function(l){ return l.lora_name; });
    var rest = state.lorasAll.filter(function(n){ return existing.indexOf(n) === -1; });
    if(!rest.length){
      pop.innerHTML = '<div class="lora-empty" style="padding:12px 16px;border:0">库中 LoRA 已全部加载</div>';
      return;
    }
    rest.forEach(function(name){
      var b = document.createElement("button");
      b.type = "button";
      b.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;";
      b.title = name;
      b.innerHTML = '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(loraDisplay(name)) +
        '</span><span class="lr-type">' + esc(loraCategory(name)) + '</span>';
      b.addEventListener("click", function(){
        state.loras.push({ lora_name: name, strength_model: 0.5, on: true });
        renderLoras();
        saveDraft();
        pop.classList.remove("show");
      });
      pop.appendChild(b);
    });
  }
  $("loraAddBtn").addEventListener("click", function(ev){
    ev.stopPropagation();
    $("setPop").classList.remove("show");
    renderLoraPop();
    $("loraPop").classList.toggle("show");
  });
  $("loraPop").addEventListener("click", function(ev){ ev.stopPropagation(); });
  document.addEventListener("click", function(){
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
  });

  /* ---------- 提示词 / 参数事件 ---------- */
  $("promptBox").addEventListener("input", function(){
    $("promptCount").textContent = this.value.length + " / 20000";
    saveDraft();
  });
  $("negBox").addEventListener("input", saveDraft);
  $("prefixIn").addEventListener("input", saveDraft);
  $("seedIn").addEventListener("input", saveDraft);
  $("samplerSel").addEventListener("change", saveDraft);
  $("schedSel").addEventListener("change", saveDraft);
  /* 把当前已启用 LoRA 的触发词补进提示词（逗号分隔，已有部分不重复插入） */
  function enabledLoraTriggers(){
    var parts = [];
    state.loras.forEach(function(l){
      if(!l.on) return;
      var t = state.loraTriggers[loraKey(l.lora_name)] || "";
      if(!t) return;
      t.split(",").forEach(function(part){
        part = part.trim();
        if(part && parts.indexOf(part) === -1) parts.push(part);
      });
    });
    return parts;
  }
  $("promptTriggerBtn").addEventListener("click", function(){
    var tags = enabledLoraTriggers();
    if(!tags.length){ toast("当前启用的 LoRA 没有配置触发词"); return; }
    var box = $("promptBox");
    var cur = box.value || "";
    var lower = cur.toLowerCase();
    var missing = tags.filter(function(t){ return lower.indexOf(t.toLowerCase()) === -1; });
    if(!missing.length){ toast("提示词里已有触发词：" + tags.join(", ")); return; }
    var add = missing.join(", ");
    var next;
    if(!cur.trim()){
      next = add;
    } else {
      var head = cur.replace(/\s+$/, "");
      if(/[,，]$/.test(head)) head = head.replace(/[,，]\s*$/, "");
      next = head + ", " + add;
    }
    box.value = next;
    box.dispatchEvent(new Event("input"));
    toast("已插入触发词：" + add);
  });
  $("negCheck").addEventListener("change", function(){
    $("negWrap").classList.toggle("hidden", !this.checked);
    $("negHint").textContent = this.checked ? "已启用" : "已关闭";
    saveDraft();
  });
  $("stepsRange").addEventListener("input", function(){ setSteps(this.value); saveDraft(); });
  $("stepsNum").addEventListener("change", function(){ setSteps(this.value); saveDraft(); });
  $("cfgRange").addEventListener("input", function(){ setCfg(this.value); saveDraft(); });
  $("cfgNum").addEventListener("change", function(){ setCfg(this.value); saveDraft(); });
  $("denoiseRange").addEventListener("input", function(){ setDenoise(this.value); saveDraft(); });
  $("denoiseNum").addEventListener("change", function(){ setDenoise(this.value); saveDraft(); });
  $("diceBtn").addEventListener("click", function(){
    $("seedIn").value = Math.floor(Math.random() * 2147483647);
    saveDraft();
  });
  function applySeedLock(){
    var on = state.prefs.lock_seed === "1";
    $("seedLock").checked = on;
    $("seedLockLbl").classList.toggle("on", on);
  }
  $("seedLock").addEventListener("change", function(){
    savePref("lock_seed", this.checked ? "1" : "0");
    applySeedLock();
    toast(this.checked ? "已锁定种子：生成完成后保持不变" : "已解锁种子：生成完成后自动随机");
  });
  $("advToggle").addEventListener("click", function(){
    var open = $("advWrap").classList.toggle("open");
    this.classList.toggle("open", open);
    this.setAttribute("aria-expanded", open ? "true" : "false");
  });

  /* ---------- 模式切换 ---------- */
  $("modeTabs").addEventListener("click", function(ev){
    var b = ev.target.closest("button");
    if(!b) return;
    state.mode = b.getAttribute("data-mode");
    Array.prototype.forEach.call(this.children, function(x){ x.classList.toggle("on", x === b); });
    $("i2iPanel").classList.toggle("hidden", state.mode !== "i2i");
  });
  $("dropzone").addEventListener("click", function(ev){
    ev.preventDefault();
    toast("图生图暂未接入，目前仅支持文生图");
  });

  /* ---------- 画廊与当前作品 ---------- */
  var pickMode = null;      // "compare" | "delete" | "fav" | "download" | null：近期作品多选模式
  var pickSel = [];
  var hiddenImagesShow = false;

  function loadGallery(){
    return fetchJson("/api/gallery").then(function(data){
      state.gallery = data.items || [];
      state.hiddenImages = data.hidden || [];
      state.galleryMap = {};
      state.gallery.forEach(function(g){ state.galleryMap[g.name] = g; });
      if(pickSel.length){
        pickSel = pickSel.filter(function(n){ return !!state.galleryMap[n]; });
      }
      syncCurrent();
      renderWorks();
      renderHiddenImages();
      if(pickMode) updatePickBar();
    }).catch(function(err){
      console.warn("加载画廊失败", err);
    });
  }

  /* 已放大到 2K/4K 的作品隐藏对应放大按钮 */
  function toggleUpscaleButtons(root, entry){
    if(!root) return;
    var lvl = Number(entry && entry.upscale_max) || 0;
    Array.prototype.forEach.call(root.querySelectorAll("[data-act='2k'], [data-act='4k']"), function(b){
      var act = b.getAttribute("data-act");
      b.classList.toggle("hidden", act === "2k" ? lvl >= 2 : lvl >= 4);
    });
  }

  function syncCurrent(){
    var name = state.currentFile;
    if(!name || !state.galleryMap[name]){
      name = state.gallery.length ? state.gallery[0].name : null;
    }
    state.currentFile = name;
    var art = $("artwork"), img = $("artImg");
    if(!name){
      art.classList.add("empty");
      img.removeAttribute("src");
      $("artNo").textContent = "—";
      $("showIndex").textContent = "N° —";
      $("artTitle").textContent = "—";
      $("artMeta").textContent = "暂无作品";
      $("artActs").classList.add("hidden");
      toggleUpscaleButtons($("artActs"), null);
      return;
    }
    art.classList.remove("empty");
    $("artActs").classList.remove("hidden");
    var entry = state.galleryMap[name] || {};
    toggleUpscaleButtons($("artActs"), entry);
    var src = imageUrl(name);
    if(img.getAttribute("src") !== src) img.src = src;
    img.alt = name;
    $("artTitle").textContent = stem(name);
    var meta = [];
    if(entry.width && entry.height) meta.push(entry.width + " × " + entry.height + " px");
    if(entry.size) meta.push(formatSize(entry.size));
    meta.push(name);
    $("artMeta").textContent = meta.join(" · ");
    var idx = 0;
    for(var i = 0; i < state.gallery.length; i++){
      if(state.gallery[i].name === name){ idx = i; break; }
    }
    $("artNo").textContent = pad2(idx + 1);
    $("showIndex").textContent = "N° " + pad2(idx + 1) + " / " + pad2(state.gallery.length);
  }

  function renderWorks(){
    var box = $("masonry"); box.innerHTML = "";
    var q = state.searchQuery.trim().toLowerCase();
    var list = state.gallery.filter(function(g){
      if(state.worksFilter === "fav" && !state.favorites.has(g.name)) return false;
      if(q && g.name.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var clearBtn = $("searchClear");
    clearBtn.classList.toggle("hidden", !state.searchQuery);
    if(state.searchQuery){
      clearBtn.textContent = "清除搜索「" + state.searchQuery + "」✕";
      clearBtn.title = "清除搜索「" + state.searchQuery + "」";
    }
    if(!list.length){
      var msg = state.searchQuery
        ? "没有找到匹配「" + state.searchQuery + "」的作品"
        : (state.worksFilter === "fav" ? "还没有收藏作品 — 悬停图片点击 ♡ 即可收藏" : "还没有作品，先在左侧生成第一张吧");
      box.innerHTML = '<div class="works-empty">' + esc(msg) + '</div>';
      updatePickBar();
      return;
    }
    list.forEach(function(g){
      var idx = state.gallery.indexOf(g);
      var selIdx = pickMode ? pickSel.indexOf(g.name) : -1;
      var fig = document.createElement("figure");
      fig.className = "work" + (pickMode ? " compare-selectable" : "") + (pickMode && selIdx >= 0 ? " selected" : "");
      var fav = state.favorites.has(g.name);
      var badge = "";
      if(pickMode === "compare"){
        badge = '<span class="cmp-badge' + (selIdx >= 0 ? " on" : "") + '">' + (selIdx >= 0 ? (selIdx + 1) : "") + '</span>';
      } else if(pickMode === "delete"){
        badge = '<span class="cmp-badge' + (selIdx >= 0 ? " on" : "") + '">' + (selIdx >= 0 ? "✓" : "") + '</span>';
      } else if(pickMode === "fav"){
        badge = '<span class="cmp-badge' + (selIdx >= 0 ? " on" : "") + '">' + (selIdx >= 0 ? "♥" : "") + '</span>';
      } else if(pickMode === "download"){
        badge = '<span class="cmp-badge' + (selIdx >= 0 ? " on" : "") + '">' + (selIdx >= 0 ? "↓" : "") + '</span>';
      }
      var upLvl = Number(g.upscale_max) || 0;
      var upBtns = "";
      if(upLvl < 2) upBtns += '<button type="button" data-w="2k">放大 2K</button>';
      if(upLvl < 4) upBtns += '<button type="button" data-w="4k">放大 4K</button>';
      fig.innerHTML =
        '<div class="ph">' + badge +
          '<img src="' + imageUrl(g.name) + '" alt="' + esc(g.name) + '" loading="lazy">' +
          '<div class="ov">' +
            '<button type="button" class="fav' + (fav ? " on" : "") + '" data-w="fav" title="' + (fav ? "取消收藏" : "收藏") + '">' + (fav ? "♥ 已收藏" : "♡ 收藏") + '</button>' +
            '<button type="button" data-w="params">查看参数</button>' +
            upBtns +
            '<button type="button" data-w="download">下载</button>' +
            '<button type="button" class="del" data-w="delete">删除</button>' +
          '</div>' +
        '</div>' +
        '<figcaption class="cap"><span class="no">' + pad2(idx + 1) + '</span><span class="nm">' + esc(stem(g.name)) + '</span><span class="dt">' + esc(formatDate(g.mtime)) + '</span></figcaption>';
      var ph = fig.querySelector(".ph");
      ph.addEventListener("click", function(ev){
        if(pickMode){ togglePickSelect(g.name); return; }
        var btn = ev.target.closest("button");
        if(!btn){ openLightbox(g.name); return; }
        var act = btn.getAttribute("data-w");
        if(act === "fav") toggleFavorite(g.name);
        else if(act === "download") downloadFile(g.name);
        else if(act === "params") openParamsModal(g.name);
        else if(act === "delete") openImageDeleteConfirm([g.name]);
        else requestUpscale(act === "4k" ? 3840 : 2560, g.name);
      });
      box.appendChild(fig);
    });
    updatePickBar();
  }

  /* ---------- 已隐藏作品（仅从面板隐藏，文件保留） ---------- */
  function renderHiddenImages(){
    var box = $("worksHiddenBox");
    if(!box) return;
    var list = state.hiddenImages || [];
    if(!list.length){
      hiddenImagesShow = false;
      box.innerHTML = "";
      return;
    }
    var h = '<div class="hidden-box"><button type="button" class="text-btn" id="imgHiddenToggle">' +
      (hiddenImagesShow ? "收起已隐藏（" + list.length + "）" : "查看已隐藏（" + list.length + "）") + '</button>';
    if(hiddenImagesShow){
      h += '<div class="hidden-list">';
      list.forEach(function(it){
        var name = it.name;
        h += '<div class="hidden-row"><div class="hidden-row-info"><b>' + esc(stem(name)) + '</b><span>' + esc(name) + '</span></div>' +
          '<button type="button" class="text-btn" data-img-restore="' + esc(name) + '">恢复</button></div>';
      });
      h += '</div>';
    }
    h += '</div>';
    box.innerHTML = h;
  }
  $("worksHiddenBox").addEventListener("click", function(ev){
    if(ev.target.closest("#imgHiddenToggle")){
      hiddenImagesShow = !hiddenImagesShow;
      renderHiddenImages();
      return;
    }
    var rb = ev.target.closest("button[data-img-restore]");
    if(!rb) return;
    var name = rb.getAttribute("data-img-restore");
    postJson("/api/image_restore", { names: [name] }).then(function(){
      toast("已恢复作品：" + stem(name));
      loadGallery();
    }).catch(function(err){
      toast("恢复失败：" + (err.message || "未知错误"));
    });
  });

  /* ---------- 近期作品多选：图片对比 / 批量删除 ---------- */
  function updatePickBar(){
    var cmpBtn = $("compareStartBtn");
    if(cmpBtn){
      cmpBtn.classList.toggle("on", pickMode === "compare");
      cmpBtn.textContent = pickMode === "compare" ? "退出对比" : "图片对比";
    }
    var delBtn = $("batchDelBtn");
    if(delBtn){
      delBtn.classList.toggle("on", pickMode === "delete");
      delBtn.textContent = pickMode === "delete" ? "退出批量" : "批量删除";
    }
    var favBtn = $("batchFavBtn");
    if(favBtn){
      favBtn.classList.toggle("on", pickMode === "fav");
      favBtn.textContent = pickMode === "fav" ? "退出批量" : "批量收藏";
    }
    var dlBtn = $("batchDlBtn");
    if(dlBtn){
      dlBtn.classList.toggle("on", pickMode === "download");
      dlBtn.textContent = pickMode === "download" ? "退出批量" : "批量下载";
    }
    var bar = $("compareBar");
    if(!bar) return;
    bar.classList.toggle("hidden", !pickMode);
    if(!pickMode) return;
    var go = $("compareGoBtn");
    var hint = $("compareBarHint");
    if(pickMode === "compare"){
      $("compareBarText").textContent = "已选 " + pickSel.length + " / 4";
      if(hint) hint.textContent = "点击图片选择要对比的作品（2–4 张）";
      go.textContent = "开始对比";
      go.classList.remove("danger");
      go.disabled = pickSel.length < 2;
    } else if(pickMode === "fav"){
      $("compareBarText").textContent = "已选 " + pickSel.length + " 张";
      if(hint) hint.textContent = "点击图片选择要收藏的作品，可多选";
      go.textContent = "收藏所选";
      go.classList.remove("danger");
      go.disabled = pickSel.length < 1;
    } else if(pickMode === "download"){
      $("compareBarText").textContent = "已选 " + pickSel.length + " 张";
      if(hint) hint.textContent = "点击图片选择要下载的作品，可多选（打包为 ZIP）";
      go.textContent = "下载所选";
      go.classList.remove("danger");
      go.disabled = pickSel.length < 1;
    } else {
      $("compareBarText").textContent = "已选 " + pickSel.length + " 张";
      if(hint) hint.textContent = "点击图片选择要删除的作品，可多选";
      go.textContent = "删除所选";
      go.classList.add("danger");
      go.disabled = pickSel.length < 1;
    }
  }
  function resetPick(){
    pickMode = null;
    pickSel = [];
    updatePickBar();
  }
  function exitPickMode(){
    resetPick();
    renderWorks();
  }
  function enterPickMode(mode){
    pickMode = mode;
    pickSel = [];
    renderWorks();
    updatePickBar();
    var tips = {
      compare: "点击图片选择要对比的作品（2–4 张）",
      delete: "点击图片选择要删除的作品，可多选",
      fav: "点击图片选择要收藏的作品，可多选",
      download: "点击图片选择要下载的作品，可多选"
    };
    toast(tips[mode] || tips.compare);
  }
  function togglePickMode(mode){
    if(pickMode === mode) exitPickMode();
    else enterPickMode(mode);
  }
  function togglePickSelect(name){
    var i = pickSel.indexOf(name);
    if(i >= 0){
      pickSel.splice(i, 1);
    } else {
      if(pickMode === "compare" && pickSel.length >= 4){ toast("最多选择 4 张作品进行对比"); return; }
      pickSel.push(name);
    }
    renderWorks();
    updatePickBar();
  }
  function startCompare(){
    if(pickSel.length < 2){ toast("至少选择 2 张作品进行对比"); return; }
    var names = pickSel.slice();
    resetPick();
    renderWorks();
    openCompareView(names);
  }
  function openImageDeleteConfirm(names){
    if(!names || !names.length) return;
    var count = names.length;
    var preview = names.slice(0, 4).map(function(n){ return esc(stem(n)); }).join("、");
    if(count > 4) preview += " 等";
    var msg = '<p class="confirm-line">' +
      (count === 1 ? '确定删除作品「<b>' + esc(stem(names[0])) + '</b>」？' : '确定删除 <b>' + count + '</b> 张作品？') + '</p>' +
      '<p class="confirm-sub">' + preview + '</p>' +
      '<p class="confirm-sub">不勾选：仅从面板隐藏（文件保留，可在近期作品底部「查看已隐藏」恢复）；勾选：删除本地文件（永久删除），并清理收藏与生成参数记录。</p>';
    openConfirm({
      title: "删除作品",
      html: msg,
      checkbox: true,
      okText: "确认删除",
      onOk: function(deleteFile){
        postJson("/api/image_delete", { names: names, delete_file: deleteFile }).then(function(res){
          var doneCount = deleteFile ? (res.deleted || []).length : count;
          if(deleteFile){
            var favChanged = false;
            names.forEach(function(n){
              if(state.favorites.delete(n)) favChanged = true;
            });
            if(favChanged){
              writeLocalFavorites();
              saveFavorites();
            }
            if(state.lbFile && names.indexOf(state.lbFile) !== -1) closeLightbox();
          }
          resetPick();
          renderWorks();
          toast(deleteFile
            ? "已删除 " + doneCount + " 张作品文件" + ((res.errors || []).length ? "（" + res.errors.length + " 张失败）" : "")
            : "已隐藏 " + count + " 张作品（可在近期作品底部「查看已隐藏」恢复）");
          return loadGallery();
        }).catch(function(err){
          toast((deleteFile ? "删除" : "隐藏") + "失败：" + (err.message || "未知错误"));
        });
      }
    });
  }

  function toggleFavorite(name){
    if(state.favorites.has(name)) state.favorites.delete(name);
    else state.favorites.add(name);
    saveFavorites();
    renderWorks();
  }
  function applyBatchFavorite(){
    if(pickMode !== "fav" || !pickSel.length) return;
    var names = pickSel.slice();
    names.forEach(function(n){ state.favorites.add(n); });
    saveFavorites();
    resetPick();
    renderWorks();
    toast("已收藏 " + names.length + " 张作品");
  }
  function downloadSelectedZip(){
    if(pickMode !== "download" || !pickSel.length) return;
    var names = pickSel.slice();
    var go = $("compareGoBtn");
    go.disabled = true;
    go.textContent = "打包中…";
    fetch("/api/images_zip", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: names })
    }).then(function(res){
      if(!res.ok){
        return res.text().then(function(t){
          var m = "下载失败（HTTP " + res.status + "）";
          try { var j = JSON.parse(t); if(j && j.error) m = j.error; } catch(e){}
          throw new Error(m);
        });
      }
      var cd = res.headers.get("Content-Disposition") || "";
      var m = /filename="?([^";]+)"?/.exec(cd);
      var fname = m ? m[1] : "EasyImage.zip";
      return res.blob().then(function(blob){
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function(){ URL.revokeObjectURL(url); }, 5000);
        resetPick();
        renderWorks();
        toast("已下载 " + names.length + " 张作品的压缩包");
      });
    }).catch(function(err){
      toast("下载失败：" + (err.message || "未知错误"));
      updatePickBar();
    });
  }

  function syncWorksFilterUi(){
    Array.prototype.forEach.call($("worksFilter").querySelectorAll("button[data-f]"), function(x){
      x.classList.toggle("on", x.getAttribute("data-f") === state.worksFilter);
    });
  }
  $("compareStartBtn").addEventListener("click", function(){ togglePickMode("compare"); });
  $("batchDelBtn").addEventListener("click", function(){ togglePickMode("delete"); });
  $("batchFavBtn").addEventListener("click", function(){ togglePickMode("fav"); });
  $("batchDlBtn").addEventListener("click", function(){ togglePickMode("download"); });
  $("worksFilter").addEventListener("click", function(ev){
    var b = ev.target.closest("button");
    if(!b) return;
    if(pickMode) resetPick();
    if(b.id === "searchClear"){
      state.searchQuery = "";
      renderWorks();
      return;
    }
    var f = b.getAttribute("data-f");
    if(!f) return;
    state.worksFilter = f;
    syncWorksFilterUi();
    renderWorks();
  });
  $("compareCancelBtn").addEventListener("click", exitPickMode);
  $("compareGoBtn").addEventListener("click", function(){
    if(pickMode === "delete"){
      if(!pickSel.length) return;
      openImageDeleteConfirm(pickSel.slice());
      return;
    }
    if(pickMode === "fav"){
      applyBatchFavorite();
      return;
    }
    if(pickMode === "download"){
      downloadSelectedZip();
      return;
    }
    startCompare();
  });

  /* ---------- 灯箱 ---------- */
  function lbNavList(){
    var q = state.searchQuery.trim().toLowerCase();
    var list = state.gallery.filter(function(g){
      if(state.worksFilter === "fav" && !state.favorites.has(g.name)) return false;
      if(q && g.name.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    if(!list.length) return state.gallery;
    if(state.lbFile){
      var found = false;
      for(var i = 0; i < list.length; i++){
        if(list[i].name === state.lbFile){ found = true; break; }
      }
      if(!found) return state.gallery;
    }
    return list;
  }
  function syncLbNav(){
    var list = lbNavList();
    var idx = -1;
    for(var i = 0; i < list.length; i++){
      if(list[i].name === state.lbFile){ idx = i; break; }
    }
    $("lbPrev").disabled = idx <= 0;
    $("lbNext").disabled = idx === -1 || idx >= list.length - 1;
  }
  function renderLightbox(name){
    var entry = state.galleryMap[name] || {};
    $("lbImg").src = imageUrl(name);
    $("lbImg").alt = name;
    $("lbName").textContent = name;
    var meta = [];
    if(entry.width && entry.height) meta.push(entry.width + " × " + entry.height + " px");
    if(entry.size) meta.push(formatSize(entry.size));
    $("lbMeta").textContent = meta.join(" · ");
    toggleUpscaleButtons($("lightbox"), entry);
    syncLbNav();
  }
  function openLightbox(name){
    if(!name) return;
    state.lbFile = name;
    renderLightbox(name);
    $("lightbox").classList.add("show");
  }
  function stepLightbox(delta){
    var list = lbNavList();
    var idx = -1;
    for(var i = 0; i < list.length; i++){
      if(list[i].name === state.lbFile){ idx = i; break; }
    }
    if(idx === -1) return;
    var next = idx + delta;
    if(next < 0 || next >= list.length) return;
    state.lbFile = list[next].name;
    renderLightbox(state.lbFile);
  }
  function closeLightbox(){
    $("lightbox").classList.remove("show");
    state.lbFile = null;
  }
  $("lbPrev").addEventListener("click", function(ev){
    ev.stopPropagation();
    stepLightbox(-1);
  });
  $("lbNext").addEventListener("click", function(ev){
    ev.stopPropagation();
    stepLightbox(1);
  });
  $("lbClose").addEventListener("click", closeLightbox);
  $("lightbox").addEventListener("click", function(ev){
    if(ev.target === this) closeLightbox();
  });
  function downloadFile(name){
    if(!name) return;
    var a = document.createElement("a");
    a.href = imageUrl(name) + "&download=1";
    a.download = name.split("/").pop();
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------- 模型库弹窗 ---------- */
  function formatSizeLong(n){
    if(!n) return "0 KB";
    if(n >= 1073741824) return (n / 1073741824).toFixed(1) + " GB";
    if(n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
    return Math.max(1, Math.round(n / 1024)) + " KB";
  }
  function libRow(item, opts){
    opts = opts || {};
    var tags = [];
    if(opts.tag) tags.push('<span class="lib-tag">' + esc(opts.tag) + '</span>');
    if(opts.current) tags.push('<span class="lib-tag on">使用中</span>');
    if(opts.def) tags.push('<span class="lib-tag on">默认</span>');
    return '<div class="lib-row">' +
      '<span class="lib-name" title="' + esc(item.name) + '">' + esc(opts.label || item.name) + '</span>' +
      tags.join("") +
      (opts.sub ? '<span class="lib-sub">' + esc(opts.sub) + '</span>' : "") +
      '<span class="lib-size">' + esc(formatSizeLong(item.size)) + '</span>' +
      (opts.action || "") +
    '</div>';
  }
  function libSection(title, en, list, renderItem){
    if(!list || !list.length) return "";
    return '<section class="lib-sec">' +
      '<div class="lib-sec-head"><h3>' + esc(title) + '<em>' + esc(en) + '</em></h3><span class="meta">' + list.length + ' 个</span></div>' +
      list.map(renderItem).join("") +
    '</section>';
  }
  function renderModelsModal(){
    var body = $("modelsBody");
    var m = state.models;
    if(!m){ body.innerHTML = '<div class="works-empty">读取中…</div>'; return; }
    var html = "";
    html += libSection("底模", "Base Models", m.base_models, function(x){
      var key = x.dir + "/" + x.name;
      var isDef = state.prefs.default_model === key;
      var action = '<button type="button" class="text-btn lib-def-btn" data-model-def="' + esc(key) + '">' +
        (isDef ? "取消默认" : "设为默认") + '</button>';
      return libRow(x, {
        tag: x.group || "",
        current: !!x.group && x.group === state.modelGroup,
        sub: x.dir,
        def: isDef,
        action: action
      });
    });
    html += libSection("文本编码器", "Text Encoders", m.text_encoders, function(x){
      return libRow(x, { sub: x.dir });
    });
    html += libSection("VAE", "VAE", m.vae, function(x){
      return libRow(x, { sub: x.dir });
    });
    html += libSection("放大模型", "Upscale Models", m.upscale_models, function(x){
      return libRow(x, { sub: x.dir });
    });
    body.innerHTML = html || '<div class="works-empty">没有找到模型文件</div>';
  }
  function loadModels(force){
    var needFetch = force || !state.models;
    if(needFetch){
      if($("modelsModal").classList.contains("show")) $("modelsBody").innerHTML = '<div class="works-empty">读取中…</div>';
      if($("loraModal").classList.contains("show")) $("loraModalBody").innerHTML = '<div class="works-empty">读取中…</div>';
      fetchJson("/api/models").then(function(data){
        state.models = data;
        if($("modelsModal").classList.contains("show")) renderModelsModal();
        if($("loraModal").classList.contains("show")) renderLoraListModal();
      }).catch(function(err){
        var msg = '<div class="works-empty">读取模型库失败：' + esc(err.message || "未知错误") + '</div>';
        if($("modelsModal").classList.contains("show")) $("modelsBody").innerHTML = msg;
        if($("loraModal").classList.contains("show")) $("loraModalBody").innerHTML = msg;
      });
    } else {
      if($("modelsModal").classList.contains("show")) renderModelsModal();
      if($("loraModal").classList.contains("show")) renderLoraListModal();
    }
  }
  function openModelsModal(){
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
    setNavActive("models");
    $("modelsModal").classList.add("show");
    loadModels(false);
  }
  function closeModelsModal(){
    $("modelsModal").classList.remove("show");
    setNavActive(navBase);
  }
  $("modelsClose").addEventListener("click", closeModelsModal);
  $("modelsModal").addEventListener("click", function(ev){
    if(ev.target === this) closeModelsModal();
  });
  $("modelsRefresh").addEventListener("click", function(){ loadModels(true); });
  $("modelsBody").addEventListener("click", function(ev){
    var btn = ev.target.closest("button[data-model-def]");
    if(!btn) return;
    var key = btn.getAttribute("data-model-def");
    if(state.prefs.default_model === key){
      savePref("default_model", "");
      toast("已取消默认底模");
    } else {
      savePref("default_model", key);
      toast("已设为默认底模：刷新或启动页面时自动选择");
    }
    renderModelsModal();
  });

  /* ---------- 通用确认弹窗（带可选「同时删除本地文件」勾选） ---------- */
  var confirmCb = null;
  function openConfirm(opts){
    opts = opts || {};
    $("confirmTitle").textContent = opts.title || "确认操作";
    $("confirmMsg").innerHTML = opts.html || "";
    $("confirmCheckRow").classList.toggle("hidden", !opts.checkbox);
    $("confirmCheck").checked = false;
    $("confirmOk").textContent = opts.okText || "确认";
    confirmCb = opts.onOk || null;
    $("confirmModal").classList.add("show");
  }
  function closeConfirm(){
    $("confirmModal").classList.remove("show");
    confirmCb = null;
  }
  $("confirmClose").addEventListener("click", closeConfirm);
  $("confirmCancel").addEventListener("click", closeConfirm);
  $("confirmModal").addEventListener("click", function(ev){
    if(ev.target === this) closeConfirm();
  });
  $("confirmOk").addEventListener("click", function(){
    var cb = confirmCb;
    var checked = $("confirmCheck").checked;
    closeConfirm();
    if(cb) cb(checked);
  });

  /* ---------- LoRA 管理弹窗（已有 LoRA 列表 + 自定义名称 / 分类 / 说明） ---------- */
  var LORA_CATS = ["角色", "风格", "细节", "真实感", "其他"];
  var loraEditName = null;
  var loraEditNote = null;
  var loraEditTrigger = null;
  var loraCatFilter = "全部";
  var loraShowHidden = false;
  function presetByFile(file){
    for(var i = 0; i < state.presets.length; i++){
      if(state.presets[i].file === file) return state.presets[i];
    }
    return null;
  }
  function hiddenLorasHtml(hiddenLoras){
    if(!hiddenLoras || !hiddenLoras.length) return "";
    var h = '<div class="hidden-box"><button type="button" class="text-btn" id="loraHiddenToggle">' +
      (loraShowHidden ? "收起已隐藏（" + hiddenLoras.length + "）" : "查看已隐藏（" + hiddenLoras.length + "）") + '</button>';
    if(loraShowHidden){
      h += '<div class="hidden-list">';
      hiddenLoras.forEach(function(k){
        h += '<div class="hidden-row"><div class="hidden-row-info"><b>' + esc(loraDisplay(k)) + '</b><span>' + esc(k) + '</span></div>' +
          '<button type="button" class="text-btn" data-lora-restore="' + esc(k) + '">恢复</button></div>';
      });
      h += '</div>';
    }
    h += '</div>';
    return h;
  }
  function renderLoraListModal(){
    var body = $("loraModalBody");
    var loras = state.models && state.models.loras;
    if(!loras){ body.innerHTML = '<div class="works-empty">读取中…</div>'; return; }
    var hiddenLoras = (state.models && state.models.hidden_loras) || [];
    if(!loras.length){
      body.innerHTML = '<div class="works-empty">' +
        (hiddenLoras.length ? "没有显示中的 LoRA，可在下方恢复已隐藏项" : "ComfyUI/models/loras 下没有 LoRA 文件") +
        '</div>' + hiddenLorasHtml(hiddenLoras);
      return;
    }

    var counts = { "全部": loras.length };
    LORA_CATS.forEach(function(c){ counts[c] = 0; });
    loras.forEach(function(x){
      var c = loraCategory(x.name);
      counts[c] = (counts[c] || 0) + 1;
    });
    if(loraCatFilter !== "全部" && !counts[loraCatFilter]) loraCatFilter = "全部";
    var filterHtml = '<div class="lora-filter">';
    ["全部"].concat(LORA_CATS).forEach(function(c){
      if(c !== "全部" && !counts[c]) return;
      filterHtml += '<button type="button" class="' + (loraCatFilter === c ? "on" : "") + '" data-lora-cat="' + esc(c) + '">' + esc(c) + '<span>' + (counts[c] || 0) + '</span></button>';
    });
    filterHtml += '</div>';

    var list = loras.filter(function(x){ return loraCatFilter === "全部" || loraCategory(x.name) === loraCatFilter; });
    var html = filterHtml + '<section class="lib-sec"><div class="lib-sec-head"><h3>LoRA<em>LoRA Files</em></h3><span class="meta">' + list.length + ' 个</span></div>';
    function rowHtml(x, rowLast){
      var key = loraKey(x.name);
      var custom = state.loraNames[key] || "";
      var orig = shortLora(x.name);
      var note = state.loraNotes[key] || "";
      var trigger = state.loraTriggers[key] || "";
      var cat = loraCategory(x.name);
      var editingName = loraEditName === key;
      var editingNote = loraEditNote === key;
      var editingTrigger = loraEditTrigger === key;
      var h = '<div class="lib-row lora-file-row' + (rowLast ? " row-last" : "") + '" data-key="' + esc(key) + '">';
      h += '<div class="lora-file-main">';
      h += '<select class="lora-cat-sel" aria-label="分类">';
      LORA_CATS.forEach(function(c){
        h += '<option value="' + esc(c) + '"' + (c === cat ? " selected" : "") + '>' + esc(c) + '</option>';
      });
      h += '</select>';
      h += '<span class="lib-name" title="' + esc(x.name) + '">' + esc(custom || orig) + '</span>' +
        '<span class="lib-size">' + esc(formatSizeLong(x.size)) + '</span>' +
        '<div class="lora-file-acts">' +
          '<button type="button" class="text-btn" data-lora-act="rename">重命名</button>' +
          '<button type="button" class="text-btn" data-lora-act="edittrigger">编辑触发词</button>' +
          '<button type="button" class="text-btn" data-lora-act="editnote">编辑说明</button>' +
          '<button type="button" class="text-btn danger" data-lora-act="delete">删除</button>' +
        '</div>';
      h += '</div>';
      h += '<div class="lora-file-sub">原文件：' + esc(x.name) + '</div>';
      if(editingName){
        h += '<div class="lora-edit-row"><span class="lora-edit-label">名称</span>' +
          '<input type="text" class="lora-edit-input lora-name-input" maxlength="60" placeholder="自定义名称（留空恢复原名）" value="' + esc(custom) + '">' +
          '<span class="lora-edit-acts"><button type="button" class="text-btn" data-lora-act="save-name">保存</button><button type="button" class="text-btn" data-lora-act="cancel-name">取消</button></span></div>';
      }
      if(editingTrigger){
        h += '<div class="lora-edit-row"><span class="lora-edit-label">触发词</span>' +
          '<input type="text" class="lora-edit-input lora-trigger-input" maxlength="120" placeholder="多个用逗号分隔，留空表示无触发词" value="' + esc(trigger) + '">' +
          '<span class="lora-edit-acts"><button type="button" class="text-btn" data-lora-act="save-trigger">保存</button><button type="button" class="text-btn" data-lora-act="cancel-trigger">取消</button></span></div>';
      } else {
        h += '<div class="lora-field lora-file-trigger' + (trigger ? "" : " empty") + '"><span class="lora-edit-label">触发词</span><span class="lora-field-value">' + (trigger ? esc(trigger) : "无触发词") + '</span></div>';
      }
      if(editingNote){
        h += '<div class="lora-edit-row lora-edit-row-note"><span class="lora-edit-label">说明</span>' +
          '<textarea class="lora-edit-input lora-note-input" maxlength="500" placeholder="写一下这个 LoRA 的用途、使用方式与推荐权重…">' + esc(note) + '</textarea>' +
          '<span class="lora-edit-acts"><button type="button" class="text-btn" data-lora-act="save-note">保存</button><button type="button" class="text-btn" data-lora-act="cancel-note">取消</button></span></div>';
      } else {
        h += '<div class="lora-field lora-file-note' + (note ? "" : " empty") + '"><span class="lora-edit-label">说明</span><span class="lora-field-value">' + (note ? esc(note) : "暂无说明") + '</span></div>';
      }
      h += '</div>';
      return h;
    }
    if(loraCatFilter === "全部"){
      /* 「全部」按分类分组显示：角色在最上面（LORA_CATS 顺序），组与组之间加分隔线 */
      var buckets = {};
      LORA_CATS.forEach(function(c){ buckets[c] = []; });
      loras.forEach(function(x){
        var c = loraCategory(x.name);
        if(!buckets[c]) c = "其他";
        buckets[c].push(x);
      });
      LORA_CATS.forEach(function(c){
        var items = buckets[c];
        if(!items.length) return;
        html += '<div class="lora-cat-sep" role="separator">' + esc(c) + '</div>';
        items.forEach(function(x, i){ html += rowHtml(x, i === items.length - 1); });
      });
    } else {
      list.forEach(function(x){ html += rowHtml(x, false); });
    }
    html += '</section>';
    html += hiddenLorasHtml(hiddenLoras);
    body.innerHTML = html;
    var focusEl = body.querySelector(".lora-name-input, .lora-note-input, .lora-trigger-input");
    if(focusEl){ focusEl.focus(); if(focusEl.select) focusEl.select(); }
  }
  function saveLoraName(key, value){
    value = String(value || "").trim();
    postJson("/api/lora_names", { name: key, display_name: value }).then(function(res){
      if(res.display_name) state.loraNames[key] = res.display_name;
      else delete state.loraNames[key];
      loraEditName = null;
      renderLoraListModal();
      renderLoras();
      toast(res.display_name ? ("已保存自定义名称：" + res.display_name) : "已恢复原名称");
    }).catch(function(err){
      toast("保存失败：" + (err.message || "未知错误"));
    });
  }
  function saveLoraNote(key, value){
    value = String(value || "").trim();
    postJson("/api/lora_notes", { name: key, note: value }).then(function(res){
      if(res.note) state.loraNotes[key] = res.note;
      else delete state.loraNotes[key];
      loraEditNote = null;
      renderLoraListModal();
      toast("说明已保存");
    }).catch(function(err){
      toast("保存失败：" + (err.message || "未知错误"));
    });
  }
  function saveLoraTrigger(key, value){
    value = String(value || "").trim();
    postJson("/api/lora_triggers", { name: key, trigger: value }).then(function(res){
      if(res.trigger) state.loraTriggers[key] = res.trigger;
      else delete state.loraTriggers[key];
      loraEditTrigger = null;
      renderLoraListModal();
      toast(res.trigger ? ("触发词已保存：" + res.trigger) : "已清除触发词");
    }).catch(function(err){
      toast("保存失败：" + (err.message || "未知错误"));
    });
  }
  function saveLoraCategory(key, category){
    postJson("/api/lora_categories", { name: key, category: category }).then(function(res){
      if(res.category) state.loraCategories[key] = res.category;
      else delete state.loraCategories[key];
      renderLoraListModal();
      renderLoras();
      toast("分类已改为「" + loraCategory(key) + "」");
    }).catch(function(err){
      toast("保存失败：" + (err.message || "未知错误"));
    });
  }
  function loraReferencingPresets(key){
    return state.presets.filter(function(p){
      return (p.fields.loras || []).some(function(l){ return loraKey(l.lora_name) === key; });
    });
  }
  function restoreHiddenLora(key){
    postJson("/api/lora_restore", { name: key }).then(function(){
      toast("已恢复 LoRA：" + loraDisplay(key));
      loadModels(true);
      refreshPresetsList().catch(function(){});
    }).catch(function(err){
      toast("恢复失败：" + (err.message || "未知错误"));
    });
  }
  function openLoraDeleteConfirm(key){
    var refs = loraReferencingPresets(key);
    var msg = '<p class="confirm-line">确定删除 LoRA「<b>' + esc(loraDisplay(key)) + '</b>」？</p>' +
      '<p class="confirm-sub">' + esc(key) + '</p>';
    if(refs.length){
      msg += '<p class="confirm-warn">被 ' + refs.length + ' 个工作流预设引用：' +
        esc(refs.slice(0, 4).map(function(p){ return p.label; }).join("、")) + (refs.length > 4 ? " 等" : "") +
        '。不勾选时仅从面板隐藏；勾选同时删除本地文件时，会先从这些预设中移除该 LoRA 再删除文件。</p>';
    } else {
      msg += '<p class="confirm-sub">不勾选：仅从面板隐藏（文件保留，可随时恢复）；勾选：删除本地文件（永久删除），并清理面板中的名称、说明、分类与触发词。</p>';
    }
    openConfirm({
      title: "删除 LoRA",
      html: msg,
      checkbox: true,
      okText: "确认删除",
      onOk: function(deleteFile){
        postJson("/api/lora_delete", { name: key, delete_file: deleteFile }).then(function(res){
          loraEditName = null; loraEditNote = null; loraEditTrigger = null;
          if(deleteFile){
            var removed = res.removed_from_presets || [];
            if(state.loras.some(function(l){ return loraKey(l.lora_name) === key; })){
              state.loras = state.loras.filter(function(l){ return loraKey(l.lora_name) !== key; });
              renderLoras();
              saveDraft();
            }
            delete state.loraNames[key];
            delete state.loraNotes[key];
            delete state.loraCategories[key];
            delete state.loraTriggers[key];
            toast("已删除 LoRA 文件：" + key + (removed.length ? "（已从 " + removed.length + " 个预设中移除）" : ""));
            refreshPresetsList().catch(function(){});
          } else {
            toast("已隐藏 LoRA：" + loraDisplay(key) + "（可在列表底部「查看已隐藏」恢复）");
          }
          loadModels(true);
        }).catch(function(err){
          toast((deleteFile ? "删除" : "隐藏") + "失败：" + (err.message || "未知错误"));
        });
      }
    });
  }
  function openLoraModal(){
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
    loraEditName = null;
    loraEditNote = null;
    loraEditTrigger = null;
    loraCatFilter = "全部";
    loraShowHidden = false;
    setNavActive("loras");
    $("loraModal").classList.add("show");
    loadModels(false);
  }
  function closeLoraModal(){
    $("loraModal").classList.remove("show");
    loraEditName = null;
    loraEditNote = null;
    loraEditTrigger = null;
    loraShowHidden = false;
    setNavActive(navBase);
  }
  $("loraModalClose").addEventListener("click", closeLoraModal);
  $("loraModal").addEventListener("click", function(ev){
    if(ev.target === this) closeLoraModal();
  });
  $("loraModalRefresh").addEventListener("click", function(){ loadModels(true); });
  $("loraModalBody").addEventListener("click", function(ev){
    var catBtn = ev.target.closest("button[data-lora-cat]");
    if(catBtn){
      loraCatFilter = catBtn.getAttribute("data-lora-cat");
      loraEditName = null;
      loraEditNote = null;
      loraEditTrigger = null;
      renderLoraListModal();
      return;
    }
    if(ev.target.closest("#loraHiddenToggle")){
      loraShowHidden = !loraShowHidden;
      renderLoraListModal();
      return;
    }
    var restoreBtn = ev.target.closest("button[data-lora-restore]");
    if(restoreBtn){
      restoreHiddenLora(restoreBtn.getAttribute("data-lora-restore"));
      return;
    }
    var btn = ev.target.closest("button[data-lora-act]");
    if(!btn) return;
    var row = btn.closest(".lora-file-row");
    var key = row ? row.getAttribute("data-key") : null;
    if(!key) return;
    var act = btn.getAttribute("data-lora-act");
    if(act === "rename"){
      loraEditName = key; loraEditNote = null; loraEditTrigger = null;
      renderLoraListModal();
    } else if(act === "editnote"){
      loraEditNote = key; loraEditName = null; loraEditTrigger = null;
      renderLoraListModal();
    } else if(act === "edittrigger"){
      loraEditTrigger = key; loraEditName = null; loraEditNote = null;
      renderLoraListModal();
    } else if(act === "delete"){
      openLoraDeleteConfirm(key);
    } else if(act === "cancel-name"){
      loraEditName = null;
      renderLoraListModal();
    } else if(act === "save-name"){
      saveLoraName(key, row.querySelector(".lora-name-input").value);
    } else if(act === "cancel-note"){
      loraEditNote = null;
      renderLoraListModal();
    } else if(act === "save-note"){
      saveLoraNote(key, row.querySelector(".lora-note-input").value);
    } else if(act === "cancel-trigger"){
      loraEditTrigger = null;
      renderLoraListModal();
    } else if(act === "save-trigger"){
      saveLoraTrigger(key, row.querySelector(".lora-trigger-input").value);
    }
  });
  $("loraModalBody").addEventListener("change", function(ev){
    var sel = ev.target.closest("select.lora-cat-sel");
    if(!sel) return;
    var row = sel.closest(".lora-file-row");
    if(!row) return;
    saveLoraCategory(row.getAttribute("data-key"), sel.value);
  });
  $("loraModalBody").addEventListener("keydown", function(ev){
    if(ev.target.classList.contains("lora-name-input")){
      if(ev.key === "Enter"){
        ev.preventDefault();
        var row = ev.target.closest(".lora-file-row");
        saveLoraName(row.getAttribute("data-key"), ev.target.value);
      }
      if(ev.key === "Escape"){
        ev.stopPropagation();
        loraEditName = null;
        renderLoraListModal();
      }
    } else if(ev.target.classList.contains("lora-trigger-input")){
      if(ev.key === "Enter"){
        ev.preventDefault();
        var row2 = ev.target.closest(".lora-file-row");
        saveLoraTrigger(row2.getAttribute("data-key"), ev.target.value);
      }
      if(ev.key === "Escape"){
        ev.stopPropagation();
        loraEditTrigger = null;
        renderLoraListModal();
      }
    } else if(ev.target.classList.contains("lora-note-input")){
      if(ev.key === "Escape"){
        ev.stopPropagation();
        loraEditNote = null;
        renderLoraListModal();
      }
    }
  });

  /* ---------- 提示词库弹窗 ---------- */
  var promptEditId = null;
  var promptItems = [];
  function promptTitleOf(x){
    if(x.title) return x.title;
    var first = String(x.prompt || "").split("\n")[0].trim();
    return first ? first.slice(0, 28) : "未命名提示词";
  }
  function renderPromptList(){
    var box = $("promptLibList");
    var rawQ = ($("promptSearch").value || "").trim();
    var q = rawQ.toLowerCase();
    var list = promptItems.filter(function(x){
      if(!q) return true;
      return (x.title || "").toLowerCase().indexOf(q) !== -1 ||
        (x.prompt || "").toLowerCase().indexOf(q) !== -1 ||
        (x.negative || "").toLowerCase().indexOf(q) !== -1;
    });
    if(!promptItems.length){
      box.innerHTML = '<div class="works-empty">提示词库还是空的，点击上方「＋ 新建提示词」添加第一条</div>';
      return;
    }
    if(!list.length){
      box.innerHTML = '<div class="works-empty">没有匹配「' + esc(rawQ) + '」的提示词</div>';
      return;
    }
    box.innerHTML = "";
    list.forEach(function(x){
      var div = document.createElement("div");
      div.className = "prompt-item";
      var meta = [String((x.prompt || "").length) + " 字"];
      if(x.negative) meta.push("含负向");
      meta.push(formatDateTime(x.updated_at || x.created_at));
      div.innerHTML =
        '<div class="prompt-item-head">' +
          '<b class="prompt-item-title">' + esc(promptTitleOf(x)) + '</b>' +
          (x.title ? '' : '<span class="lib-tag">未命名</span>') +
          '<div class="prompt-item-acts">' +
            '<button type="button" class="text-btn" data-prompt-act="fill">填入</button>' +
            '<button type="button" class="text-btn" data-prompt-act="edit">编辑</button>' +
            '<button type="button" class="text-btn" data-prompt-act="delete">删除</button>' +
          '</div>' +
        '</div>' +
        '<div class="prompt-item-text">' + esc(x.prompt) + '</div>' +
        (x.negative ? '<div class="prompt-item-neg"><span>负向</span>' + esc(x.negative) + '</div>' : '') +
        '<div class="prompt-item-meta">' + esc(meta.join(" · ")) + '</div>';
      div.querySelector('[data-prompt-act="fill"]').addEventListener("click", function(){ fillPromptFromLibrary(x); });
      div.querySelector('[data-prompt-act="edit"]').addEventListener("click", function(){ openPromptEditor(x); });
      div.querySelector('[data-prompt-act="delete"]').addEventListener("click", function(){ deletePromptItem(x); });
      box.appendChild(div);
    });
  }
  function updatePromptCounts(){
    $("promptLibCount").textContent = ($("promptLibText").value || "").length + " / 20000";
    $("promptLibNegCount").textContent = ($("promptLibNeg").value || "").length + " / 4000";
  }
  function openPromptEditor(item){
    promptEditId = item ? item.id : null;
    $("promptLibTitle").value = item ? (item.title || "") : "";
    $("promptLibText").value = item ? (item.prompt || "") : "";
    $("promptLibNeg").value = item ? (item.negative || "") : "";
    $("promptEditor").classList.remove("hidden");
    $("promptEditSave").textContent = item ? "保存修改" : "保存到词库";
    updatePromptCounts();
    setTimeout(function(){
      if(item) $("promptLibText").focus();
      else $("promptLibTitle").focus();
    }, 30);
  }
  function closePromptEditor(){
    promptEditId = null;
    $("promptEditor").classList.add("hidden");
  }
  function loadPrompts(){
    return fetchJson("/api/prompts").then(function(data){
      promptItems = data.items || [];
      renderPromptList();
    }).catch(function(err){
      $("promptLibList").innerHTML = '<div class="works-empty">读取提示词库失败：' + esc(err.message || "未知错误") + '</div>';
    });
  }
  function openPromptModal(){
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
    setNavActive("prompts");
    $("promptModal").classList.add("show");
    $("promptSearch").value = "";
    closePromptEditor();
    $("promptLibList").innerHTML = '<div class="works-empty">读取中…</div>';
    loadPrompts();
  }
  function closePromptModal(){
    $("promptModal").classList.remove("show");
    closePromptEditor();
    setNavActive(navBase);
  }
  function fillPromptFromLibrary(item){
    var box = $("promptBox");
    box.value = item.prompt || "";
    box.dispatchEvent(new Event("input"));
    var p = currentPreset();
    var hasNeg = !!(p && p.fields.negative);
    var note = "";
    if(item.negative){
      if(hasNeg){
        $("negBox").value = item.negative;
        var chk = $("negCheck");
        if(!chk.checked){ chk.checked = true; chk.dispatchEvent(new Event("change")); }
        note = "（含负向提示词）";
      } else {
        note = "（当前工作流不支持负向提示词，仅填入正向）";
      }
    }
    closePromptModal();
    window.scrollTo({ top: 0, behavior: "smooth" });
    saveDraft();
    toast("已填入提示词" + note);
  }
  function savePromptFromEditor(){
    var prompt = ($("promptLibText").value || "").trim();
    if(!prompt){ toast("正向提示词不能为空"); return; }
    var editing = promptEditId != null;
    var payload = {
      title: $("promptLibTitle").value || "",
      prompt: prompt,
      negative: $("promptLibNeg").value || ""
    };
    if(editing) payload.id = promptEditId;
    $("promptEditSave").disabled = true;
    postJson("/api/prompt_save", payload).then(function(){
      closePromptEditor();
      toast(editing ? "提示词已更新" : "已存入提示词库");
      return loadPrompts();
    }).catch(function(err){
      toast("保存失败：" + (err.message || "未知错误"));
    }).then(function(){
      $("promptEditSave").disabled = false;
    });
  }
  function deletePromptItem(item){
    if(!window.confirm("确定删除这条提示词吗？" + (item.title ? "「" + item.title + "」" : ""))) return;
    postJson("/api/prompt_delete", { id: item.id }).then(function(){
      toast("提示词已删除");
      if(promptEditId === item.id) closePromptEditor();
      return loadPrompts();
    }).catch(function(err){
      toast("删除失败：" + (err.message || "未知错误"));
    });
  }
  $("promptModalClose").addEventListener("click", closePromptModal);
  $("promptModal").addEventListener("click", function(ev){
    if(ev.target === this) closePromptModal();
  });
  $("promptNewBtn").addEventListener("click", function(){ openPromptEditor(null); });
  $("promptSearch").addEventListener("input", renderPromptList);
  $("promptLibText").addEventListener("input", updatePromptCounts);
  $("promptLibNeg").addEventListener("input", updatePromptCounts);
  $("promptEditCancel").addEventListener("click", closePromptEditor);
  $("promptEditSave").addEventListener("click", savePromptFromEditor);
  $("promptSaveLibBtn").addEventListener("click", function(){
    var text = $("promptBox").value || "";
    if(!text.trim()){ toast("当前提示词为空，先写点内容再存入词库"); return; }
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
    setNavActive("prompts");
    $("promptModal").classList.add("show");
    $("promptSearch").value = "";
    $("promptLibList").innerHTML = '<div class="works-empty">读取中…</div>';
    loadPrompts();
    openPromptEditor(null);
    $("promptLibText").value = text;
    var p = currentPreset();
    $("promptLibNeg").value = (p && p.fields.negative && $("negCheck").checked) ? $("negBox").value : "";
    updatePromptCounts();
    setTimeout(function(){ $("promptLibTitle").focus(); }, 30);
  });

  /* ---------- 创作台：保存当前工作流（覆盖当前预设 / 新增预设） ---------- */
  function openSaveWfModal(){
    var p = currentPreset();
    if(!p){ toast("没有可保存的工作流"); return; }
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
    $("saveWfCur").innerHTML = '<b>' + esc(p.label) + '</b><span>' +
      esc(p.temp ? "临时工作流（还没有预设文件）" : p.file) + '</span>';
    var canOverwrite = !p.temp;
    $("saveWfOverwriteBtn").disabled = !canOverwrite;
    $("saveWfOverwriteDesc").textContent = canOverwrite
      ? "把当前表单参数写回当前工作流预设文件，不改编号和名称。"
      : "当前是临时工作流，没有可覆盖的预设文件，请用下方「新增预设」保存。";
    $("saveWfNewName").value = "";
    $("saveWfNewBtn").disabled = false;
    $("saveWfModal").classList.add("show");
    setTimeout(function(){
      if(canOverwrite) $("saveWfOverwriteBtn").focus();
      else $("saveWfNewName").focus();
    }, 40);
  }
  function closeSaveWfModal(){
    $("saveWfModal").classList.remove("show");
  }
  function overwriteCurrentWorkflow(){
    var p = currentPreset();
    if(!p || p.temp){ toast("当前是临时工作流，没有可覆盖的预设文件"); return; }
    var edits = collectEdits(p);
    $("saveWfOverwriteBtn").disabled = true;
    postJson("/api/preset_update", { file: p.file, edits: edits }).then(function(res){
      var cur = presetByFile(res.file || p.file);
      if(cur && res.fields) cur.fields = res.fields;
      closeSaveWfModal();
      renderPreset();
      renderWfPresetList();
      toast("已覆盖保存当前预设：" + (cur ? cur.label : p.file));
    }).catch(function(err){
      $("saveWfOverwriteBtn").disabled = false;
      toast("保存失败：" + (err.message || "未知错误"));
    });
  }
  function saveAsNewWorkflow(){
    var p = currentPreset();
    if(!p){ toast("没有可保存的工作流"); return; }
    var name = $("saveWfNewName").value.trim();
    if(!name){ toast("请输入新预设名称"); $("saveWfNewName").focus(); return; }
    var edits = collectEdits(p);
    var payload = p.temp ? { group: p.group, name: name } : { from: p.file, name: name };
    $("saveWfNewBtn").disabled = true;
    postJson("/api/preset_create", payload).then(function(created){
      return postJson("/api/preset_update", { file: created.file, edits: edits }).then(function(updated){
        return refreshPresetsList().then(function(){
          var target = presetByFile(created.file);
          if(target){
            if(updated.fields) target.fields = updated.fields;
            state.modelGroup = target.group;
            state.presetFile = target.file;
            renderModels();
            renderPresetSelect();
            $("presetSel").value = target.file;
            renderPreset();
          }
          closeSaveWfModal();
          renderWfPresetList();
          toast("已保存为新预设：" + created.file);
        });
      });
    }).catch(function(err){
      $("saveWfNewBtn").disabled = false;
      toast("保存失败：" + (err.message || "未知错误"));
    });
  }
  $("saveWfPresetBtn").addEventListener("click", openSaveWfModal);
  $("saveWfClose").addEventListener("click", closeSaveWfModal);
  $("saveWfModal").addEventListener("click", function(ev){
    if(ev.target === this) closeSaveWfModal();
  });
  $("saveWfOverwriteBtn").addEventListener("click", overwriteCurrentWorkflow);
  $("saveWfNewBtn").addEventListener("click", saveAsNewWorkflow);
  $("saveWfNewName").addEventListener("keydown", function(ev){
    if(ev.key === "Enter"){ ev.preventDefault(); saveAsNewWorkflow(); }
    if(ev.key === "Escape"){ ev.stopPropagation(); closeSaveWfModal(); }
  });

  /* ---------- 工作流弹窗（编辑工作流预设内容） ---------- */
  var wfMgr = { file: null, dirty: false, saving: false, creating: false, hasNeg: false, loras: [] };
  var wfShowHidden = false;
  var WF_INPUTS =["wfPrompt","wfNegCheck","wfNeg","wfWidth","wfHeight","wfBatch","wfSteps","wfCfg","wfDenoise","wfSampler","wfScheduler","wfSeed","wfPrefix"];
  function wfDraftFromPreset(p){
    var f = p.fields;
    return {
      prompt: f.prompt.text || "",
      negative: f.negative ? (f.negative.text || "") : "",
      hasNeg: !!f.negative,
      width: f.latent.width,
      height: f.latent.height,
      batch: f.latent.batch_size || 1,
      seed: f.sampler.seed,
      steps: f.sampler.steps,
      cfg: f.sampler.cfg,
      denoise: f.sampler.denoise,
      sampler_name: f.sampler.sampler_name || "",
      scheduler: f.sampler.scheduler || "",
      prefix: f.save.filename_prefix || ""
    };
  }
  function renderWfHiddenBox(){
    var box = $("wfHiddenBox");
    if(!box) return;
    var hidden = state.hiddenWorkflows || [];
    if(!hidden.length){ box.innerHTML = ""; return; }
    var h = '<div class="hidden-box"><button type="button" class="text-btn" id="wfHiddenToggle">' +
      (wfShowHidden ? "收起已隐藏（" + hidden.length + "）" : "查看已隐藏（" + hidden.length + "）") + '</button>';
    if(wfShowHidden){
      h += '<div class="hidden-list">';
      hidden.forEach(function(x){
        h += '<div class="hidden-row"><div class="hidden-row-info"><b>' + esc(x.label || x.file) + '</b><span>' + esc(x.file) + '</span></div>' +
          '<button type="button" class="text-btn" data-wf-restore="' + esc(x.file) + '">恢复</button></div>';
      });
      h += '</div>';
    }
    h += '</div>';
    box.innerHTML = h;
  }
  function renderWfPresetList(){
    var box = $("wfPresetList"); box.innerHTML = "";
    $("wfPresetCount").textContent = state.presets.length + " 个";
    renderWfHiddenBox();
    if(!state.presets.length){
      box.innerHTML = '<div class="works-empty" style="padding:24px 0">还没有工作流预设<br>点击上方「＋ 新建」创建</div>';
      return;
    }
    var lastGroup = null;
    state.presets.forEach(function(p){
      if(p.group !== lastGroup){
        lastGroup = p.group;
        var g = document.createElement("div");
        g.className = "lora-group-label";
        g.textContent = p.group;
        box.appendChild(g);
      }
      var b = document.createElement("button");
      b.type = "button";
      b.className = "lora-preset-btn" + (p.file === wfMgr.file ? " on" : "");
      b.title = p.file;
      var isDef = defaultWorkflowFile(p.group) === p.file;
      b.innerHTML = '<span class="nm">' + esc(p.label) + '</span>' +
        (isDef ? '<span class="wf-def-tag">默认</span>' : '') +
        '<span class="n">' + (p.fields.loras ? p.fields.loras.length : 0) + '</span>';
      b.addEventListener("click", function(){
        if(p.file === wfMgr.file) return;
        if(wfMgr.dirty && !window.confirm("当前工作流的修改尚未保存，确定切换吗？")) return;
        selectWfPreset(p.file);
      });
      box.appendChild(b);
    });
  }
  function selectWfPreset(file){
    var p = presetByFile(file);
    if(!p) return;
    wfMgr.file = file;
    wfMgr.dirty = false;
    renderWfPresetList();
    renderWfEditor();
  }
  function updateWfEditorState(){
    var hint = $("wfDirtyHint");
    var has = !!(wfMgr.file && presetByFile(wfMgr.file));
    hint.textContent = !has ? "—" : (wfMgr.dirty ? "有未保存的修改" : "与预设一致");
    hint.classList.toggle("dirty", has && wfMgr.dirty);
    $("wfSaveBtn").disabled = !has || !wfMgr.dirty || wfMgr.saving;
    $("wfResetBtn").disabled = !has || !wfMgr.dirty || wfMgr.saving;
    $("wfDeleteBtn").disabled = !has || wfMgr.saving;
  }
  function markWfDirty(){
    if(!wfMgr.file || !presetByFile(wfMgr.file)) return;
    if(!wfMgr.dirty){
      wfMgr.dirty = true;
      updateWfEditorState();
    }
  }
  function updateWfDefaultBtn(){
    var p = wfMgr.file ? presetByFile(wfMgr.file) : null;
    var btn = $("wfDefaultBtn");
    if(!p){
      btn.disabled = true;
      btn.textContent = "设为默认";
      btn.classList.remove("on");
      btn.title = "";
      return;
    }
    var isDef = defaultWorkflowFile(p.group) === p.file;
    btn.disabled = false;
    btn.textContent = isDef ? "取消默认" : "设为默认";
    btn.classList.toggle("on", isDef);
    btn.title = isDef ? ("当前是「" + p.group + "」的默认工作流") : ("设为「" + p.group + "」的默认工作流，切换底模时自动选中");
  }
  function wfLoraAvailable(){
    var inChain = (wfMgr.loras || []).map(function(l){ return l.lora_name; });
    return (state.lorasAll || []).filter(function(n){ return inChain.indexOf(n) === -1; });
  }
  function renderWfLoras(){
    var loras = wfMgr.loras || [];
    $("wfLoraCount").textContent = loras.length ? loras.length + " 支" : "无";
    var box = $("wfLoraChips"); box.innerHTML = "";
    if(!loras.length){
      box.innerHTML = '<span class="wf-lora-empty">该预设不加载 LoRA</span>';
    } else {
      loras.forEach(function(l, i){
        var row = document.createElement("div");
        row.className = "wf-lora-row";
        row.title = l.lora_name;
        row.innerHTML =
          '<span class="wf-lora-name">' + esc(loraDisplay(l.lora_name)) + '</span>' +
          '<label class="wf-lora-w">权重<input type="number" class="lr-num wf-lora-num" min="-10" max="10" step="0.05" value="' + Number(l.strength_model).toFixed(2) + '" aria-label="LoRA 权重"></label>' +
          '<button type="button" class="lr-rm" title="移除" aria-label="移除 LoRA">×</button>';
        var num = row.querySelector(".wf-lora-num");
        num.addEventListener("change", function(){
          var v = parseFloat(this.value);
          if(isNaN(v)) v = 1;
          v = Math.max(-10, Math.min(10, Math.round(v * 100) / 100));
          l.strength_model = v;
          this.value = v.toFixed(2);
          markWfDirty();
        });
        row.querySelector(".lr-rm").addEventListener("click", function(){
          wfMgr.loras.splice(i, 1);
          renderWfLoras();
          markWfDirty();
        });
        box.appendChild(row);
      });
    }
    var avail = wfLoraAvailable();
    var sel = $("wfLoraAddSel"); sel.innerHTML = "";
    if(!avail.length){
      var o0 = document.createElement("option");
      o0.value = "";
      o0.textContent = (state.lorasAll && state.lorasAll.length) ? "库中 LoRA 已全部添加" : "ComfyUI/models/loras 下没有 LoRA";
      sel.appendChild(o0);
      sel.disabled = true;
      $("wfLoraAddBtn").disabled = true;
    } else {
      sel.disabled = false;
      $("wfLoraAddBtn").disabled = false;
      avail.forEach(function(n){
        var o = document.createElement("option");
        o.value = n;
        o.textContent = loraDisplay(n) + " · " + loraCategory(n);
        sel.appendChild(o);
      });
    }
  }
  $("wfLoraAddBtn").addEventListener("click", function(){
    var n = $("wfLoraAddSel").value;
    if(!n) return;
    if((wfMgr.loras || []).some(function(l){ return l.lora_name === n; })) return;
    wfMgr.loras.push({ lora_name: n, strength_model: 1.0 });
    renderWfLoras();
    markWfDirty();
  });
  $("wfDefaultBtn").addEventListener("click", function(){
    var p = wfMgr.file ? presetByFile(wfMgr.file) : null;
    if(!p) return;
    var key = defaultWorkflowKey(p.group);
    if(defaultWorkflowFile(p.group) === p.file){
      savePref(key, "");
      toast("已取消默认工作流：" + p.label);
    } else {
      savePref(key, p.file);
      toast("已设为「" + p.group + "」的默认工作流：" + p.label);
    }
    renderWfPresetList();
    updateWfDefaultBtn();
  });
  function renderWfEditor(){
    var p = wfMgr.file ? presetByFile(wfMgr.file) : null;
    var has = !!p;
    $("wfBody").classList.toggle("hidden", !has);
    $("wfEditorFoot").classList.toggle("hidden", !has);
    $("wfEmpty").classList.toggle("hidden", has);
    if(!p){
      wfMgr.hasNeg = false;
      wfMgr.loras = [];
      $("wfPresetName").textContent = "还没有工作流";
      $("wfPresetFile").textContent = "—";
      $("wfPresetGroup").textContent = "—";
      updateWfEditorState();
      updateWfDefaultBtn();
      return;
    }
    var d = wfDraftFromPreset(p);
    wfMgr.hasNeg = d.hasNeg;
    $("wfPresetName").textContent = p.label;
    $("wfPresetFile").textContent = p.file;
    $("wfPresetGroup").textContent = p.group;

    $("wfPrompt").value = d.prompt;
    $("wfNeg").value = d.negative;
    $("wfNeg").disabled = !d.hasNeg;
    $("wfNegCheck").checked = d.hasNeg;
    $("wfNegCheck").disabled = !d.hasNeg;
    $("wfNegHint").textContent = d.hasNeg ? "已启用" : "该工作流不使用负向提示词";

    $("wfWidth").value = d.width;
    $("wfHeight").value = d.height;
    $("wfBatch").value = d.batch;
    $("wfSteps").value = d.steps;
    $("wfCfg").value = d.cfg;
    $("wfDenoise").value = d.denoise;
    $("wfSeed").value = d.seed;
    $("wfPrefix").value = d.prefix;

    var s1 = $("wfSampler"); s1.innerHTML = "";
    state.samplers.forEach(function(s){
      var o = document.createElement("option");
      o.value = s; o.textContent = s; s1.appendChild(o);
    });
    if(d.sampler_name) ensureOption(s1, d.sampler_name);
    s1.value = d.sampler_name || "";
    var s2 = $("wfScheduler"); s2.innerHTML = "";
    state.schedulers.forEach(function(s){
      var o = document.createElement("option");
      o.value = s; o.textContent = s; s2.appendChild(o);
    });
    if(d.scheduler) ensureOption(s2, d.scheduler);
    s2.value = d.scheduler || "";

    wfMgr.loras = (p.fields.loras || []).map(function(l){
      return { lora_name: l.lora_name, strength_model: Number(l.strength_model) || 0 };
    });
    renderWfLoras();
    updateWfDefaultBtn();
    updateWfEditorState();
  }
  function readWfEdits(){
    var width = parseInt($("wfWidth").value, 10);
    var height = parseInt($("wfHeight").value, 10);
    var batch = parseInt($("wfBatch").value, 10);
    var steps = parseInt($("wfSteps").value, 10);
    var seed = parseInt($("wfSeed").value, 10);
    var cfg = parseFloat($("wfCfg").value);
    var denoise = parseFloat($("wfDenoise").value);
    if(!width || !height || width < 64 || height < 64 || width > 4096 || height > 4096){ toast("画幅宽高需在 64–4096 之间"); return null; }
    if(!batch || batch < 1 || batch > 8){ toast("每版张数需在 1–8 之间"); return null; }
    if(!steps || steps < 1 || steps > 200){ toast("步数需在 1–200 之间"); return null; }
    if(isNaN(seed) || seed < 0){ toast("种子必须是非负整数"); return null; }
    if(isNaN(cfg) || cfg < 0 || cfg > 50){ toast("CFG 需在 0–50 之间"); return null; }
    if(isNaN(denoise) || denoise < 0 || denoise > 1){ toast("降噪需在 0–1 之间"); return null; }
    var edits = {
      prompt: $("wfPrompt").value,
      width: width,
      height: height,
      batch: batch,
      seed: seed,
      steps: steps,
      cfg: cfg,
      denoise: denoise,
      sampler_name: $("wfSampler").value,
      scheduler: $("wfScheduler").value,
      prefix: $("wfPrefix").value,
      loras: (wfMgr.loras || []).map(function(l){
        return { lora_name: l.lora_name, strength_model: Number(l.strength_model) || 0 };
      })
    };
    if(wfMgr.hasNeg) edits.negative = $("wfNegCheck").checked ? $("wfNeg").value : "";
    return edits;
  }
  function restoreHiddenWorkflow(file){
    postJson("/api/workflow_restore", { file: file }).then(function(){
      toast("已恢复工作流：" + file);
      return refreshPresetsList().then(function(){
        renderWfPresetList();
        if(!wfMgr.file && state.presetFile && presetByFile(state.presetFile)){
          selectWfPreset(state.presetFile);
        }
      });
    }).catch(function(err){
      toast("恢复失败：" + (err.message || "未知错误"));
    });
  }
  function openWorkflowDeleteConfirm(p){
    var msg = '<p class="confirm-line">确定删除工作流预设「<b>' + esc(p.label) + '</b>」？</p>' +
      '<p class="confirm-sub">' + esc(p.file) + '</p>' +
      '<p class="confirm-sub">不勾选：仅从面板隐藏（文件保留，可在左侧底部恢复）；勾选：删除本地文件（永久删除），同名 _ui.json 若存在也一并删除。</p>';
    openConfirm({
      title: "删除工作流",
      html: msg,
      checkbox: true,
      okText: "确认删除",
      onOk: function(deleteFile){
        postJson("/api/workflow_delete", { file: p.file, delete_file: deleteFile }).then(function(res){
          Object.keys(state.prefs).forEach(function(k){
            if(k.indexOf("default_workflow:") === 0 && state.prefs[k] === p.file) delete state.prefs[k];
          });
          var wasSel = wfMgr.file === p.file;
          toast(deleteFile
            ? ("已删除工作流：" + p.file + ((res.deleted_files || []).length > 1 ? "（含同名 _ui.json）" : ""))
            : ("已隐藏工作流：" + p.file + "（可在左侧底部「查看已隐藏」恢复）"));
          return refreshPresetsList().then(function(){
            wfMgr.dirty = false;
            if(wasSel){
              var target = null;
              [state.presetFile, state.presets.length ? state.presets[0].file : null].forEach(function(f){
                if(!target && f && presetByFile(f)) target = f;
              });
              if(target) selectWfPreset(target);
              else { wfMgr.file = null; wfMgr.loras = []; renderWfPresetList(); renderWfEditor(); }
            } else {
              renderWfPresetList();
            }
          });
        }).catch(function(err){
          toast((deleteFile ? "删除" : "隐藏") + "失败：" + (err.message || "未知错误"));
        });
      }
    });
  }
  function openWfModal(){
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
    wfShowHidden = false;
    setNavActive("workflows");
    $("wfModal").classList.add("show");
    var target = null;
    [wfMgr.file, state.presetFile].forEach(function(f){
      if(!target && f && presetByFile(f)) target = f;
    });
    if(!target && state.presets.length) target = state.presets[0].file;
    if(target){
      selectWfPreset(target);
    } else {
      wfMgr.file = null;
      wfMgr.dirty = false;
      renderWfPresetList();
      renderWfEditor();
    }
  }
  function closeWfModal(){
    if(wfMgr.dirty && $("wfModal").classList.contains("show") && !window.confirm("当前工作流的修改尚未保存，确定关闭吗？")) return;
    $("wfModal").classList.remove("show");
    wfMgr.dirty = false;
    wfShowHidden = false;
    setNavActive(navBase);
  }
  $("wfModalClose").addEventListener("click", closeWfModal);
  $("wfModal").addEventListener("click", function(ev){
    if(ev.target === this) closeWfModal();
  });
  $("wfDeleteBtn").addEventListener("click", function(){
    var p = wfMgr.file ? presetByFile(wfMgr.file) : null;
    if(!p) return;
    openWorkflowDeleteConfirm(p);
  });
  $("wfHiddenBox").addEventListener("click", function(ev){
    if(ev.target.closest("#wfHiddenToggle")){
      wfShowHidden = !wfShowHidden;
      renderWfPresetList();
      return;
    }
    var b = ev.target.closest("button[data-wf-restore]");
    if(!b) return;
    restoreHiddenWorkflow(b.getAttribute("data-wf-restore"));
  });
  WF_INPUTS.forEach(function(id){
    var el = $(id);
    el.addEventListener("input", markWfDirty);
    el.addEventListener("change", markWfDirty);
  });
  $("wfNegCheck").addEventListener("change", function(){
    $("wfNeg").disabled = !this.checked;
    $("wfNegHint").textContent = this.checked ? "已启用" : "已关闭";
  });
  $("wfResetBtn").addEventListener("click", function(){
    wfMgr.dirty = false;
    renderWfEditor();
  });
  $("wfSaveBtn").addEventListener("click", function(){
    if(wfMgr.saving || !wfMgr.file || !presetByFile(wfMgr.file)) return;
    var edits = readWfEdits();
    if(!edits) return;
    wfMgr.saving = true;
    updateWfEditorState();
    postJson("/api/preset_update", { file: wfMgr.file, edits: edits }).then(function(res){
      var p = presetByFile(res.file || wfMgr.file);
      if(p && res.fields) p.fields = res.fields;
      wfMgr.dirty = false;
      if(p && p.file === state.presetFile) renderPreset();
      renderWfPresetList();
      renderWfEditor();
      toast("已保存到预设：" + (res.file || wfMgr.file));
    }).catch(function(err){
      toast("保存失败：" + (err.message || "未知错误"));
    }).then(function(){
      wfMgr.saving = false;
      updateWfEditorState();
    });
  });
  function pickWfTemplate(group){
    var list = state.presets.filter(function(p){ return p.group === group; });
    if(!list.length) return null;
    var base = list.filter(function(p){ return /基础测试|base/i.test(p.label + " " + p.file); });
    var pool = (base.length ? base : list).slice().sort(function(a, b){
      return (a.fields.loras ? a.fields.loras.length : 0) - (b.fields.loras ? b.fields.loras.length : 0);
    });
    return pool[0];
  }
  function modelGroupName(name){
    var n = String(name || "").toLowerCase();
    if(n.indexOf("redmix") !== -1) return "Krea 2 RedMix 3.0";
    if(n.indexOf("krea2") !== -1) return "Krea 2";
    if(n.indexOf("illustrious") !== -1) return "Illustrious";
    return "";
  }
  function fillWfNewModels(groups){
    var sel = $("wfNewModel"); sel.innerHTML = "";
    if(!groups.length){
      var o0 = document.createElement("option");
      o0.value = ""; o0.textContent = "没有可用底模";
      sel.appendChild(o0);
    }
    groups.slice().sort(function(a, b){
      var ia = WF_INLINE_GROUPS.indexOf(a), ib = WF_INLINE_GROUPS.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    }).forEach(function(g){
      var cnt = state.presets.filter(function(p){ return p.group === g; }).length;
      var suffix = cnt ? (cnt + " 个预设") : (WF_INLINE_GROUPS.indexOf(g) !== -1 ? "内置模板" : "暂无模板");
      var o = document.createElement("option");
      o.value = g;
      o.textContent = g + " · " + suffix;
      sel.appendChild(o);
    });
    var cur = wfMgr.file ? presetByFile(wfMgr.file) : null;
    if(cur && groups.indexOf(cur.group) !== -1) sel.value = cur.group;
    else if(groups.length) sel.value = groups[0];
    updateWfNewHint();
  }
  function populateWfNewModels(){
    /* 列出模型库里所有可用底模分组（包括还没有任何预设的底模），保证能给其他底模新建工作流 */
    var groups = modelGroupsList();
    if(groups.length){ fillWfNewModels(groups); return; }
    var sel = $("wfNewModel");
    sel.innerHTML = '<option value="">读取可用底模…</option>';
    $("wfNewHint").textContent = "";
    fetchJson("/api/models").then(function(data){
      state.models = data;
      var gl = [];
      (data.base_models || []).forEach(function(x){
        var g = x.group || modelGroupName(x.name);
        if(g && gl.indexOf(g) === -1) gl.push(g);
      });
      if($("wfNewRow").classList.contains("hidden")) return;
      fillWfNewModels(gl);
    }).catch(function(err){
      if($("wfNewRow").classList.contains("hidden")) return;
      fillWfNewModels([]);
      $("wfNewHint").textContent = "读取模型库失败：" + (err.message || "未知错误");
    });
  }
  function updateWfNewHint(){
    var group = $("wfNewModel").value;
    var tpl = pickWfTemplate(group);
    if(tpl){
      $("wfNewHint").textContent = "模板：" + tpl.label + " · 默认参数 / 空提示词 / 无 LoRA";
    } else if(group && WF_INLINE_GROUPS.indexOf(group) !== -1){
      $("wfNewHint").textContent = "模板：内置「" + group + "」基础工作流 · 默认参数 / 空提示词 / 无 LoRA";
    } else {
      $("wfNewHint").textContent = group ? "该底模暂时没有可用模板，可先准备对应的工作流 JSON" : "没有可用的底模";
    }
  }
  function createWfFromCurrent(){
    if(wfMgr.creating) return;
    var name = $("wfNewName").value.trim();
    if(!name){ toast("请输入新工作流名称"); return; }
    var group = $("wfNewModel").value;
    if(!group){ toast("没有可用的底模"); return; }
    var tpl = pickWfTemplate(group);
    if(!tpl && WF_INLINE_GROUPS.indexOf(group) === -1){ toast("该底模暂时没有可用模板"); return; }
    if(wfMgr.dirty && !window.confirm("当前工作流的修改尚未保存，确定新建吗？")) return;
    wfMgr.creating = true;
    var payload = tpl ? { from: tpl.file, name: name } : { group: group, name: name };
    postJson("/api/preset_create", payload).then(function(res){
      $("wfNewRow").classList.add("hidden");
      return refreshPresetsList().then(function(){
        selectWfPreset(res.file);
        toast("已新建工作流：" + res.file);
      });
    }).catch(function(err){
      toast("新建失败：" + (err.message || "未知错误"));
    }).then(function(){
      wfMgr.creating = false;
    });
  }
  $("wfNewBtn").addEventListener("click", function(){
    $("wfNewRow").classList.remove("hidden");
    $("wfNewName").value = "";
    populateWfNewModels();
    setTimeout(function(){ $("wfNewName").focus(); }, 30);
  });
  $("wfNewModel").addEventListener("change", updateWfNewHint);
  $("wfNewCancel").addEventListener("click", function(){
    $("wfNewRow").classList.add("hidden");
  });
  $("wfNewConfirm").addEventListener("click", createWfFromCurrent);
  $("wfNewName").addEventListener("keydown", function(ev){
    if(ev.key === "Enter"){ ev.preventDefault(); createWfFromCurrent(); }
    if(ev.key === "Escape"){ ev.stopPropagation(); $("wfNewRow").classList.add("hidden"); }
  });

  /* ---------- 当前作品区 ---------- */
  $("artImg").addEventListener("click", function(){
    if(state.currentFile) openLightbox(state.currentFile);
  });
  document.querySelectorAll(".caption [data-act], .lb-bar [data-act]").forEach(function(b){
    b.addEventListener("click", function(){
      var act = b.getAttribute("data-act");
      var inLb = $("lightbox").classList.contains("show");
      var target = inLb ? state.lbFile : state.currentFile;
      if(!target) return;
      if(act === "download") downloadFile(target);
      else if(act === "params") openParamsModal(target);
      else if(act === "delete") openImageDeleteConfirm([target]);
      else requestUpscale(act === "4k" ? 3840 : 2560, target);
    });
  });

  /* ---------- 生成参数弹窗 ---------- */
  var paramsReqSeq = 0;
  function formatDateTime(sec){
    if(!sec) return "—";
    var d = new Date(sec * 1000);
    return d.getFullYear() + "." + pad2(d.getMonth() + 1) + "." + pad2(d.getDate()) + " " +
      pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  }
  function openParamsModal(name){
    if(!name) return;
    var seq = ++paramsReqSeq;
    state.paramsItem = null;
    $("paramsApplyBtn").classList.add("hidden");
    $("paramsBody").innerHTML = '<div class="works-empty">读取参数中…</div>';
    $("paramsFoot").textContent = "生成时保存的参数快照";
    $("paramsModal").classList.add("show");
    fetchJson("/api/image_params?path=" + encodeURIComponent(name)).then(function(data){
      if(seq !== paramsReqSeq) return;
      renderParamsModal(data.item, name);
    }).catch(function(err){
      if(seq !== paramsReqSeq) return;
      $("paramsBody").innerHTML = '<div class="works-empty">读取参数失败：' + esc(err.message || "未知错误") + '</div>';
    });
  }
  function closeParamsModal(){
    $("paramsModal").classList.remove("show");
    $("paramsApplyBtn").classList.add("hidden");
    state.paramsItem = null;
    paramsReqSeq++;
  }
  function generationParamsOf(item){
    var cur = item;
    var depth = 0;
    while(cur && cur.params && depth < 4){
      if(cur.params.kind !== "upscale") return cur.params;
      cur = cur.source;
      depth++;
    }
    return null;
  }
  function loraExistsInLibrary(name){
    var key = loraKey(name);
    return (state.lorasAll || []).some(function(n){ return loraKey(n) === key; });
  }
  function applyParamsToStudio(snap){
    if(!snap || snap.kind !== "generate"){ toast("没有可用的生成参数"); return; }
    if(state.busy){ toast("当前有任务进行中，请稍候再放到创作台"); return; }
    closeParamsModal();
    if($("lightbox").classList.contains("show")) closeLightbox();

    var targetPreset = snap.workflow ? presetByFile(snap.workflow) : null;
    var groupFromModel = modelGroupName(snap.model || "");
    var group = null;
    if(targetPreset) group = targetPreset.group;
    else if(groupFromModel && modelGroupsList().indexOf(groupFromModel) !== -1) group = groupFromModel;
    else if(state.modelGroup && modelGroupsList().indexOf(state.modelGroup) !== -1) group = state.modelGroup;

    var notes = [];
    if(targetPreset){
      state.modelGroup = targetPreset.group;
      state.presetFile = targetPreset.file;
      renderModels();
      renderPresetSelect();
      $("presetSel").value = targetPreset.file;
      renderPreset();
    } else if(group && presetGroups().indexOf(group) !== -1){
      var file = pickGroupPresetFile(group);
      if(file){
        state.modelGroup = group;
        state.presetFile = file;
        renderModels();
        renderPresetSelect();
        $("presetSel").value = file;
        renderPreset();
      }
    } else if(group && tempPresetForGroup(group)){
      enterTempPreset(group);
      notes.push("该底模没有预设，已使用临时工作流");
    } else if(!currentPreset()){
      toast("找不到对应的底模或工作流预设，无法回填");
      return;
    } else {
      notes.push("未识别到图片底模，沿用当前工作流");
    }
    var cur = currentPreset();
    if(!cur){ toast("没有可用的工作流，无法回填"); return; }
    var f = cur.fields;

    if(typeof snap.prompt === "string"){
      $("promptBox").value = snap.prompt;
      $("promptBox").dispatchEvent(new Event("input"));
    }
    if(snap.negative === null || snap.negative === undefined){
      if(f.negative){
        $("negBox").value = "";
        $("negCheck").checked = false;
        $("negCheck").dispatchEvent(new Event("change"));
      }
    } else if(f.negative){
      $("negBox").value = String(snap.negative);
      $("negCheck").checked = true;
      $("negCheck").dispatchEvent(new Event("change"));
    } else if(snap.negative){
      notes.push("当前工作流不支持负向提示词，已忽略负向");
    }
    var w = parseInt(snap.width, 10), h = parseInt(snap.height, 10);
    if(w > 0 && h > 0){
      var sizeVal = w + "x" + h;
      ensureOption($("sizeSel"), sizeVal, w + " × " + h);
      setSize(sizeVal);
    }
    if(snap.steps !== undefined && snap.steps !== null) setSteps(snap.steps);
    if(snap.cfg !== undefined && snap.cfg !== null) setCfg(snap.cfg);
    if(snap.denoise !== undefined && snap.denoise !== null) setDenoise(snap.denoise);
    if(snap.seed !== undefined && snap.seed !== null) $("seedIn").value = snap.seed;
    if(snap.batch !== undefined && snap.batch !== null) setBatch(snap.batch);
    if(typeof snap.prefix === "string") $("prefixIn").value = snap.prefix;
    if(snap.sampler_name){
      ensureOption($("samplerSel"), snap.sampler_name);
      $("samplerSel").value = snap.sampler_name;
    }
    if(snap.scheduler){
      ensureOption($("schedSel"), snap.scheduler);
      $("schedSel").value = snap.scheduler;
    }
    if(Array.isArray(snap.loras)){
      var list = [], missing = [];
      snap.loras.forEach(function(l){
        if(!l || !l.lora_name) return;
        if(loraExistsInLibrary(l.lora_name)){
          list.push({ lora_name: l.lora_name, strength_model: Number(l.strength_model) || 0, on: true });
        } else {
          missing.push(shortLora(l.lora_name));
        }
      });
      state.loras = list;
      renderLoras();
      if(missing.length) notes.push("跳过不存在的 LoRA：" + missing.join("、"));
    }
    navBase = "create";
    setNavActive("create");
    window.scrollTo({ top: 0, behavior: "smooth" });
    saveDraft();
    toast("已把生成参数放到创作台" + (notes.length ? "（" + notes.join("；") + "）" : ""));
  }
  function paramsVal(v){
    if(v === null || v === undefined || v === "") return "—";
    return String(v);
  }
  function paramsGrid(rows){
    return '<div class="params-grid">' + rows.map(function(r){
      return '<div class="params-row"><span class="k">' + esc(r[0]) + '</span><span class="v">' + esc(r[1]) + '</span></div>';
    }).join("") + '</div>';
  }
  function paramsBlockHtml(p){
    if(!p) return "";
    if(p.kind === "upscale"){
      var rows = [
        ["放大模型", p.model || "—"],
        ["目标尺寸", (p.width && p.height) ? (p.width + " × " + p.height + " px") : "—"],
        ["长边", p.long_edge ? (p.long_edge + " px") : "—"],
        ["保存前缀", p.prefix || "—"],
        ["原图", p.source || (p.input_image ? p.input_image + "（仅元数据）" : "未记录")]
      ];
      return '<div class="params-sec">' +
        '<div class="params-sec-title">放大参数<em>Upscale</em>' + (p.from_metadata ? '<span class="lib-tag">PNG 元数据</span>' : '') + '</div>' +
        paramsGrid(rows) + '</div>';
    }
    var prompt = p.prompt || "";
    var neg = p.negative;
    var h = '<div class="params-sec">';
    h += '<div class="params-sec-title">提示词<em>Prompt</em>' + (p.from_metadata ? '<span class="lib-tag">PNG 元数据</span>' : '');
    if(prompt) h += '<button type="button" class="text-btn params-copy-btn" data-copy-prompt title="复制提示词">复制</button>';
    h += '</div>';
    h += '<div class="params-prompt">' + (prompt ? esc(prompt) : '<span class="dim">（空）</span>') + '</div>';
    if(neg !== null && neg !== undefined){
      h += '<div class="params-sub">负向提示词</div>';
      h += '<div class="params-prompt neg">' + (neg ? esc(neg) : '<span class="dim">（空）</span>') + '</div>';
    }
    var rows = [
      ["底模", p.model || "—"],
      ["尺寸", (p.width && p.height) ? (p.width + " × " + p.height + " px") : "—"],
      ["步数", paramsVal(p.steps)],
      ["CFG", paramsVal(p.cfg)],
      ["采样器", paramsVal(p.sampler_name)],
      ["调度器", paramsVal(p.scheduler)],
      ["降噪", paramsVal(p.denoise)],
      ["种子", paramsVal(p.seed)],
      ["每版张数", paramsVal(p.batch)],
      ["保存前缀", p.prefix || "—"]
    ];
    if(p.workflow) rows.push(["工作流预设", p.workflow]);
    var genAt = p.generated_at || p.submitted_at;
    if(genAt) rows.push(["生成时间", formatDateTime(genAt)]);
    h += paramsGrid(rows);
    h += '<div class="params-sub">LoRA 链</div>';
    if(p.loras && p.loras.length){
      h += '<div class="params-loras">' + p.loras.map(function(l){
        return '<span class="params-lora"><b>' + esc(loraDisplay(l.lora_name)) + '</b>' +
          '<span>' + esc(shortLora(l.lora_name)) + '</span>' +
          '<em>' + Number(l.strength_model).toFixed(2) + '</em></span>';
      }).join("") + '</div>';
    } else {
      h += '<div class="params-none">未加载 LoRA</div>';
    }
    h += '</div>';
    return h;
  }
  function renderParamsModal(item, reqName){
    var body = $("paramsBody");
    state.paramsItem = null;
    $("paramsApplyBtn").classList.add("hidden");
    if(!item){
      $("paramsFoot").textContent = "生成参数 · " + reqName;
      body.innerHTML = '<div class="works-empty">图片不存在或已被移除</div>';
      return;
    }
    if(!item.params){
      $("paramsFoot").textContent = "生成参数 · " + item.name;
      body.innerHTML = '<div class="works-empty">该作品没有参数记录<br>（可能由外部工具生成，或图片内没有元数据）</div>';
      return;
    }
    state.paramsItem = item;
    $("paramsApplyBtn").classList.toggle("hidden", !generationParamsOf(item));
    var html = "";
    var cur = item;
    var depth = 0;
    var isUpscale = item.params.kind === "upscale";
    while(cur && cur.params && depth < 4){
      if(depth > 0){
        html += '<div class="params-chain-head">' +
          (cur.params.kind === "upscale" ? "原图（放大）" : "原图生成参数") + ' · ' + esc(cur.name) + '</div>';
      } else if(isUpscale){
        html += '<div class="params-file">当前作品 · ' + esc(cur.name) + '</div>';
      }
      html += paramsBlockHtml(cur.params);
      cur = cur.source;
      depth++;
    }
    if(isUpscale && !item.source){
      html += '<div class="params-none" style="margin-top:8px">没有找到原图的生成参数记录</div>';
    }
    var meta = [item.params.from_metadata ? "参数来自图片内嵌的 PNG 元数据" : "参数来自生成时保存的参数快照"];
    $("paramsFoot").textContent = "生成参数 · " + item.name + " · " + meta.join(" · ");
    body.innerHTML = html;
  }
  $("paramsClose").addEventListener("click", closeParamsModal);
  $("paramsModal").addEventListener("click", function(ev){
    if(ev.target === this) closeParamsModal();
  });
  $("paramsBody").addEventListener("click", function(ev){
    var btn = ev.target.closest("[data-copy-prompt]");
    if(!btn) return;
    var sec = btn.closest(".params-sec");
    var box = sec ? sec.querySelector(".params-prompt:not(.neg)") : null;
    copyText(box ? box.textContent : "", "已复制提示词");
  });
  $("paramsApplyBtn").addEventListener("click", function(){
    var snap = generationParamsOf(state.paramsItem);
    if(!snap){ toast("这张图没有可用的生成参数"); return; }
    applyParamsToStudio(snap);
  });

  /* ---------- 作品对比视图与参数对比 ---------- */
  var compareItems = [];
  var compareParamsSeq = 0;
  function openCompareView(names){
    if(!names || names.length < 2) return;
    compareItems = names.slice();
    var grid = $("compareGrid");
    grid.innerHTML = "";
    grid.className = "compare-grid";
    var allPortrait = true;
    names.forEach(function(name, i){
      var entry = state.galleryMap[name] || {};
      var w = entry.width || 0, h = entry.height || 0;
      if(!(h > w)) allPortrait = false;
      var fig = document.createElement("figure");
      fig.className = "compare-cell";
      fig.innerHTML = '<div class="compare-img-wrap"><img src="' + imageUrl(name) + '" alt="' + esc(name) + '"></div>' +
        '<figcaption class="compare-cap"><span class="no">' + pad2(i + 1) + '</span>' +
        '<span class="nm" title="' + esc(name) + '">' + esc(stem(name)) + '</span>' +
        '<span class="dm">' + (w && h ? (w + " × " + h) : "") + '</span></figcaption>';
      grid.appendChild(fig);
    });
    grid.classList.add(allPortrait ? "portrait" : "wide", "n" + names.length);
    $("compareSummary").textContent = names.length + " 张作品 · " + (allPortrait ? "竖图并排" : "2 列对比");
    $("compareView").classList.add("show");
  }
  function closeCompareView(){
    closeCompareParamsModal();
    $("compareView").classList.remove("show");
    compareItems = [];
  }
  function openCompareParamsModal(){
    var names = compareItems.slice();
    if(names.length < 2) return;
    var seq = ++compareParamsSeq;
    $("compareParamsBody").innerHTML = '<div class="works-empty">读取参数中…</div>';
    $("compareParamsModal").classList.add("show");
    Promise.all(names.map(function(name){
      return fetchJson("/api/image_params?path=" + encodeURIComponent(name)).then(function(data){
        return { name: name, params: generationParamsOf(data.item) };
      }).catch(function(){
        return { name: name, params: null };
      });
    })).then(function(results){
      if(seq !== compareParamsSeq) return;
      renderCompareParamsModal(results);
    });
  }
  function closeCompareParamsModal(){
    $("compareParamsModal").classList.remove("show");
    compareParamsSeq++;
  }
  function cmpLoraRaw(p){
    if(!p.loras || !p.loras.length) return "";
    return p.loras.map(function(l){
      return shortLora(l.lora_name) + " × " + Number(l.strength_model).toFixed(2);
    }).join("\n");
  }
  function renderCompareParamsModal(items){
    var body = $("compareParamsBody");
    var hasAny = items.some(function(x){ return !!x.params; });
    if(!hasAny){
      body.innerHTML = '<div class="works-empty">所选作品都没有生成参数记录</div>';
      return;
    }
    var rows = [
      ["底模", function(p){ return p.model || "—"; }],
      ["尺寸", function(p){ return (p.width && p.height) ? (p.width + " × " + p.height + " px") : "—"; }],
      ["步数", function(p){ return paramsVal(p.steps); }],
      ["CFG", function(p){ return paramsVal(p.cfg); }],
      ["采样器", function(p){ return paramsVal(p.sampler_name); }],
      ["调度器", function(p){ return paramsVal(p.scheduler); }],
      ["降噪", function(p){ return paramsVal(p.denoise); }],
      ["种子", function(p){ return paramsVal(p.seed); }],
      ["每版张数", function(p){ return paramsVal(p.batch); }],
      ["保存前缀", function(p){ return p.prefix || "—"; }]
    ];
    var h = '<div class="cmp-table-wrap"><table class="cmp-table"><thead><tr><th>参数</th>';
    items.forEach(function(it, i){
      h += '<th title="' + esc(it.name) + '"><span class="no">' + pad2(i + 1) + '</span>' + esc(stem(it.name)) + '</th>';
    });
    h += '</tr></thead><tbody>';
    rows.forEach(function(row){
      var vals = items.map(function(it){ return it.params ? row[1](it.params) : "无生成参数记录"; });
      var diff = vals.some(function(v){ return v !== vals[0]; });
      h += '<tr class="' + (diff ? "diff" : "") + '"><th>' + esc(row[0]) + '</th>';
      items.forEach(function(it, i){
        h += '<td class="' + (it.params ? "" : "none") + '">' + esc(vals[i]) + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody></table></div>';

    function cmpLoraListHtml(p){
      if(!p.loras || !p.loras.length) return '<div class="cmp-lora-empty">未加载 LoRA</div>';
      return p.loras.map(function(l, i){
        var display = loraDisplay(l.lora_name);
        var full = shortLora(l.lora_name);
        var tip = (display !== full ? display + " · " : "") + l.lora_name;
        return '<div class="cmp-lora-row" title="' + esc(tip) + '">' +
          '<span class="idx">' + pad2(i + 1) + '</span>' +
          '<span class="nm">' + esc(display) + '</span>' +
          '<em>× ' + Number(l.strength_model).toFixed(2) + '</em></div>';
      }).join("");
    }
    var loraKeys = items.map(function(it){
      return it.params ? cmpLoraRaw(it.params) : "\u0000missing";
    });
    var loraDiff = loraKeys.some(function(k){ return k !== loraKeys[0]; });
    h += '<div class="cmp-prompts cmp-loras' + (loraDiff ? " diff" : "") + '">' +
      '<div class="cmp-prompts-title">LoRA 链<em>LoRA Chain</em></div>' +
      '<div class="cmp-prompt-grid" style="--cmp-cols:' + items.length + '">';
    items.forEach(function(it, i){
      var loraBd = it.params ? cmpLoraListHtml(it.params) : '<div class="cmp-lora-empty">无参数记录</div>';
      h += '<div class="cmp-prompt-card"><div class="hd" title="' + esc(it.name) + '"><span class="no">' + pad2(i + 1) + '</span>' + esc(stem(it.name)) + '</div>' +
        '<div class="bd">' + loraBd + '</div></div>';
    });
    h += '</div></div>';

    function promptsSection(title, en, getVal, skipIfAllNull){
      var raw = items.map(function(it){
        return it.params ? { ok: true, val: getVal(it.params) } : { ok: false, val: null };
      });
      if(skipIfAllNull && !raw.some(function(r){ return r.ok && r.val !== null && r.val !== undefined; })) return "";
      var keys = raw.map(function(r){
        return r.ok ? String(r.val === null || r.val === undefined ? "" : r.val) : "\u0000missing";
      });
      var diff = keys.some(function(k){ return k !== keys[0]; });
      var s = '<div class="cmp-prompts' + (diff ? " diff" : "") + '">' +
        '<div class="cmp-prompts-title">' + esc(title) + '<em>' + esc(en) + '</em></div>' +
        '<div class="cmp-prompt-grid" style="--cmp-cols:' + items.length + '">';
      items.forEach(function(it, i){
        var r = raw[i];
        var text;
        if(!r.ok) text = '<span style="color:var(--text-2)">无参数记录</span>';
        else if(r.val === null || r.val === undefined) text = '<span style="color:var(--text-2)">（无）</span>';
        else if(String(r.val) === "") text = '<span style="color:var(--text-2)">（空）</span>';
        else text = esc(String(r.val));
        s += '<div class="cmp-prompt-card"><div class="hd" title="' + esc(it.name) + '"><span class="no">' + pad2(i + 1) + '</span>' + esc(stem(it.name)) + '</div>' +
          '<div class="bd">' + text + '</div></div>';
      });
      s += '</div></div>';
      return s;
    }
    h += promptsSection("提示词", "Prompt", function(p){ return p.prompt || ""; }, false);
    h += promptsSection("负向提示词", "Negative", function(p){
      return (p.negative === null || p.negative === undefined) ? null : p.negative;
    }, true);
    body.innerHTML = h;
  }
  $("compareClose").addEventListener("click", closeCompareView);
  $("compareParamsBtn").addEventListener("click", openCompareParamsModal);
  $("compareParamsClose").addEventListener("click", closeCompareParamsModal);
  $("compareParamsModal").addEventListener("click", function(ev){
    if(ev.target === this) closeCompareParamsModal();
  });

  /* ---------- 捐赠弹窗 ---------- */
  function openDonateModal(){
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
    $("donateModal").classList.add("show");
  }
  function closeDonateModal(){
    $("donateModal").classList.remove("show");
  }
  $("donateClose").addEventListener("click", closeDonateModal);
  $("donateModal").addEventListener("click", function(ev){
    if(ev.target === this) closeDonateModal();
  });

  /* ---------- 关于 Easy Image ---------- */
  function openAboutModal(){
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
    $("aboutModal").classList.add("show");
  }
  function closeAboutModal(){
    $("aboutModal").classList.remove("show");
  }
  $("aboutClose").addEventListener("click", closeAboutModal);
  $("aboutModal").addEventListener("click", function(ev){
    if(ev.target === this) closeAboutModal();
  });

  function setArtProgress(label, value, max){
    $("artwork").classList.add("busy");
    $("artProgress").classList.add("show");
    $("artPLabel").classList.add("show");
    var bar = $("artProgressBar");
    if(max > 0){
      $("artPLabel").textContent = label + " · 第 " + value + " / " + max + " 步";
      bar.classList.remove("indeterminate");
      bar.style.width = Math.min(100, Math.round(value / max * 100)) + "%";
    } else {
      $("artPLabel").textContent = label;
      bar.classList.add("indeterminate");
      bar.style.width = "";
    }
  }
  function clearArtProgress(){
    $("artwork").classList.remove("busy");
    $("artProgress").classList.remove("show");
    $("artPLabel").classList.remove("show");
    var bar = $("artProgressBar");
    bar.classList.remove("indeterminate");
    bar.style.width = "0%";
    $("artWarn").classList.remove("show");
    $("artInterrupt").disabled = false;
    $("artInterrupt").textContent = "中断";
  }

  document.addEventListener("keydown", function(ev){
    if(ev.key === "Escape"){
      if($("confirmModal").classList.contains("show")) closeConfirm();
      else if($("saveWfModal").classList.contains("show")) closeSaveWfModal();
      else if($("compareParamsModal").classList.contains("show")) closeCompareParamsModal();
      else if($("compareView").classList.contains("show")) closeCompareView();
      else if($("paramsModal").classList.contains("show")) closeParamsModal();
      else if($("donateModal").classList.contains("show")) closeDonateModal();
      else if($("aboutModal").classList.contains("show")) closeAboutModal();
      else if($("promptModal").classList.contains("show")) closePromptModal();
      else if($("lightbox").classList.contains("show")) closeLightbox();
      closeSearch();
      if($("modelsModal").classList.contains("show")) closeModelsModal();
      if($("wfModal").classList.contains("show")) closeWfModal();
      if($("loraModal").classList.contains("show")) closeLoraModal();
      if($("setModal").classList.contains("show")) closeSetModal();
      $("loraPop").classList.remove("show");
      $("setPop").classList.remove("show");
    }
    if($("lightbox").classList.contains("show") && !$("paramsModal").classList.contains("show") &&
       (ev.key === "ArrowLeft" || ev.key === "ArrowRight")){
      ev.preventDefault();
      stepLightbox(ev.key === "ArrowRight" ? 1 : -1);
    }
    if((ev.ctrlKey || ev.metaKey) && ev.key === "Enter" && !$("searchOverlay").classList.contains("show")){
      ev.preventDefault();
      $("genBtn").click();
    }
  });

  /* ---------- 任务进度（后端代连 ComfyUI WebSocket，页面轮询 /api/progress） ---------- */
  function prefInt(key, def, max){
    var v = state.prefs[key];
    if(v === undefined || v === null || v === "") return def;
    var n = parseInt(v, 10);
    if(isNaN(n) || n < 0) return def;
    return Math.min(max, n);
  }
  function stepLimitSec(){ return prefInt("step_limit", 30, 3600); }
  function imageLimitSec(){ return prefInt("image_limit", 600, 86400); }
  function fmtDur(s){
    if(!(s >= 0)) s = 0;
    if(s < 60) return s.toFixed(1) + "s";
    var m = Math.floor(s / 60), r = s - m * 60;
    if(m < 60) return m + " 分 " + r.toFixed(1) + "s";
    var h = Math.floor(m / 60);
    return h + " 小时 " + (m % 60) + " 分";
  }
  function limitText(sec){
    return (sec >= 60 && sec % 60 === 0) ? (sec / 60) + " 分钟" : sec + " 秒";
  }
  function clearJobTimers(job){
    if(job && job.timers){
      job.timers.forEach(function(t){ clearInterval(t); });
      job.timers = null;
      job.done = true;
    }
  }
  function applyProgress(job, val, max, ts){
    if(!job || job.done || !max || max <= 0) return;
    if(job.stepValue !== val || job.stepMax !== max){
      job.stepValue = val;
      job.stepMax = max;
      job.stepTs = ts > 0 ? ts : Date.now() / 1000;
    }
    renderJobProgress(job);
  }

  /* 统一的生成/放大进度显示：步数、本步耗时、已用总时长、超限提示 */
  function renderJobProgress(job){
    if(!job || job.done) return;
    var now = Date.now();
    var elapsed = job.t0 ? Math.max(0, (now - job.t0) / 1000) : 0;
    var up = job.kind === "upscale";
    var sp = job.split;
    var multi = !!(sp && sp.count > 1);
    var hasProg = job.stepValue != null && job.stepMax > 0;
    var done = hasProg ? job.stepValue : 0;
    var maxSteps = hasProg ? job.stepMax : (job.total || 0);
    var inStep = hasProg && job.stepValue < job.stepMax;
    var stepElapsed = inStep ? Math.max(0, now / 1000 - job.stepTs) : 0;
    var prefix = up ? "放大中" : "生成中";
    if(multi) prefix += " " + sp.index + " / " + sp.count + " 张";

    var genText;
    if(multi) genText = prefix + " · " + fmtDur(elapsed);
    else if(hasProg || maxSteps > 0) genText = prefix + " " + done + " / " + maxSteps + " · " + fmtDur(elapsed);
    else genText = prefix + " · " + fmtDur(elapsed);
    $("genLabel").textContent = genText;

    var genBar = $("genBar");
    if(up && !hasProg){
      genBar.classList.add("indeterminate");
      genBar.style.width = "";
    } else if(maxSteps > 0){
      var ratio = hasProg ? done / maxSteps : 0;
      if(multi) ratio = (sp.index - 1 + ratio) / sp.count;
      genBar.classList.remove("indeterminate");
      genBar.style.width = Math.max(0, Math.min(100, Math.round(ratio * 100))) + "%";
    } else {
      genBar.classList.remove("indeterminate");
      genBar.style.width = "0%";
    }

    $("artwork").classList.add("busy");
    $("artProgress").classList.add("show");
    $("artPLabel").classList.add("show");
    var artText = prefix;
    if(hasProg){
      artText += " · 第 " + done + " / " + maxSteps + " 步";
      if(inStep) artText += " · 本步 " + stepElapsed.toFixed(1) + "s";
      artText += " · 已用 " + fmtDur(elapsed);
    } else {
      artText += " · 已用 " + fmtDur(elapsed);
    }
    $("artPLabel").textContent = artText;
    var artBar = $("artProgressBar");
    if(hasProg){
      artBar.classList.remove("indeterminate");
      artBar.style.width = Math.min(100, Math.round(done / maxSteps * 100)) + "%";
    } else {
      artBar.classList.add("indeterminate");
      artBar.style.width = "";
    }

    var warnKind = null;
    if(!up){
      if(job.imageLimit > 0 && elapsed > job.imageLimit) warnKind = "image";
      else if(job.stepLimit > 0 && inStep && stepElapsed > job.stepLimit) warnKind = "step";
    }
    job.warnKind = warnKind;
    var warn = $("artWarn");
    if(warnKind){
      $("artWarnText").textContent = warnKind === "image"
        ? ("单图已用 " + fmtDur(elapsed) + "，超过上限 " + limitText(job.imageLimit))
        : ("当前步已用 " + stepElapsed.toFixed(1) + "s，超过上限 " + limitText(job.stepLimit));
      warn.classList.add("show");
      $("artInterrupt").disabled = !!job.interrupting;
      $("artInterrupt").textContent = job.interrupting ? "中断中…" : "中断";
    } else {
      warn.classList.remove("show");
    }
  }

  $("artInterrupt").addEventListener("click", function(){
    var job = state.activeJob;
    if(!job || job.interrupting) return;
    job.interrupting = true;
    this.disabled = true;
    this.textContent = "中断中…";
    postJson("/comfy/interrupt", { prompt_id: job.promptId }).then(function(){
      /* ComfyUI 会将任务标记为 interrupted，由历史轮询收尾 */
    }).catch(function(err){
      job.interrupting = false;
      $("artInterrupt").disabled = false;
      $("artInterrupt").textContent = "中断";
      toast("中断失败：" + (err.message || "未知错误"));
    });
  });

  function finishJobUi(){
    clearJobTimers(state.activeJob);
    state.busy = false;
    state.activeJob = null;
    var btn = $("genBtn");
    btn.disabled = false;
    $("genLabel").textContent = "开始生成";
    $("genBar").classList.remove("indeterminate");
    $("genBar").style.width = "0%";
    clearArtProgress();
  }
  function clearServerJob(jobId){
    if(!jobId) return;
    postJson("/api/job_clear", { id: jobId }).catch(function(){});
  }

  function startJob(kind, requestPromise, totalSteps, opts){
    opts = opts || {};
    state.busy = true;
    var btn = $("genBtn");
    btn.disabled = true;
    $("genLabel").textContent = "提交中…";
    $("genBar").classList.add("indeterminate");
    $("genBar").style.width = "";
    setArtProgress(kind === "upscale" ? "放大中…" : "提交中…", 0, 0);
    requestPromise.then(function(res){
      var job = {
        kind: kind, promptId: res.prompt_id, jobId: opts.jobId || res.job_id || res.prompt_id, total: totalSteps || 0, timers: [],
        split: opts.split || null, onDone: opts.onDone || null,
        t0: Date.now(), stepValue: null, stepMax: 0, stepTs: null, warnKind: null, interrupting: false,
        stepLimit: stepLimitSec(), imageLimit: imageLimitSec()
      };
      state.activeJob = job;
      $("queueState").textContent = "运行中 1";
      renderJobProgress(job);
      waitForJob(job);
    }).catch(function(err){
      finishJobUi();
      var msg = (kind === "upscale" ? "放大失败：" : "生成失败：") + (err.message || "未知错误");
      if(opts.onDone) opts.onDone({ ok: false, message: msg });
      else { toast(msg); refreshStatus(); }
    });
  }

  function waitForJob(job){
    var errors = 0;
    var t0 = Date.now();
    var hardMs = Math.max(45 * 60 * 1000, (job.imageLimit + 900) * 1000);
    function fail(message){
      clearServerJob(job.jobId);
      finishJobUi();
      if(job.onDone) job.onDone({ ok: false, message: message });
      else { toast(message); refreshStatus(); }
    }
    var histTimer = setInterval(function(){
      if(job.done) return;
      if(Date.now() - t0 > hardMs){
        fail("等待超时：任务仍未完成");
        return;
      }
      fetchJson("/comfy/history/" + encodeURIComponent(job.promptId)).then(function(data){
        if(job.done) return;
        errors = 0;
        var rec = data && data[job.promptId];
        if(!rec) return;
        handleJobDone(job, rec);
      }).catch(function(){
        if(job.done) return;
        errors++;
        if(errors >= 8) fail("无法连接 ComfyUI，任务可能已中断");
      });
    }, 1200);
    var progTimer = setInterval(function(){
      if(job.done) return;
      fetchJson("/api/progress?prompt_id=" + encodeURIComponent(job.promptId)).then(function(data){
        if(job.done) return;
        var p = data && data.progress;
        if(p && p.max > 0) applyProgress(job, Number(p.value) || 0, Number(p.max) || 0, Number(p.ts) || 0);
      }).catch(function(){});
    }, 500);
    var uiTimer = setInterval(function(){
      if(job.done) return;
      renderJobProgress(job);
    }, 500);
    job.timers = [histTimer, progTimer, uiTimer];
  }

  function handleJobDone(job, rec){
    if(job.done) return;
    var dur = job.t0 ? Math.max(0, (Date.now() - job.t0) / 1000) : null;
    var durText = dur == null ? "" : ("（用时 " + fmtDur(dur) + "）");
    var status = rec.status || {};
    var images = [];
    var outputs = rec.outputs || {};
    Object.keys(outputs).forEach(function(nid){
      var out = outputs[nid] || {};
      (out.images || []).forEach(function(im){
        if(im && im.filename){
          var sub = (im.subfolder || "").replace(/\\/g, "/");
          images.push(sub ? sub + "/" + im.filename : im.filename);
        }
      });
    });
    var errMsg = null, interrupted = false;
    (status.messages || []).forEach(function(m){
      if(!m || !m.length) return;
      if(m[0] === "execution_error"){
        var d = m[1] || {};
        errMsg = (d.node_type ? d.node_type + "：" : "") + (d.exception_message || "执行出错");
      }
      if(m[0] === "execution_interrupted") interrupted = true;
    });

    finishJobUi();

    var failMsg = null;
    if(errMsg) failMsg = (job.kind === "upscale" ? "放大失败：" : "生成失败：") + String(errMsg).slice(0, 180);
    else if(interrupted) failMsg = "任务已中断" + durText;
    else if(!status.completed || !images.length) failMsg = "任务结束但没有输出图片" + (status.status_str ? "（" + status.status_str + "）" : "");
    if(failMsg){
      clearServerJob(job.jobId);
      if(job.onDone) job.onDone({ ok: false, message: failMsg });
      else { toast(failMsg); refreshStatus(); }
      return;
    }

    /* 认领这次提交的输出图片，把生成时保存的参数快照关联到图片上 */
    postJson("/api/snapshot_bind", { prompt_id: job.promptId, images: images }).catch(function(){});

    state.newestFile = images[0];
    state.currentFile = images[0];
    if(job.onDone){
      loadGallery();
      job.onDone({ ok: true, images: images, seconds: dur });
      return;
    }
    clearServerJob(job.jobId);
    toast((job.kind === "upscale" ? "放大完成：" : "生成完成：") + images[0] + durText);
    if(job.kind === "generate" && state.prefs.lock_seed !== "1"){
      $("seedIn").value = Math.floor(Math.random() * 2147483647);
      saveDraft();
    }
    loadGallery();
    refreshStatus();
  }

  /* ---------- 生成 ---------- */
  function collectEdits(preset){
    var f = preset.fields;
    var edits = {
      prompt: $("promptBox").value,
      width: state.sizeW,
      height: state.sizeH,
      batch: state.batch,
      seed: parseInt($("seedIn").value, 10) || 0,
      steps: state.steps,
      cfg: state.cfg,
      denoise: state.denoise,
      prefix: $("prefixIn").value,
      loras: state.loras.filter(function(l){ return l.on; }).map(function(l){
        return { lora_name: l.lora_name, strength_model: Number(l.strength_model) || 0 };
      })
    };
    if(f.negative){
      edits.negative = $("negCheck").checked ? $("negBox").value : "";
    }
    if($("samplerSel").value) edits.sampler_name = $("samplerSel").value;
    if($("schedSel").value) edits.scheduler = $("schedSel").value;
    return edits;
  }

  function generateRequest(p, edits){
    var body = { client_id: state.clientId, edits: edits };
    if(p.temp) body.group = p.group;
    else body.file = p.file;
    return postJson("/api/generate", body);
  }

  $("genBtn").addEventListener("click", function(){
    if(state.busy) return;
    if(state.mode !== "t2i"){ toast("图生图暂未接入，请切换回文生图"); return; }
    var restart = state.prefs.restart_each === "1";
    if(!state.comfyOnline && !restart){ toast("ComfyUI 未启动，请点击右上角的「启动」"); return; }
    var p = currentPreset();
    if(!p){
      toast(state.modelGroup ? ("「" + state.modelGroup + "」还没有工作流预设，请到「工作流」里新建") : "没有可用的工作流");
      return;
    }
    var edits = collectEdits(p);
    var total = edits.steps || p.fields.sampler.steps;
    if(!restart){
      startJob("generate", generateRequest(p, edits), total);
      return;
    }
    startSplitGenerate(p, edits, total);
  });

  /* 每图一进程：按每版张数逐张串行，每张提交前先重启 ComfyUI，种子依次 +1；批次计划存后端以便刷新后续跑 */
  function splitStage(label){
    state.busy = true;
    $("genBtn").disabled = true;
    $("genLabel").textContent = label;
    $("genBar").classList.add("indeterminate");
    $("genBar").style.width = "";
    setArtProgress(label, 0, 0);
  }
  function splitRequestBody(plan, index){
    var e = {};
    Object.keys(plan.edits || {}).forEach(function(k){ e[k] = plan.edits[k]; });
    e.batch = 1;
    e.seed = (Number(plan.edits && plan.edits.seed) || 0) + index - 1;
    var body = { client_id: state.clientId, edits: e };
    if(plan.file) body.file = plan.file;
    else body.group = plan.group;
    body.job = {
      id: plan.batchId,
      total: plan.total || 0,
      split: { index: index, count: plan.count },
      plan: {
        file: plan.file || null,
        group: plan.group || null,
        edits: plan.edits || {},
        total: plan.total || 0,
        count: plan.count,
        batchId: plan.batchId
      }
    };
    return body;
  }
  function splitDone(plan, index, res){
    if(!res.ok){
      clearServerJob(plan.batchId);
      toast(res.message);
      refreshStatus();
      return;
    }
    if(index < plan.count){
      submitSplitStep(plan, index + 1);
      return;
    }
    clearServerJob(plan.batchId);
    if(state.prefs.lock_seed !== "1"){
      $("seedIn").value = Math.floor(Math.random() * 2147483647);
      saveDraft();
    }
    toast("生成完成：" + res.images[0] + (res.seconds == null ? "" : "（用时 " + fmtDur(res.seconds) + "）"));
    refreshStatus();
  }
  function submitSplitStep(plan, index){
    if(index > plan.count) return;
    var suffix = plan.count > 1 ? (" " + index + " / " + plan.count) : "";
    splitStage("重启 ComfyUI" + suffix + "…");
    postJson("/api/comfy/restart", {}).then(function(){
      refreshStatus();
      startJob("generate", postJson("/api/generate", splitRequestBody(plan, index)), plan.total, {
        split: { index: index, count: plan.count },
        jobId: plan.batchId,
        onDone: function(res){ splitDone(plan, index, res); }
      });
    }).catch(function(err){
      clearServerJob(plan.batchId);
      finishJobUi();
      toast("生成失败：重启 ComfyUI 失败：" + (err.message || "未知错误"));
      refreshStatus();
    });
  }
  function startSplitGenerate(p, edits, total){
    var plan = {
      file: p.temp ? null : (p.file || null),
      group: p.temp ? (p.group || null) : null,
      edits: edits,
      total: total || 0,
      count: Math.max(1, Number(edits.batch) || 1),
      batchId: makeClientId()
    };
    submitSplitStep(plan, 1);
  }

  /* ---------- 刷新/重开页面后恢复未完成的任务 ---------- */
  function splitPlanFromJob(jobRec){
    var meta = jobRec.meta || {};
    var raw = meta.plan || {};
    return {
      file: raw.file || null,
      group: raw.group || null,
      edits: raw.edits || {},
      total: Number(raw.total) || Number(jobRec.total) || 0,
      count: Math.max(1, Number(raw.count) || 1),
      batchId: raw.batchId || jobRec.id
    };
  }
  function buildResumedJob(jobRec){
    var meta = jobRec.meta || {};
    var split = (meta.split && meta.plan) ? {
      index: Math.max(1, Number(meta.split.index) || 1),
      count: Math.max(1, Number(meta.split.count) || 1)
    } : null;
    var plan = split ? splitPlanFromJob(jobRec) : null;
    var job = {
      kind: jobRec.kind === "upscale" ? "upscale" : "generate",
      promptId: jobRec.prompt_id,
      jobId: jobRec.id || jobRec.prompt_id,
      total: Number(jobRec.total) || 0,
      timers: [],
      split: split,
      onDone: null,
      t0: (Number(jobRec.updated_at || jobRec.created_at) || Date.now() / 1000) * 1000,
      stepValue: null, stepMax: 0, stepTs: null, warnKind: null, interrupting: false,
      stepLimit: stepLimitSec(), imageLimit: imageLimitSec()
    };
    if(split && plan){
      var index = split.index;
      job.onDone = function(res){ splitDone(plan, index, res); };
    }
    return job;
  }
  function resumeActiveJob(){
    /* 查询期间先占住 busy，避免用户在结果返回前又点「开始生成」提交重复任务 */
    state.busy = true;
    $("genBtn").disabled = true;
    return fetchJson("/api/active_job").then(function(data){
      var rec = data && data.job;
      if(!rec){
        finishJobUi();
        return;
      }
      var st = data.state;
      if(st === "unknown"){
        finishJobUi();
        toast("暂时无法连接 ComfyUI，未能确认上次任务；可待 ComfyUI 在线后刷新页面重试");
        refreshStatus();
        return;
      }
      if(st === "lost"){
        finishJobUi();
        toast("上次的任务已中断或丢失");
        refreshStatus();
        return;
      }
      if(st === "finished"){
        finishJobUi();
        if(state.prefs.lock_seed !== "1"){
          $("seedIn").value = Math.floor(Math.random() * 2147483647);
          saveDraft();
        }
        loadGallery();
        refreshStatus();
        toast("上次的批量生成已结束");
        return;
      }
      if(st === "step_done"){
        var meta = rec.meta || {};
        var split = meta.split || {};
        var plan = splitPlanFromJob(rec);
        var nextIndex = (Number(split.index) || 0) + 1;
        if(nextIndex >= 1 && nextIndex <= plan.count){
          submitSplitStep(plan, nextIndex);
        } else {
          clearServerJob(rec.id);
          finishJobUi();
        }
        return;
      }
      if(st === "running"){
        var job = buildResumedJob(rec);
        state.busy = true;
        $("genBtn").disabled = true;
        $("genBar").classList.add("indeterminate");
        $("genBar").style.width = "";
        setArtProgress(job.kind === "upscale" ? "放大中…" : "生成中…", 0, 0);
        state.activeJob = job;
        $("queueState").textContent = "运行中 1";
        renderJobProgress(job);
        waitForJob(job);
        return;
      }
      if(st === "done" && data.record){
        var doneJob = buildResumedJob(rec);
        state.busy = true;
        $("genBtn").disabled = true;
        handleJobDone(doneJob, data.record);
        return;
      }
      finishJobUi();
    }).catch(function(err){
      finishJobUi();
      console.warn("查询未完成任务失败", err);
      toast("查询未完成任务失败：" + (err.message || "未知错误"));
    });
  }

  /* ---------- 放大 ---------- */
  function requestUpscale(longEdge, file){
    file = file || state.lbFile;
    if(!file) return;
    var entry = state.galleryMap[file];
    var lvl = Number(entry && entry.upscale_max) || 0;
    if(longEdge >= 3840 ? lvl >= 4 : lvl >= 2){
      toast(lvl >= 4 ? "这张作品已经放大到 4K 了" : "这张作品已经放大到 2K 了");
      return;
    }
    if(!state.comfyOnline){ toast("ComfyUI 未启动，请点击右上角的「启动」"); return; }
    if(state.busy){ toast("当前有任务进行中，请稍候"); return; }
    if($("lightbox").classList.contains("show")) closeLightbox();
    startJob("upscale", postJson("/api/upscale", {
      filename: file,
      long_edge: longEdge,
      client_id: state.clientId
    }), 0);
    toast("已提交放大任务（长边 " + longEdge + "）");
  }

  /* ---------- 侧边导航 ---------- */
  var navBase = "create";   // 当前非弹窗页面（create / history），弹窗关闭后回到它
  function setNavActive(name){
    document.querySelectorAll(".side-nav a").forEach(function(a){
      a.classList.toggle("on", a.getAttribute("data-nav") === name);
    });
  }
  document.querySelectorAll(".side-nav a").forEach(function(a){
    a.addEventListener("click", function(ev){
      var nav = a.getAttribute("data-nav");
      ev.preventDefault();
      if(nav === "prompts"){
        openPromptModal();
        return;
      }
      if(nav === "create"){
        navBase = "create";
        setNavActive("create");
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if(nav === "history"){
        navBase = "history";
        setNavActive("history");
        state.worksFilter = "all";
        syncWorksFilterUi();
        renderWorks();
        $("worksSection").scrollIntoView({ behavior: "smooth", block: "start" });
      } else if(nav === "models"){
        openModelsModal();
      } else if(nav === "workflows"){
        openWfModal();
      } else if(nav === "loras"){
        openLoraModal();
      } else if(nav === "settings"){
        openSetModal();
      }
    });
  });

  /* ---------- 搜索 ---------- */
  function openSearch(){
    $("searchOverlay").classList.add("show");
    $("searchInput").value = state.searchQuery || "";
    setTimeout(function(){ $("searchInput").focus(); }, 60);
  }
  function closeSearch(){ $("searchOverlay").classList.remove("show"); }
  $("searchBtn").addEventListener("click", openSearch);
  $("searchOverlay").addEventListener("click", function(ev){
    if(ev.target === this) closeSearch();
  });
  $("searchInput").addEventListener("keydown", function(ev){
    if(ev.key === "Enter"){
      if(pickMode) resetPick();
      state.searchQuery = this.value.trim();
      state.worksFilter = "all";
      syncWorksFilterUi();
      renderWorks();
      closeSearch();
      $("worksSection").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  /* ---------- 设置弹窗 ---------- */
  function openSetModal(){
    $("loraPop").classList.remove("show");
    $("setPop").classList.remove("show");
    $("prefRestartEach").checked = state.prefs.restart_each === "1";
    $("prefStepLimit").value = stepLimitSec();
    $("prefImageLimit").value = imageLimitSec();
    setNavActive("settings");
    $("setModal").classList.add("show");
  }
  function closeSetModal(){
    $("setModal").classList.remove("show");
    setNavActive(navBase);
  }
  $("setModalClose").addEventListener("click", closeSetModal);
  $("setModal").addEventListener("click", function(ev){
    if(ev.target === this) closeSetModal();
  });
  $("prefRestartEach").addEventListener("change", function(){
    savePref("restart_each", this.checked ? "1" : "0");
    toast(this.checked ? "已开启每图一进程：每次生成前会重启 ComfyUI" : "已关闭每图一进程");
  });
  $("prefStepLimit").addEventListener("change", function(){
    var n = parseInt(this.value, 10);
    if(isNaN(n) || n < 0) n = 30;
    n = Math.min(3600, n);
    this.value = n;
    savePref("step_limit", String(n));
  });
  $("prefImageLimit").addEventListener("change", function(){
    var n = parseInt(this.value, 10);
    if(isNaN(n) || n < 0) n = 600;
    n = Math.min(86400, n);
    this.value = n;
    savePref("image_limit", String(n));
  });

  /* ---------- 设置浮层 ---------- */
  $("setBtn").addEventListener("click", function(ev){
    ev.stopPropagation();
    $("loraPop").classList.remove("show");
    $("setPop").classList.toggle("show");
  });
  $("setPop").addEventListener("click", function(ev){
    var b = ev.target.closest("button");
    if(!b) return;
    var key = b.getAttribute("data-set");
    $("setPop").classList.remove("show");
    if(key === "donate") openDonateModal();
    else if(key === "about") openAboutModal();
  });

  /* ---------- 初始化 ---------- */
  function updateKickerDate(){
    var d = new Date();
    $("kickerDate").textContent = d.getFullYear() + "." + pad2(d.getMonth() + 1) + "." + pad2(d.getDate());
  }
  (function init(){
    updateKickerDate();
    var sel = $("sizeSel");
    SIZES.forEach(function(s){
      var o = document.createElement("option");
      o.value = s[0] + "x" + s[1]; o.textContent = s[2];
      sel.appendChild(o);
    });
    var seg = $("batchSeg");
    [1, 2, 3, 4].forEach(function(n){
      var b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn" + (n === 1 ? " on" : "");
      b.textContent = String(n);
      b.addEventListener("click", function(){ setBatch(n); saveDraft(); });
      seg.appendChild(b);
    });
    loadServerState().then(function(){
      applySeedLock();
      loadPresets();
      loadGallery();
      refreshStatus();
      resumeActiveJob();
      setInterval(refreshStatus, 5000);
    });
  })();
})();
