import express from "express";
import cors from "cors";
import multer from "multer";
import { createClient } from "@supabase/supabase-js";
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 150 * 1024 * 1024 }
});

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase =
  supabaseUrl && supabaseServiceKey
    ? createClient(supabaseUrl, supabaseServiceKey)
    : null;

app.use(
  cors({
    origin: process.env.ALLOWED_ORIGIN || "*",
    methods: ["GET", "POST", "OPTIONS"]
  })
);
app.use(express.json());

function isMp4File(file) {
  if (!file) return false;
  return file.mimetype === "video/mp4" || /\.mp4$/i.test(file.originalname || "");
}

function isTokenExpiredOrExpiring(expiresAt, bufferSec = 120) {
  if (!expiresAt) return false;
  const expMs = new Date(expiresAt).getTime();
  if (!Number.isFinite(expMs)) return false;
  return Date.now() + bufferSec * 1000 >= expMs;
}

async function ensureValidConnection(conn) {
  if (!conn.access_token && conn.provedor !== "kwai") {
    throw new Error(`Token ausente para ${conn.provedor}`);
  }

  if (!isTokenExpiredOrExpiring(conn.expires_at)) {
    return conn;
  }

  if (!conn.refresh_token) {
    if (supabase) {
      await supabase
        .from("conexoes_sociais")
        .update({ status: "expirado", updated_at: new Date().toISOString() })
        .eq("id_jogador", conn.id_jogador)
        .eq("provedor", conn.provedor);
    }
    throw new Error(`Sessão expirada em ${conn.provedor}. Reconecte a conta.`);
  }

  let tokenEndpoint = "";
  let body = null;
  let headers = { "Content-Type": "application/x-www-form-urlencoded" };

  if (conn.provedor === "youtube") {
    tokenEndpoint = "https://oauth2.googleapis.com/token";
    body = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      refresh_token: conn.refresh_token,
      grant_type: "refresh_token"
    });
  } else if (conn.provedor === "tiktok") {
    tokenEndpoint = "https://open.tiktokapis.com/v2/oauth/token/";
    body = new URLSearchParams({
      client_key: process.env.TIKTOK_CLIENT_KEY || "",
      client_secret: process.env.TIKTOK_CLIENT_SECRET || "",
      refresh_token: conn.refresh_token,
      grant_type: "refresh_token"
    });
  } else if (conn.provedor === "instagram" || conn.provedor === "facebook") {
    const params = new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: process.env.META_APP_ID || "",
      client_secret: process.env.META_APP_SECRET || "",
      fb_exchange_token: conn.access_token
    });
    tokenEndpoint = `https://graph.facebook.com/v21.0/oauth/access_token?${params.toString()}`;
  } else {
    return conn;
  }

  const resp = await fetch(tokenEndpoint, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? body.toString() : undefined
  });

  const data = await resp.json().catch(() => ({}));
  const newAccessToken = data.access_token || data.data?.access_token;

  if (!resp.ok || !newAccessToken) {
    if (supabase) {
      await supabase
        .from("conexoes_sociais")
        .update({ status: "expirado", updated_at: new Date().toISOString() })
        .eq("id_jogador", conn.id_jogador)
        .eq("provedor", conn.provedor);
    }
    throw new Error(`Falha ao renovar token de ${conn.provedor}`);
  }

  const expiresInSec = Number(data.expires_in || data.data?.expires_in || 3600);
  const newExpiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();
  const newRefreshToken = data.refresh_token || data.data?.refresh_token || conn.refresh_token;

  if (supabase) {
    await supabase
      .from("conexoes_sociais")
      .update({
        access_token: newAccessToken,
        refresh_token: newRefreshToken,
        expires_at: newExpiresAt,
        status: "conectado",
        updated_at: new Date().toISOString()
      })
      .eq("id_jogador", conn.id_jogador)
      .eq("provedor", conn.provedor);
  }

  return {
    ...conn,
    access_token: newAccessToken,
    refresh_token: newRefreshToken,
    expires_at: newExpiresAt
  };
}

async function publishToYouTube(conn, file, meta) {
  const active = await ensureValidConnection(conn);

  if (process.env.ENABLE_LIVE_SOCIAL_PUBLISH !== "true") {
    return {
      provider: "youtube",
      status: "ready_or_simulated",
      account: active.conta_nome || null,
      detail: "Validação OK (defina ENABLE_LIVE_SOCIAL_PUBLISH='true' após configurar credenciais OAuth)"
    };
  }

  const metadata = {
    snippet: {
      title: String(meta.title || "Corte ClipFactory").slice(0, 100),
      description: `${meta.title || ""} ${meta.hashtags || ""}`.trim().slice(0, 4900),
      categoryId: "20"
    },
    status: {
      privacyStatus: "public",
      selfDeclaredMadeForKids: false
    }
  };

  const initResp = await fetch(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${active.access_token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "video/mp4",
        "X-Upload-Content-Length": String(file.size)
      },
      body: JSON.stringify(metadata)
    }
  );

  const uploadUrl = initResp.headers.get("location");
  if (!initResp.ok || !uploadUrl) {
    const errText = await initResp.text().catch(() => "");
    throw new Error(`YouTube init falhou (${initResp.status}): ${errText.slice(0, 200)}`);
  }

  const uploadResp = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${active.access_token}`,
      "Content-Type": "video/mp4",
      "Content-Length": String(file.size)
    },
    body: file.buffer
  });

  const uploaded = await uploadResp.json().catch(() => ({}));
  if (!uploadResp.ok || !uploaded.id) {
    throw new Error(`YouTube upload falhou (${uploadResp.status})`);
  }

  return {
    provider: "youtube",
    status: "published",
    account: active.conta_nome || null,
    videoId: uploaded.id,
    url: `https://www.youtube.com/shorts/${uploaded.id}`
  };
}

async function publishToTikTok(conn, file, meta) {
  const active = await ensureValidConnection(conn);

  if (process.env.ENABLE_LIVE_SOCIAL_PUBLISH !== "true") {
    return {
      provider: "tiktok",
      status: "ready_or_simulated",
      account: active.conta_nome || null,
      detail: "Validação OK (defina ENABLE_LIVE_SOCIAL_PUBLISH='true' após configurar credenciais OAuth)"
    };
  }

  const caption = `${meta.title || "Corte ClipFactory"} ${meta.hashtags || ""}`.trim().slice(0, 2200);

  const initResp = await fetch("https://open.tiktokapis.com/v2/post/publish/video/init/", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${active.access_token}`,
      "Content-Type": "application/json; charset=UTF-8"
    },
    body: JSON.stringify({
      post_info: {
        title: caption,
        privacy_level: "PUBLIC_TO_EVERYONE",
        disable_duet: false,
        disable_comment: false,
        disable_stitch: false
      },
      source_info: {
        source: "FILE_UPLOAD",
        video_size: file.size,
        chunk_size: file.size,
        total_chunk_count: 1
      }
    })
  });

  const initData = await initResp.json().catch(() => ({}));
  const uploadUrl = initData?.data?.upload_url;
  const publishId = initData?.data?.publish_id;

  if (!initResp.ok || !uploadUrl) {
    throw new Error(`TikTok init falhou: ${initData?.error?.message || `HTTP ${initResp.status}`}`);
  }

  const putResp = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(file.size),
      "Content-Range": `bytes 0-${file.size - 1}/${file.size}`
    },
    body: file.buffer
  });

  if (!putResp.ok) {
    throw new Error(`TikTok upload de bytes falhou (HTTP ${putResp.status})`);
  }

  return {
    provider: "tiktok",
    status: "processing",
    account: active.conta_nome || null,
    publishId: publishId || null
  };
}

async function publishToInstagram(conn, file, meta) {
  const active = await ensureValidConnection(conn);

  if (process.env.ENABLE_LIVE_SOCIAL_PUBLISH !== "true") {
    return {
      provider: "instagram",
      status: "ready_or_simulated",
      account: active.conta_nome || null,
      detail: "Validação OK (defina ENABLE_LIVE_SOCIAL_PUBLISH='true' após configurar Meta Graph API)"
    };
  }

  const igUserId = meta.igUserId || process.env.META_IG_USER_ID;
  const videoUrl = meta.videoUrl;

  if (!igUserId || !videoUrl) {
    throw new Error("Instagram exige igUserId e videoUrl pública acessível pela Meta Graph API");
  }

  const caption = `${meta.title || "Corte ClipFactory"} ${meta.hashtags || ""}`.trim().slice(0, 2200);

  const createResp = await fetch(`https://graph.facebook.com/v21.0/${igUserId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      media_type: "REELS",
      video_url: videoUrl,
      caption,
      access_token: active.access_token
    })
  });

  const created = await createResp.json().catch(() => ({}));
  if (!createResp.ok || !created.id) {
    throw new Error(`Instagram container falhou: ${created?.error?.message || `HTTP ${createResp.status}`}`);
  }

  const pubResp = await fetch(`https://graph.facebook.com/v21.0/${igUserId}/media_publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      creation_id: created.id,
      access_token: active.access_token
    })
  });

  const published = await pubResp.json().catch(() => ({}));
  if (!pubResp.ok || !published.id) {
    throw new Error(`Instagram publish falhou: ${published?.error?.message || `HTTP ${pubResp.status}`}`);
  }

  return {
    provider: "instagram",
    status: "published",
    account: active.conta_nome || null,
    mediaId: published.id
  };
}

async function publishToFacebook(conn, file, meta) {
  const active = await ensureValidConnection(conn);

  if (process.env.ENABLE_LIVE_SOCIAL_PUBLISH !== "true") {
    return {
      provider: "facebook",
      status: "ready_or_simulated",
      account: active.conta_nome || null,
      detail: "Validação OK (defina ENABLE_LIVE_SOCIAL_PUBLISH='true' após configurar Meta Graph API)"
    };
  }

  const pageId = meta.fbPageId || process.env.META_FB_PAGE_ID;
  if (!pageId) {
    throw new Error("Facebook exige fbPageId ou META_FB_PAGE_ID configurado");
  }

  const form = new FormData();
  form.append("access_token", active.access_token);
  form.append("title", String(meta.title || "Corte ClipFactory").slice(0, 255));
  form.append("description", `${meta.title || ""} ${meta.hashtags || ""}`.trim());
  form.append("source", new Blob([file.buffer], { type: "video/mp4" }), file.originalname || "clip.mp4");

  const resp = await fetch(`https://graph.facebook.com/v21.0/${pageId}/videos`, {
    method: "POST",
    body: form
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.id) {
    throw new Error(`Facebook upload falhou: ${data?.error?.message || `HTTP ${resp.status}`}`);
  }

  return {
    provider: "facebook",
    status: "published",
    account: active.conta_nome || null,
    videoId: data.id
  };
}

async function publishToKwai(conn) {
  return {
    provider: "kwai",
    status: "share_ready",
    account: conn.conta_nome || null,
    message: "Pronto para compartilhar o MP4 no dispositivo"
  };
}

const PUBLISHERS = {
  youtube: publishToYouTube,
  tiktok: publishToTikTok,
  instagram: publishToInstagram,
  facebook: publishToFacebook,
  kwai: publishToKwai
};

app.post("/api/publish-clip", upload.single("video"), async (req, res) => {
  try {
    if (!supabase) {
      return res.status(500).json({
        ok: false,
        error: "SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY não configurados no Render"
      });
    }

    const playerId = String(req.body.playerId || "").trim();
    if (!playerId) {
      return res.status(400).json({ ok: false, error: "playerId obrigatório" });
    }

    if (!req.file || !isMp4File(req.file)) {
      return res.status(400).json({ ok: false, error: "O envio para redes exige arquivo MP4" });
    }

    let requestedNets = [];
    try {
      const parsed = JSON.parse(req.body.networks || "[]");
      if (Array.isArray(parsed)) {
        requestedNets = parsed.map((n) => String(n).toLowerCase());
      }
    } catch (_) {}

    const { data: rows, error: dbErr } = await supabase
      .from("conexoes_sociais")
      .select("id_jogador, provedor, status, conta_nome, access_token, refresh_token, expires_at")
      .eq("id_jogador", playerId)
      .eq("status", "conectado");

    if (dbErr) {
      return res
        .status(500)
        .json({ ok: false, error: "Erro ao consultar conexões: " + dbErr.message });
    }

    const activeConns = (rows || []).filter(
      (r) => requestedNets.length === 0 || requestedNets.includes(r.provedor)
    );

    if (!activeConns.length) {
      return res.status(400).json({
        ok: false,
        error: "Nenhuma rede conectada encontrada para este jogador"
      });
    }

    const meta = {
      title: req.body.title || "Corte ClipFactory",
      hashtags: req.body.hashtags || "",
      igUserId: req.body.igUserId || "",
      fbPageId: req.body.fbPageId || "",
      videoUrl: req.body.videoUrl || ""
    };

    const settled = await Promise.allSettled(
      activeConns.map((conn) => {
        const fn = PUBLISHERS[conn.provedor];
        if (!fn) {
          return Promise.reject(new Error(`Provedor não suportado: ${conn.provedor}`));
        }
        return fn(conn, req.file, meta);
      })
    );

    const results = settled.map((item, idx) => {
      const provider = activeConns[idx].provedor;
      if (item.status === "fulfilled") {
        return { provider, ok: true, ...item.value };
      }
      return {
        provider,
        ok: false,
        status: "failed",
        error: item.reason?.message || "Falha ao enviar para a rede"
      };
    });

    return res.status(200).json({
      ok: true,
      playerId,
      fileName: req.file.originalname,
      sizeBytes: req.file.size,
      results
    });
  } catch (err) {
    return res
      .status(500)
      .json({ ok: false, error: err.message || "Erro interno no servidor" });
  }
});

app.get("/health", (_, res) => res.status(200).json({ ok: true }));

function runFfmpeg(args) {
  return new Promise((resolve) => {
    const ff = spawn("ffmpeg", args, { stdio: "ignore" });
    ff.on("error", () => resolve(false));
    ff.on("close", (code) => resolve(code === 0));
  });
}

app.post("/api/remux-mp4", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: "Arquivo ausente" });
  const format = String(req.body.format || "mp4").toLowerCase();
  const inPath = path.join(os.tmpdir(), `cf-in-${Date.now()}.bin`);
  fs.writeFileSync(inPath, req.file.buffer);

  if (format === "mkv" || format === "mov" || format === "webm") {
    const outExt = format === "mov" ? "mov" : format;
    const outPath = path.join(os.tmpdir(), `cf-out-${Date.now()}.${outExt}`);
    const mime = format === "mov" ? "video/quicktime" : format === "mkv" ? "video/x-matroska" : "video/webm";
    let args;
    if (format === "mkv") {
      args = ["-y", "-i", inPath, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-f", "matroska", outPath];
    } else if (format === "mov") {
      args = ["-y", "-i", inPath, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-brand", "qt", "-movflags", "+faststart", "-f", "mov", outPath];
    } else {
      args = [
        "-y", "-i", inPath, "-map", "0:v:0", "-map", "0:a:0?",
        "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "34", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1",
        "-pix_fmt", "yuv420p", "-r", "30",
        "-c:a", "libopus", "-b:a", "96k", "-ar", "48000", "-ac", "2",
        outPath
      ];
    }
    let ok = await runFfmpeg(args);
    if (!ok && format === "webm") {
      try { fs.unlinkSync(outPath); } catch (_) {}
      ok = await runFfmpeg([
        "-y", "-i", inPath, "-map", "0:v:0", "-map", "0:a:0?",
        "-c:v", "libvpx", "-b:v", "2M", "-deadline", "realtime", "-cpu-used", "5",
        "-pix_fmt", "yuv420p", "-r", "30",
        "-c:a", "libvorbis", "-q:a", "4",
        outPath
      ]);
    }
    try { fs.unlinkSync(inPath); } catch (_) {}
    if (!ok || !fs.existsSync(outPath)) {
      try { fs.unlinkSync(outPath); } catch (_) {}
      if (!res.headersSent) res.status(500).json({ ok: false, error: "Falha ao gerar " + format.toUpperCase() });
      return;
    }
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Disposition", `attachment; filename="clipfactory.${outExt}"`);
    const stream = fs.createReadStream(outPath);
    stream.on("close", () => { try { fs.unlinkSync(outPath); } catch (_) {} });
    stream.pipe(res);
    return;
  }

  const outPath = path.join(os.tmpdir(), `cf-out-${Date.now()}.mp4`);

  const width = Math.max(720, Math.min(1920, parseInt(req.body.width, 10) || 720));
  const fps = parseInt(req.body.fps, 10) === 60 ? 60 : 30;
  const hd = width >= 1080;
  const maxrate = fps === 60 ? (hd ? "10M" : "8M") : (hd ? "5M" : "3M");
  const bufsize = fps === 60 ? (hd ? "12M" : "10M") : (hd ? "6M" : "4M");
  const level = fps === 60 ? (hd ? "4.2" : "4.0") : (hd ? "4.0" : "3.1");
  const gop = fps === 60 ? "120" : "30";
  const videoArgs = [
    "-c:v", "libx264",
    "-profile:v", "main",
    "-level:v", level,
    "-pix_fmt", "yuv420p",
    "-preset", "veryfast",
    "-crf", hd ? "22" : "23",
    "-maxrate", maxrate,
    "-bufsize", bufsize,
    "-g", gop,
    "-keyint_min", gop,
    "-sc_threshold", "0",
    "-bf", "0",
    "-x264-params", "ref=1:bframes=0:b-adapt=0:weightp=0:mixed-refs=0:me=hex:subme=4:trellis=0:aq-mode=1",
    "-r", String(fps),
    "-vsync", "cfr",
    "-colorspace", "bt709",
    "-color_primaries", "bt709",
    "-color_trc", "bt709",
    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=bilinear,setsar=1",
    "-c:a", "aac",
    "-profile:a", "aac_low",
    "-ar", "48000",
    "-ac", "2",
    "-b:a", "128k",
    "-af", "aresample=async=1:first_pts=0",
    "-movflags", "+faststart",
    "-avoid_negative_ts", "make_zero",
    "-video_track_timescale", fps === 60 ? "60000" : "30000"
  ];
  const baseIn = ["-y", "-fflags", "+genpts+discardcorrupt", "-i", inPath];

  let ok = await runFfmpeg([...baseIn, "-map", "0:v:0", "-map", "0:a:0?", ...videoArgs, outPath]);
  if (!ok || !fs.existsSync(outPath)) {
    try { fs.unlinkSync(outPath); } catch (_) {}
    ok = await runFfmpeg([
      ...baseIn,
      "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
      "-map", "0:v:0", "-map", "1:a:0",
      "-shortest",
      ...videoArgs,
      outPath
    ]);
  }

  try { fs.unlinkSync(inPath); } catch (_) {}
  if (!ok || !fs.existsSync(outPath)) {
    try { fs.unlinkSync(outPath); } catch (_) {}
    if (!res.headersSent) res.status(500).json({ ok: false, error: "Falha ao gerar MP4" });
    return;
  }
  res.setHeader("Content-Type", "video/mp4");
  res.setHeader("Content-Disposition", "attachment; filename=\"clipfactory.mp4\"");
  const stream = fs.createReadStream(outPath);
  stream.on("close", () => { try { fs.unlinkSync(outPath); } catch (_) {} });
  stream.pipe(res);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`ClipFactory API rodando na porta ${PORT}`));
