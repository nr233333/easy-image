// 创作台：草稿、预设/底模选择、参数、LoRA 与提示词事件
import { $, CUSTOM_SIZE, DRAFT_KEY, GROUP_SUBS, PRESET_KEY, TEMP_PRESET_FILE, closePopovers, ensureOption, esc, fetchJson, loraCategory, loraDisplay, loraKey, modelGroupName, presetByFile, savePref, seriesForGroup, state, toast } from "./core.js";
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
    triggerOn: triggerAutoOn,
    singleCharacter: !!state.singleCharacter,
    loras: state.loras.map(function(l){
      var item = { lora_name: l.lora_name, strength_model: Number(l.strength_model) || 0, on: !!l.on };
      if(l.triggers_off && l.triggers_off.length) item.triggers_off = l.triggers_off.slice();
      return item;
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
    setSize(w + "x" + h);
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
      var item = {
        lora_name: l.lora_name,
        strength_model: Math.max(-2, Math.min(2, Math.round(v * 100) / 100)),
        on: l.on !== false
      };
      if(Array.isArray(l.triggers_off) && l.triggers_off.length){
        item.triggers_off = l.triggers_off.filter(function(t){ return typeof t === "string" && t; });
      }
      list.push(item);
    });
    state.loras = list;
    renderLoras();
  }
  state.singleCharacter = !!d.singleCharacter;
  syncSingleCharUi();
  if(state.singleCharacter) enforceSingleCharacter();
  restoreTriggerAuto(!!d.triggerOn);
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
    if(groupOk && seriesForGroup(group) === presetSeries(cur)) state.modelGroup = group;
    activatePreset(cur);
    applyDraftFields(d);
    return true;
  }
  if(groupOk && file === TEMP_PRESET_FILE && tempPresetForGroup(group)){
    enterTempPreset(group);
    applyDraftFields(d);
    return true;
  }
  if(groupOk){
    var f = pickSeriesPresetFile(seriesForGroup(group));
    if(f){
      state.modelGroup = group;
      activatePreset(presetByFile(f));
      applyDraftFields(d);
      return true;
    }
    if(tempPresetForGroup(group)){
      enterTempPreset(group);
      applyDraftFields(d);
      return true;
    }
  }
  return false;
}

/* ---------- 底模与预设工作流 ---------- */
export function currentPreset(){
  for(var i = 0; i < state.presets.length; i++){
    if(state.presets[i].file === state.presetFile) return state.presets[i];
  }
  if(state.tempPreset && state.tempPreset.file === state.presetFile) return state.tempPreset;
  return null;
}
export function presetSeries(p){
  if(!p) return "";
  return p.series || seriesForGroup(p.group);
}
export function seriesGroups(series){
  return modelGroupsList().filter(function(g){ return seriesForGroup(g) === series; });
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
  var s = presetSeries(p);
  if(!state.modelGroup || modelGroupsList().indexOf(state.modelGroup) === -1 || seriesForGroup(state.modelGroup) !== s){
    var groups = seriesGroups(s);
    state.modelGroup = groups.indexOf(p.group) !== -1 ? p.group : (groups[0] || p.group);
  }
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
/* ---------- 默认工作流（按系列，兼容旧按底模分组的偏好）与默认底模 ---------- */
export function defaultWorkflowKey(series){ return "default_workflow:" + series; }
export function defaultWorkflowFile(series){
  var key = defaultWorkflowKey(series);
  if(Object.prototype.hasOwnProperty.call(state.prefs, key)){
    var f = state.prefs[key];
    var p = f ? presetByFile(f) : null;
    return p && presetSeries(p) === series ? p.file : null;
  }
  var groups = seriesGroups(series);
  for(var i = 0; i < groups.length; i++){
    var old = state.prefs["default_workflow:" + groups[i]];
    var q = old ? presetByFile(old) : null;
    if(q && presetSeries(q) === series) return q.file;
  }
  return null;
}
export function pickSeriesPresetFile(series){
  var def = defaultWorkflowFile(series);
  if(def) return def;
  var first = state.presets.filter(function(p){ return presetSeries(p) === series; })[0];
  return first ? first.file : null;
}
export function pickGroupPresetFile(group){
  return pickSeriesPresetFile(seriesForGroup(group));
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
  resetTriggerAuto();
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
  state.groupSeries = data.group_series || {};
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
        file = pickSeriesPresetFile(seriesForGroup(defGroup));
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
        state.modelGroup = group;
        activatePreset(presetByFile(file));
      } else if(group){
        state.modelGroup = group;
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
    if(!cur && group){
      var defFile = pickSeriesPresetFile(seriesForGroup(group));
      cur = defFile ? presetByFile(defFile) : null;
    }
    if(!cur){
      if(group && modelGroupsList().indexOf(group) === -1) group = null;
      if(!group && state.presets.length) cur = state.presets[0];
    }
    if(cur){
      state.presetFile = cur.file;
      if(!group || modelGroupsList().indexOf(group) === -1 || seriesForGroup(group) !== presetSeries(cur)){
        var groups = seriesGroups(presetSeries(cur));
        group = groups.indexOf(cur.group) !== -1 ? cur.group : (groups[0] || cur.group);
      }
      state.modelGroup = group;
      renderModels();
      renderPresetSelect();
      $("presetSel").value = cur.file;
      if(!prev){
        $("promptBox").placeholder = "输入你的创意想法…\n例如：一位白发少女，站在樱花树下，微风吹拂，唯美的氛围";
        renderPreset();
      }
    } else if(group && modelGroupsList().indexOf(group) !== -1){
      if(state.presetFile === TEMP_PRESET_FILE && state.tempPreset && seriesForGroup(state.tempPreset.group || "") === seriesForGroup(group)){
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
    var s = seriesForGroup(g);
    var count = state.presets.filter(function(p){ return presetSeries(p) === s; }).length;
    var sub = (GROUP_SUBS[g] || "其他已配置的底模") + " · " +
      (count ? count + " 个系列预设" : (tempPresetForGroup(g) ? "临时工作流（无预设）" : "暂无工作流预设"));
    var b = document.createElement("button");
    b.type = "button";
    b.className = "model-opt" + (g === state.modelGroup ? " on" : "");
    b.innerHTML = '<span class="dot"></span><span class="tx"><b>' + esc(g) + '</b><span>' + esc(sub) + '</span></span>';
    b.addEventListener("click", function(){
      if(state.modelGroup === g) return;
      var targetSeries = seriesForGroup(g);
      var cur = currentPreset();
      if(cur && presetSeries(cur) === targetSeries){
        /* 同系列：只切换底模，工作流、提示词、LoRA 与参数全部保留 */
        state.modelGroup = g;
        renderModels();
        saveDraft();
        return;
      }
      state.modelGroup = g;
      var file = pickSeriesPresetFile(targetSeries);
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
  var series = seriesForGroup(state.modelGroup);
  var list = state.presets.filter(function(p){ return presetSeries(p) === series; });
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
  resetTriggerAuto();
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

function syncSizeUI(){
  $("sizeMeta").textContent = state.sizeW + " × " + state.sizeH;
  updateGenNote();
}
function clampSizeDim(v){
  return Math.max(64, Math.min(4096, Math.round(v / 8) * 8));
}
export function setSize(val){
  val = String(val);
  var sel = $("sizeSel");
  var known = Array.prototype.some.call(sel.options, function(o){ return o.value === val; });
  var custom = val === CUSTOM_SIZE || !known;
  if(custom){
    if(val !== CUSTOM_SIZE){
      var parts = val.split("x");
      var w = parseInt(parts[0], 10), h = parseInt(parts[1], 10);
      if(w && h){ state.sizeW = w; state.sizeH = h; }
    }
    sel.value = CUSTOM_SIZE;
    $("sizeWIn").value = state.sizeW;
    $("sizeHIn").value = state.sizeH;
  } else {
    sel.value = val;
    var ps = val.split("x");
    var pw = parseInt(ps[0], 10), ph = parseInt(ps[1], 10);
    if(pw && ph){ state.sizeW = pw; state.sizeH = ph; }
  }
  $("sizeCustomRow").classList.toggle("hidden", !custom);
  syncSizeUI();
}
function readLiveCustomSize(){
  var w = parseInt($("sizeWIn").value, 10), h = parseInt($("sizeHIn").value, 10);
  if(!(w >= 64 && w <= 4096 && h >= 64 && h <= 4096)) return;
  if(w % 8 !== 0 || h % 8 !== 0) return;
  state.sizeW = w;
  state.sizeH = h;
  syncSizeUI();
  saveDraft();
}
function commitCustomSize(){
  var rawW = parseInt($("sizeWIn").value, 10), rawH = parseInt($("sizeHIn").value, 10);
  var w = isNaN(rawW) ? state.sizeW : clampSizeDim(rawW);
  var h = isNaN(rawH) ? state.sizeH : clampSizeDim(rawH);
  $("sizeWIn").value = w;
  $("sizeHIn").value = h;
  state.sizeW = w;
  state.sizeH = h;
  syncSizeUI();
  saveDraft();
}
$("sizeWIn").addEventListener("input", readLiveCustomSize);
$("sizeHIn").addEventListener("input", readLiveCustomSize);
$("sizeWIn").addEventListener("change", commitCustomSize);
$("sizeHIn").addEventListener("change", commitCustomSize);
$("sizeSel").addEventListener("change", function(){
  setSize(this.value);
  if(this.value === CUSTOM_SIZE) $("sizeWIn").focus();
  saveDraft();
});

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
  var ordered = state.loras.map(function(l, i){ return { l: l, i: i }; });
  ordered.sort(function(a, b){
    var ac = loraCategory(a.l.lora_name) === "角色" ? 0 : 1;
    var bc = loraCategory(b.l.lora_name) === "角色" ? 0 : 1;
    return ac - bc || a.i - b.i;
  });
  ordered.forEach(function(item){
    var l = item.l;
    var i = item.i;
    var row = document.createElement("div");
    row.className = "lora-row" + (l.on ? "" : " off");
    var wv = Number(l.strength_model).toFixed(2);
    var tags = loraTriggersOf(l.lora_name);
    var selectedTags = loraSelectedTriggers(l);
    var tagsHtml = "";
    if(tags.length){
      tagsHtml = '<div class="lr-triggers">' + tags.map(function(t){
        var on = selectedTags.indexOf(t) !== -1;
        return '<button type="button" class="lora-tag lr-trigger-tag' + (on ? " on" : "") + '" data-trigger="' + esc(t) + '" title="点击切换是否使用该触发词">' + esc(t) + '</button>';
      }).join("") + '</div>';
    }
    row.innerHTML =
      '<div class="lora-top">' +
        '<button type="button" class="chk' + (l.on ? " on" : "") + '" title="启用 / 停用" aria-label="启用或停用"><svg viewBox="0 0 12 12"><path d="M2 6.2l2.6 2.6L10 3.2"/></svg></button>' +
        '<span class="lr-name" title="' + esc((state.loraNames[loraKey(l.lora_name)] ? state.loraNames[loraKey(l.lora_name)] + " · " : "") + l.lora_name) + '">' + esc(loraDisplay(l.lora_name)) + '</span>' +
        '<span class="lr-type">' + esc(loraCategory(l.lora_name)) + '</span>' +
        '<input type="number" class="lr-num" min="-2" max="2" step="0.01" value="' + wv + '" aria-label="权重">' +
        '<button type="button" class="lr-rm" title="移除" aria-label="移除 LoRA">×</button>' +
      '</div>' + tagsHtml +
      '<div class="lr-slider"><span class="wlab">权重</span><input type="range" min="-2" max="2" step="0.01" value="' + wv + '"></div>';
    Array.prototype.forEach.call(row.querySelectorAll(".lr-trigger-tag"), function(btn){
      btn.addEventListener("click", function(){
        toggleLoraTrigger(l, btn.getAttribute("data-trigger"));
        renderLoras();
        saveDraft();
        syncTriggerAuto();
      });
    });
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
      syncTriggerAuto();
    });
    slider.addEventListener("input", function(){
      l.strength_model = Math.round((parseFloat(this.value) || 0) * 100) / 100;
      num.value = l.strength_model.toFixed(2);
      saveDraft();
    });
    num.addEventListener("change", function(){
      var v = parseFloat(this.value);
      if(isNaN(v)) v = 0;
      v = Math.max(-2, Math.min(2, Math.round(v * 100) / 100));
      l.strength_model = v;
      this.value = v.toFixed(2);
      slider.value = v;
      saveDraft();
    });
    rm.addEventListener("click", function(){
      state.loras.splice(i, 1);
      renderLoras();
      saveDraft();
      syncTriggerAuto();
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
  var clearBtn = $("loraClearBtn");
  if(clearBtn) clearBtn.disabled = !state.loras.length;
}
$("loraClearBtn").addEventListener("click", function(){
  if(!state.loras.length){ toast("当前没有 LoRA"); return; }
  state.loras = [];
  renderLoras();
  saveDraft();
  syncTriggerAuto();
  toast("已清空当前 LoRA");
});
export function syncSingleCharUi(){
  var el = $("singleCharChk");
  if(el) el.checked = !!state.singleCharacter;
}
export function enforceSingleCharacter(){
  if(!state.singleCharacter) return false;
  var kept = false, removed = 0;
  var next = [];
  state.loras.forEach(function(l){
    if(loraCategory(l.lora_name) === "角色"){
      if(kept){ removed++; return; }
      kept = true;
    }
    next.push(l);
  });
  if(!removed) return false;
  state.loras = next;
  renderLoras();
  saveDraft();
  syncTriggerAuto();
  return true;
}
$("singleCharChk").addEventListener("change", function(){
  state.singleCharacter = !!this.checked;
  if(state.singleCharacter && enforceSingleCharacter()){
    toast("已开启单角色：只保留一个角色 LoRA");
  }
  saveDraft();
});
syncSingleCharUi();
document.addEventListener("click", function(){
  closePopovers();
});

/* ---------- 提示词 / 参数事件 ---------- */
/* LoRA 触发词开关：开启后在提示词框上方只读框显示当前启用 LoRA 的触发词，生成/保存时自动拼到提示词最前面 */
var triggerAutoOn = false;
function triggerTagsPrefix(tags){
  return tags.join(", ");
}
function syncTriggerSwitchUi(){
  var el = $("promptTriggerBtn");
  if(el) el.checked = triggerAutoOn;
  var box = $("promptTriggerBox");
  if(!box) return;
  var tags = triggerAutoOn ? enabledLoraTriggers() : [];
  var prefix = triggerTagsPrefix(tags);
  box.classList.toggle("hidden", !triggerAutoOn || !prefix);
  var text = $("promptTriggerText");
  if(text){
    text.innerHTML = tags.map(function(t){ return '<span class="lora-tag">' + esc(t) + '</span>'; }).join("");
  }
}
export function resetTriggerAuto(){
  triggerAutoOn = false;
  syncTriggerSwitchUi();
}
function restoreTriggerAuto(on){
  triggerAutoOn = !!on && enabledLoraTriggers().length > 0;
  if(triggerAutoOn){
    var tags = enabledLoraTriggers();
    var box = $("promptBox");
    var rest = stripTriggerTags(box.value || "", tags);
    if(rest !== box.value){
      box.value = rest;
      $("promptCount").textContent = rest.length + " / 20000";
    }
  }
  syncTriggerSwitchUi();
}
export function syncTriggerAuto(){
  if(!triggerAutoOn) return;
  if(!enabledLoraTriggers().length){
    triggerAutoOn = false;
    syncTriggerSwitchUi();
    saveDraft();
    return;
  }
  syncTriggerSwitchUi();
  saveDraft();
}
export function effectivePrompt(){
  var body = $("promptBox").value || "";
  if(!triggerAutoOn) return body;
  var tags = enabledLoraTriggers();
  if(!tags.length) return body;
  var prefix = triggerTagsPrefix(tags);
  var rest = stripTriggerTags(body, tags);
  return rest ? prefix + ", " + rest : prefix;
}
/* 从提示词库等外部来源填入正文时，开关开启则去掉其中与当前启用 LoRA 重复的触发词 */
export function stripActiveTriggers(text){
  if(!triggerAutoOn) return text || "";
  var tags = enabledLoraTriggers();
  if(!tags.length) return text || "";
  return stripTriggerTags(text || "", tags);
}
$("promptBox").addEventListener("input", function(){
  $("promptCount").textContent = this.value.length + " / 20000";
  saveDraft();
});
$("negBox").addEventListener("input", saveDraft);
$("prefixIn").addEventListener("input", saveDraft);
$("seedIn").addEventListener("input", saveDraft);
$("samplerSel").addEventListener("change", saveDraft);
$("schedSel").addEventListener("change", saveDraft);
/* 当前已启用 LoRA 的触发词（只取用户勾选的触发词）：正文中已有的同名片段先移除再统一前置，避免重复 */
export function loraTriggersOf(name){
  var t = state.loraTriggers[loraKey(name)] || "";
  var out = [];
  t.split(/[\n;；]+/).forEach(function(part){
    part = part.trim();
    if(part && out.indexOf(part) === -1) out.push(part);
  });
  return out;
}
export function loraSelectedTriggers(l){
  var all = loraTriggersOf(l.lora_name);
  var off = Array.isArray(l.triggers_off) ? l.triggers_off : [];
  return all.filter(function(t){ return off.indexOf(t) === -1; });
}
export function toggleLoraTrigger(l, tag){
  var all = loraTriggersOf(l.lora_name);
  var off = Array.isArray(l.triggers_off) ? l.triggers_off.slice() : [];
  var idx = off.indexOf(tag);
  if(idx === -1) off.push(tag);
  else off.splice(idx, 1);
  off = off.filter(function(t){ return all.indexOf(t) !== -1; });
  if(off.length) l.triggers_off = off;
  else delete l.triggers_off;
}
function enabledLoraTriggers(){
  var parts = [];
  state.loras.forEach(function(l){
    if(!l.on) return;
    loraSelectedTriggers(l).forEach(function(part){
      if(part && parts.indexOf(part) === -1) parts.push(part);
    });
  });
  return parts;
}
function stripTriggerTags(text, tags){
  var lowerTags = tags.map(function(t){ return t.toLowerCase(); });
  var pieces = text.split(/([,，\r\n]+)/);
  var kept = [];
  for(var i = 0; i < pieces.length; i += 2){
    var seg = pieces[i];
    var sep = pieces[i + 1] || "";
    var trimmed = seg.trim();
    if(trimmed && lowerTags.indexOf(trimmed.toLowerCase()) !== -1) continue;
    kept.push(seg + sep);
  }
  var rest = kept.join("");
  tags.slice().sort(function(a, b){ return b.length - a.length; }).forEach(function(tag){
    var escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    var re = new RegExp("(^|[^A-Za-z0-9_'])" + escaped + "(?![A-Za-z0-9_'])", "gi");
    rest = rest.replace(re, "$1");
  });
  return rest.replace(/[ \t]{2,}/g, " ").replace(/\s+([,，])/g, "$1").replace(/^[\s,，]+/, "").replace(/[\s,，]+$/, "");
}
$("promptTriggerBtn").addEventListener("change", function(){
  if(this.checked){
    if(!enabledLoraTriggers().length){
      this.checked = false;
      triggerAutoOn = false;
      syncTriggerSwitchUi();
      toast("当前启用的 LoRA 没有配置触发词");
      return;
    }
    triggerAutoOn = true;
    var tags = enabledLoraTriggers();
    var box = $("promptBox");
    var rest = stripTriggerTags(box.value || "", tags);
    if(rest !== box.value){
      box.value = rest;
      $("promptCount").textContent = rest.length + " / 20000";
    }
    syncTriggerSwitchUi();
    saveDraft();
    toast("已开启：LoRA 触发词会自动加到提示词最前面");
  } else {
    triggerAutoOn = false;
    syncTriggerSwitchUi();
    saveDraft();
    toast("已关闭 LoRA 触发词自动前置");
  }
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
  toast(this.checked ? "已锁定种子：多张图依次 +1，生成完成后保持不变" : "已解锁种子：多张图每张随机种子，生成完成后自动随机");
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
