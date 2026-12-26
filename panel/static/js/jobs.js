// 任务与页面控制：进度/恢复、生成、放大、导航、搜索、设置
import { $, closePopovers, fetchJson, makeClientId, postJson, refreshStatus, savePref, seriesForGroup, setNavActive, state, toast } from "./core.js";
import { currentPreset, effectivePrompt, presetSeries, saveDraft } from "./studio.js";
import { openAboutModal, openDonateModal } from "./ui.js";
import { closeLightbox, loadGallery, pickMode, renderWorks, resetPick, syncWorksFilterUi } from "./gallery.js";
import { openLoraModal, openModelsModal, openPromptModal, openWfModal } from "./manage.js";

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
  var stop = $("genStopBtn");
  if(stop){
    stop.classList.add("hidden");
    stop.disabled = false;
    stop.textContent = "中断";
  }
}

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
  var stop = $("genStopBtn");
  if(stop){
    stop.classList.remove("hidden");
    stop.disabled = !!job.interrupting;
    stop.textContent = job.interrupting ? "中断中…" : "中断";
  }
}

function interruptActiveJob(){
  var job = state.activeJob;
  if(!job || job.interrupting) return;
  job.interrupting = true;
  $("artInterrupt").disabled = true;
  $("artInterrupt").textContent = "中断中…";
  var stop = $("genStopBtn");
  if(stop){ stop.disabled = true; stop.textContent = "中断中…"; }
  postJson("/comfy/interrupt", { prompt_id: job.promptId }).then(function(){
    /* ComfyUI 会将任务标记为 interrupted，由历史轮询收尾 */
  }).catch(function(err){
    job.interrupting = false;
    $("artInterrupt").disabled = false;
    $("artInterrupt").textContent = "中断";
    if(stop){ stop.disabled = false; stop.textContent = "中断"; }
    toast("中断失败：" + (err.message || "未知错误"));
  });
}
$("artInterrupt").addEventListener("click", interruptActiveJob);
$("genStopBtn").addEventListener("click", interruptActiveJob);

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

  state.currentFile = images[0];
  if(job.onDone){
    loadGallery();
    job.onDone({ ok: true, images: images, seconds: dur });
    return;
  }
  clearServerJob(job.jobId);
  toast((job.kind === "upscale" ? "放大完成：" : "生成完成：") + images[0] + durText);
  if(job.kind === "generate" && state.prefs.lock_seed !== "1"){
    $("seedIn").value = randomSeed();
    saveDraft();
  }
  loadGallery();
  refreshStatus();
}

function randomSeed(){
  return Math.floor(Math.random() * 2147483647);
}

/* ---------- 生成 ---------- */
export function collectEdits(preset){
  var f = preset.fields;
  var edits = {
    prompt: effectivePrompt(),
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
  var mg = state.modelGroup && seriesForGroup(state.modelGroup) === presetSeries(p) ? state.modelGroup : p.group;
  if(p.temp){
    body.group = mg;
  } else {
    body.file = p.file;
    if(mg) body.model_group = mg;
  }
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

/* 每图一进程：按每版张数逐张串行，每张提交前先重启 ComfyUI；未锁定种子时每张独立随机，锁定种子时依次 +1；批次计划存后端以便刷新后续跑 */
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
  if(Array.isArray(plan.seeds) && plan.seeds.length >= index){
    e.seed = Number(plan.seeds[index - 1]) || 0;
  } else {
    e.seed = (Number(plan.edits && plan.edits.seed) || 0) + index - 1;
  }
  var body = { client_id: state.clientId, edits: e };
  var mg = plan.modelGroup || plan.group || null;
  if(plan.file){
    body.file = plan.file;
    if(mg) body.model_group = mg;
  } else {
    body.group = mg;
  }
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
      batchId: plan.batchId,
      seeds: Array.isArray(plan.seeds) ? plan.seeds : null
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
    $("seedIn").value = randomSeed();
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
  var mg = state.modelGroup && seriesForGroup(state.modelGroup) === presetSeries(p) ? state.modelGroup : p.group;
  var count = Math.max(1, Number(edits.batch) || 1);
  var plan = {
    file: p.temp ? null : (p.file || null),
    group: p.temp ? (p.group || null) : null,
    modelGroup: mg,
    edits: edits,
    total: total || 0,
    count: count,
    batchId: makeClientId()
  };
  if(count > 1 && state.prefs.lock_seed !== "1"){
    plan.seeds = [];
    for(var i = 0; i < count; i++) plan.seeds.push(randomSeed());
  }
  submitSplitStep(plan, 1);
}

/* ---------- 刷新/重开页面后恢复未完成的任务 ---------- */
function splitPlanFromJob(jobRec){
  var meta = jobRec.meta || {};
  var raw = meta.plan || {};
  return {
    file: raw.file || null,
    group: raw.group || null,
    modelGroup: raw.modelGroup || null,
    edits: raw.edits || {},
    total: Number(raw.total) || Number(jobRec.total) || 0,
    count: Math.max(1, Number(raw.count) || 1),
    batchId: raw.batchId || jobRec.id,
    seeds: Array.isArray(raw.seeds) ? raw.seeds.map(function(v){ return Number(v) || 0; }) : null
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
export function resumeActiveJob(){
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
        $("seedIn").value = randomSeed();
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
export function requestUpscale(longEdge, file){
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

document.querySelectorAll(".side-nav a").forEach(function(a){
  a.addEventListener("click", function(ev){
    var nav = a.getAttribute("data-nav");
    ev.preventDefault();
    if(nav === "prompts"){
      openPromptModal();
      return;
    }
    if(nav === "create"){
      state.navBase = "create";
      setNavActive("create");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if(nav === "history"){
      state.navBase = "history";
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
export function closeSearch(){ $("searchOverlay").classList.remove("show"); }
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
  closePopovers();
  $("prefRestartEach").checked = state.prefs.restart_each === "1";
  $("prefStepLimit").value = stepLimitSec();
  $("prefImageLimit").value = imageLimitSec();
  setNavActive("settings");
  $("setModal").classList.add("show");
}
export function closeSetModal(){
  $("setModal").classList.remove("show");
  setNavActive(state.navBase);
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
  var lp = $("loraPop");
  if(lp) lp.classList.remove("show");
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
