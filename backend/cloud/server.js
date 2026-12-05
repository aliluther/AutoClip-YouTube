/**
 * Website ALI + AutoClip Studio — Cloud Backend (Node.js 20, Zero External Dependencies)
 * - Database: Supabase REST (table: public.ali_store) dengan fallback file lokal
 * - Video Engine: yt-dlp + FFmpeg (termasuk Donatur Boost +25% -preset superfast)
 * - Siap deploy 24/7 di Hugging Face Spaces (Docker, PORT=7860), Render, Koyeb, atau VPS
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync, spawnSync } = require("child_process");

const PORT = Number(process.env.PORT || 7860);
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || "";
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const CLIPS_DIR = path.resolve(process.env.CLIPS_DIR || path.join(__dirname, "clips"));
const DB_FILE = path.join(DATA_DIR, "database.json");
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const YTDLP_COOKIES_FILE = path.join(DATA_DIR, "youtube_cookies.txt");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(CLIPS_DIR, { recursive: true });

if (process.env.YOUTUBE_COOKIES) {
  try {
    fs.writeFileSync(YTDLP_COOKIES_FILE, process.env.YOUTUBE_COOKIES, "utf8");
  } catch {}
}

const CREATOR_NAMES = new Set([
  "tuanbuas",
  "wandahbatubara",
  "keantk",
  "juicebubir",
  "nasigang",
  "lutpahutanan",
]);

function getDefaultTestimonials() {
  return [
    { id: "t_def_1", name: "TuanBuas", message: "Terima kasih ali, Overlay STREAM kamu sangat berguna!", createdAt: "2026-11-01T10:00:00Z" },
    { id: "t_def_2", name: "WandahBatubara", message: "Semenjak ada website ALI ini. Youtube saya jadi mencapai 20 JUTA SUBS!", createdAt: "2026-11-02T10:00:00Z" },
    { id: "t_def_3", name: "KeanTK", message: "Ini website terkeren seindonesia, Saya kasih ⭐⭐⭐⭐⭐", createdAt: "2026-11-03T10:00:00Z" },
    { id: "t_def_4", name: "JuiceBubir", message: "Looks like I'm done being a musician ever since this website came along, I think I'll just become a streamer instead!", createdAt: "2026-11-04T10:00:00Z" },
    { id: "t_def_5", name: "NasiGang", message: "Berkat website ini saya jadi streamer NOMOR 1!!!", createdAt: "2026-11-05T10:00:00Z" },
    { id: "t_def_6", name: "LutpaHutanan", message: "keren banget kamu ALI!!", createdAt: "2026-11-06T10:00:00Z" },
  ];
}

function defaultDb() {
  return {
    users: [],
    sessions: [],
    donors: [],
    testimonials: getDefaultTestimonials(),
    supportMessages: [],
    bannedIps: [],
  };
}

function defaultConfig() {
  return {
    discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || "",
    takoApiKey: process.env.TAKO_API_KEY || "",
    discordBotToken: process.env.DISCORD_BOT_TOKEN || "",
    discordChannelId: process.env.DISCORD_CHANNEL_ID || "",
    minDonorAmount: Number(process.env.MIN_DONOR_AMOUNT || 2000),
  };
}

// =========================================================================
// STORAGE LAYER (Supabase public.ali_store + in-memory cache + local fallback)
// =========================================================================
let dbCache = null;
let cfgCache = null;
let saveQueue = Promise.resolve();

async function supabaseGetKey(key) {
  const url = `${SUPABASE_URL}/rest/v1/ali_store?key=eq.${encodeURIComponent(key)}&select=data`;
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(`Supabase GET ${key} gagal (${res.status})`);
  const rows = await res.json();
  if (Array.isArray(rows) && rows.length > 0 && rows[0] && rows[0].data) {
    return rows[0].data;
  }
  return null;
}

async function supabaseSetKey(key, data) {
  const url = `${SUPABASE_URL}/rest/v1/ali_store?on_conflict=key`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify([{ key, data, updated_at: new Date().toISOString() }]),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Supabase UPSERT ${key} gagal (${res.status}): ${txt}`);
  }
}

function normalizeDb(raw) {
  const d = raw && typeof raw === "object" ? raw : {};
  return {
    users: Array.isArray(d.users) ? d.users : [],
    sessions: Array.isArray(d.sessions) ? d.sessions : [],
    donors: Array.isArray(d.donors) ? d.donors : [],
    testimonials: Array.isArray(d.testimonials) ? d.testimonials : getDefaultTestimonials(),
    supportMessages: Array.isArray(d.supportMessages) ? d.supportMessages : [],
    bannedIps: Array.isArray(d.bannedIps) ? d.bannedIps : [],
  };
}

async function loadDb() {
  if (dbCache) return dbCache;
  if (USE_SUPABASE) {
    try {
      const remote = await supabaseGetKey("database");
      dbCache = normalizeDb(remote || defaultDb());
      if (!remote) await saveDb(dbCache);
      return dbCache;
    } catch (e) {
      console.error("[Supabase] Gagal memuat database, fallback lokal:", e.message);
    }
  }
  try {
    if (fs.existsSync(DB_FILE)) {
      dbCache = normalizeDb(JSON.parse(fs.readFileSync(DB_FILE, "utf8")));
      return dbCache;
    }
  } catch {}
  dbCache = defaultDb();
  return dbCache;
}

async function saveDb(db) {
  dbCache = normalizeDb(db);
  const snapshot = JSON.parse(JSON.stringify(dbCache));
  saveQueue = saveQueue.then(async () => {
    try {
      fs.writeFileSync(DB_FILE, JSON.stringify(snapshot, null, 2), "utf8");
    } catch {}
    if (USE_SUPABASE) {
      try {
        await supabaseSetKey("database", snapshot);
      } catch (e) {
        console.error("[Supabase] Gagal menyimpan database:", e.message);
      }
    }
  });
  return saveQueue;
}

async function loadConfig() {
  if (cfgCache) return cfgCache;
  let cfg = defaultConfig();
  if (USE_SUPABASE) {
    try {
      const remote = await supabaseGetKey("config");
      if (remote && typeof remote === "object") {
        cfg = { ...cfg, ...remote };
      }
    } catch (e) {
      console.error("[Supabase] Gagal memuat config:", e.message);
    }
  } else if (fs.existsSync(CONFIG_FILE)) {
    try {
      cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")) };
    } catch {}
  }
  // Env vars override empty values
  if (!cfg.discordBotToken && process.env.DISCORD_BOT_TOKEN) cfg.discordBotToken = process.env.DISCORD_BOT_TOKEN;
  if (!cfg.discordChannelId && process.env.DISCORD_CHANNEL_ID) cfg.discordChannelId = process.env.DISCORD_CHANNEL_ID;
  if (!cfg.discordWebhookUrl && process.env.DISCORD_WEBHOOK_URL) cfg.discordWebhookUrl = process.env.DISCORD_WEBHOOK_URL;
  cfgCache = cfg;
  return cfgCache;
}

async function saveConfig(cfg) {
  cfgCache = { ...defaultConfig(), ...cfg };
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfgCache, null, 2), "utf8");
  } catch {}
  if (USE_SUPABASE) {
    try {
      await supabaseSetKey("config", cfgCache);
    } catch (e) {
      console.error("[Supabase] Gagal menyimpan config:", e.message);
    }
  }
}

// =========================================================================
// AUTH & USER HELPERS
// =========================================================================
function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.createHash("sha256").update(`${s}:${password}`).digest("hex");
  return { salt: s, hash };
}

function verifyPassword(user, password) {
  if (!user) return false;
  if (user.passwordSalt && user.passwordHash) {
    const check = crypto.createHash("sha256").update(`${user.passwordSalt}:${password}`).digest("hex");
    if (check === user.passwordHash) return true;
  }
  // Compatibility with SHA256(password + salt) or plain SHA256
  if (user.passwordHash) {
    const alt1 = crypto.createHash("sha256").update(`${password}${user.passwordSalt || ""}`).digest("hex");
    const alt2 = crypto.createHash("sha256").update(password).digest("hex");
    if (alt1 === user.passwordHash || alt2 === user.passwordHash) return true;
  }
  return false;
}

function getClientIp(req) {
  const cf = req.headers["cf-connecting-ip"];
  if (cf) return String(cf).trim();
  const xff = req.headers["x-forwarded-for"];
  if (xff) return String(xff).split(",")[0].trim();
  const ip = req.socket?.remoteAddress || "127.0.0.1";
  return ip.replace(/^::ffff:/, "");
}

function getRequestToken(req) {
  const auth = req.headers["authorization"] || "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return "";
}

function getBanState(user) {
  if (!user) return { banned: false };
  if (user.isBannedPermanent) {
    return { banned: true, permanent: true, bannedUntil: null, bannedUntilMs: 0, reasonText: "Akun kamu telah dibanned permanen oleh Admin." };
  }
  const untilMs = Number(user.bannedUntilMs || 0);
  if (untilMs > Date.now()) {
    return {
      banned: true,
      permanent: false,
      bannedUntil: new Date(untilMs).toISOString(),
      bannedUntilMs: untilMs,
      reasonText: `Akun kamu sedang dibanned hingga ${new Date(untilMs).toLocaleString("id-ID")}.`,
    };
  }
  return { banned: false };
}

function getMuteState(user) {
  if (!user) return { muted: false, mutedUntil: null, mutedUntilMs: 0 };
  const untilMs = Number(user.mutedUntilMs || 0);
  if (untilMs > Date.now()) {
    return { muted: true, mutedUntil: new Date(untilMs).toISOString(), mutedUntilMs: untilMs };
  }
  return { muted: false, mutedUntil: null, mutedUntilMs: 0 };
}

function getUserProfilePayload(db, user) {
  const low = String(user.username || "").toLowerCase();
  const isAdmin = Boolean(user.isAdmin || low === "aliluther");
  const donorEntry = (db.donors || []).find((d) => String(d.username || "").toLowerCase() === low);
  const isDonor = Boolean(user.isDonor || donorEntry);
  const isCreator = Boolean(user.isCreator || CREATOR_NAMES.has(low));
  const isHelper = Boolean(user.isHelper);
  const isVip = Boolean(user.isVip);
  const ban = getBanState(user);
  const mute = getMuteState(user);
  return {
    username: user.username,
    displayName: user.displayName || user.username,
    avatar: user.avatar || "",
    email: user.email || "",
    isAdmin,
    isDonor,
    isCreator,
    isHelper,
    isVip,
    isBanned: ban.banned,
    mutedUntil: mute.mutedUntil,
    mutedUntilMs: mute.mutedUntilMs,
    blockedUsers: Array.isArray(user.blockedUsers) ? user.blockedUsers : [],
  };
}

function findSessionUser(db, req) {
  const tok = getRequestToken(req);
  if (!tok) return null;
  const sess = (db.sessions || []).find((s) => s.token === tok);
  if (!sess) return null;
  return (db.users || []).find((u) => String(u.username || "").toLowerCase() === String(sess.username || "").toLowerCase()) || null;
}

function enrichTestimonials(db) {
  return (db.testimonials || []).map((t) => {
    const rawU = String(t.username || t.name || "").trim();
    const low = rawU.toLowerCase();
    const uObj = (db.users || []).find((u) => String(u.username || "").toLowerCase() === low);
    const prof = uObj ? getUserProfilePayload(db, uObj) : null;
    return {
      id: t.id || `t_${Math.random().toString(36).slice(2, 9)}`,
      name: t.name || rawU,
      username: rawU,
      displayName: prof ? prof.displayName : t.displayName || t.name || rawU,
      avatar: prof ? prof.avatar : t.avatar || "",
      message: t.message || "",
      createdAt: t.createdAt || new Date().toISOString(),
      isPinned: Boolean(t.isPinned),
      isAdmin: prof ? prof.isAdmin : low === "aliluther",
      isDonor: prof ? prof.isDonor : Boolean(t.isDonor),
      isCreator: prof ? prof.isCreator : CREATOR_NAMES.has(low),
      isHelper: prof ? prof.isHelper : Boolean(t.isHelper),
      isVip: prof ? prof.isVip : Boolean(t.isVip),
      isMuted: prof ? Boolean(prof.mutedUntilMs && prof.mutedUntilMs > Date.now()) : false,
    };
  });
}

// =========================================================================
// DISCORD / TAKO DONATION SYNC
// =========================================================================
let lastSyncAt = 0;

async function syncDiscordDonations(force = false) {
  const now = Date.now();
  if (!force && now - lastSyncAt < 3000) return { synced: 0, grantedUsers: [] };
  lastSyncAt = now;
  const cfg = await loadConfig();
  if (!cfg.discordBotToken || !cfg.discordChannelId) return { synced: 0, grantedUsers: [] };

  try {
    const res = await fetch(`https://discord.com/api/v10/channels/${cfg.discordChannelId}/messages?limit=50`, {
      headers: { Authorization: `Bot ${cfg.discordBotToken}` },
    });
    if (!res.ok) return { synced: 0, grantedUsers: [] };
    const msgs = await res.json();
    if (!Array.isArray(msgs)) return { synced: 0, grantedUsers: [] };

    const db = await loadDb();
    let synced = 0;
    const grantedUsers = [];
    const minAmt = Number(cfg.minDonorAmount || 2000);

    for (const m of msgs) {
      const chunks = [m.content || ""];
      if (Array.isArray(m.embeds)) {
        for (const em of m.embeds) {
          chunks.push(em.title || "", em.description || "");
          if (Array.isArray(em.fields)) {
            for (const f of em.fields) chunks.push(f.name || "", f.value || "");
          }
        }
      }
      const fullText = chunks.join("\n");
      const uMatch = fullText.match(/username\s*[:=]\s*@?([a-zA-Z0-9_.-]{3,24})/i);
      if (!uMatch) continue;
      const targetUser = uMatch[1].trim().toLowerCase();

      // Parse nominal Rp (optional check if present)
      let amount = minAmt;
      const amtMatch = fullText.match(/Rp\.?\s*([\d.,]+)/i);
      if (amtMatch) {
        const parsed = parseInt(amtMatch[1].replace(/[^\d]/g, ""), 10);
        if (!isNaN(parsed)) amount = parsed;
      }
      if (amount < minAmt) continue;

      const uObj = db.users.find((u) => String(u.username || "").toLowerCase() === targetUser);
      if (uObj && !uObj.isDonor) {
        uObj.isDonor = true;
        synced++;
        grantedUsers.push(uObj.username);
      }
      if (!db.donors.find((d) => String(d.username || "").toLowerCase() === targetUser)) {
        db.donors.push({ username: uObj ? uObj.username : targetUser, totalDonated: amount, updatedAt: new Date().toISOString() });
      }
    }
    if (synced > 0) await saveDb(db);
    return { synced, grantedUsers };
  } catch {
    return { synced: 0, grantedUsers: [] };
  }
}

// =========================================================================
// YOUTUBE ANALYZER & FFMPEG / YT-DLP ENGINE
// =========================================================================
function hasBinary(cmd) {
  try {
    const r = spawnSync(cmd, ["-version"], { stdio: "ignore" });
    if (r.status === 0) return true;
    const r2 = spawnSync(cmd, ["--version"], { stdio: "ignore" });
    return r2.status === 0;
  } catch {
    return false;
  }
}

function extractYouTubeId(input) {
  if (!input) return null;
  const s = String(input).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /\/shorts\/([a-zA-Z0-9_-]{11})/,
    /\/live\/([a-zA-Z0-9_-]{11})/,
    /\/embed\/([a-zA-Z0-9_-]{11})/,
  ];
  for (const rx of patterns) {
    const m = s.match(rx);
    if (m) return m[1];
  }
  return null;
}

async function analyzeYouTubeVideo(videoUrl, targetDuration = 30, maxClips = 6, sensitivity = "medium") {
  const videoId = extractYouTubeId(videoUrl);
  if (!videoId) throw new Error("URL YouTube tidak valid. Masukkan link YouTube video, live stream, atau Shorts.");

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}&hl=en`;
  const res = await fetch(watchUrl, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  const html = await res.text();

  const titleMatch = html.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const authorMatch = html.match(/"author"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const durMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);

  const unescapeJsonStr = (s) => {
    try { return JSON.parse(`"${s}"`); } catch { return s; }
  };

  const title = titleMatch ? unescapeJsonStr(titleMatch[1]) : `YouTube Video (${videoId})`;
  const author = authorMatch ? unescapeJsonStr(authorMatch[1]) : "YouTube Creator";
  let durationSec = durMatch ? parseInt(durMatch[1], 10) : 0;

  const heatmap = [];
  const rxHeat = /"startMillis"\s*:\s*"(\d+)"\s*,\s*"durationMillis"\s*:\s*"(\d+)"\s*,\s*"intensityScoreNormalized"\s*:\s*([0-9.]+)/g;
  let m;
  while ((m = rxHeat.exec(html)) !== null) {
    heatmap.push({
      startSec: Math.round((Number(m[1]) / 1000) * 100) / 100,
      durationSec: Math.round((Number(m[2]) / 1000) * 100) / 100,
      intensity: Math.round(Number(m[3]) * 10000) / 10000,
    });
  }

  const chapters = [];
  const rxCh = /"chapterRenderer"\s*:\s*\{\s*"title"\s*:\s*\{\s*"simpleText"\s*:\s*"([^"]+)"\s*\}\s*,\s*"timeRangeStartMillis"\s*:\s*(\d+)/g;
  while ((m = rxCh.exec(html)) !== null) {
    chapters.push({ title: m[1], startSec: Math.round((Number(m[2]) / 1000) * 10) / 10 });
  }

  if (durationSec <= 0 && heatmap.length > 0) {
    const last = heatmap[heatmap.length - 1];
    durationSec = Math.ceil(last.startSec + last.durationSec);
  }
  if (durationSec <= 0) durationSec = 600;

  const dur = Math.max(10, Math.min(180, Number(targetDuration) || 30));
  const count = Math.max(1, Math.min(12, Number(maxClips) || 6));

  let clips = [];
  if (heatmap.length > 0) {
    const sorted = [...heatmap].sort((a, b) => b.intensity - a.intensity);
    for (const pt of sorted) {
      if (clips.length >= count) break;
      const start = Math.max(0, Math.floor(pt.startSec - dur * 0.25));
      const end = Math.min(durationSec, start + dur);
      if (clips.some((c) => Math.abs(c.start - start) < dur * 0.65)) continue;
      clips.push({
        id: `clip_${clips.length + 1}`,
        title: `Momen Puncak #${clips.length + 1}`,
        start,
        end,
        duration: Math.max(5, end - start),
        score: Math.round(65 + pt.intensity * 35),
        source: "heatmap",
      });
    }
  }

  if (clips.length < count) {
    const step = Math.max(dur + 5, Math.floor(durationSec / (count + 1)));
    for (let i = clips.length; i < count; i++) {
      const start = Math.min(Math.max(0, durationSec - dur), Math.max(5, (i + 1) * step - Math.floor(dur / 2)));
      const end = Math.min(durationSec, start + dur);
      if (clips.some((c) => Math.abs(c.start - start) < dur * 0.5)) continue;
      clips.push({
        id: `clip_${clips.length + 1}`,
        title: `Highlight #${clips.length + 1}`,
        start,
        end,
        duration: Math.max(5, end - start),
        score: Math.max(70, 92 - i * 4),
        source: "smart-interval",
      });
    }
  }

  clips.sort((a, b) => b.score - a.score);

  return {
    ok: true,
    videoId,
    title,
    author,
    durationSec,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    hasHeatmap: heatmap.length > 0,
    heatmap,
    chapters,
    clips,
  };
}

function buildYtDlpBaseArgs() {
  const args = ["--no-playlist", "--no-warnings"];
  if (fs.existsSync(YTDLP_COOKIES_FILE)) {
    args.push("--cookies", YTDLP_COOKIES_FILE);
  }
  return args;
}

function ensureRawSegment(videoId, startSec, endSec) {
  const sInt = Math.max(0, Math.floor(Number(startSec) || 0));
  const eInt = Math.max(sInt + 5, Math.ceil(Number(endSec) || sInt + 30));
  const rawName = `raw_${videoId}_${sInt}-${eInt}.mp4`;
  const rawFile = path.join(CLIPS_DIR, rawName);

  if (!fs.existsSync(rawFile) || fs.statSync(rawFile).size < 8192) {
    const args = [
      ...buildYtDlpBaseArgs(),
      "--download-sections", `*${sInt}-${eInt}`,
      "-f", "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
      "--merge-output-format", "mp4",
      "-o", rawFile,
      `https://www.youtube.com/watch?v=${videoId}`,
    ];
    execFileSync("yt-dlp", args, { stdio: "inherit", timeout: 180000 });
  }
  if (!fs.existsSync(rawFile) || fs.statSync(rawFile).size < 4096) {
    throw new Error("Gagal mengunduh segmen video YouTube dengan yt-dlp.");
  }
  return { rawFile, rawName, sInt, eInt };
}

function prepareClipFile({ videoId, start, end, aspect = "9:16-split", facecam = null, splitOrder = "cam-top", camRatio = 0.38, donorBoost = false }) {
  const seg = ensureRawSegment(videoId, start, end);
  const safeAspect = String(aspect || "9:16-split").replace(/[^a-zA-Z0-9-]/g, "");
  const safeOrder = splitOrder === "game-top" ? "game-top" : "cam-top";
  const ffPreset = donorBoost ? "superfast" : "veryfast";

  const fx = facecam && facecam.x != null ? Math.max(0, Math.min(0.9, Number(facecam.x))) : 0.02;
  const fy = facecam && facecam.y != null ? Math.max(0, Math.min(0.9, Number(facecam.y))) : 0.65;
  const fw = facecam && facecam.w != null ? Math.max(0.08, Math.min(1 - fx, Number(facecam.w))) : 0.28;
  const fh = facecam && facecam.h != null ? Math.max(0.08, Math.min(1 - fy, Number(facecam.h))) : 0.30;
  const ratio = Math.max(0.25, Math.min(0.65, Number(camRatio) || 0.38));

  const sig = `${safeOrder}_${Math.round(ratio * 100)}_${Math.round(fx * 100)}_${Math.round(fy * 100)}_${Math.round(fw * 100)}_${Math.round(fh * 100)}`;
  const outName = `autoclip_${videoId}_${seg.sInt}-${seg.eInt}_${safeAspect}_${sig}.mp4`;
  const outFile = path.join(CLIPS_DIR, outName);

  if (!fs.existsSync(outFile) || fs.statSync(outFile).size < 8192) {
    if (aspect === "16:9") {
      fs.copyFileSync(seg.rawFile, outFile);
    } else if (aspect === "9:16-split") {
      const camH = Math.round((1920 * ratio) / 2) * 2;
      const gameH = 1920 - camH;
      const stack = safeOrder === "game-top" ? "[game][cam]vstack=inputs=2[outv]" : "[cam][game]vstack=inputs=2[outv]";
      const fc = `[0:v]split=2[vcam][vgame];[vcam]crop=iw*${fw}:ih*${fh}:iw*${fx}:ih*${fy},scale=1080:${camH}:force_original_aspect_ratio=increase,crop=1080:${camH},setsar=1[cam];[vgame]scale=1080:${gameH}:force_original_aspect_ratio=increase,crop=1080:${gameH},setsar=1[game];${stack}`;
      execFileSync(
        "ffmpeg",
        ["-y", "-i", seg.rawFile, "-filter_complex", fc, "-map", "[outv]", "-map", "0:a?", "-c:v", "libx264", "-preset", ffPreset, "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", outFile],
        { stdio: "inherit", timeout: 240000 }
      );
    } else {
      let vf = "crop=ih*9/16:ih,scale=1080:1920,setsar=1";
      if (aspect === "9:16-blur") {
        vf = "split[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:6[bgb];[fg]scale=1080:-2[fgs];[bgb][fgs]overlay=(W-w)/2:(H-h)/2";
      } else if (aspect === "1:1") {
        vf = "crop=min(iw\\,ih):min(iw\\,ih),scale=1080:1080";
      }
      execFileSync(
        "ffmpeg",
        ["-y", "-i", seg.rawFile, "-vf", vf, "-c:v", "libx264", "-preset", ffPreset, "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", outFile],
        { stdio: "inherit", timeout: 240000 }
      );
    }
  }

  const stat = fs.statSync(outFile);
  return {
    outFile,
    rawUrl: `/clips/${seg.rawName}`,
    mp4Url: `/clips/${outName}`,
    fileName: outName,
    sizeBytes: stat.size,
  };
}

// =========================================================================
// HTTP UTILITIES
// =========================================================================
function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Range");
  res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
}

function sendJson(res, obj, statusCode = 200) {
  setCors(res);
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 8 * 1024 * 1024) req.destroy();
    });
    req.on("end", () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
    req.on("error", () => resolve({}));
  });
}

function sendVideoFile(req, res, filePath, downloadName = null) {
  setCors(res);
  if (!fs.existsSync(filePath)) {
    return sendJson(res, { ok: false, error: "File video tidak ditemukan." }, 404);
  }
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const headers = {
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
  };
  if (downloadName) {
    headers["Content-Disposition"] = `attachment; filename="${downloadName}"`;
  }
  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : total - 1;
    headers["Content-Range"] = `bytes ${start}-${end}/${total}`;
    headers["Content-Length"] = end - start + 1;
    res.writeHead(206, headers);
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    headers["Content-Length"] = total;
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  }
}

// =========================================================================
// MAIN HTTP SERVER
// =========================================================================
const server = http.createServer(async (req, res) => {
  try {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    let pathname = parsedUrl.pathname;
    if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);

    // Health root
    if (pathname === "/" || pathname === "/api/status") {
      const hasYtDlp = hasBinary("yt-dlp");
      const hasFfmpeg = hasBinary("ffmpeg");
      return sendJson(res, {
        ok: true,
        server: "Website ALI Cloud Engine",
        storage: USE_SUPABASE ? "supabase" : "local",
        port: PORT,
        hasYtDlp,
        hasFfmpeg,
        canExportMp4: hasYtDlp && hasFfmpeg,
        hasAuthDb: true,
      });
    }

    // --- AUTH REGISTER ---
    if (pathname === "/api/auth/register" && req.method === "POST") {
      const body = await readJsonBody(req);
      const u = String(body.username || "").trim().replace(/^@+/, "").trim();
      const e = String(body.email || "").trim();
      const p = String(body.password || "");
      if (!u || !e || !p) return sendJson(res, { ok: false, error: "Semua kolom harus diisi dulu ya!" }, 400);
      if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(u)) return sendJson(res, { ok: false, error: "Username harus 3-24 karakter (huruf, angka, titik, _ atau -)." }, 400);
      if (!e.includes("@")) return sendJson(res, { ok: false, error: "Format email tidak valid!" }, 400);
      if (p.length < 6) return sendJson(res, { ok: false, error: "Password minimal 6 karakter!" }, 400);

      const db = await loadDb();
      const clientIp = getClientIp(req);
      if ((db.bannedIps || []).includes(clientIp)) {
        return sendJson(res, { ok: false, error: "IP kamu telah dibanned permanen dari server ini." }, 403);
      }
      if (db.users.find((x) => String(x.username || "").toLowerCase() === u.toLowerCase())) {
        return sendJson(res, { ok: false, error: "Username sudah dipakai akun lain!" }, 409);
      }

      const { salt, hash } = hashPassword(p);
      const isOwner = u.toLowerCase() === "aliluther";
      const newUser = {
        username: u,
        displayName: u,
        email: e,
        avatar: "",
        passwordSalt: salt,
        passwordHash: hash,
        isAdmin: isOwner,
        isDonor: false,
        isCreator: CREATOR_NAMES.has(u.toLowerCase()),
        isHelper: false,
        isVip: false,
        isBannedPermanent: false,
        bannedUntilMs: 0,
        mutedUntilMs: 0,
        blockedUsers: [],
        lastIp: clientIp,
        createdAt: new Date().toISOString(),
      };
      db.users.push(newUser);
      const token = crypto.randomBytes(24).toString("hex");
      db.sessions.push({ token, username: u, createdAt: new Date().toISOString() });
      await saveDb(db);

      const prof = getUserProfilePayload(db, newUser);
      return sendJson(res, { ok: true, token, ...prof });
    }

    // --- AUTH LOGIN ---
    if (pathname === "/api/auth/login" && req.method === "POST") {
      const body = await readJsonBody(req);
      const u = String(body.username || "").trim().replace(/^@+/, "").trim().toLowerCase();
      const p = String(body.password || "");
      const db = await loadDb();
      const usr = db.users.find((x) => String(x.username || "").toLowerCase() === u || String(x.email || "").toLowerCase() === u);
      if (!usr || !verifyPassword(usr, p)) {
        return sendJson(res, { ok: false, error: "Username atau password salah!" }, 401);
      }
      const ban = getBanState(usr);
      if (ban.banned) {
        return sendJson(res, { ok: false, banned: true, permanent: ban.permanent, bannedUntil: ban.bannedUntil, bannedUntilMs: ban.bannedUntilMs, error: ban.reasonText }, 403);
      }
      usr.lastIp = getClientIp(req);
      const token = crypto.randomBytes(24).toString("hex");
      db.sessions.push({ token, username: usr.username, createdAt: new Date().toISOString() });
      await saveDb(db);
      const prof = getUserProfilePayload(db, usr);
      return sendJson(res, { ok: true, token, ...prof });
    }

    // --- AUTH ME ---
    if (pathname === "/api/auth/me") {
      await syncDiscordDonations(false);
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, authenticated: false }, 401);
      const ban = getBanState(usr);
      if (ban.banned) {
        db.sessions = db.sessions.filter((s) => String(s.username || "").toLowerCase() !== String(usr.username || "").toLowerCase());
        await saveDb(db);
        return sendJson(res, { ok: false, authenticated: false, banned: true, permanent: ban.permanent, bannedUntil: ban.bannedUntil, bannedUntilMs: ban.bannedUntilMs, error: ban.reasonText }, 403);
      }
      const prof = getUserProfilePayload(db, usr);
      return sendJson(res, { ok: true, authenticated: true, ...prof });
    }

    // --- AUTH LOGOUT ---
    if (pathname === "/api/auth/logout" && req.method === "POST") {
      const tok = getRequestToken(req);
      if (tok) {
        const db = await loadDb();
        db.sessions = db.sessions.filter((s) => s.token !== tok);
        await saveDb(db);
      }
      return sendJson(res, { ok: true });
    }

    // --- ACCOUNT PROFILE ---
    if (pathname === "/api/account/profile" && req.method === "POST") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Harus login dulu!" }, 401);
      const body = await readJsonBody(req);
      if (typeof body.displayName === "string" && body.displayName.trim()) {
        usr.displayName = body.displayName.trim().slice(0, 32);
      }
      if (typeof body.avatar === "string") {
        usr.avatar = body.avatar.slice(0, 600000);
      }
      await saveDb(db);
      const prof = getUserProfilePayload(db, usr);
      return sendJson(res, { ok: true, ...prof, testimonials: enrichTestimonials(db) });
    }

    // --- ACCOUNT PASSWORD ---
    if (pathname === "/api/account/password" && req.method === "POST") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Harus login dulu!" }, 401);
      const body = await readJsonBody(req);
      if (!verifyPassword(usr, String(body.oldPassword || ""))) {
        return sendJson(res, { ok: false, error: "Password lama salah!" }, 400);
      }
      const np = String(body.newPassword || "");
      if (np.length < 6) return sendJson(res, { ok: false, error: "Password baru minimal 6 karakter!" }, 400);
      const { salt, hash } = hashPassword(np);
      usr.passwordSalt = salt;
      usr.passwordHash = hash;
      await saveDb(db);
      return sendJson(res, { ok: true });
    }

    // --- ACCOUNT BLOCK ---
    if (pathname === "/api/account/block" && req.method === "POST") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Harus login dulu!" }, 401);
      const body = await readJsonBody(req);
      const target = String(body.username || "").trim().toLowerCase();
      if (!target) return sendJson(res, { ok: false, error: "Target tidak valid." }, 400);
      usr.blockedUsers = Array.isArray(usr.blockedUsers) ? usr.blockedUsers : [];
      if (body.block) {
        if (!usr.blockedUsers.includes(target)) usr.blockedUsers.push(target);
      } else {
        usr.blockedUsers = usr.blockedUsers.filter((x) => x !== target);
      }
      await saveDb(db);
      return sendJson(res, { ok: true, blockedUsers: usr.blockedUsers });
    }

    // --- TESTIMONIALS / CHAT PUBLIC ---
    if (pathname === "/api/testimonials" && req.method === "GET") {
      const db = await loadDb();
      return sendJson(res, { ok: true, testimonials: enrichTestimonials(db) });
    }

    if (pathname === "/api/testimonials" && req.method === "POST") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Login dulu untuk kirim chat!" }, 401);
      const mute = getMuteState(usr);
      if (mute.muted) return sendJson(res, { ok: false, error: "Akun kamu sedang di-mute sementara.", mutedUntil: mute.mutedUntil, mutedUntilMs: mute.mutedUntilMs }, 403);
      const body = await readJsonBody(req);
      const msg = String(body.message || "").trim().slice(0, 400);
      if (!msg) return sendJson(res, { ok: false, error: "Pesan tidak boleh kosong." }, 400);
      db.testimonials.push({
        id: `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: usr.username,
        username: usr.username,
        message: msg,
        createdAt: new Date().toISOString(),
        isPinned: false,
      });
      if (db.testimonials.length > 300) db.testimonials = db.testimonials.slice(-300);
      await saveDb(db);
      return sendJson(res, { ok: true, testimonials: enrichTestimonials(db) });
    }

    // --- CHAT ADMIN / SUPPORT MESSAGES ---
    if (pathname === "/api/support/messages" && req.method === "GET") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Login diperlukan untuk Chat Admin." }, 401);
      const prof = getUserProfilePayload(db, usr);
      const isStaff = prof.isAdmin || prof.isHelper;
      const peek = parsedUrl.searchParams.get("peek") === "1";
      const selUser = (parsedUrl.searchParams.get("user") || "").trim();
      const meLow = String(usr.username || "").toLowerCase();

      const allMsgs = Array.isArray(db.supportMessages) ? db.supportMessages : [];
      const threadsMap = new Map();
      let staffRoom = null;
      let unreadTotal = 0;

      for (const m of allMsgs) {
        const mUser = String(m.username || "").trim();
        if (!mUser) continue;
        const mLow = mUser.toLowerCase();
        const mRole = m.senderRole || "user";
        const mStaff = mRole === "admin" || mRole === "helper";
        if (mUser === "__staff__") {
          if (isStaff) {
            staffRoom = { lastMessage: m.message, lastAt: m.createdAt, lastRole: mRole };
            if (!m.readByStaff) unreadTotal++;
          }
          continue;
        }
        if (isStaff) {
          if (!threadsMap.has(mLow)) {
            const uObj = db.users.find((x) => String(x.username || "").toLowerCase() === mLow);
            threadsMap.set(mLow, {
              username: mUser,
              displayName: uObj?.displayName || mUser,
              avatar: uObj?.avatar || "",
              lastMessage: "",
              lastAt: "",
              lastRole: "user",
              unread: 0,
            });
          }
          const th = threadsMap.get(mLow);
          if (!mStaff && !m.readByStaff) { th.unread++; unreadTotal++; }
          th.lastMessage = m.message;
          th.lastAt = m.createdAt;
          th.lastRole = mRole;
        } else if (mLow === meLow && mStaff && !m.readByUser) {
          unreadTotal++;
        }
      }

      const outMsgs = [];
      let changed = false;
      for (const m of allMsgs) {
        const mUser = String(m.username || "").trim();
        if (!mUser) continue;
        const mLow = mUser.toLowerCase();
        const mRole = m.senderRole || "user";
        const mStaff = mRole === "admin" || mRole === "helper";
        const include = isStaff
          ? selUser === "__staff__" ? mUser === "__staff__" : selUser !== "" && mLow === selUser.toLowerCase() && mUser !== "__staff__"
          : mLow === meLow && mUser !== "__staff__";
        if (!include) continue;
        outMsgs.push({
          id: m.id,
          username: m.username,
          senderRole: mRole,
          isStaff: mStaff,
          senderName: m.senderName || (mStaff ? "Admin / Helper" : mUser),
          senderUsername: m.senderUsername || "",
          message: m.message,
          createdAt: m.createdAt,
        });
        if (!peek) {
          if (isStaff && !mStaff && !m.readByStaff) { m.readByStaff = true; changed = true; }
          if (!isStaff && mStaff && !m.readByUser) { m.readByUser = true; changed = true; }
        }
      }
      if (changed) await saveDb(db);

      const threads = isStaff ? [...threadsMap.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt))) : [];
      return sendJson(res, {
        ok: true,
        isStaff,
        username: usr.username,
        selectedUser: selUser,
        threads,
        staffRoom,
        messages: outMsgs.slice(-400),
        unreadTotal,
      });
    }

    if (pathname === "/api/support/messages" && req.method === "POST") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Login diperlukan untuk Chat Admin." }, 401);
      const prof = getUserProfilePayload(db, usr);
      const isStaff = prof.isAdmin || prof.isHelper;
      const body = await readJsonBody(req);
      const text = String(body.message || "").trim().slice(0, 1000);
      if (!text) return sendJson(res, { ok: false, error: "Pesan tidak boleh kosong." }, 400);
      const targetUser = isStaff ? String(body.targetUser || body.username || "").trim() : usr.username;
      if (!targetUser) return sendJson(res, { ok: false, error: "Pilih percakapan dulu." }, 400);

      const senderRole = prof.isAdmin ? "admin" : prof.isHelper ? "helper" : "user";
      db.supportMessages.push({
        id: `sm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        username: targetUser,
        senderRole,
        senderName: prof.displayName,
        senderUsername: usr.username,
        message: text,
        createdAt: new Date().toISOString(),
        readByStaff: isStaff,
        readByUser: !isStaff,
      });
      if (db.supportMessages.length > 2000) db.supportMessages = db.supportMessages.slice(-2000);
      await saveDb(db);
      return sendJson(res, { ok: true });
    }

    // --- ADMIN ROUTES ---
    if (pathname.startsWith("/api/admin/")) {
      const db = await loadDb();
      const caller = findSessionUser(db, req);
      const callerProf = caller ? getUserProfilePayload(db, caller) : null;
      const isAdm = Boolean(callerProf && callerProf.isAdmin);
      const isHlp = Boolean(callerProf && callerProf.isHelper);
      if (!isAdm && !isHlp) return sendJson(res, { ok: false, error: "Akses ditolak." }, 403);

      if (pathname === "/api/admin/users" && req.method === "GET") {
        const cfg = await loadConfig();
        return sendJson(res, {
          ok: true,
          users: db.users.map((u) => ({ ...getUserProfilePayload(db, u), createdAt: u.createdAt || "" })),
          discordConfig: {
            hasBotToken: Boolean(cfg.discordBotToken),
            discordChannelId: cfg.discordChannelId || "",
            minDonorAmount: cfg.minDonorAmount || 2000,
          },
        });
      }

      const body = await readJsonBody(req);
      const targetLow = String(body.username || "").trim().toLowerCase();
      const target = db.users.find((u) => String(u.username || "").toLowerCase() === targetLow);

      if (pathname === "/api/admin/user/badge" && req.method === "POST") {
        if (!isAdm) return sendJson(res, { ok: false, error: "Khusus Admin." }, 403);
        if (!target) return sendJson(res, { ok: false, error: "User tidak ditemukan." }, 404);
        const key = String(body.badge || "").toLowerCase();
        const grant = Boolean(body.grant);
        if (key === "donor") target.isDonor = grant;
        else if (key === "creator") target.isCreator = grant;
        else if (key === "helper") target.isHelper = grant;
        else if (key === "vip") target.isVip = grant;
        else if (key === "admin") target.isAdmin = grant;
        await saveDb(db);
        return sendJson(res, { ok: true, testimonials: enrichTestimonials(db) });
      }

      if (pathname === "/api/admin/user/helper" && req.method === "POST") {
        if (!isAdm) return sendJson(res, { ok: false, error: "Khusus Admin." }, 403);
        if (!target) return sendJson(res, { ok: false, error: "User tidak ditemukan." }, 404);
        target.isHelper = Boolean(body.grant);
        await saveDb(db);
        return sendJson(res, { ok: true });
      }

      if (pathname === "/api/admin/user/mute" && req.method === "POST") {
        if (!target) return sendJson(res, { ok: false, error: "User tidak ditemukan." }, 404);
        const mins = Number(body.minutes || 0);
        target.mutedUntilMs = mins > 0 ? Date.now() + mins * 60 * 1000 : 0;
        await saveDb(db);
        return sendJson(res, { ok: true, testimonials: enrichTestimonials(db) });
      }

      if (pathname === "/api/admin/user/ban" && req.method === "POST") {
        if (!target) return sendJson(res, { ok: false, error: "User tidak ditemukan." }, 404);
        if (body.unban) {
          target.isBannedPermanent = false;
          target.bannedUntilMs = 0;
        } else if (body.permanent) {
          target.isBannedPermanent = true;
          if (target.lastIp && !db.bannedIps.includes(target.lastIp)) db.bannedIps.push(target.lastIp);
        } else {
          const hrs = Number(body.hours || 24);
          target.bannedUntilMs = Date.now() + hrs * 3600 * 1000;
        }
        db.sessions = db.sessions.filter((s) => String(s.username || "").toLowerCase() !== targetLow);
        await saveDb(db);
        return sendJson(res, { ok: true, testimonials: enrichTestimonials(db) });
      }

      if (pathname === "/api/admin/user/password" && req.method === "POST") {
        if (!isAdm) return sendJson(res, { ok: false, error: "Khusus Admin." }, 403);
        if (!target) return sendJson(res, { ok: false, error: "User tidak ditemukan." }, 404);
        const np = String(body.newPassword || "");
        if (np.length < 6) return sendJson(res, { ok: false, error: "Minimal 6 karakter." }, 400);
        const { salt, hash } = hashPassword(np);
        target.passwordSalt = salt;
        target.passwordHash = hash;
        await saveDb(db);
        return sendJson(res, { ok: true });
      }

      if (pathname === "/api/admin/user/delete" && req.method === "POST") {
        if (!isAdm) return sendJson(res, { ok: false, error: "Khusus Admin." }, 403);
        db.users = db.users.filter((u) => String(u.username || "").toLowerCase() !== targetLow);
        db.sessions = db.sessions.filter((s) => String(s.username || "").toLowerCase() !== targetLow);
        await saveDb(db);
        return sendJson(res, { ok: true });
      }

      if (pathname === "/api/admin/testimonial/delete" && req.method === "POST") {
        if (!isAdm) return sendJson(res, { ok: false, error: "Khusus Admin." }, 403);
        if (body.id) db.testimonials = db.testimonials.filter((t) => t.id !== body.id);
        else if (typeof body.index === "number") db.testimonials.splice(body.index, 1);
        await saveDb(db);
        return sendJson(res, { ok: true, testimonials: enrichTestimonials(db) });
      }

      if (pathname === "/api/admin/testimonial/pin" && req.method === "POST") {
        if (!isAdm) return sendJson(res, { ok: false, error: "Khusus Admin." }, 403);
        const wantPin = Boolean(body.pin);
        for (const t of db.testimonials) t.isPinned = false;
        const found = db.testimonials.find((t) => t.id === body.id) || db.testimonials[body.index];
        if (found) found.isPinned = wantPin;
        await saveDb(db);
        return sendJson(res, { ok: true, testimonials: enrichTestimonials(db) });
      }

      if (pathname === "/api/admin/discord-config" && req.method === "POST") {
        if (!isAdm) return sendJson(res, { ok: false, error: "Khusus Admin." }, 403);
        const cfg = await loadConfig();
        if (typeof body.discordBotToken === "string" && body.discordBotToken.trim()) cfg.discordBotToken = body.discordBotToken.trim();
        if (typeof body.discordChannelId === "string") cfg.discordChannelId = body.discordChannelId.trim();
        if (body.minDonorAmount) cfg.minDonorAmount = Math.max(1000, Number(body.minDonorAmount));
        await saveConfig(cfg);
        return sendJson(res, { ok: true });
      }
    }

    // --- DONATIONS ---
    if (pathname === "/api/donations/sync-discord") {
      const r = await syncDiscordDonations(true);
      return sendJson(res, { ok: true, ...r });
    }
    if (pathname === "/api/donations/status") {
      const db = await loadDb();
      const cfg = await loadConfig();
      return sendJson(res, {
        ok: true,
        minDonorAmount: cfg.minDonorAmount,
        donorCount: db.donors.length,
        donors: db.donors,
        hasDiscordBot: Boolean(cfg.discordBotToken && cfg.discordChannelId),
      });
    }

    // --- AUTOCLIP VIDEO ROUTES ---
    if (pathname === "/api/analyze") {
      const url = parsedUrl.searchParams.get("url") || "";
      const dur = Number(parsedUrl.searchParams.get("duration") || 30);
      const maxClips = Number(parsedUrl.searchParams.get("maxClips") || 6);
      const sens = parsedUrl.searchParams.get("sensitivity") || "medium";
      const result = await analyzeYouTubeVideo(url, dur, maxClips, sens);
      return sendJson(res, result);
    }

    if (pathname === "/api/scan-frames" || pathname === "/api/frame" || pathname === "/api/segment-frames") {
      return sendJson(res, { ok: true, frames: [], dataUrl: "" });
    }

    if (pathname === "/api/prepare-clip" && req.method === "POST") {
      const body = await readJsonBody(req);
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      const isDonorBoost = Boolean(usr && getUserProfilePayload(db, usr).isDonor);
      const prep = prepareClipFile({
        videoId: body.videoId,
        start: body.start,
        end: body.end,
        aspect: body.aspect,
        facecam: body.facecam,
        splitOrder: body.splitOrder,
        camRatio: body.camRatio,
        donorBoost: isDonorBoost,
      });
      return sendJson(res, { ok: true, ...prep, donorBoost: isDonorBoost });
    }

    if (pathname === "/api/clip" && req.method === "POST") {
      const body = await readJsonBody(req);
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      const isDonorBoost = Boolean(usr && getUserProfilePayload(db, usr).isDonor);
      const prep = prepareClipFile({
        videoId: body.videoId,
        start: body.start,
        end: body.end,
        aspect: body.aspect,
        facecam: body.facecam,
        splitOrder: body.splitOrder,
        camRatio: body.camRatio,
        donorBoost: isDonorBoost,
      });
      return sendVideoFile(req, res, prep.outFile, prep.fileName);
    }

    const clipMatch = pathname.match(/^\/clips\/([a-zA-Z0-9._-]+\.mp4)$/);
    if (clipMatch) {
      const filePath = path.join(CLIPS_DIR, clipMatch[1]);
      const dl = parsedUrl.searchParams.get("download") === "1" ? clipMatch[1] : null;
      return sendVideoFile(req, res, filePath, dl);
    }

    return sendJson(res, { ok: false, error: "Endpoint tidak ditemukan." }, 404);
  } catch (err) {
    console.error("[Server Error]", err);
    return sendJson(res, { ok: false, error: err?.message || "Internal server error" }, 500);
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[Website ALI Cloud Backend] Aktif di port ${PORT} | Storage: ${USE_SUPABASE ? "Supabase" : "Lokal"}`);
});
