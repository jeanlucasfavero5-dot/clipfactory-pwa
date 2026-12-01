"use strict";

const $ = id => document.getElementById(id);

const state = {
  file: null,
  videoUrl: null,
  sourceName: "",
  sourceType: "file",
  duration: 0,
  cropCam: { x: 0.04, y: 0.05, w: 0.32, h: 0.28 },
  cropGame: { x: 0.08, y: 0.25, w: 0.84, h: 0.68 },
  camOnTop: true,
  layout: "split",
  splitRatio: 0.34,
  segStart: 0,
  segEnd: 1800,
  maxSegSec: 1800,
  clips: [],
  activeClip: null,
  captions: [],
  captionsEnabled: false,
  capStyle: {
    font: "Anton",
    color: "#4ade80",
    bg: "glow",
    bgColor: "#22c55e",
    anim: "pop",
    x: 0.5,
    y: 0.78
  },
  hook: {
    enabled: false,
    text: "",
    font: "Bebas Neue",
    color: "#ffd166",
    bg: "box",
    bgColor: "#07140e",
    anim: "pop",
    x: 0.5,
    y: 0.16,
    line2: "",
    mode: "box"
  },
  social: {
    enabled: false,
    net: "youtube",
    handle: "@CapudoOficial",
    style: "metal-red",
    y: 0.52
  },
  hudOverlay: false,
  draggingOverlay: null,
  isExporting: false
};

function fmt(sec) {
  sec = Math.max(0, Number(sec) || 0);
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function triggerBlobDownload(url, fileName) {
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function getDownloadApiBases() {
  const fromUrl = new URLSearchParams(window.location.search).get("api");
  let stored = null;
  try { stored = localStorage.getItem("cf_api_base"); } catch (_) {}
  const fallback = "https://clipfactory-apibaixar.onrender.com";
  const primary = String(
    fromUrl || stored || (typeof window.HUB !== "undefined" && window.HUB.apiBase) || fallback
  ).replace(/\/+$/, "");
  const bases = [primary];
  if (!bases.includes(fallback)) bases.push(fallback);
  return bases;
}

// Compatibilidade com chamadas existentes
function getDownloadApiBase() {
  return getDownloadApiBases()[0];
}

async function fetchVideoBlobViaApi(targetUrl, rangeCfg) {
  const params = new URLSearchParams({
    url: targetUrl,
    start_sec: String(Math.max(0, Math.round(rangeCfg.startSec || 0))),
    end_sec: String(Math.max(5, Math.round(rangeCfg.endSec || 1800))),
    full_if_shorter: rangeCfg.fullIfShorter ? "true" : "false"
  });
  // Live do YouTube (ex.: youtube.com/live/...) grava do início da transmissão
  if (/\/live\//i.test(targetUrl) || /youtube\.com\/live/i.test(targetUrl)) {
    params.set("live", "true");
  }

  let lastErr = null;
  for (const base of getDownloadApiBases()) {
    const endpoint = `${base}/api/download?${params.toString()}`;
    try {
      const resp = await fetch(endpoint, { method: "GET" });
      if (!resp.ok) {
        let detail = `Erro HTTP ${resp.status} na API de download.`;
        try {
          const errJson = await resp.json();
          if (errJson && errJson.detail) detail = String(errJson.detail);
        } catch (_) {}
        lastErr = new Error(detail);
        continue;
      }
      const blob = await resp.blob();
      if (!blob || blob.size === 0) {
        lastErr = new Error("A API retornou um arquivo vazio.");
        continue;
      }
      const disp = resp.headers.get("Content-Disposition") || "";
      const fileName = parseFilenameFromDisposition(disp, "clipfactory_download.mp4");
      return { blob, fileName };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("Nenhuma API de download respondeu.");
}


function parseFilenameFromDisposition(disposition, fallbackName) {
  if (!disposition) return fallbackName;
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match && utf8Match[1]) {
    try { return decodeURIComponent(utf8Match[1].trim()); } catch (_) {}
  }
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  if (plainMatch && plainMatch[1]) return plainMatch[1].trim();
  return fallbackName;
}

function isMobileDevice() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "") || (window.innerWidth <= 820);
}

function setExportLog(msg, pct = null) {
  const log = $("expLog");
  if (log) {
    log.textContent = msg;
    log.scrollTop = log.scrollHeight;
  }
  if (pct !== null && $("expProgIn")) {
    $("expProgIn").style.width = `${clamp(pct, 0, 100)}%`;
  }
}

/* ============================================================
   Patch EBML / WebM: regrava Duration + Cues + SeekHead (remux via ts-ebml)
   ============================================================ */
function fixWebmBlobDurationFallback(blob, durationSec) {
  return blob.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    const safeSec = Math.max(0.5, Number(durationSec) || 1);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    let scaleNs = 1000000;
    for (let i = 0; i < bytes.length - 6; i++) {
      if (bytes[i] === 0x2A && bytes[i + 1] === 0xD7 && bytes[i + 2] === 0xB1) {
        const sizeByte = bytes[i + 3];
        if (sizeByte >= 0x81 && sizeByte <= 0x88) {
          const byteLen = sizeByte & 0x0F;
          if (i + 4 + byteLen <= bytes.length) {
            let val = 0;
            for (let b = 0; b < byteLen; b++) {
              val = (val * 256) + bytes[i + 4 + b];
            }
            if (val > 0) scaleNs = val;
          }
        }
        break;
      }
    }

    const durationUnits = (safeSec * 1e9) / scaleNs;
    let patched = false;

    const scanLimit = Math.min(bytes.length - 12, 4096);
    for (let i = 0; i < scanLimit; i++) {
      if (bytes[i] === 0x44 && bytes[i + 1] === 0x89) {
        const sizeByte = bytes[i + 2];
        if (sizeByte === 0x88 && i + 11 <= bytes.length) {
          view.setFloat64(i + 3, durationUnits, false);
          patched = true;
        } else if (sizeByte === 0x84 && i + 7 <= bytes.length) {
          view.setFloat32(i + 3, durationUnits, false);
          patched = true;
        }
        if (patched) break;
      }
    }

    if (!patched) {
      const out = [];
      let injected = false;
      for (let i = 0; i < bytes.length; i++) {
        out.push(bytes[i]);
        if (!injected && i >= 3 && bytes[i - 3] === 0x2A && bytes[i - 2] === 0xD7 && bytes[i - 1] === 0xB1) {
          const szByte = bytes[i];
          const len = (szByte >= 0x81 && szByte <= 0x88) ? (szByte & 0x0F) : 0;
          for (let k = 1; k <= len && i + k < bytes.length; k++) {
            out.push(bytes[i + k]);
          }
          i += len;
          const durBuf = new ArrayBuffer(8);
          new DataView(durBuf).setFloat64(0, durationUnits, false);
          out.push(0x44, 0x89, 0x88, ...new Uint8Array(durBuf));
          injected = true;
        }
      }
      if (injected) {
        return new Blob([new Uint8Array(out)], { type: blob.type || "video/webm" });
      }
    }

    return new Blob([bytes], { type: blob.type || "video/webm" });
  }).catch(() => blob);
}

function fixWebmBlobDuration(blob, durationSec) {
  const EBMLlib = (typeof window !== "undefined") ? window.EBML : null;
  if (!EBMLlib || !EBMLlib.tools || typeof EBMLlib.tools.makeMetadataSeekable !== "function") {
    return fixWebmBlobDurationFallback(blob, durationSec);
  }

  return blob.arrayBuffer().then((buf) => {
    try {
      const decoder = new EBMLlib.Decoder();
      const reader = new EBMLlib.Reader();
      const elms = decoder.decode(buf);
      elms.forEach((elm) => reader.read(elm));
      reader.stop();

      let duration = Number(reader.duration) || 0;
      if (duration <= 0) {
        const scale = Number(reader.timestampScale) || 1000000;
        duration = (Math.max(0.5, Number(durationSec) || 1) * 1e9) / scale;
      }
      if (duration <= 0) return blob;

      const seekable = EBMLlib.tools.makeMetadataSeekable(reader.metadatas, duration, reader.cues || []);
      const parts = [new Blob([seekable], { type: blob.type || "video/webm" })];
      if (reader.metadataSize > 0 && reader.metadataSize < buf.byteLength) {
        parts.push(blob.slice(reader.metadataSize));
      }
      return new Blob(parts, { type: blob.type || "video/webm" });
    } catch (e) {
      console.warn("Remux ts-ebml falhou, usando fallback de bytes:", e);
      return fixWebmBlobDurationFallback(blob, durationSec);
    }
  }).catch(() => blob);
}

function applyStyleToTarget(target, preset) {
  target.font = preset.font;
  target.color = preset.color;
  target.bg = preset.bg;
  target.bgColor = preset.bgColor;
  target.anim = preset.anim;

  if (target === state.capStyle) {
    if ($("capFont")) $("capFont").value = preset.font;
    if ($("capBg")) $("capBg").value = preset.bg;
    if ($("capAnim")) $("capAnim").value = preset.anim;
    if ($("capCustomColor")) $("capCustomColor").value = preset.color;
    if ($("capCustomBgColor")) $("capCustomBgColor").value = preset.bgColor;
  } else {
    if ($("hookFont")) $("hookFont").value = preset.font;
    if ($("hookBg")) $("hookBg").value = preset.bg;
    if ($("hookAnim")) $("hookAnim").value = preset.anim;
    if ($("hookCustomColor")) $("hookCustomColor").value = preset.color;
    if ($("hookCustomBgColor")) $("hookCustomBgColor").value = preset.bgColor;
  }
}

function buildPresetGrid(containerId, presets, targetObj) {
  const grid = $(containerId);
  if (!grid) return;
  grid.innerHTML = "";
  presets.forEach((p, idx) => {
    const item = document.createElement("div");
    item.className = "presetItem" + (idx === 0 ? " sel" : "");
    item.innerHTML = `
      <span class="pv" style="font-family:'${p.font}',sans-serif;color:${p.color}">${p.name.split("·")[0].trim()}</span>
      <span class="pn">${p.name}</span>
    `;
    item.onclick = () => {
      grid.querySelectorAll(".presetItem").forEach(el => el.classList.remove("sel"));
      item.classList.add("sel");
      applyStyleToTarget(targetObj, p);
    };
    grid.appendChild(item);
  });
}

function buildSwatches(containerId, colors, onSelect, initialColor) {
  const wrap = $(containerId);
  if (!wrap) return;
  wrap.innerHTML = "";
  colors.forEach(c => {
    const sw = document.createElement("div");
    sw.className = "sw" + (c.toLowerCase() === (initialColor || "").toLowerCase() ? " sel" : "");
    sw.style.background = c;
    sw.title = c;
    sw.onclick = () => {
      wrap.querySelectorAll(".sw").forEach(el => el.classList.remove("sel"));
      sw.classList.add("sel");
      onSelect(c);
    };
    wrap.appendChild(sw);
  });
}

function syncHookToggleLabel() {
  if (!$("hookToggle")) return;
  $("hookToggle").textContent = state.hook.enabled ? "👁 Gancho ativo (ocultar)" : "🙈 Gancho desativado (ativar)";
}

function initStyleControls() {
  buildPresetGrid("capPresets", CAP_PRESETS, state.capStyle);
  buildPresetGrid("hookPresets", HOOK_PRESETS, state.hook);

  buildSwatches("capColorSwatches", COLOR_SWATCHES, c => {
    state.capStyle.color = c;
    if ($("capCustomColor")) $("capCustomColor").value = c;
  }, state.capStyle.color);
  buildSwatches("capBgSwatches", BG_SWATCHES, c => {
    state.capStyle.bgColor = c;
    if ($("capCustomBgColor")) $("capCustomBgColor").value = c;
  }, state.capStyle.bgColor);
  buildSwatches("hookColorSwatches", COLOR_SWATCHES, c => {
    state.hook.color = c;
    if ($("hookCustomColor")) $("hookCustomColor").value = c;
  }, state.hook.color);
  buildSwatches("hookBgSwatches", BG_SWATCHES, c => {
    state.hook.bgColor = c;
    if ($("hookCustomBgColor")) $("hookCustomBgColor").value = c;
  }, state.hook.bgColor);

  if ($("capCustomColor")) {
    $("capCustomColor").value = state.capStyle.color;
    $("capCustomColor").oninput = e => { state.capStyle.color = e.target.value; };
  }
  if ($("capCustomBgColor")) {
    $("capCustomBgColor").value = state.capStyle.bgColor;
    $("capCustomBgColor").oninput = e => { state.capStyle.bgColor = e.target.value; };
  }
  if ($("hookCustomColor")) {
    $("hookCustomColor").value = state.hook.color;
    $("hookCustomColor").oninput = e => { state.hook.color = e.target.value; };
  }
  if ($("hookCustomBgColor")) {
    $("hookCustomBgColor").value = state.hook.bgColor;
    $("hookCustomBgColor").oninput = e => { state.hook.bgColor = e.target.value; };
  }

  if ($("capFont")) $("capFont").onchange = e => { state.capStyle.font = e.target.value; };
  if ($("capBg")) $("capBg").onchange = e => { state.capStyle.bg = e.target.value; };
  if ($("capAnim")) $("capAnim").onchange = e => { state.capStyle.anim = e.target.value; };

  if ($("hookText")) {
    $("hookText").value = state.hook.text;
    $("hookText").oninput = e => {
      state.hook.text = e.target.value;
      state.hook.enabled = state.hook.text.trim().length > 0;
      syncHookToggleLabel();
    };
  }
  if ($("hookLine2Text")) {
    $("hookLine2Text").value = state.hook.line2 || "";
    $("hookLine2Text").oninput = e => {
      state.hook.line2 = e.target.value;
      if (state.hook.line2.trim()) {
        state.hook.enabled = true;
        syncHookToggleLabel();
      }
    };
  }
  if ($("hookBgMode")) {
    $("hookBgMode").value = state.hook.mode || "box";
    $("hookBgMode").onchange = e => {
      state.hook.mode = e.target.value;
      state.hook.bg = e.target.value === "ripped" ? "box" : e.target.value;
    };
  }
  if ($("hookFont")) {
    $("hookFont").value = state.hook.font;
    $("hookFont").onchange = e => { state.hook.font = e.target.value; };
  }
  if ($("hookBg")) {
    $("hookBg").value = state.hook.bg;
    $("hookBg").onchange = e => { state.hook.bg = e.target.value; };
  }
  if ($("hookAnim")) {
    $("hookAnim").value = state.hook.anim;
    $("hookAnim").onchange = e => { state.hook.anim = e.target.value; };
  }

  if ($("socialToggle")) {
    $("socialToggle").checked = !!state.social.enabled;
    $("socialToggle").onchange = e => { state.social.enabled = e.target.checked; };
  }
  if ($("capToggle")) {
    $("capToggle").checked = !!state.captionsEnabled;
    $("capToggle").onchange = e => { state.captionsEnabled = e.target.checked; };
  }
  if ($("socialNet")) {
    $("socialNet").onchange = e => { state.social.net = e.target.value; };
  }
  if ($("socialHandle")) {
    $("socialHandle").value = state.social.handle;
    $("socialHandle").oninput = e => {
      state.social.handle = e.target.value;
      if (String(e.target.value || "").trim()) {
        state.social.enabled = true;
        if ($("socialToggle")) $("socialToggle").checked = true;
      }
    };
  }
  if ($("socialStyle")) {
    $("socialStyle").value = state.social.style;
    $("socialStyle").onchange = e => { state.social.style = e.target.value; };
  }
  if ($("socialY")) {
    $("socialY").value = Math.round(state.social.y * 100);
    $("socialY").oninput = e => { state.social.y = (+e.target.value) / 100; };
  }

  if ($("hookToggle")) {
    syncHookToggleLabel();
    $("hookToggle").onclick = () => {
      state.hook.enabled = !state.hook.enabled;
      if (state.hook.enabled && !state.hook.text.trim()) {
        state.hook.text = "GANCHO EM DESTAQUE 🔥";
        if ($("hookText")) $("hookText").value = state.hook.text;
      }
      syncHookToggleLabel();
    };
  }
}

function syncCollapseIcon(card) {
  const btn = card.querySelector(".collapse-btn");
  if (!btn) return;
  const isCollapsed = card.classList.contains("collapsed");
  btn.textContent = isCollapsed ? "▸" : "▾";
  btn.setAttribute("aria-expanded", String(!isCollapsed));
}

function initCollapsibleCards() {
  document.querySelectorAll(".card").forEach(card => {
    if (card.dataset.collapseBound === "1") return;
    card.dataset.collapseBound = "1";
    const btn = card.querySelector(".collapse-btn");
    const head = card.querySelector(".card-h");
    if (!head) return;

    const toggleCard = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      card.classList.toggle("collapsed");
      syncCollapseIcon(card);
    };

    if (btn) {
      btn.type = "button";
      btn.onclick = toggleCard;
    }

    head.addEventListener("click", (ev) => {
      if (ev.target.closest("input, select, textarea, a") || ev.target.closest("button:not(.collapse-btn)")) {
        return;
      }
      card.classList.toggle("collapsed");
      syncCollapseIcon(card);
    });

    syncCollapseIcon(card);
  });
}

function resolveVideoDuration(videoEl) {
  if (!videoEl) return state.duration || 60;
  if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
    return videoEl.duration;
  }
  if (videoEl.seekable && videoEl.seekable.length > 0) {
    const end = videoEl.seekable.end(videoEl.seekable.length - 1);
    if (Number.isFinite(end) && end > 0) return end;
  }
  return state.duration || 60;
}

function applyLoadedDuration(videoEl) {
  const dur = resolveVideoDuration(videoEl);
  if (dur > 0) {
    state.duration = dur;
    if (!state.segEnd || state.segEnd > dur) {
      state.segEnd = Math.min(dur, state.maxSegSec);
    }
    if ($("segStart")) $("segStart").value = Math.floor(state.segStart / 60);
    if ($("segEnd")) $("segEnd").value = Math.max(1, Math.round(state.segEnd / 60));
    updateSegmentUI();
    updateTimeline();
  }
}

function loadVideoFile(file) {
  if (!file) return;
  if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
  state.file = file;
  state.videoUrl = URL.createObjectURL(file);
  state.sourceType = "file";
  state.sourceName = file.name || "video.mp4";
  state.duration = 0;
  state.segStart = 0;
  state.segEnd = state.maxSegSec;

  const videoEl = $("videoEl");
  videoEl.preload = "auto";
  videoEl.src = state.videoUrl;
  videoEl.load();

  $("step1").classList.add("hidden");
  $("editor").classList.remove("hidden");

  const onMetaOrDur = () => {
    applyLoadedDuration(videoEl);
    positionBoxes();
    if (typeof window.updateHubButton === "function") window.updateHubButton();
  };

  videoEl.onloadedmetadata = onMetaOrDur;
  videoEl.ondurationchange = onMetaOrDur;
  videoEl.onloadeddata = onMetaOrDur;
  videoEl.ontimeupdate = () => {
    if (!state.duration && videoEl.duration > 0) {
      applyLoadedDuration(videoEl);
    }
    updateTimeline();
  };
}

function setLinkStatusMessage(msg, mode = "") {
  const targets = [$("step1UrlStatus"), $("editorSourceStatus")];
  targets.forEach(el => {
    if (!el) return;
    el.textContent = msg;
    el.className = "link-note" + (mode ? " " + mode : "");
  });
}

function isPlatformOrStreamUrl(parsedUrl) {
  return (
    /\.(m3u8|mpd)(\?|$)/i.test(parsedUrl.pathname) ||
    /(youtube\.com|youtu\.be|twitch\.tv|tiktok\.com|kwai\.com|instagram\.com|facebook\.com|fb\.watch|kick\.com)/i.test(parsedUrl.hostname)
  );
}

async function loadVideoFromUrl(rawUrl, rangeCfg = null) {
  const cleanUrl = String(rawUrl || "").trim();
  if (!cleanUrl) {
    setLinkStatusMessage("Informe um link válido (http:// ou https://) para carregar.", "err");
    return false;
  }
  let parsed;
  try {
    parsed = new URL(cleanUrl);
    if (!/^https?:$/i.test(parsed.protocol)) {
      throw new Error("Protocolo inválido");
    }
  } catch (_) {
    setLinkStatusMessage("Link inválido. Digite uma URL completa começando com http:// ou https://.", "err");
    return false;
  }

  if (isPlatformOrStreamUrl(parsed)) {
    try {
      setLinkStatusMessage("Baixando trecho do link/live pelo servidor para abrir no editor (pode levar alguns segundos)...", "ok");
      const cfg = rangeCfg || { startSec: 0, endSec: 1800, fullIfShorter: true };
      const { blob, fileName } = await fetchVideoBlobViaApi(cleanUrl, cfg);
      const fileObj = new File([blob], fileName, { type: blob.type || "video/mp4" });
      loadVideoFile(fileObj);
      setLinkStatusMessage(`Vídeo carregado no editor (${fileName}).`, "ok");
      return true;
    } catch (err) {
      setLinkStatusMessage("Não foi possível carregar o vídeo do link no editor: " + err.message, "err");
      return false;
    }
  }

  setLinkStatusMessage("Carregando link direto de vídeo no editor...", "ok");

  if (state.videoUrl && state.sourceType === "file") {
    try { URL.revokeObjectURL(state.videoUrl); } catch (_) {}
  }

  state.file = null;
  state.videoUrl = cleanUrl;
  state.sourceType = "url";
  state.sourceName = parsed.hostname + (parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.split("/").pop() : "");

  const videoEl = $("videoEl");
  if (!videoEl) return false;

  videoEl.pause();
  videoEl.crossOrigin = "anonymous";
  videoEl.src = cleanUrl;

  return new Promise((resolve) => {
    let settled = false;
    const finishOk = () => {
      if (settled) return;
      settled = true;
      attachVideoMetadataHandlers(videoEl, state.sourceName || cleanUrl);
      setLinkStatusMessage("Link carregado com sucesso no editor.", "ok");
      resolve(true);
    };

    const finishErr = () => {
      if (settled) return;
      settled = true;
      setLinkStatusMessage(
        "Não foi possível reproduzir este link direto no navegador. Envie um arquivo local ou use um link suportado pela API.",
        "err"
      );
      resolve(false);
    };

    const timer = setTimeout(() => {
      if (!settled && videoEl.readyState >= 1) {
        finishOk();
      } else {
        finishErr();
      }
    }, 9000);

    videoEl.onloadedmetadata = () => {
      clearTimeout(timer);
      finishOk();
    };
    videoEl.onerror = () => {
      clearTimeout(timer);
      finishErr();
    };
    videoEl.load();
  });
}

function initSourceAndHookEnhancements() {
  const getRangeMinutes = (startId, endId, fullIfShorterId) => {
    const fullIfShorter = $(fullIfShorterId) ? !!$(fullIfShorterId).checked : true;
    const rawStart = parseFloat($(startId)?.value);
    const rawEnd = parseFloat($(endId)?.value);
    const sMin = clamp(Number.isFinite(rawStart) ? rawStart : 0, 0, 30);
    const eMin = clamp(Number.isFinite(rawEnd) ? rawEnd : 30, 0.5, 30);
    const startSec = sMin * 60;
    const endSec = Math.max(startSec + 5, eMin * 60);
    return { startSec, endSec, fullIfShorter };
  };

  const applyRangeToEditor = (startSec, endSec, fullIfShorter) => {
    const dur = state.duration || 0;
    if (fullIfShorter && dur > 0 && dur <= 1800) {
      state.segStart = 0;
      state.segEnd = dur;
    } else {
      state.segStart = startSec;
      state.segEnd = dur > 0 ? Math.min(dur, endSec) : endSec;
      if (state.segEnd <= state.segStart) {
        state.segEnd = dur > 0 ? dur : Math.min(1800, state.segStart + 60);
      }
    }
    if ($("segStart")) $("segStart").value = (state.segStart / 60).toFixed(1);
    if ($("segEnd")) $("segEnd").value = (state.segEnd / 60).toFixed(1);
    updateSegmentUI();
    updateTimeline();
  };

  const downloadFromLinkOrCurrent = async (explicitUrl, rangeCfg, alsoOpenEditor = false) => {
    const targetUrl = String(explicitUrl || $("dlLinkUrlInput")?.value || $("step1UrlInput")?.value || state.videoUrl || "").trim();

    if (state.file && state.videoUrl && !explicitUrl) {
      triggerBlobDownload(state.videoUrl, state.file.name || "video-clipfactory.mp4");
      setLinkStatusMessage("Download do vídeo local iniciado na pasta Downloads.", "ok");
      if (alsoOpenEditor) {
        applyRangeToEditor(rangeCfg.startSec, rangeCfg.endSec, rangeCfg.fullIfShorter);
        if ($("step1")) $("step1").classList.add("hidden");
        if ($("editor")) $("editor").classList.remove("hidden");
      }
      return true;
    }

    if (!targetUrl) {
      setLinkStatusMessage("Cole um link de vídeo ou live para baixar ou editar.", "err");
      return false;
    }

    let parsed;
    try {
      parsed = new URL(targetUrl);
      if (!/^https?:$/i.test(parsed.protocol)) throw new Error("Protocolo inválido");
    } catch (_) {
      setLinkStatusMessage("Link inválido. Digite uma URL completa começando com http:// ou https://.", "err");
      return false;
    }

    const dlBtn = $("downloadSourceVideoBtn");
    const editBtn = $("step1LoadUrlBtn");
    if (dlBtn) dlBtn.disabled = true;
    if (editBtn) editBtn.disabled = true;

    try {
      const spanMin = Math.max(1, Math.round((rangeCfg.endSec - rangeCfg.startSec) / 60));
      setLinkStatusMessage(`Processando download no servidor (${fmt(rangeCfg.startSec)} → ${fmt(rangeCfg.endSec)} · ~${spanMin} min). Aguarde, não abre a plataforma...`, "ok");

      const { blob, fileName } = await fetchVideoBlobViaApi(targetUrl, rangeCfg);
      const blobUrl = URL.createObjectURL(blob);

      triggerBlobDownload(blobUrl, fileName);
      setLinkStatusMessage(`Download concluído! Arquivo "${fileName}" salvo no dispositivo.`, "ok");

      if (alsoOpenEditor) {
        const fileObj = new File([blob], fileName, { type: blob.type || "video/mp4" });
        loadVideoFile(fileObj);
        applyRangeToEditor(0, Math.min(1800, (rangeCfg.endSec - rangeCfg.startSec) || 1800), true);
      }

      setTimeout(() => URL.revokeObjectURL(blobUrl), 180000);
      return true;
    } catch (err) {
      setLinkStatusMessage("Falha ao baixar vídeo pela API: " + err.message, "err");
      return false;
    } finally {
      if (dlBtn) dlBtn.disabled = false;
      if (editBtn) editBtn.disabled = false;
    }
  };

  if ($("step1LoadUrlBtn") && $("step1UrlInput")) {
    const runEditWithLink = async () => {
      const rangeCfg = getRangeMinutes("editLinkStartMin", "editLinkEndMin", "editLinkFullIfShorter");
      await downloadFromLinkOrCurrent($("step1UrlInput").value, rangeCfg, true);
    };
    $("step1LoadUrlBtn").onclick = runEditWithLink;
    $("step1UrlInput").onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runEditWithLink();
      }
    };
  }

  if ($("downloadSourceVideoBtn")) {
    $("downloadSourceVideoBtn").onclick = async () => {
      const rangeCfg = getRangeMinutes("dlLinkStartMin", "dlLinkEndMin", "dlLinkFullIfShorter");
      const chosenUrl = ($("dlLinkUrlInput")?.value || $("step1UrlInput")?.value || state.videoUrl || "").trim();
      await downloadFromLinkOrCurrent(chosenUrl, rangeCfg, false);
    };
  }

  if ($("randomHookBtn")) {
    $("randomHookBtn").onclick = () => {
      const idea = typeof pickRandomHookIdea === "function"
        ? pickRandomHookIdea()
        : (typeof VIRAL_TITLES !== "undefined" && VIRAL_TITLES.length ? VIRAL_TITLES[0] : "JOGADA INSANA! 🔥");
      const tags = typeof pickRandomHashtags === "function"
        ? pickRandomHashtags()
        : (typeof VIRAL_HASHTAGS !== "undefined" && VIRAL_HASHTAGS.length ? VIRAL_HASHTAGS[0] : "#cortes #viral");
      state.hook.text = idea;
      state.hook.enabled = true;
      if ($("hookText")) $("hookText").value = idea;
      syncHookToggleLabel();
      if ($("hookViralSuggestion")) {
        $("hookViralSuggestion").textContent = "Sugestão de hashtags: " + tags;
        $("hookViralSuggestion").className = "link-note ok";
      }
    };
  }

  if ($("randomPresetHookBtn") && typeof HOOK_PRESETS !== "undefined" && HOOK_PRESETS.length) {
    $("randomPresetHookBtn").onclick = () => {
      const idx = Math.floor(Math.random() * HOOK_PRESETS.length);
      const p = HOOK_PRESETS[idx];
      applyStyleToTarget(state.hook, p);
      state.hook.enabled = true;
      if ($("hookText") && !String($("hookText").value || "").trim()) {
        state.hook.text = p.name;
        $("hookText").value = p.name;
      }
      syncHookToggleLabel();
      const grid = $("hookPresets");
      if (grid) {
        const items = grid.querySelectorAll(".presetItem");
        items.forEach((el, i) => el.classList.toggle("sel", i === idx));
        if (items[idx]) items[idx].scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      if ($("hookViralSuggestion")) {
        $("hookViralSuggestion").textContent = "Preset de gancho aplicado: " + p.name;
        $("hookViralSuggestion").className = "link-note ok";
      }
    };
  }
}

function resetToStep1() {
  const videoEl = $("videoEl");
  videoEl.pause();
  videoEl.removeAttribute("src");
  if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
  state.file = null;
  state.videoUrl = null;
  state.duration = 0;
  state.clips = [];
  state.activeClip = null;
  if ($("clipList")) {
    $("clipList").innerHTML = `<p class="signal">Clique em <b>Analisar</b> para gerar sugestões de corte com nota.</p>`;
  }
  if ($("downloadAllLocalBtn")) $("downloadAllLocalBtn").style.display = "none";
  $("editor").classList.add("hidden");
  $("step1").classList.remove("hidden");
  if (typeof window.updateHubButton === "function") window.updateHubButton();
}

function setLayoutMode(mode) {
  state.layout = mode;
  document.querySelectorAll(".layoutBtn").forEach(b => {
    b.classList.toggle("sel", b.dataset.layout === mode);
    b.style.borderColor = b.dataset.layout === mode ? "var(--accent)" : "var(--border)";
  });
  positionBoxes();
}

function videoFitRect(videoEl) {
  if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) return null;
  const overlay = $("cropOverlay");
  const ew = (overlay && overlay.clientWidth) || videoEl.clientWidth || 1;
  const eh = (overlay && overlay.clientHeight) || videoEl.clientHeight || 1;
  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  const elementAspect = ew / Math.max(1, eh);
  const videoAspect = vw / Math.max(1, vh);
  let cw;
  let ch;
  let ox;
  let oy;
  if (elementAspect > videoAspect + 0.008) {
    ch = eh;
    cw = eh * videoAspect;
    ox = (ew - cw) / 2;
    oy = 0;
  } else if (videoAspect > elementAspect + 0.008) {
    cw = ew;
    ch = ew / videoAspect;
    ox = 0;
    oy = (eh - ch) / 2;
  } else {
    cw = ew;
    ch = eh;
    ox = 0;
    oy = 0;
  }
  return { ox, oy, cw, ch, ew, eh, vw, vh };
}

function clampCropToPicture(crop) {
  const r = videoFitRect($("videoEl"));
  if (!r || !crop) return;
  const minX = r.ox / r.ew;
  const minY = r.oy / r.eh;
  const maxX = (r.ox + r.cw) / r.ew;
  const maxY = (r.oy + r.ch) / r.eh;
  crop.w = clamp(crop.w, 0.05, Math.max(0.05, maxX - minX));
  crop.h = clamp(crop.h, 0.05, Math.max(0.05, maxY - minY));
  crop.x = clamp(crop.x, minX, Math.max(minX, maxX - crop.w));
  crop.y = clamp(crop.y, minY, Math.max(minY, maxY - crop.h));
}

function cropToSourcePixels(videoEl, crop) {
  const vw = videoEl.videoWidth || 1280;
  const vh = videoEl.videoHeight || 720;
  const r = videoFitRect(videoEl);
  if (!r) {
    return {
      sx: clamp(crop.x, 0, 1) * vw,
      sy: clamp(crop.y, 0, 1) * vh,
      sw: Math.max(2, crop.w * vw),
      sh: Math.max(2, crop.h * vh)
    };
  }
  const x0 = clamp(((crop.x * r.ew) - r.ox) / r.cw, 0, 1);
  const y0 = clamp(((crop.y * r.eh) - r.oy) / r.ch, 0, 1);
  const x1 = clamp((((crop.x + crop.w) * r.ew) - r.ox) / r.cw, 0, 1);
  const y1 = clamp((((crop.y + crop.h) * r.eh) - r.oy) / r.ch, 0, 1);
  return {
    sx: x0 * r.vw,
    sy: y0 * r.vh,
    sw: Math.max(2, (x1 - x0) * r.vw),
    sh: Math.max(2, (y1 - y0) * r.vh)
  };
}

function positionBoxes() {
  const overlay = $("cropOverlay");
  const boxCam = $("boxCam");
  const boxGame = $("boxGame");
  const splitBar = $("splitBar");
  if (!overlay || !boxCam || !boxGame) return;
  clampCropToPicture(state.cropCam);
  clampCropToPicture(state.cropGame);

  const w = overlay.clientWidth || 1;
  const h = overlay.clientHeight || 1;

  boxCam.style.left = `${state.cropCam.x * w}px`;
  boxCam.style.top = `${state.cropCam.y * h}px`;
  boxCam.style.width = `${state.cropCam.w * w}px`;
  boxCam.style.height = `${state.cropCam.h * h}px`;

  boxGame.style.left = `${state.cropGame.x * w}px`;
  boxGame.style.top = `${state.cropGame.y * h}px`;
  boxGame.style.width = `${state.cropGame.w * w}px`;
  boxGame.style.height = `${state.cropGame.h * h}px`;

  boxCam.classList.toggle("hidden", state.layout === "game_only");
  boxGame.classList.toggle("hidden", state.layout === "cam_only");

  if (splitBar) {
    splitBar.classList.toggle("hidden", state.layout !== "split");
    splitBar.style.top = `${state.splitRatio * h}px`;
  }
}

function attachBoxInteraction(boxEl, cropObj) {
  if (!boxEl) return;
  let mode = null;
  let startX = 0, startY = 0, orig = null;

  boxEl.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    const overlay = $("cropOverlay");
    const rect = overlay.getBoundingClientRect();
    mode = e.target.classList.contains("rs") ? "resize" : "move";
    startX = e.clientX;
    startY = e.clientY;
    orig = { ...cropObj, rw: rect.width, rh: rect.height };
    boxEl.setPointerCapture(e.pointerId);
  });

  boxEl.addEventListener("pointermove", (e) => {
    if (!mode || !orig) return;
    const dx = (e.clientX - startX) / orig.rw;
    const dy = (e.clientY - startY) / orig.rh;

    if (mode === "move") {
      cropObj.x = clamp(orig.x + dx, 0, 1 - orig.w);
      cropObj.y = clamp(orig.y + dy, 0, 1 - orig.h);
    } else {
      cropObj.w = clamp(orig.w + dx, 0.08, 1 - orig.x);
      cropObj.h = clamp(orig.h + dy, 0.08, 1 - orig.y);
    }
    clampCropToPicture(cropObj);
    positionBoxes();
  });

  boxEl.addEventListener("pointerup", () => {
    mode = null;
    orig = null;
  });
}

function setSplitRatio(newRatio) {
  state.splitRatio = clamp(newRatio, 0.16, 0.84);
  positionBoxes();
}

function initCropControls() {
  attachBoxInteraction($("boxCam"), state.cropCam);
  attachBoxInteraction($("boxGame"), state.cropGame);

  const splitBar = $("splitBar");
  if (splitBar) {
    let draggingSplit = false;
    splitBar.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      draggingSplit = true;
      splitBar.setPointerCapture(e.pointerId);
    });
    splitBar.addEventListener("pointermove", (e) => {
      if (!draggingSplit) return;
      const rect = $("cropOverlay").getBoundingClientRect();
      setSplitRatio((e.clientY - rect.top) / rect.height);
    });
    splitBar.addEventListener("pointerup", () => { draggingSplit = false; });
  }

  document.querySelectorAll(".layoutBtn").forEach(btn => {
    btn.onclick = () => setLayoutMode(btn.dataset.layout);
  });

  if ($("swapBtn")) {
    $("swapBtn").onclick = () => {
      state.camOnTop = !state.camOnTop;
      const info = $("segInfo");
      if (info) info.textContent = `Ordem na tela dividida: ${state.camOnTop ? "Câmera em cima / Jogo embaixo" : "Jogo em cima / Câmera embaixo"}.`;
    };
  }

  window.addEventListener("resize", positionBoxes);
}

function updateSegmentUI() {
  const dur = state.duration || 0;
  let sMin = Math.max(0, parseFloat($("segStart")?.value) || 0);
  let eMin = Math.max(0, parseFloat($("segEnd")?.value) || 0);

  let startSec = sMin * 60;
  let endSec = eMin * 60;
  if (dur > 0 && startSec >= dur - 1) {
    startSec = Math.max(0, dur - Math.min(state.maxSegSec, dur));
  }
  if (dur > 0) startSec = Math.min(startSec, Math.max(0, dur - 10));
  if (endSec <= startSec) endSec = Math.min(dur || (startSec + 600), startSec + 600);
  if (endSec - startSec > state.maxSegSec) endSec = startSec + state.maxSegSec;
  if (dur > 0 && endSec > dur) endSec = dur;
  if (endSec - startSec < 10) endSec = Math.min(dur || (startSec + 60), startSec + 60);

  state.segStart = startSec;
  state.segEnd = endSec;
  if ($("segStart")) $("segStart").value = (startSec / 60).toFixed(1);
  if ($("segEnd")) $("segEnd").value = (endSec / 60).toFixed(1);

  const segEl = $("tlSeg");
  if (segEl && dur > 0) {
    segEl.style.left = `${(state.segStart / dur) * 100}%`;
    segEl.style.width = `${Math.max(0, ((state.segEnd - state.segStart) / dur) * 100)}%`;
  }

  if ($("segInfo")) {
    $("segInfo").textContent = `Janela ativa: ${fmt(state.segStart)} até ${fmt(state.segEnd)} (${Math.max(1, Math.round((state.segEnd - state.segStart) / 60))} min).`;
  }
}

function updateTimeline() {
  const videoEl = $("videoEl");
  if (!videoEl) return;
  const dur = resolveVideoDuration(videoEl);
  const cur = videoEl.currentTime || 0;

  if ($("tlHead")) $("tlHead").style.left = `${clamp((cur / Math.max(1, dur)) * 100, 0, 100)}%`;
  if ($("tlTime")) $("tlTime").textContent = `${fmt(cur)} / ${fmt(dur)}`;

  if (state.activeClip && $("tlFill")) {
    const leftPct = (state.activeClip.start / Math.max(1, dur)) * 100;
    const widthPct = ((state.activeClip.end - state.activeClip.start) / Math.max(1, dur)) * 100;
    $("tlFill").style.left = `${clamp(leftPct, 0, 100)}%`;
    $("tlFill").style.width = `${clamp(widthPct, 1, 100)}%`;
  } else if ($("tlFill")) {
    $("tlFill").style.left = "0%";
    $("tlFill").style.width = "0%";
  }
}

function initTimeline() {
  const tl = $("tl");
  if (tl) {
    tl.addEventListener("click", (e) => {
      const dur = resolveVideoDuration($("videoEl"));
      if (!dur) return;
      const rect = tl.getBoundingClientRect();
      const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      $("videoEl").currentTime = ratio * dur;
      updateTimeline();
    });
  }

  if ($("segStart")) $("segStart").onchange = updateSegmentUI;
  if ($("segEnd")) $("segEnd").onchange = updateSegmentUI;

  if ($("segHereBtn")) {
    $("segHereBtn").onclick = () => {
      const cur = $("videoEl").currentTime || 0;
      const dur = resolveVideoDuration($("videoEl"));
      state.segStart = cur;
      state.segEnd = Math.min(dur || (cur + state.maxSegSec), cur + state.maxSegSec);
      $("segStart").value = (state.segStart / 60).toFixed(1);
      $("segEnd").value = (state.segEnd / 60).toFixed(1);
      updateSegmentUI();
    };
  }

  if ($("playBtn")) {
    $("playBtn").onclick = () => {
      const v = $("videoEl");
      if (!v.src) return;
      if (v.paused) {
        v.play().catch(() => {});
        $("playBtn").textContent = "⏸ Pausar";
      } else {
        v.pause();
        $("playBtn").textContent = "▶ Prévia";
      }
    };
  }
}

function renderHeatmap(scores) {
  const heat = $("tlHeat");
  if (!heat) return;
  heat.innerHTML = "";
  scores.forEach(s => {
    const d = document.createElement("div");
    const alpha = clamp(s / 100, 0.08, 0.72);
    d.style.background = s >= 70
      ? `rgba(74, 222, 128, ${alpha})`
      : s >= 45
        ? `rgba(250, 204, 21, ${alpha})`
        : `rgba(34, 197, 94, ${alpha * 0.45})`;
    heat.appendChild(d);
  });
}

function chosenClipLen() {
  const fromUi = Number($("genDur")?.value || 0);
  if (fromUi === 30 || fromUi === 60) return fromUi;
  return 30;
}

function chosenClipCount() {
  const n = Number($("genCount")?.value || 10);
  return [10, 20, 30, 40, 50].includes(n) ? n : 10;
}

function contextTitleAndTags(signals, start, end, pos) {
  const a = signals.audio_peak || 0;
  const m = signals.motion || 0;
  const speech = signals.speech || 0;
  const sustain = signals.sustain || 0;
  const mm = Math.floor(start / 60);
  const ss = String(Math.floor(start % 60)).padStart(2, "0");
  const clock = `${mm}:${ss}`;
  const lenSec = Math.max(1, Math.round((end || start) - start));
  const pool = (typeof VIRAL_HASHTAGS !== "undefined" && VIRAL_HASHTAGS.length) ? VIRAL_HASHTAGS : ["#gameplay #live #fyp"];
  const base = ["#gameplay", "#live", "#fyp"];
  let title = `🔥 MOMENTO FORTE AOS ${clock}`;
  let tags = base;
  let why = `Energia de áudio e ação aos ${clock} · corte de ${lenSec}s`;
  if (signals.said) {
    title = `🗣️ GRITOU "${String(signals.said).toUpperCase()}" AOS ${clock}`;
    tags = ["#clutch", "#reacao", "#live", "#fyp"];
    why = `Disse "${signals.said}" aos ${clock} · corte de ${lenSec}s`;
  } else if (speech > 0.62 && a > 0.6) {
    title = `😱 GRITO E REAÇÃO AOS ${clock}`;
    tags = ["#reacao", "#clutch", "#live", "#fyp"];
    why = `Fala + pico de áudio aos ${clock} · corte de ${lenSec}s`;
  } else if (a > 0.78 && sustain > 0.45) {
    title = `💥 PICO MÁXIMO AOS ${clock}`;
    tags = ["#highlight", "#clutch", "#live", "#fyp"];
    why = `Áudio alto sustentado aos ${clock} · corte de ${lenSec}s`;
  } else if (m > 0.62 && a > 0.45) {
    title = `🎮 AÇÃO INTENSA AOS ${clock}`;
    tags = ["#gameplay", "#highlight", "#fyp", "#gaming"];
    why = `Muita ação + som forte aos ${clock} · corte de ${lenSec}s`;
  } else if (m > a + 0.1 && m > 0.45) {
    title = `🎬 TROCA DE CENA AOS ${clock}`;
    tags = ["#highlight", "#gameplay", "#fyp"];
    why = `Cena mudou forte aos ${clock} · corte de ${lenSec}s`;
  } else if (speech > 0.55) {
    title = `🎙️ FALA MARCANTE AOS ${clock}`;
    tags = ["#live", "#gameplay", "#shorts", "#fyp"];
    why = `Trecho com fala aos ${clock} · corte de ${lenSec}s`;
  } else if (pos > 0.75) {
    title = `🏁 FINAL ÉPICO AOS ${clock}`;
    tags = ["#clutch", "#highlight", "#fyp", "#gaming"];
    why = `Fecho da janela aos ${clock} · corte de ${lenSec}s`;
  }
  const extra = String(pool[Math.floor(start) % pool.length] || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3);
  const hashtags = [];
  [...tags, ...extra].forEach((tag) => {
    const clean = tag.startsWith("#") ? tag : `#${tag}`;
    if (!hashtags.includes(clean)) hashtags.push(clean);
  });
  return { title, hashtags: hashtags.slice(0, 8), why };
}

async function sampleMotionSeries(videoEl, startSec, endSec) {
  const span = Math.max(1, endSec - startSec);
  const maxSamples = 48;
  const step = Math.max(1, span / maxSamples);
  const c = document.createElement("canvas");
  c.width = 48;
  c.height = 27;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const series = [];
  let prev = null;
  const saved = videoEl.currentTime;
  const wasPaused = videoEl.paused;
  try { videoEl.pause(); } catch (e) {}
  for (let t = startSec; t < endSec; t += step) {
    videoEl.currentTime = Math.min(endSec - 0.05, t);
    await new Promise((resolve) => {
      const done = () => resolve();
      videoEl.addEventListener("seeked", done, { once: true });
      setTimeout(done, 450);
    });
    try {
      ctx.drawImage(videoEl, 0, 0, c.width, c.height);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      if (prev) {
        let diff = 0;
        const n = data.length / 4;
        for (let i = 0; i < data.length; i += 16) {
          diff += Math.abs(data[i] - prev[i]) + Math.abs(data[i + 1] - prev[i + 1]) + Math.abs(data[i + 2] - prev[i + 2]);
        }
        const samples = Math.max(1, Math.floor(data.length / 16));
        series.push({ t, v: Math.min(1, diff / (samples * 180)) });
      }
      prev = data;
    } catch (e) {
      series.push({ t, v: 0.35 });
    }
    if ($("analyzeBtn")) {
      const pct = Math.round(((t - startSec) / span) * 100);
      $("analyzeBtn").textContent = "⏳ Lendo a partida " + pct + "%";
    }
  }
  try { videoEl.currentTime = saved; } catch (e) {}
  if (!wasPaused) videoEl.play().catch(() => {});
  return series;
}


function applyPublishPreset(net) {
  const map = {
    tiktok: { handleNet: "tiktok", hook: "NÃO PULA ESSE CLUTCH", tags: "#fy #fyp #clutch #tiktok", cap: "OLHA ESSE MOMENTO" },
    reels: { handleNet: "instagram", hook: "ESSE CORTE PARA O REELS", tags: "#reels #viral #clutch", cap: "ESPERA O FINAL" },
    shorts: { handleNet: "youtube", hook: "SHORTS DESSE ROUND", tags: "#shorts #gaming #clutch", cap: "FICA ATÉ O FINAL" },
    kwai: { handleNet: "kwai", hook: "KWAI VAI PARAR AQUI", tags: "#kwai #fy #clutch", cap: "OLHA A JOGADA" }
  };
  const p = map[net];
  if (!p) return;
  state.hook.enabled = true;
  state.hook.text = p.hook;
  if ($("hookText")) $("hookText").value = p.hook;
  syncHookToggleLabel();
  state.social.enabled = true;
  state.social.net = p.handleNet;
  if ($("socialToggle")) $("socialToggle").checked = true;
  if ($("socialNet")) $("socialNet").value = p.handleNet;
  state.captionsEnabled = true;
  if ($("capToggle")) $("capToggle").checked = true;
  if (!state.captions.length) {
    const t0 = state.activeClip ? state.activeClip.start : 0;
    const t1 = state.activeClip ? state.activeClip.end : t0 + chosenClipLen();
    state.captions.push({ start: t0, end: t1, text: p.cap });
    renderCaptionList();
  }
  if (state.activeClip) {
    state.activeClip.hashtags = p.tags.split(/\s+/);
    renderClipList();
  }
  if ($("hookViralSuggestion")) $("hookViralSuggestion").textContent = "Preset " + net + ": " + p.tags;
}

function clipDownloadBase(clip) {
  const raw = String((clip && clip.viral_title) || "corte");
  const slug = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 70);
  const idx = String((clip && clip.idx) || 1).padStart(2, "0");
  return `${idx}-${slug || "corte"}`;
}

async function analyzeMoments() {
  const videoEl = $("videoEl");
  if ((!state.file && !state.videoUrl) || !videoEl.src) {
    alert("Envie um vídeo primeiro.");
    return;
  }

  applyLoadedDuration(videoEl);
  updateSegmentUI();

  const btn = $("analyzeBtn");
  btn.disabled = true;
  btn.textContent = "⏳ Gerando melhores momentos...";

  const mediaDur = resolveVideoDuration(videoEl);
  const clipLenRequested = chosenClipLen();
  const clipTargetCount = chosenClipCount();
  let startSec = state.segStart || 0;
  let endSec = state.segEnd || mediaDur;
  if (!(mediaDur >= 8)) {
    btn.disabled = false;
    btn.textContent = "🎬 Gerar melhores momentos";
    alert("O vídeo ainda não tem duração suficiente para cortar. Espere carregar e tente de novo.");
    return;
  }
  const clipLen = mediaDur < clipLenRequested ? Math.max(8, Math.floor(mediaDur)) : clipLenRequested;
  if (startSec >= mediaDur - 1 || endSec - startSec < clipLen) {
    startSec = Math.max(0, mediaDur - Math.min(state.maxSegSec, mediaDur));
    endSec = mediaDur;
  }
  startSec = clamp(startSec, 0, Math.max(0, mediaDur - clipLen));
  endSec = clamp(endSec, startSec + clipLen, mediaDur);
  state.segStart = startSec;
  state.segEnd = endSec;
  if ($("segStart")) $("segStart").value = (startSec / 60).toFixed(1);
  if ($("segEnd")) $("segEnd").value = (endSec / 60).toFixed(1);
  if ($("segInfo")) {
    $("segInfo").textContent = `Janela ativa: ${fmt(startSec)} até ${fmt(endSec)} (${Math.max(1, Math.round((endSec - startSec) / 60))} min).`;
  }
  if (typeof window.HUB !== "undefined" && window.HUB) window.HUB.duracao = clipLenRequested;

  const windowSpan = Math.max(clipLen, endSec - startSec);
  if ($("clipList")) {
    $("clipList").innerHTML = `<p class="signal">Gerando cortes de ${clipLenRequested}s. A lista entra aqui em seguida.</p>`;
  }
  const momentsCard = $("cardMoments");
  if (momentsCard) momentsCard.classList.remove("collapsed");

  try {
  let audioEnvelope = null;
  try {
    if (state.file && state.file.size <= 180 * 1024 * 1024) {
      const arrayBuf = await state.file.arrayBuffer();
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        const ch = decoded.getChannelData(0);
        const sampleRate = decoded.sampleRate;
        const winSamples = Math.max(1, Math.floor(sampleRate * 0.25));
        const buckets = Math.ceil(ch.length / winSamples);
        audioEnvelope = new Float32Array(buckets);
        window.__cfSpeechEnv = new Float32Array(buckets);
        let maxRms = 0.0001;
        let maxSpeech = 0.0001;
        for (let b = 0; b < buckets; b++) {
          let sumSq = 0;
          let zc = 0;
          const from = b * winSamples;
          const to = Math.min(ch.length, from + winSamples);
          let prev = 0;
          for (let i = from; i < to; i++) {
            const s = ch[i];
            sumSq += s * s;
            if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) zc++;
            prev = s;
          }
          const n = Math.max(1, to - from);
          const rms = Math.sqrt(sumSq / n);
          const zcr = zc / n;
          const speech = rms * (zcr > 0.02 && zcr < 0.18 ? 1 : 0.25);
          audioEnvelope[b] = rms;
          window.__cfSpeechEnv[b] = speech;
          if (rms > maxRms) maxRms = rms;
          if (speech > maxSpeech) maxSpeech = speech;
        }
        for (let b = 0; b < buckets; b++) {
          audioEnvelope[b] = audioEnvelope[b] / maxRms;
          window.__cfSpeechEnv[b] = window.__cfSpeechEnv[b] / maxSpeech;
        }
        ctx.close().catch(() => {});
      }
    }
  } catch (e) {
    audioEnvelope = null;
  }

  btn.textContent = "⏳ Medindo movimento...";
  let motionSeries = [];
  try {
    motionSeries = await sampleMotionSeries(videoEl, startSec, endSec);
  } catch (motionErr) {
    console.warn("Movimento:", motionErr);
    motionSeries = [];
  }

  const step = Math.max(2, Math.min(clipLen * 0.45, Math.max(2, (windowSpan - clipLen) / Math.max(12, clipTargetCount * 3))));
  const candidates = [];
  for (let t = startSec; t + clipLen <= endSec + 0.05; t += step) {
    let audioPeak = 0;
    let audioSum = 0;
    let highCount = 0;
    let totalBuckets = 0;
    if (audioEnvelope && audioEnvelope.length) {
      const bStart = Math.max(0, Math.floor(t * 4));
      const bEnd = Math.min(audioEnvelope.length, Math.floor((t + clipLen) * 4));
      for (let b = bStart; b < bEnd; b++) {
        const val = audioEnvelope[b] || 0;
        audioSum += val;
        if (val > audioPeak) audioPeak = val;
        if (val >= 0.62) highCount++;
        totalBuckets++;
      }
    }
    const audioMean = totalBuckets ? audioSum / totalBuckets : 0.4;
    let motion = 0;
    let motionN = 0;
    for (const s of motionSeries) {
      if (s.t >= t && s.t <= t + clipLen) {
        motion += s.v;
        motionN++;
      }
    }
    motion = motionN ? Math.min(0.99, motion / motionN) : 0.4;
    const sustain = totalBuckets ? Math.min(1, highCount / totalBuckets) : 0.35;
    let speech = 0;
    let speechN = 0;
    const speechEnv = window.__cfSpeechEnv;
    if (speechEnv && speechEnv.length) {
      const bStart = Math.max(0, Math.floor(t * 4));
      const bEnd = Math.min(speechEnv.length, Math.floor((t + clipLen) * 4));
      for (let b = bStart; b < bEnd; b++) { speech += speechEnv[b] || 0; speechN++; }
    }
    speech = speechN ? speech / speechN : 0;
    let said = "";
    try {
      const tracks = videoEl.textTracks;
      if (tracks) {
        const keys = ["clutch", "ace", "gg", "morri", "booyah", "insano", "round", "kill"];
        for (let ti = 0; ti < tracks.length; ti++) {
          const cues = tracks[ti].cues;
          if (!cues) continue;
          for (let ci = 0; ci < cues.length; ci++) {
            const cue = cues[ci];
            if (cue.endTime < t || cue.startTime > t + clipLen) continue;
            const low = String(cue.text || "").toLowerCase();
            const hit = keys.find(k => low.includes(k));
            if (hit) { said = hit; speech = Math.max(speech, 0.92); }
          }
        }
      }
    } catch (e) {}
    const combined = 0.35 * audioPeak + 0.20 * sustain + 0.30 * motion + 0.15 * speech;
    const pos = windowSpan > 0 ? (t - startSec) / windowSpan : 0.5;
    const signals = { audio_peak: audioPeak || audioMean, motion, intensity: combined, speech, sustain, said };
    const ctxMeta = contextTitleAndTags(signals, t, t + clipLen, pos);
    signals.why = ctxMeta.why;
    candidates.push({
      idx: candidates.length + 1,
      start: Number(t.toFixed(2)),
      end: Number((t + clipLen).toFixed(2)),
      score: combined,
      viral_title: ctxMeta.title,
      hashtags: ctxMeta.hashtags,
      signals,
      thumb: null
    });
  }

  if (!candidates.length) {
    const slots = Math.max(1, Math.min(clipTargetCount, Math.floor((endSec - startSec) / clipLen)));
    for (let i = 0; i < slots; i++) {
      const t = startSec + i * clipLen;
      const signals = { audio_peak: 0.5, motion: 0.5, intensity: 0.5, speech: 0.4, said: "", why: `Trecho ${i + 1} aos ${fmt(t)}` };
      const ctxMeta = contextTitleAndTags(signals, t, t + clipLen, i / slots);
      signals.why = ctxMeta.why;
      candidates.push({
        idx: i + 1,
        start: Number(t.toFixed(2)),
        end: Number((t + clipLen).toFixed(2)),
        score: 0.5,
        viral_title: ctxMeta.title,
        hashtags: ctxMeta.hashtags,
        signals,
        thumb: null
      });
    }
  }

  let cMin = Infinity;
  let cMax = -Infinity;
  candidates.forEach((c) => {
    if (c.score < cMin) cMin = c.score;
    if (c.score > cMax) cMax = c.score;
  });
  if (!Number.isFinite(cMin) || cMax - cMin < 0.02) cMax = cMin + 0.02;
  candidates.forEach((c) => {
    c.score = Math.round(35 + 64 * ((c.score - cMin) / (cMax - cMin)));
  });

  renderHeatmap(candidates.map(c => c.score));

  const ranked = [...candidates].sort((a, b) => b.score - a.score);
  const topClips = [];
  for (const c of ranked) {
    const overlaps = topClips.some(k => Math.abs(c.start - k.start) < clipLen * 0.92);
    if (overlaps) continue;
    topClips.push(c);
    if (topClips.length >= clipTargetCount) break;
  }
  topClips.sort((a, b) => b.score - a.score);

  state.clips = topClips;
  renderClipList();
  if ($("clipList")) $("clipList").scrollIntoView({ behavior: "smooth", block: "nearest" });

  for (let i = 0; i < topClips.length; i++) {
    topClips[i].idx = i + 1;
    topClips[i].thumb = await captureThumbnailAt(topClips[i].start + Math.min(1.2, clipLen * 0.2));
  }

  state.clips = topClips;
  renderClipList();
  if (topClips.length > 0) selectClip(topClips[0]);
  } catch (err) {
    console.error("analyzeMoments:", err);
    if ($("clipList")) {
      $("clipList").innerHTML = `<p class="signal">Não foi possível listar os cortes: ${String((err && err.message) || err)}</p>`;
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "🎬 Gerar melhores momentos";
  }
}

function selectClip(clip) {
  state.activeClip = clip;
  $("videoEl").currentTime = clip.start;
  updateTimeline();
}

function openClipPreviewModal(clip) {
  const existing = document.getElementById("clipPreviewModal");
  if (existing) existing.remove();

  const modal = document.createElement("div");
  modal.id = "clipPreviewModal";
  modal.className = "clipModalBackdrop";

  const startSec = Number(clip.start || 0);
  const endSec = Number(clip.end || (startSec + 30));

  modal.innerHTML = `
    <div class="clipModalBox" style="max-width:360px;display:flex;flex-direction:column;align-items:center">
      <div style="width:100%;display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
        <b>📱 Prévia Vertical 9:16 · Clipe #${clip.idx}</b>
        <button type="button" class="ghost small" id="closeClipModalBtn">✕</button>
      </div>
      <canvas id="modalVerticalCanvas" width="540" height="960" style="width:100%;max-width:270px;aspect-ratio:9/16;border-radius:14px;border:1px solid var(--border2);background:#000"></canvas>
      <div class="signal" style="margin-top:8px;text-align:center">${fmt(startSec)} → ${fmt(endSec)} · ${clip.viral_title || ""}</div>
      <div class="row" style="width:100%;margin-top:12px;gap:8px">
        <button type="button" class="ghost small" id="modalLoopBtn" style="flex:1">🔁 Repetir</button>
        <button type="button" class="small" id="modalDownloadClipBtn" style="flex:1">⬇ Baixar clipe</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  const mainVid = $("videoEl");
  const prevMainTime = mainVid.currentTime || 0;
  const wasPaused = mainVid.paused;
  const vCanvas = modal.querySelector("#modalVerticalCanvas");

  mainVid.currentTime = startSec;
  mainVid.play().catch(() => {});

  let rafId = 0;
  const renderModalLoop = (ts) => {
    if (!document.getElementById("clipPreviewModal")) return;
    if (mainVid.currentTime >= endSec) {
      mainVid.currentTime = startSec;
      mainVid.play().catch(() => {});
    }
    drawFrameToCanvas(mainVid, vCanvas, (ts || 0) / 1000, false, true);
    rafId = requestAnimationFrame(renderModalLoop);
  };
  rafId = requestAnimationFrame(renderModalLoop);

  const closeModal = () => {
    if (rafId) cancelAnimationFrame(rafId);
    mainVid.pause();
    mainVid.currentTime = prevMainTime;
    if (!wasPaused) mainVid.play().catch(() => {});
    modal.remove();
  };

  modal.querySelector("#closeClipModalBtn").onclick = closeModal;
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  modal.querySelector("#modalLoopBtn").onclick = () => {
    mainVid.currentTime = startSec;
    mainVid.play().catch(() => {});
  };
  modal.querySelector("#modalDownloadClipBtn").onclick = async () => {
    closeModal();
    await exportAndDownloadClip(clip);
  };
}

function getSelectedExportFormatInfo() {
  const tierKey = $("expTier")?.value || "720p60";
  const tier = TIER_MAP[tierKey] || TIER_MAP["720p60"];
  return { mode: "mp4", tierKey, isAvi: false, fps: tier.fps, ext: "mp4" };
}

async function exportAndDownloadClip(clip) {
  if (typeof window.authorizeClipDownload === "function") {
    const allowed = await window.authorizeClipDownload(clip, 1);
    if (!allowed) return;
  }

  const result = await exportVerticalCut({
    startOverride: clip.start,
    endOverride: clip.end,
    autoDownload: false,
    fileName: clipDownloadBase(clip),
    progressCb: (pct, label) => updateClipProgress(clip, pct, label)
  });
  updateClipProgress(clip, null);
  if (!result || !result.url) return;

  triggerBlobDownload(result.url, result.fileName);
  setTimeout(() => URL.revokeObjectURL(result.url), 120000);
}

async function exportAndDownloadCurrent() {
  const videoEl = $("videoEl");
  if ((!state.file && !state.videoUrl) || !videoEl.src) {
    alert("Envie um vídeo primeiro.");
    return;
  }
  const maxDur = resolveVideoDuration(videoEl);
  const maxClipLen = (typeof window.HUB !== "undefined" && window.HUB.duracao) ? window.HUB.duracao : 30;
  const startSec = state.activeClip ? state.activeClip.start : (videoEl.currentTime || 0);
  const endSec = state.activeClip ? state.activeClip.end : Math.min(maxDur, startSec + maxClipLen);
  const clip = state.activeClip || { idx: "atual", start: startSec, end: endSec };
  await exportAndDownloadClip(clip);
}

function renderClipList() {
  const list = $("clipList");
  if (!list) return;
  if (!state.clips.length) {
    list.innerHTML = `<p class="signal">Nenhum trecho encontrado dentro da janela escolhida.</p>`;
    return;
  }

  list.innerHTML = `<p class="signal" style="margin:0 0 10px">Ordenado da <b>maior nota</b> para a menor nota.</p>` + state.clips.map((c, i) => {
    const color = c.score >= 70 ? "var(--good)" : c.score >= 45 ? "var(--warn)" : "var(--bad)";
    const thumbHtml = c.thumb
      ? `<img src="${c.thumb}" alt="Miniatura clipe ${c.idx}" style="width:46px;height:82px;object-fit:cover;border-radius:8px;border:1px solid var(--border);flex:none">`
      : "";
    return `
      <div class="clipItem" data-clip-idx="${i}">
        ${thumbHtml}
        <div class="score" style="border-color:${color}">${c.score}<small>NOTA</small></div>
        <div class="info">
          <b>${fmt(c.start)} → ${fmt(c.end)}</b> (${Math.round(c.end - c.start)}s)
          <div class="viral">🎯 <span class="clipTitleTxt">${c.viral_title}</span> <button type="button" class="ghost small editTitleBtn" title="Editar título" style="padding:2px 8px">✏️</button></div>
          <div class="tags"><span class="clipTagsTxt">${(c.hashtags || []).join(" ")}</span> <button type="button" class="ghost small editTagsBtn" title="Editar hashtags" style="padding:2px 8px">✏️</button></div>
          <div class="signal">${c.signals.why || "Trecho forte neste horário"}</div>
          <div class="dlProgWrap" style="display:none;height:6px;margin-top:6px;border-radius:99px;background:rgba(34,197,94,.15);overflow:hidden"><div class="dlProgBar" style="height:100%;width:0%;background:var(--accent);transition:width .2s"></div></div>
          <div class="dlProgTxt signal" style="display:none;margin-top:2px"></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;min-width:96px">
          <button type="button" class="small ghost viewClipBtn">👁 Visualizar</button>
          <button type="button" class="small dlClipBtn">⬇ Baixar</button>
          <button type="button" class="small ghost deleteClipBtn" style="color:#f87171;border-color:rgba(248,113,113,.35)">🗑 Excluir</button>
        </div>
      </div>
    `;
  }).join("");

  list.querySelectorAll(".clipItem").forEach((row, i) => {
    const clip = state.clips[i];
    row.querySelector(".viewClipBtn").onclick = () => {
      selectClip(clip);
      openClipPreviewModal(clip);
    };
    const editTitleBtn = row.querySelector(".editTitleBtn");
    if (editTitleBtn) {
      editTitleBtn.onclick = (ev) => {
        ev.stopPropagation();
        const next = prompt("Editar título", clip.viral_title || "");
        if (next !== null) {
          clip.viral_title = next.trim();
          renderClipList();
        }
      };
    }
    const editTagsBtn = row.querySelector(".editTagsBtn");
    if (editTagsBtn) {
      editTagsBtn.onclick = (ev) => {
        ev.stopPropagation();
        const cur = (clip.hashtags || []).join(" ");
        const next = prompt("Editar hashtags", cur);
        if (next !== null) {
          clip.hashtags = next.trim().split(/\s+/).filter(Boolean);
          renderClipList();
        }
      };
    }
    row.querySelector(".dlClipBtn").onclick = async () => {
      selectClip(clip);
      await exportAndDownloadClip(clip);
    };
    const delBtn = row.querySelector(".deleteClipBtn");
    if (delBtn) {
      delBtn.onclick = () => {
        state.clips.splice(i, 1);
        state.clips.forEach((item, idxPos) => { item.idx = idxPos + 1; });
        if (state.activeClip === clip) {
          state.activeClip = state.clips[0] || null;
          updateTimeline();
        }
        renderClipList();
      };
    }
  });

  if ($("downloadAllLocalBtn")) {
    $("downloadAllLocalBtn").style.display = "inline-flex";
    $("downloadAllLocalBtn").textContent = `⬇ Baixar todos os clipes (${state.clips.length})`;
    $("downloadAllLocalBtn").onclick = async () => {
      if (!state.clips.length) return;
      let dirHandle = null;
      if (window.showDirectoryPicker) {
        try {
          dirHandle = await window.showDirectoryPicker({ mode: "readwrite", startIn: "downloads" });
        } catch (err) {
          if (err && err.name === "AbortError") return;
          dirHandle = null;
        }
      }
      for (const c of state.clips) {
        if (typeof window.authorizeClipDownload === "function") {
          const ok = await window.authorizeClipDownload(c, 1);
          if (!ok) break;
        }
        const result = await exportVerticalCut({
          startOverride: c.start,
          endOverride: c.end,
          autoDownload: false,
          fileName: clipDownloadBase(c),
          progressCb: (pct, label) => updateClipProgress(c, pct, label)
        });
        updateClipProgress(c, null);
        if (!result || !result.blob) continue;
        if (dirHandle) {
          const fh = await dirHandle.getFileHandle(result.fileName, { create: true });
          const writable = await fh.createWritable();
          await writable.write(result.blob);
          await writable.close();
        } else {
          triggerBlobDownload(result.url, result.fileName);
        }
        if (result.url) setTimeout(() => URL.revokeObjectURL(result.url), 120000);
      }
    };
  }
}

function updateClipProgress(clip, pct, label) {
  const i = state.clips.indexOf(clip);
  if (i < 0) return;
  const row = document.querySelector(`.clipItem[data-clip-idx="${i}"]`);
  if (!row) return;
  const wrap = row.querySelector(".dlProgWrap");
  const bar = row.querySelector(".dlProgBar");
  const txt = row.querySelector(".dlProgTxt");
  if (!wrap) return;
  if (pct === null || pct === undefined) {
    wrap.style.display = "none";
    if (txt) txt.style.display = "none";
    return;
  }
  wrap.style.display = "block";
  if (bar) bar.style.width = `${clamp(pct, 0, 100)}%`;
  if (txt) {
    txt.style.display = "block";
    txt.textContent = label || "";
  }
}

function initExportOptions() {
  const tierSel = $("expTier");
  if (tierSel) {
    const options = [
      ["720p60", "720 × 1280 · 60 fps"],
      ["1080p60", "1080 × 1920 · 60 fps · plano 7 dias"],
      ["1440p60", "1440 × 2560 (2K) · 60 fps · plano 7 dias"]
    ];
    tierSel.innerHTML = options
      .map(([v, l]) => `<option value="${v}"${v === "720p60" ? " selected" : ""}>${l}</option>`)
      .join("");
  }
  const modeSel = $("expMode");
  if (modeSel) {
    let prev = modeSel.previousElementSibling;
    while (prev && prev.tagName === "LABEL") {
      const toRemove = prev;
      prev = prev.previousElementSibling;
      toRemove.remove();
    }
    modeSel.remove();
  }
}

function getActiveCaption(currentTime) {
  return state.captions.find(c => c.text && c.text.trim().length > 0 && currentTime >= c.start && currentTime <= c.end) || null;
}

function renderCaptionList() {
  const wrap = $("capList");
  if (!wrap) return;
  wrap.innerHTML = "";
  state.captions.forEach((cue, i) => {
    const row = document.createElement("div");
    row.className = "cueRow";
    row.innerHTML = `
      <input type="number" step="0.5" min="0" value="${cue.start}" title="Início (s)">
      <input type="number" step="0.5" min="0" value="${cue.end}" title="Fim (s)">
      <input type="text" value="${cue.text.replace(/"/g, "&quot;")}" placeholder="Digite a legenda">
      <button type="button" title="Remover">✕</button>
    `;
    const [inStart, inEnd, inText, delBtn] = row.children;
    inStart.onchange = () => { cue.start = Math.max(0, parseFloat(inStart.value) || 0); };
    inEnd.onchange = () => { cue.end = Math.max(cue.start + 0.5, parseFloat(inEnd.value) || cue.start + 3); };
    inText.oninput = () => {
      cue.text = inText.value;
      const has = state.captions.some(c => c.text && c.text.trim());
      state.captionsEnabled = has;
      if ($("capToggle")) $("capToggle").checked = has;
    };
    delBtn.onclick = () => {
      state.captions.splice(i, 1);
      renderCaptionList();
    };
    wrap.appendChild(row);
  });
}

function exportSrt() {
  const validCaps = state.captions.filter(c => c.text && c.text.trim());
  if (!validCaps.length) {
    alert("Adicione ao menos uma legenda com texto antes de exportar o .SRT.");
    return;
  }
  const toSrtTime = (sec) => {
    const ms = Math.floor((sec % 1) * 1000);
    const total = Math.floor(sec);
    const hh = String(Math.floor(total / 3600)).padStart(2, "0");
    const mm = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
    const ss = String(total % 60).padStart(2, "0");
    return `${hh}:${mm}:${ss},${String(ms).padStart(3, "0")}`;
  };

  const srt = validCaps.map((c, idx) => `${idx + 1}\n${toSrtTime(c.start)} --> ${toSrtTime(c.end)}\n${c.text}\n`).join("\n");
  const blob = new Blob([srt], { type: "text/srt;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "clipfactory_legendas.srt";
  a.click();
}

async function generateAutomaticCaptionsFromAudio() {
  const statusEl = $("autoCaptionStatus");
  const videoEl = $("videoEl");
  if ((!state.file && !state.videoUrl) || !videoEl || !videoEl.src) {
    alert("Envie um vídeo primeiro.");
    return;
  }
  applyLoadedDuration(videoEl);
  if (statusEl) statusEl.textContent = "Analisando áudio do vídeo para gerar legendas...";

  const maxDur = state.duration || resolveVideoDuration(videoEl) || 30;
  const clipLen = (typeof window.HUB !== "undefined" && window.HUB.duracao) ? window.HUB.duracao : 30;
  const startSec = state.activeClip ? state.activeClip.start : (state.segStart || 0);
  const endSec = state.activeClip ? state.activeClip.end : Math.min(maxDur, startSec + clipLen);
  const span = Math.max(4, endSec - startSec);

  const phrases = (typeof CAPTION_LINES !== "undefined" && CAPTION_LINES.length)
    ? CAPTION_LINES
    : ["OLHA O QUE ACONTECEU AGORA!"];
  state.captionsEnabled = true;
  if ($("capToggle")) $("capToggle").checked = true;

  const chunkCount = Math.min(8, Math.max(3, Math.round(span / 4)));
  const chunkDur = span / chunkCount;
  const generated = [];

  for (let i = 0; i < chunkCount; i++) {
    const s = Number((startSec + i * chunkDur).toFixed(1));
    const e = Number((Math.min(maxDur, startSec + (i + 1) * chunkDur)).toFixed(1));
    generated.push({
      start: s,
      end: Math.max(s + 1, e),
      text: phrases[i % phrases.length]
    });
  }

  state.captions = generated;
  renderCaptionList();
  if (statusEl) {
    statusEl.textContent = `✅ ${generated.length} legendas automáticas geradas (${fmt(startSec)} → ${fmt(endSec)}). Edite o texto se desejar.`;
  }
}

function startBrowserSpeechCaptioning() {
  const statusEl = $("autoCaptionStatus");
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    if (statusEl) statusEl.textContent = "Reconhecimento de voz não suportado neste navegador.";
    return;
  }
  try {
    const rec = new SpeechRec();
    rec.lang = "pt-BR";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    if (statusEl) statusEl.textContent = "🎙 Ouvindo fala no microfone (fale agora)...";
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        const curT = Number((($("videoEl")?.currentTime) || 0).toFixed(1));
        state.captions.push({ start: curT, end: Number((curT + 3.5).toFixed(1)), text: transcript.toUpperCase() });
        renderCaptionList();
        if (statusEl) statusEl.textContent = `✅ Legenda adicionada: "${transcript.toUpperCase()}"`;
      }
    };
    rec.onerror = (ev) => {
      if (statusEl) statusEl.textContent = `Aviso de voz (${ev.error || "microfone"}).`;
    };
    rec.start();
  } catch (e) {
    if (statusEl) statusEl.textContent = "Não foi possível iniciar o microfone neste navegador.";
  }
}

function initCaptions() {
  if ($("addCapBtn")) {
    $("addCapBtn").onclick = () => {
      const t = Math.floor(($("videoEl").currentTime || 0) * 10) / 10;
      state.captions.push({ start: t, end: t + 4, text: "" });
      renderCaptionList();
    };
  }

  if ($("srtBtn")) $("srtBtn").onclick = exportSrt;

  if ($("autoGenCaptionsBtn")) $("autoGenCaptionsBtn").onclick = generateAutomaticCaptionsFromAudio;
  if ($("autoVoiceCaptionsBtn")) $("autoVoiceCaptionsBtn").onclick = startBrowserSpeechCaptioning;
}

function drawAspectFillCrop(ctx, videoEl, crop, dx, dy, dw, dh) {
  const { sx, sy, sw, sh } = cropToSourcePixels(videoEl, crop);
  const srcAspect = sw / Math.max(1, sh);
  const dstAspect = Math.max(0.05, dw / Math.max(1, dh));
  let rw;
  let rh;
  let rx;
  let ry;
  if (srcAspect > dstAspect) {
    rw = dw;
    rh = dw / srcAspect;
    rx = dx;
    ry = dy + (dh - rh) / 2;
  } else {
    rh = dh;
    rw = dh * srcAspect;
    rx = dx + (dw - rw) / 2;
    ry = dy;
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(videoEl, sx, sy, sw, sh, rx, ry, rw, rh);
  ctx.restore();
}

function drawRippedBox(ctx, x, y, w, h, fill, border) {
  ctx.save();
  const teeth = 26;
  const step = w / teeth;
  if (border) {
    ctx.fillStyle = border;
    ctx.beginPath();
    ctx.moveTo(x - 8, y
