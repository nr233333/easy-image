// 入口：全局键盘快捷键与初始化
import { $, CUSTOM_SIZE, SIZES, closePopovers, loadServerState, pad2, refreshStatus } from "./core.js";
import { applySeedLock, loadPresets, saveDraft, setBatch } from "./studio.js";
import { closeAboutModal, closeConfirm, closeDonateModal } from "./ui.js";
import { closeCompareParamsModal, closeCompareView, closeLightbox, closeParamsModal, loadGallery, stepLightbox } from "./gallery.js";
import { closeLoraModal, closeModelsModal, closePromptModal, closeSaveWfModal, closeWfModal } from "./manage.js";
import { closeSearch, closeSetModal, resumeActiveJob } from "./jobs.js";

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
    closePopovers();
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
  var co = document.createElement("option");
  co.value = CUSTOM_SIZE; co.textContent = "自定义尺寸…";
  sel.appendChild(co);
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
