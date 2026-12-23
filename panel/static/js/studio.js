// 创作台：草稿、预设/底模选择、参数、LoRA 与提示词事件
import { $, DRAFT_KEY, GROUP_SUBS, PRESET_KEY, TEMP_PRESET_FILE, closePopovers, ensureOption, esc, fetchJson, loraCategory, loraDisplay, loraKey, modelGroupName, presetByFile, savePref, state, toast } from "./core.js";
import { loraExistsInLibrary } from "./gallery.js";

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
export function saveDraft(){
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
    activatePreset(cur);
  } else if(groupOk && file === TEMP_PRESET_FILE && tempPresetForGroup(group)){
    enterTempPreset(group);
  } else if(groupOk && pickGroupPresetFile(group)){
    activatePreset(presetByFile(pickGroupPresetFile(group)));
  } else if(groupOk && tempPresetForGroup(group)){
    enterTempPreset(group);
  } else {
    return false;
  }
  applyDraftFields(d);
  return true;
}

/* ---------- 底模与预设工作流 ---------- */
export function currentPreset(){
  for(var i = 0; i < state.presets.length; i++){
    if(state.presets[i].file === state.presetFile) return state.presets[i];
  }
  if(state.tempPreset && state.tempPreset.file === state.presetFile) return state.tempPreset;
  return null;
}
/* 没有工作流预设时，用后端 /api/workflows 下发的内置模板 fields 构造临时工作流草稿 */
export function hasInlineTemplate(group){
  return !!(state.templates && state.templates[group]);
}
export function tempPresetForGroup(group){
  if(!hasInlineTemplate(group)) return null;
  return {
    file: TEMP_PRESET_FILE,
    label: "临时工作流 · " + group,
    group: group,
    temp: true,
    fields: JSON.parse(JSON.stringify(state.templates[group]))
  };
}
export function activatePreset(p){
  if(!p) return;
  state.modelGroup = p.group;
  state.presetFile = p.file;
  renderModels();
  renderPresetSelect();
  $("presetSel").value = p.file;
  renderPreset();
}
export function presetGroups(){
  var out = [];
  state.presets.forEach(function(p){ if(out.indexOf(p.group) === -1) out.push(p.group); });
  return out;
}
/* ---------- 默认工作流（按底模分组）与默认底模 ---------- */
export function defaultWorkflowKey(group){ return "default_workflow:" + group; }
export function defaultWorkflowFile(group){
  var f = state.prefs[defaultWorkflowKey(group)];
  var p = f ? presetByFile(f) : null;
  return p && p.group === group ? p.file : null;
}
export function pickGroupPresetFile(group){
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
export function fillSelectOptions(sel, values, selected){
  sel.innerHTML = "";
  values.forEach(function(v){
    var o = document.createElement("option");
    o.value = v; o.textContent = v; sel.appendChild(o);
  });
  if(selected !== undefined && selected !== null){
    if(selected) ensureOption(sel, selected);
    sel.value = selected;
  }
}
function buildSamplerSelects(){
  fillSelectOptions($("samplerSel"), state.samplers);
  fillSelectOptions($("schedSel"), state.schedulers);
}
export function modelGroupsList(){
  var out = [];
  (state.modelGroups || []).forEach(function(g){ if(g && out.indexOf(g) === -1) out.push(g); });
  presetGroups().forEach(function(g){ if(g && out.indexOf(g) === -1) out.push(g); });
  return out;
}
function updateModelMeta(){
  $("modelMeta").textContent = modelGroupsList().length + " 个底模 · " + state.presets.length + " 个预设";
}
export function enterTempPreset(group){
  var t = tempPresetForGroup(group);
  if(!t){
    showNoPresetState(group);
    return;
  }
  state.tempPreset = t;
  activatePreset(t);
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
function applyWorkflowsData(data){
  state.presets = data.items || [];
  state.templates = data.templates || {};
  state.lorasAll = data.loras || [];
  state.samplers = data.samplers || [];
  state.schedulers = data.schedulers || [];
  state.modelGroups = data.base_groups || [];
  state.hiddenWorkflows = data.hidden_workflows || [];
  updateModelMeta();
}
export function loadPresets(){
  return fetchJson("/api/workflows").then(function(data){
    applyWorkflowsData(data);
    buildSamplerSelects();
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
        activatePreset(presetByFile(file));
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
export function refreshPresetsList(){
  return fetchJson("/api/workflows").then(function(data){
    applyWorkflowsData(data);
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
export function renderModels(){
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
        activatePreset(presetByFile(file));
      } else {
        showNoPresetState(g);
      }
      if(currentPreset()) saveDraft();
    });
    box.appendChild(b);
  });
}
export function renderPresetSelect(){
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

export function renderPreset(){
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

export function setSize(val){
  $("sizeSel").value = String(val);
  var parts = String(val).split("x");
  var w = parseInt(parts[0], 10), h = parseInt(parts[1], 10);
  if(w && h){ state.sizeW = w; state.sizeH = h; }
  $("sizeMeta").textContent = (w && h) ? (w + " × " + h) : "—";
  updateGenNote();
}
$("sizeSel").addEventListener("change", function(){ setSize(this.value); saveDraft(); });

export function setSteps(v){
  v = Math.max(1, Math.min(200, parseInt(v, 10) || 1));
  state.steps = v;
  $("stepsRange").value = Math.min(40, v);
  $("stepsNum").value = v;
  updateGenNote();
}
export function setCfg(v){
  v = parseFloat(v);
  if(isNaN(v)) v = 1;
  v = Math.max(0, Math.min(50, Math.round(v * 10) / 10));
  state.cfg = v;
  $("cfgRange").value = Math.min(10, v);
  $("cfgNum").value = v.toFixed(1);
  updateGenNote();
}
export function setDenoise(v){
  v = parseFloat(v);
  if(isNaN(v)) v = 1;
  v = Math.max(0, Math.min(1, Math.round(v * 20) / 20));
  state.denoise = v;
  $("denoiseRange").value = v;
  $("denoiseNum").value = v.toFixed(2);
}
export function setBatch(n){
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
export function renderLoras(){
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
  closePopovers();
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
export function applySeedLock(){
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
