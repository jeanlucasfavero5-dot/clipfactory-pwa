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
      // injeta o elemento Duration após o TimestampScale (0x2AD7B1) copiando em blocos,
      // sem array gigante byte a byte (que estourava a memória no celular)
      let scaleIdx = -1;
      const scanTo = Math.min(bytes.length, 4096);
      for (let i = 3; i < scanTo; i++) {
        if (bytes[i - 3] === 0x2A && bytes[i - 2] === 0xD7 && bytes[i - 1] === 0xB1) { scaleIdx = i; break; }
      }
      if (scaleIdx >= 0) {
        const szByte = bytes[scaleIdx];
        const len = (szByte >= 0x81 && szByte <= 0x88) ? (szByte & 0x0F) : 0;
        const after = scaleIdx + 1 + len;
        if (after < bytes.length) {
          const durBytes = new Uint8Array(11);
          durBytes[0] = 0x44; durBytes[1] = 0x89; durBytes[2] = 0x88;
          new DataView(durBytes.buffer).setFloat64(3, durationUnits, false);
          return new Blob(
            [bytes.slice(0, after), durBytes, bytes.slice(after)],
            { type: blob.type || "video/webm" }
          );
        }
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
  const idx = String((clip && clip.idx) || 1).padStart(2, "0");
  const score = Math.round((clip && clip.score) || 0);
  return `clip_${idx}_score${score}`;
}
