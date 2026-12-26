// 核心：常量、工具、API、全局 state、主题、ComfyUI 状态、通用辅助

/* ---------- 常量 ---------- */
export var SIZES = [
  [1024, 1024, "1024 × 1024"],
  [1344, 768, "1344 × 768 · 16:9"],
  [768, 1344, "768 × 1344 · 9:16"],
  [1216, 832, "1216 × 832 · 3:2"],
  [832, 1216, "832 × 1216 · 2:3"],
  [2048, 1152, "2048 × 1152 · 16:9 横图"],
  [1152, 2048, "1152 × 2048 · 9:16 纵图"]
];
export var CUSTOM_SIZE = "custom";
var FAV_KEY = "panel_favorites_v1";
export var PRESET_KEY = "panel_preset_v1";
export var DRAFT_KEY = "panel_studio_draft_v1";
var THEME_KEY = "easyforme_theme";
var STUDIO_COLS_KEY = "easyimage_studio_panel_cols";
export var GROUP_SUBS = {
  "Krea 2": "Krea 2 Turbo · 8 步 / CFG 1.0 · 13.1 GB",
  "Krea 2 RedMix 3.0": "Krea 2 RedMix 3.0 · 8 步 / CFG 1.0 · 13.1 GB",
  "Krea 2 PornMaster": "Krea 2 PornMaster V4 · int8 · 8 步 / CFG 1.0 · 13.2 GB",
  "Illustrious": "Illustrious XL v2.0 · 25 步 / CFG 6.0 · 6.9 GB",
  "其他": "其他已配置的工作流"
};
export var TEMP_PRESET_FILE = "__temp__";

/* ---------- 工具 ---------- */
export function $(id){ return document.getElementById(id); }
export function imageUrl(name){ return "/api/image?path=" + encodeURIComponent(name); }
export function stem(name){ return name.split("/").pop().replace(/\.[^.]+$/, ""); }
export function pad2(n){ return (n < 10 ? "0" : "") + n; }
export function esc(s){
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
export function makeClientId(){
  if(window.crypto && window.crypto.randomUUID) return "panel-" + window.crypto.randomUUID();
  return "panel-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
export function formatSize(n){
  if(!n) return "";
  return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
}
export function formatDate(sec){
  if(!sec) return "";
  var d = new Date(sec * 1000);
  return pad2(d.getMonth() + 1) + "." + pad2(d.getDate());
}
export function shortLora(name){
  return String(name).split("\\").pop().split("/").pop().replace(/\.safetensors$/i, "");
}
function loraType(name){
  var n = String(name).toLowerCase();
  if(n.indexOf("wutheringwaves") !== -1 || /feixue|hiyuki|changli/.test(n)) return "角色";
  if(n.indexOf("detail") !== -1) return "细节";
  if(/real|photoreal/.test(n)) return "真实感";
  return "风格";
}
export function loraKey(name){ return String(name).replace(/\\/g, "/"); }
export function loraDisplay(name){
  return state.loraNames[loraKey(name)] || shortLora(name);
}
export function loraCategory(name){
  return state.loraCategories[loraKey(name)] || loraType(name);
}
export function loraDefaultWeight(name){
  var v = state.loraWeights[loraKey(name)];
  return (typeof v === "number" && isFinite(v)) ? v : null;
}
function loadFavorites(){
  try {
    var arr = JSON.parse(localStorage.getItem(FAV_KEY) || "[]");
    return new Set(Array.isArray(arr) ? arr : []);
  } catch(e){ return new Set(); }
}
export function writeLocalFavorites(){
  try { localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(state.favorites))); } catch(e){}
}

/* 收藏、深浅色、上次预设持久化到 SQLite（panel/data/panel.db）；localStorage 仅作缓存与离线回退 */
export function saveFavorites(){
  writeLocalFavorites();
  postJson("/api/favorites", { favorites: Array.from(state.favorites) }).catch(function(err){
    toast("收藏保存失败：" + (err.message || "未知错误"));
  });
}
export function savePref(key, value){
  state.prefs[key] = value;
  var payload = {};
  payload[key] = String(value);
  postJson("/api/prefs", { prefs: payload }).catch(function(err){
    toast("设置保存失败：" + (err.message || "未知错误"));
  });
}
export function loadServerState(){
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
    state.loraWeights = data.lora_weights || {};
    if(state.prefs.theme === "dark" || state.prefs.theme === "light"){
      applyTheme(state.prefs.theme, false);
    }
    if(state.prefs.studio_panel_cols === "1" || state.prefs.studio_panel_cols === "2"){
      applyStudioCols(state.prefs.studio_panel_cols, false);
    }
    return data;
  }).catch(function(err){
    console.warn("读取面板数据库失败，使用本地缓存", err);
  });
}

var toastTimer = null;
export function closePopovers(){
  var lp = $("loraPop");
  if(lp) lp.classList.remove("show");
  $("setPop").classList.remove("show");
}
export function toast(msg){
  var t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ t.classList.remove("show"); }, 3400);
}
export function copyText(text, okMsg){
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

export function fetchJson(url, opts){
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
export function postJson(url, body){
  return fetchJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {})
  });
}

/* ---------- 状态 ---------- */
export var state = {
  presets: [],
  presetFile: null,
  modelGroup: null,
  modelGroups: [],         // 模型库里实际存在的底模分组（没有预设也显示）
  groupSeries: {},         // 底模分组 -> 所属架构系列（Krea 2 系列等）
  templates: {},           // 后端 /api/workflows 下发的内置基础模板 fields（按分组）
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
  loraWeights: {},
  gallery: [],
  galleryMap: {},
  hiddenImages: [],
  hiddenWorkflows: [],
  favorites: loadFavorites(),
  prefs: {},
  currentFile: null,
  lbFile: null,
  worksFilter: "all",
  searchQuery: "",
  mode: "t2i",
  navBase: "create",    // 当前非弹窗页面（create / history），弹窗关闭后回到它
  batch: 1,
  steps: 8,
  cfg: 1.0,
  denoise: 1.0,
  singleCharacter: false,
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

/* ---------- 创作台参数面板单列 / 双列切换（双列时左侧变宽、右侧作品区变窄） ---------- */
function applyStudioCols(cols, persist){
  var two = String(cols) === "2";
  var studio = document.querySelector(".studio");
  var controls = document.querySelector(".controls");
  if(studio) studio.classList.toggle("cols-2", two);
  if(controls) controls.classList.toggle("cols-2", two);
  var btn = $("studioColsBtn");
  if(btn) btn.textContent = two ? "切换单列" : "切换两列";
  try { localStorage.setItem(STUDIO_COLS_KEY, two ? "2" : "1"); } catch(e){}
  if(persist) savePref("studio_panel_cols", two ? "2" : "1");
}
var savedStudioCols = "1";
try { savedStudioCols = localStorage.getItem(STUDIO_COLS_KEY) || "1"; } catch(e){}
applyStudioCols(savedStudioCols, false);
$("studioColsBtn").addEventListener("click", function(){
  var controls = document.querySelector(".controls");
  applyStudioCols(controls && controls.classList.contains("cols-2") ? "1" : "2", true);
});

/* ---------- 表单辅助 ---------- */
export function ensureOption(sel, value, label){
  value = String(value);
  if(!Array.prototype.some.call(sel.options, function(o){ return o.value === value; })){
    var o = document.createElement("option");
    o.value = value; o.textContent = label || value;
    sel.appendChild(o);
  }
}

/* ---------- ComfyUI 状态 ---------- */
export function refreshStatus(){
  return fetchJson("/api/status").then(function(s){
    state.comfyOnline = !!s.running;
    var conn = $("comfyStatus");
    conn.classList.toggle("off", !state.comfyOnline);
    $("comfyStatusText").textContent = state.starting
      ? "正在启动 ComfyUI…"
      : (state.comfyOnline ? "ComfyUI 在线" : "ComfyUI 离线");
    $("btnStartComfy").classList.toggle("hidden", state.comfyOnline || state.starting);
    $("btnRestartComfy").classList.toggle("hidden", !state.comfyOnline || state.starting);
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
    $("btnRestartComfy").classList.add("hidden");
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
$("btnRestartComfy").addEventListener("click", function(){
  if(state.starting) return;
  if(state.busy){ toast("正在生成中，请先等待完成或中断后再重启"); return; }
  state.starting = true;
  var btn = this;
  btn.disabled = true; btn.textContent = "重启中…";
  $("comfyStatusText").textContent = "正在重启 ComfyUI…";
  postJson("/api/comfy/restart", {}).then(function(){
    toast("ComfyUI 已重启");
  }).catch(function(err){
    toast("重启失败：" + (err.message || "未知错误"));
  }).then(function(){
    state.starting = false;
    btn.disabled = false; btn.textContent = "重启";
    refreshStatus();
  });
});

export function formatDateTime(sec){
  if(!sec) return "—";
  var d = new Date(sec * 1000);
  return d.getFullYear() + "." + pad2(d.getMonth() + 1) + "." + pad2(d.getDate()) + " " +
    pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
}

export function modelGroupName(name){
  var n = String(name || "").toLowerCase();
  if(n.indexOf("pornmaster") !== -1) return "Krea 2 PornMaster";
  if(n.indexOf("redmix") !== -1) return "Krea 2 RedMix 3.0";
  if(n.indexOf("krea2") !== -1) return "Krea 2";
  if(n.indexOf("illustrious") !== -1) return "Illustrious";
  return "";
}

export function seriesForGroup(group){
  if(!group) return "";
  var mapped = state.groupSeries && state.groupSeries[group];
  if(mapped) return mapped;
  if(String(group).indexOf("Krea 2") === 0) return "Krea 2 系列";
  return group;
}

export function presetByFile(file){
  for(var i = 0; i < state.presets.length; i++){
    if(state.presets[i].file === file) return state.presets[i];
  }
  return null;
}

export function setNavActive(name){
  document.querySelectorAll(".side-nav a").forEach(function(a){
    a.classList.toggle("on", a.getAttribute("data-nav") === name);
  });
}
