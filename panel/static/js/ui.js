// 通用弹窗：确认框、捐赠、关于
import { $, closePopovers } from "./core.js";

/* ---------- 通用确认弹窗（带可选「同时删除本地文件」勾选） ---------- */
var confirmCb = null;
export function openConfirm(opts){
  opts = opts || {};
  $("confirmTitle").textContent = opts.title || "确认操作";
  $("confirmMsg").innerHTML = opts.html || "";
  $("confirmCheckRow").classList.toggle("hidden", !opts.checkbox);
  $("confirmCheck").checked = false;
  $("confirmOk").textContent = opts.okText || "确认";
  confirmCb = opts.onOk || null;
  $("confirmModal").classList.add("show");
}
export function closeConfirm(){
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

/* ---------- 捐赠弹窗 ---------- */
export function openDonateModal(){
  closePopovers();
  $("donateModal").classList.add("show");
}
export function closeDonateModal(){
  $("donateModal").classList.remove("show");
}
$("donateClose").addEventListener("click", closeDonateModal);
$("donateModal").addEventListener("click", function(ev){
  if(ev.target === this) closeDonateModal();
});

/* ---------- 关于 Easy Image ---------- */
export function openAboutModal(){
  closePopovers();
  $("aboutModal").classList.add("show");
}
export function closeAboutModal(){
  $("aboutModal").classList.remove("show");
}
$("aboutClose").addEventListener("click", closeAboutModal);
$("aboutModal").addEventListener("click", function(ev){
  if(ev.target === this) closeAboutModal();
});
