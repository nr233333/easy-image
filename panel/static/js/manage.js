// 管理弹窗：模型库、LoRA 管理、提示词库、保存工作流、工作流编辑
import { $, closePopovers, esc, fetchJson, formatDateTime, loraCategory, loraDisplay, loraKey, modelGroupName, postJson, presetByFile, savePref, setNavActive, shortLora, state, toast } from "./core.js";
import { currentPreset, defaultWorkflowFile, defaultWorkflowKey, fillSelectOptions, hasInlineTemplate, modelGroupsList, refreshPresetsList, renderLoras, renderModels, renderPreset, renderPresetSelect, saveDraft } from "./studio.js";
import { openConfirm } from "./ui.js";
import { collectEdits } from "./jobs.js";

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
      /* /api/models 已过滤隐藏 LoRA；同步创作台/工作流编辑器使用的可见 LoRA 列表 */
      state.lorasAll = (data.loras || []).map(function(x){ return x.name; });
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
export function openModelsModal(){
  closePopovers();
  setNavActive("models");
  $("modelsModal").classList.add("show");
  loadModels(false);
}
export function closeModelsModal(){
  $("modelsModal").classList.remove("show");
  setNavActive(state.navBase);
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

/* ---------- LoRA 管理弹窗（已有 LoRA 列表 + 自定义名称 / 分类 / 说明） ---------- */
var LORA_CATS = ["角色", "风格", "细节", "真实感", "其他"];
var loraEditName = null;
var loraEditNote = null;
var loraEditTrigger = null;
var loraCatFilter = "全部";
var loraShowHidden = false;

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
export function openLoraModal(){
  closePopovers();
  loraEditName = null;
  loraEditNote = null;
  loraEditTrigger = null;
  loraCatFilter = "全部";
  loraShowHidden = false;
  setNavActive("loras");
  $("loraModal").classList.add("show");
  loadModels(false);
}
export function closeLoraModal(){
  $("loraModal").classList.remove("show");
  loraEditName = null;
  loraEditNote = null;
  loraEditTrigger = null;
  loraShowHidden = false;
  setNavActive(state.navBase);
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
export function openPromptModal(){
  closePopovers();
  setNavActive("prompts");
  $("promptModal").classList.add("show");
  $("promptSearch").value = "";
  closePromptEditor();
  $("promptLibList").innerHTML = '<div class="works-empty">读取中…</div>';
  loadPrompts();
}
export function closePromptModal(){
  $("promptModal").classList.remove("show");
  closePromptEditor();
  setNavActive(state.navBase);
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
  closePopovers();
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
  closePopovers();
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
export function closeSaveWfModal(){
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

  fillSelectOptions($("wfSampler"), state.samplers, d.sampler_name || "");
  fillSelectOptions($("wfScheduler"), state.schedulers, d.scheduler || "");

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
export function openWfModal(){
  closePopovers();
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
export function closeWfModal(){
  if(wfMgr.dirty && $("wfModal").classList.contains("show") && !window.confirm("当前工作流的修改尚未保存，确定关闭吗？")) return;
  $("wfModal").classList.remove("show");
  wfMgr.dirty = false;
  wfShowHidden = false;
  setNavActive(state.navBase);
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

function fillWfNewModels(groups){
  var sel = $("wfNewModel"); sel.innerHTML = "";
  if(!groups.length){
    var o0 = document.createElement("option");
    o0.value = ""; o0.textContent = "没有可用底模";
    sel.appendChild(o0);
  }
  var tplOrder = Object.keys(state.templates || {});
  groups.slice().sort(function(a, b){
    var ia = tplOrder.indexOf(a), ib = tplOrder.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  }).forEach(function(g){
    var cnt = state.presets.filter(function(p){ return p.group === g; }).length;
    var suffix = cnt ? (cnt + " 个预设") : (hasInlineTemplate(g) ? "内置模板" : "暂无模板");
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
  } else if(group && hasInlineTemplate(group)){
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
  if(!tpl && !hasInlineTemplate(group)){ toast("该底模暂时没有可用模板"); return; }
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
