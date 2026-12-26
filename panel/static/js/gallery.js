// 作品画廊：近期作品、灯箱、批量操作、生成参数弹窗、作品/参数对比
import { $, copyText, ensureOption, esc, fetchJson, formatDate, formatDateTime, formatSize, imageUrl, loraDisplay, loraKey, modelGroupName, pad2, postJson, presetByFile, saveFavorites, seriesForGroup, setNavActive, shortLora, state, stem, toast, writeLocalFavorites } from "./core.js";
import { activatePreset, currentPreset, enterTempPreset, modelGroupsList, pickSeriesPresetFile, presetSeries, renderLoras, renderModels, resetTriggerAuto, saveDraft, setBatch, setCfg, setDenoise, setSize, setSteps, tempPresetForGroup } from "./studio.js";
import { openConfirm } from "./ui.js";
import { requestUpscale } from "./jobs.js";

/* ---------- 画廊与当前作品 ---------- */
export var pickMode = null;      // "compare" | "delete" | "fav" | "download" | null：近期作品多选模式
var pickSel = [];
var hiddenImagesShow = false;

export function loadGallery(){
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

export function renderWorks(){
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
export function resetPick(){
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
        }
        if(state.lbFile && names.indexOf(state.lbFile) !== -1) closeLightbox();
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

export function syncWorksFilterUi(){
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
  resetLbZoom();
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
export function stepLightbox(delta){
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
export function closeLightbox(){
  $("lightbox").classList.remove("show");
  $("lightbox").classList.remove("zoomed");
  state.lbFile = null;
}
/* 单张预览缩放：适应（最小）～ 200%（最大），支持 Ctrl + 滚轮与拖动平移 */
function syncLbZoomBar(fit, pct){
  var bar = document.querySelector("#lightbox .lb-bar .cmp-zoom-bar");
  if(!bar) return;
  Array.prototype.forEach.call(bar.querySelectorAll("button"), function(b){
    var z = b.getAttribute("data-z");
    var on = z === "fit" ? fit : (!fit && Math.abs(pct - Number(z)) < 0.5);
    b.classList.toggle("on", on);
  });
}
function resetLbZoom(){
  var stage = $("lbStage"), img = $("lbImg");
  if(!stage || !img) return;
  stage._zoomPct = 0;
  stage.classList.remove("zoom", "dragging");
  $("lightbox").classList.remove("zoomed");
  img.style.width = "";
  img.style.height = "";
  stage.scrollLeft = 0;
  stage.scrollTop = 0;
  syncLbZoomBar(true, 0);
}
function lbNaturalSize(){
  var img = $("lbImg");
  if(img && img.naturalWidth && img.naturalHeight) return { w: img.naturalWidth, h: img.naturalHeight };
  var entry = state.galleryMap[state.lbFile] || {};
  return { w: Number(entry.width) || 0, h: Number(entry.height) || 0 };
}
function lbFitPct(){
  var stage = $("lbStage");
  var n = lbNaturalSize();
  if(!stage || !n.w || !n.h || !stage.clientWidth || !stage.clientHeight) return 100;
  return Math.min(1, stage.clientWidth / n.w, stage.clientHeight / n.h) * 100;
}
function setLbZoom(pct){
  var stage = $("lbStage"), img = $("lbImg");
  if(!stage || !img) return;
  var fitPct = lbFitPct();
  var fit = !pct || pct <= fitPct + 0.01;
  if(!fit){
    pct = Math.min(200, pct);
    var n = lbNaturalSize();
    if(!n.w || !n.h){
      if(!img.complete){
        var name = state.lbFile;
        img.addEventListener("load", function(){
          if(state.lbFile === name && $("lightbox").classList.contains("show")) setLbZoom(pct);
        }, { once: true });
      }
      return;
    }
  }
  var sr = stage.getBoundingClientRect(), ir = img.getBoundingClientRect();
  var fx = ir.width ? (sr.left + sr.width / 2 - ir.left) / ir.width : 0.5;
  var fy = ir.height ? (sr.top + sr.height / 2 - ir.top) / ir.height : 0.5;
  fx = Math.max(0, Math.min(1, fx));
  fy = Math.max(0, Math.min(1, fy));
  stage._zoomPct = fit ? 0 : pct;
  stage.classList.toggle("zoom", !fit);
  $("lightbox").classList.toggle("zoomed", !fit);
  if(fit){
    img.style.width = "";
    img.style.height = "";
    stage.scrollLeft = 0;
    stage.scrollTop = 0;
  } else {
    var sz = lbNaturalSize();
    img.style.width = Math.round(sz.w * pct / 100) + "px";
    img.style.height = Math.round(sz.h * pct / 100) + "px";
    stage.scrollLeft = Math.max(0, fx * img.offsetWidth - stage.clientWidth / 2);
    stage.scrollTop = Math.max(0, fy * img.offsetHeight - stage.clientHeight / 2);
  }
  syncLbZoomBar(fit, pct);
}
document.querySelector("#lightbox .lb-bar .cmp-zoom-bar").addEventListener("click", function(ev){
  var btn = ev.target.closest("button");
  if(!btn) return;
  var z = btn.getAttribute("data-z");
  setLbZoom(z === "fit" ? 0 : Number(z));
});
$("lbStage").addEventListener("dblclick", function(ev){
  ev.preventDefault();
  var stage = $("lbStage");
  if(stage.classList.contains("zoom")){
    setLbZoom(0);
    return;
  }
  setLbZoom(lbFitPct() >= 99.5 ? 200 : 100);
});
$("lbStage").addEventListener("wheel", function(ev){
  if(!ev.ctrlKey) return;
  ev.preventDefault();
  var stage = $("lbStage");
  var fitPct = lbFitPct();
  var cur = stage._zoomPct || fitPct;
  var next = cur * (ev.deltaY < 0 ? 1.1 : 1 / 1.1);
  if(next <= fitPct + 0.5){
    if(stage._zoomPct === 0) return;
    next = 0;
  } else if(next > 200){
    if(cur >= 200) return;
    next = 200;
  }
  setLbZoom(next);
}, { passive: false });
var lbDrag = null;
$("lbStage").addEventListener("mousedown", function(ev){
  if(ev.button !== 0) return;
  var stage = $("lbStage");
  if(!stage.classList.contains("zoom")) return;
  ev.preventDefault();
  lbDrag = { stage: stage, x: ev.clientX, y: ev.clientY, left: stage.scrollLeft, top: stage.scrollTop };
  stage.classList.add("dragging");
});
window.addEventListener("mousemove", function(ev){
  if(!lbDrag) return;
  lbDrag.stage.scrollLeft = lbDrag.left - (ev.clientX - lbDrag.x);
  lbDrag.stage.scrollTop = lbDrag.top - (ev.clientY - lbDrag.y);
});
window.addEventListener("mouseup", function(){
  if(!lbDrag) return;
  lbDrag.stage.classList.remove("dragging");
  lbDrag = null;
});
window.addEventListener("resize", function(){
  if(!$("lightbox").classList.contains("show")) return;
  var stage = $("lbStage");
  if(stage._zoomPct) setLbZoom(stage._zoomPct);
});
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
export function closeParamsModal(){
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
export function loraExistsInLibrary(name){
  var key = loraKey(name);
  return (state.lorasAll || []).some(function(n){ return loraKey(n) === key; });
}
function applyParamsToStudio(snap){
  if(!snap || snap.kind !== "generate"){ toast("没有可用的生成参数"); return; }
  if(state.busy){ toast("当前有任务进行中，请稍候再放到创作台"); return; }
  closeParamsModal();
  if($("lightbox").classList.contains("show")) closeLightbox();
  resetTriggerAuto();

  var targetPreset = snap.workflow ? presetByFile(snap.workflow) : null;
  var groupFromModel = modelGroupName(snap.model || "");
  var modelGroupOk = !!groupFromModel && modelGroupsList().indexOf(groupFromModel) !== -1;

  var notes = [];
  if(targetPreset){
    activatePreset(targetPreset);
    if(modelGroupOk && seriesForGroup(groupFromModel) === presetSeries(targetPreset)){
      state.modelGroup = groupFromModel;
      renderModels();
    }
  } else if(modelGroupOk){
    var file = pickSeriesPresetFile(seriesForGroup(groupFromModel));
    if(file){
      state.modelGroup = groupFromModel;
      activatePreset(presetByFile(file));
    } else if(tempPresetForGroup(groupFromModel)){
      enterTempPreset(groupFromModel);
      notes.push("该底模没有预设，已使用临时工作流");
    } else if(!currentPreset()){
      toast("找不到对应的底模或工作流预设，无法回填");
      return;
    } else {
      notes.push("未识别到图片底模，沿用当前工作流");
    }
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
    setSize(w + "x" + h);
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
  state.navBase = "create";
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
    fig.dataset.w = w || "";
    fig.dataset.h = h || "";
    fig.innerHTML = '<div class="compare-img-wrap"><img src="' + imageUrl(name) + '" alt="' + esc(name) + '" draggable="false"></div>' +
      '<figcaption class="compare-cap"><span class="no">' + pad2(i + 1) + '</span>' +
      '<span class="nm" title="' + esc(name) + '">' + esc(stem(name)) + '</span>' +
      '<span class="dm">' + (w && h ? (w + " × " + h) : "") + '</span>' +
      '<span class="cmp-zoom-bar" role="group" aria-label="缩放">' +
        '<button type="button" data-z="fit" class="on" title="适应窗口（最小）">适应</button>' +
        '<button type="button" data-z="100" title="原始像素 100%">100%</button>' +
        '<button type="button" data-z="200" title="原始像素 200%（最大）">200%</button>' +
      '</span></figcaption>';
    grid.appendChild(fig);
  });
  grid.classList.add(allPortrait ? "portrait" : "wide", "n" + names.length);
  $("compareSummary").textContent = names.length + " 张作品 · " + (allPortrait ? "竖图并排" : "2 列对比");
  $("compareView").classList.add("show");
}
export function closeCompareView(){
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
export function closeCompareParamsModal(){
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
/* 单张图片缩放：适应（最小）～ 200%（最大），每格独立，支持 Ctrl + 滚轮 */
function compareNaturalSize(cell){
  var img = cell.querySelector(".compare-img-wrap img");
  if(img && img.naturalWidth && img.naturalHeight) return { w: img.naturalWidth, h: img.naturalHeight };
  return { w: Number(cell.dataset.w) || 0, h: Number(cell.dataset.h) || 0 };
}
function compareFitPct(cell){
  var wrap = cell.querySelector(".compare-img-wrap");
  var n = compareNaturalSize(cell);
  if(!wrap || !n.w || !n.h || !wrap.clientWidth || !wrap.clientHeight) return 100;
  return Math.min(1, wrap.clientWidth / n.w, wrap.clientHeight / n.h) * 100;
}
function currentComparePct(cell){
  return cell._zoomPct || compareFitPct(cell);
}
function setCompareZoom(cell, pct){
  var wrap = cell.querySelector(".compare-img-wrap");
  var img = wrap && wrap.querySelector("img");
  if(!wrap || !img) return;
  var fitPct = compareFitPct(cell);
  var fit = !pct || pct <= fitPct + 0.01;
  if(!fit){
    pct = Math.min(200, pct);
    var n = compareNaturalSize(cell);
    if(!n.w || !n.h){
      if(!img.complete){
        img.addEventListener("load", function(){ setCompareZoom(cell, pct); }, { once: true });
      }
      return;
    }
  }
  var oldW = img.offsetWidth, oldH = img.offsetHeight;
  var fx = oldW ? (wrap.scrollLeft + wrap.clientWidth / 2) / oldW : 0.5;
  var fy = oldH ? (wrap.scrollTop + wrap.clientHeight / 2) / oldH : 0.5;
  cell._zoomPct = fit ? 0 : pct;
  wrap.classList.toggle("zoom", !fit);
  if(fit){
    img.style.width = "";
    img.style.height = "";
    wrap.scrollLeft = 0;
    wrap.scrollTop = 0;
  } else {
    var sz = compareNaturalSize(cell);
    img.style.width = Math.round(sz.w * pct / 100) + "px";
    img.style.height = Math.round(sz.h * pct / 100) + "px";
    wrap.scrollLeft = Math.max(0, fx * img.offsetWidth - wrap.clientWidth / 2);
    wrap.scrollTop = Math.max(0, fy * img.offsetHeight - wrap.clientHeight / 2);
  }
  var bar = cell.querySelector(".cmp-zoom-bar");
  if(bar){
    Array.prototype.forEach.call(bar.querySelectorAll("button"), function(b){
      var z = b.getAttribute("data-z");
      var on = z === "fit" ? fit : (!fit && Math.abs(pct - Number(z)) < 0.5);
      b.classList.toggle("on", on);
    });
  }
}
$("compareGrid").addEventListener("dblclick", function(ev){
  var wrap = ev.target.closest(".compare-img-wrap");
  if(!wrap) return;
  var cell = wrap.closest(".compare-cell");
  if(!cell) return;
  ev.preventDefault();
  if(cell._zoomPct){
    setCompareZoom(cell, 0);
    return;
  }
  setCompareZoom(cell, compareFitPct(cell) >= 99.5 ? 200 : 100);
});
$("compareGrid").addEventListener("click", function(ev){
  var btn = ev.target.closest(".cmp-zoom-bar button");
  if(!btn) return;
  var cell = btn.closest(".compare-cell");
  if(!cell) return;
  var z = btn.getAttribute("data-z");
  setCompareZoom(cell, z === "fit" ? 0 : Number(z));
});
$("compareGrid").addEventListener("wheel", function(ev){
  if(!ev.ctrlKey) return;
  var wrap = ev.target.closest(".compare-img-wrap");
  if(!wrap) return;
  var cell = wrap.closest(".compare-cell");
  if(!cell) return;
  ev.preventDefault();
  var fitPct = compareFitPct(cell);
  var cur = currentComparePct(cell);
  var next = cur * (ev.deltaY < 0 ? 1.1 : 1 / 1.1);
  if(next <= fitPct + 0.5){
    if(cell._zoomPct === 0) return;
    next = 0;
  } else if(next > 200){
    if(cur >= 200) return;
    next = 200;
  }
  setCompareZoom(cell, next);
}, { passive: false });
window.addEventListener("resize", function(){
  if(!$("compareView").classList.contains("show")) return;
  Array.prototype.forEach.call($("compareGrid").querySelectorAll(".compare-cell"), function(cell){
    if(cell._zoomPct) setCompareZoom(cell, cell._zoomPct);
  });
});
/* 放大后的图片可按住鼠标拖动平移 */
var compareDrag = null;
$("compareGrid").addEventListener("mousedown", function(ev){
  if(ev.button !== 0) return;
  var wrap = ev.target.closest(".compare-img-wrap");
  if(!wrap || !wrap.classList.contains("zoom")) return;
  var r = wrap.getBoundingClientRect();
  if(ev.clientX - r.left >= wrap.clientWidth || ev.clientY - r.top >= wrap.clientHeight) return;
  ev.preventDefault();
  compareDrag = { wrap: wrap, x: ev.clientX, y: ev.clientY, left: wrap.scrollLeft, top: wrap.scrollTop };
  wrap.classList.add("dragging");
});
window.addEventListener("mousemove", function(ev){
  if(!compareDrag) return;
  compareDrag.wrap.scrollLeft = compareDrag.left - (ev.clientX - compareDrag.x);
  compareDrag.wrap.scrollTop = compareDrag.top - (ev.clientY - compareDrag.y);
});
window.addEventListener("mouseup", function(){
  if(!compareDrag) return;
  compareDrag.wrap.classList.remove("dragging");
  compareDrag = null;
});
$("compareClose").addEventListener("click", closeCompareView);
$("compareParamsBtn").addEventListener("click", openCompareParamsModal);
$("compareParamsClose").addEventListener("click", closeCompareParamsModal);
$("compareParamsModal").addEventListener("click", function(ev){
  if(ev.target === this) closeCompareParamsModal();
});
