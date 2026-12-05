/**
 * Website ALI — Vercel Serverless API (100% Gratis, 24/7, Tanpa Kartu Kredit)
 * Menggunakan Supabase (tabel public.ali_store) sebagai database permanen.
 * Menangani seluruh route /api/* langsung di Vercel.
 */

const crypto = require("crypto");

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/rest\/v1\/?$/i, "").replace(/\/+$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || "";
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);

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
// SUPABASE STORE (public.ali_store)
// =========================================================================
async function supabaseGetKey(key) {
  if (!USE_SUPABASE) return null;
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
  if (Array.isArray(rows) && rows.length > 0 && rows[0] && rows[0].data) return rows[0].data;
  return null;
}

async function supabaseSetKey(key, data) {
  if (!USE_SUPABASE) return;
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

async function loadDb() {
  const remote = await supabaseGetKey("database");
  const db = normalizeDb(remote || {});
  if (!remote && USE_SUPABASE) {
    await supabaseSetKey("database", db);
  }
  return db;
}

async function saveDb(db) {
  await supabaseSetKey("database", normalizeDb(db));
}

async function loadConfig() {
  const base = defaultConfig();
  const remote = await supabaseGetKey("config");
  const cfg = remote && typeof remote === "object" ? { ...base, ...remote } : base;
  if (!cfg.discordBotToken && process.env.DISCORD_BOT_TOKEN) cfg.discordBotToken = process.env.DISCORD_BOT_TOKEN;
  if (!cfg.discordChannelId && process.env.DISCORD_CHANNEL_ID) cfg.discordChannelId = process.env.DISCORD_CHANNEL_ID;
  if (!cfg.discordWebhookUrl && process.env.DISCORD_WEBHOOK_URL) cfg.discordWebhookUrl = process.env.DISCORD_WEBHOOK_URL;
  return cfg;
}

async function saveConfig(cfg) {
  await supabaseSetKey("config", { ...defaultConfig(), ...cfg });
}

// =========================================================================
// AUTH & PROFILE HELPERS
// =========================================================================
function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.createHash("sha256").update(`${s}:${password}`).digest("hex");
  return { salt: s, hash };
}

function verifyPassword(user, password) {
  if (!user) return false;
  const saltVal = user.salt || user.passwordSalt || "";
  if (saltVal && user.passwordHash) {
    const check = crypto.createHash("sha256").update(`${saltVal}:${password}`).digest("hex");
    if (check === user.passwordHash) return true;
  }
  if (user.passwordHash) {
    const alt1 = crypto.createHash("sha256").update(`${password}${saltVal}`).digest("hex");
    const alt2 = crypto.createHash("sha256").update(password).digest("hex");
    if (alt1 === user.passwordHash || alt2 === user.passwordHash) return true;
  }
  return false;
}

function getClientIp(req) {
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
  const isCreator = typeof user.isCreator === "boolean" ? user.isCreator : CREATOR_NAMES.has(low);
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
function parseAmountFromText(text) {
  if (!text) return 0;
  const t = String(text).replace(/[*_`~]/g, "").replace(/(\d)[,.]00\b/g, "$1");
  // Format Tako Discord: "mengirim IDR 2.000", "IDR 10.000", "IDR 100.000", "Rp 20.000", dll.
  const m1 = t.match(/(?:mengirim\s+)?(?:idr|rp\.?|sebesar|nominal|amount|total)\s*[:=]?\s*([0-9][0-9., ]{0,15}[0-9]|[0-9])/i);
  if (m1) {
    const num = parseInt(m1[1].replace(/[., ]/g, ""), 10);
    if (!isNaN(num)) return num;
  }
  const m2 = t.match(/\b(\d+(?:[.,]\d+)?)\s*(k|rb|ribu)\b/i);
  if (m2) {
    const base = parseFloat(m2[1].replace(",", "."));
    if (!isNaN(base)) return Math.round(base * 1000);
  }
  return 0;
}

async function syncDiscordDonations(db) {
  const cfg = await loadConfig();
  if (!cfg.discordBotToken || !cfg.discordChannelId) {
    return { synced: 0, grantedUsers: [], reason: "missing_config" };
  }
  try {
    const res = await fetch(`https://discord.com/api/v10/channels/${cfg.discordChannelId}/messages?limit=50`, {
      headers: { Authorization: `Bot ${cfg.discordBotToken}` },
    });
    if (!res.ok) {
      return { synced: 0, grantedUsers: [], discordStatus: res.status };
    }
    const msgs = await res.json();
    if (!Array.isArray(msgs)) return { synced: 0, grantedUsers: [] };

    let synced = 0;
    let dbDirty = false;
    const grantedUsers = [];
    const minAmt = Math.max(2000, Number(cfg.minDonorAmount || 2000));

    for (const m of msgs) {
      const chunks = [m.content || ""];
      if (Array.isArray(m.embeds)) {
        for (const em of m.embeds) {
          if (em.title) chunks.push(em.title);
          if (em.description) chunks.push(em.description);
          if (em.author && em.author.name) chunks.push(em.author.name);
          if (em.footer && em.footer.text) chunks.push(em.footer.text);
          if (Array.isArray(em.fields)) {
            for (const f of em.fields) chunks.push(f.name || "", f.value || "");
          }
        }
      }
      const cleanText = chunks.join("\n").replace(/[*`~]/g, "");
      const uMatch = cleanText.match(/\b(?:username|user|akun)\s*[:=]\s*@?([a-zA-Z0-9_.-]{1,32})/i);
      const eMatch = cleanText.match(/\bemail\s*[:=]\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
      if (!uMatch && !eMatch) continue;

      const amount = parseAmountFromText(cleanText);
      if (amount < minAmt) continue;

      const targetUserLow = uMatch ? uMatch[1].trim().toLowerCase() : "";
      const targetEmailLow = eMatch ? eMatch[1].trim().toLowerCase() : "";

      let uObj = null;
      if (targetUserLow) {
        uObj = db.users.find((u) => String(u.username || "").toLowerCase() === targetUserLow);
      }
      if (!uObj && targetEmailLow) {
        uObj = db.users.find((u) => String(u.email || "").toLowerCase() === targetEmailLow);
      }

      const donorKey = (uObj ? uObj.username : targetUserLow || targetEmailLow).toLowerCase();
      if (!donorKey) continue;

      // Jangan aktifkan ulang dari pesan donasi lama jika Admin sudah pernah melepas badge Donatur user ini
      const msgTimeMs = Date.parse(m.timestamp || "") || 0;
      if (uObj && Number(uObj.donorRevokedAt || 0) > 0 && msgTimeMs <= Number(uObj.donorRevokedAt)) {
        continue;
      }

      if (uObj && !uObj.isDonor) {
        uObj.isDonor = true;
        uObj.donorRevokedAt = 0;
        synced++;
        dbDirty = true;
        grantedUsers.push(uObj.username);
      }
      if (!db.donors.find((d) => String(d.username || "").toLowerCase() === donorKey)) {
        db.donors.push({
          username: uObj ? uObj.username : donorKey,
          totalDonated: amount,
          updatedAt: new Date().toISOString(),
        });
        dbDirty = true;
      }
    }
    if (dbDirty) await saveDb(db);
    return { synced, grantedUsers };
  } catch {
    return { synced: 0, grantedUsers: [] };
  }
}

// =========================================================================
// YOUTUBE ANALYZER (Lightweight Serverless)
// =========================================================================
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

async function analyzeYouTubeVideo(videoUrl, targetDuration = 30, maxClips = 6) {
  const videoId = extractYouTubeId(videoUrl);
  if (!videoId) throw new Error("URL YouTube tidak valid.");
  const res = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  const html = await res.text();
  const titleMatch = html.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const authorMatch = html.match(/"author"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const durMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
  const unescapeJson = (s) => { try { return JSON.parse(`"${s}"`); } catch { return s; } };

  const title = titleMatch ? unescapeJson(titleMatch[1]) : `YouTube Video (${videoId})`;
  const author = authorMatch ? unescapeJson(authorMatch[1]) : "YouTube Creator";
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
  if (durationSec <= 0 && heatmap.length > 0) {
    const last = heatmap[heatmap.length - 1];
    durationSec = Math.ceil(last.startSec + last.durationSec);
  }
  if (durationSec <= 0) durationSec = 600;

  const dur = Math.max(10, Math.min(180, Number(targetDuration) || 30));
  const count = Math.max(1, Math.min(12, Number(maxClips) || 6));
  const clips = [];

  if (heatmap.length > 0) {
    const sorted = [...heatmap].sort((a, b) => b.intensity - a.intensity);
    for (const pt of sorted) {
      if (clips.length >= count) break;
      const start = Math.max(0, Math.floor(pt.startSec - dur * 0.25));
      const end = Math.min(durationSec, start + dur);
      if (clips.some((c) => Math.abs(c.start - start) < dur * 0.65)) continue;
      clips.push({ id: `clip_${clips.length + 1}`, title: `Momen Puncak #${clips.length + 1}`, start, end, duration: Math.max(5, end - start), score: Math.round(65 + pt.intensity * 35), source: "heatmap" });
    }
  }
  if (clips.length < count) {
    const step = Math.max(dur + 5, Math.floor(durationSec / (count + 1)));
    for (let i = clips.length; i < count; i++) {
      const start = Math.min(Math.max(0, durationSec - dur), Math.max(5, (i + 1) * step - Math.floor(dur / 2)));
      const end = Math.min(durationSec, start + dur);
      if (clips.some((c) => Math.abs(c.start - start) < dur * 0.5)) continue;
      clips.push({ id: `clip_${clips.length + 1}`, title: `Highlight #${clips.length + 1}`, start, end, duration: Math.max(5, end - start), score: Math.max(70, 92 - i * 4), source: "smart-interval" });
    }
  }
  clips.sort((a, b) => b.score - a.score);
  return { ok: true, videoId, title, author, durationSec, thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, hasHeatmap: heatmap.length > 0, heatmap, chapters: [], clips };
}

// =========================================================================
// REQUEST HANDLER
// =========================================================================
function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Range");
}

function sendJson(res, obj, statusCode = 200) {
  setCors(res);
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } });
    req.on("error", () => resolve({}));
  });
}

module.exports = async function handler(req, res) {
  try {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url, `https://${req.headers.host || "localhost"}`);
    let pathname = parsedUrl.pathname;
    if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);

    if (pathname === "/api/status" || pathname === "/api") {
      return sendJson(res, {
        ok: true,
        server: "Website ALI Vercel Serverless API",
        storage: USE_SUPABASE ? "supabase" : "unconfigured",
        hasYtDlp: false,
        hasFfmpeg: false,
        canExportMp4: false,
        hasAuthDb: USE_SUPABASE,
      });
    }

    if (!USE_SUPABASE && pathname.startsWith("/api/") && pathname !== "/api/analyze") {
      return sendJson(res, { ok: false, error: "SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum diatur di Environment Variables Vercel." }, 500);
    }

    // --- AUTH REGISTER ---
    if (pathname === "/api/auth/register" && req.method === "POST") {
      const body = await readBody(req);
      const u = String(body.username || "").trim().replace(/^@+/, "").trim();
      const e = String(body.email || "").trim();
      const p = String(body.password || "");
      if (!u || !e || !p) return sendJson(res, { ok: false, error: "Semua kolom harus diisi dulu ya!" }, 400);
      if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(u)) return sendJson(res, { ok: false, error: "Username harus 3-24 karakter (huruf, angka, titik, _ atau -)." }, 400);
      if (!e.includes("@")) return sendJson(res, { ok: false, error: "Format email tidak valid!" }, 400);
      if (p.length < 6) return sendJson(res, { ok: false, error: "Password minimal 6 karakter!" }, 400);

      const db = await loadDb();
      const clientIp = getClientIp(req);
      if ((db.bannedIps || []).includes(clientIp)) return sendJson(res, { ok: false, error: "IP kamu telah dibanned permanen dari server ini." }, 403);
      if (db.users.find((x) => String(x.username || "").toLowerCase() === u.toLowerCase())) return sendJson(res, { ok: false, error: "Username sudah dipakai akun lain!" }, 409);

      const { salt, hash } = hashPassword(p);
      const newUser = {
        username: u,
        displayName: u,
        email: e,
        avatar: "",
        passwordSalt: salt,
        passwordHash: hash,
        isAdmin: u.toLowerCase() === "aliluther",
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
      return sendJson(res, { ok: true, token, ...getUserProfilePayload(db, newUser) });
    }

    // --- AUTH LOGIN ---
    if (pathname === "/api/auth/login" && req.method === "POST") {
      const body = await readBody(req);
      const u = String(body.username || "").trim().replace(/^@+/, "").trim().toLowerCase();
      const p = String(body.password || "");
      const db = await loadDb();
      const usr = db.users.find((x) => String(x.username || "").toLowerCase() === u || String(x.email || "").toLowerCase() === u);
      if (!usr) return sendJson(res, { ok: false, code: "USER_NOT_FOUND", error: "Akun / Username tidak ditemukan! Pastikan penulisan benar atau daftar akun dulu di Website ALI." }, 404);
      if (!verifyPassword(usr, p)) return sendJson(res, { ok: false, code: "WRONG_PASSWORD", error: "Password salah! Silakan periksa kembali password kamu." }, 401);
      const ban = getBanState(usr);
      if (ban.banned) return sendJson(res, { ok: false, banned: true, permanent: ban.permanent, bannedUntil: ban.bannedUntil, bannedUntilMs: ban.bannedUntilMs, error: ban.reasonText }, 403);

      usr.lastIp = getClientIp(req);
      const token = crypto.randomBytes(24).toString("hex");
      db.sessions.push({ token, username: usr.username, createdAt: new Date().toISOString() });
      await saveDb(db);
      return sendJson(res, { ok: true, token, ...getUserProfilePayload(db, usr) });
    }

    // --- AUTH ME ---
    if (pathname === "/api/auth/me") {
      const db = await loadDb();
      await syncDiscordDonations(db);
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, authenticated: false }, 401);
      const ban = getBanState(usr);
      if (ban.banned) {
        db.sessions = db.sessions.filter((s) => String(s.username || "").toLowerCase() !== String(usr.username || "").toLowerCase());
        await saveDb(db);
        return sendJson(res, { ok: false, authenticated: false, banned: true, permanent: ban.permanent, bannedUntil: ban.bannedUntil, bannedUntilMs: ban.bannedUntilMs, error: ban.reasonText }, 403);
      }
      return sendJson(res, { ok: true, authenticated: true, ...getUserProfilePayload(db, usr) });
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

    // --- ACCOUNT PROFILE / PASSWORD / BLOCK ---
    if (pathname === "/api/account/profile" && req.method === "POST") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Harus login dulu!" }, 401);
      const body = await readBody(req);
      if (typeof body.displayName === "string" && body.displayName.trim()) usr.displayName = body.displayName.trim().slice(0, 32);
      if (typeof body.avatar === "string") usr.avatar = body.avatar.slice(0, 600000);
      await saveDb(db);
      return sendJson(res, { ok: true, ...getUserProfilePayload(db, usr), testimonials: enrichTestimonials(db) });
    }

    if (pathname === "/api/account/password" && req.method === "POST") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Harus login dulu!" }, 401);
      const body = await readBody(req);
      if (!verifyPassword(usr, String(body.oldPassword || ""))) return sendJson(res, { ok: false, error: "Password lama salah!" }, 400);
      const np = String(body.newPassword || "");
      if (np.length < 6) return sendJson(res, { ok: false, error: "Password baru minimal 6 karakter!" }, 400);
      const { salt, hash } = hashPassword(np);
      usr.passwordSalt = salt;
      usr.passwordHash = hash;
      await saveDb(db);
      return sendJson(res, { ok: true });
    }

    if (pathname === "/api/account/block" && req.method === "POST") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Harus login dulu!" }, 401);
      const body = await readBody(req);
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

    // --- CHAT PUBLIC / TESTIMONIALS ---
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
      const body = await readBody(req);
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
            threadsMap.set(mLow, { username: mUser, displayName: uObj?.displayName || mUser, avatar: uObj?.avatar || "", lastMessage: "", lastAt: "", lastRole: "user", unread: 0 });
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
        outMsgs.push({ id: m.id, username: m.username, senderRole: mRole, isStaff: mStaff, senderName: m.senderName || (mStaff ? "Admin / Helper" : mUser), senderUsername: m.senderUsername || "", message: m.message, createdAt: m.createdAt });
        if (!peek) {
          if (isStaff && !mStaff && !m.readByStaff) { m.readByStaff = true; changed = true; }
          if (!isStaff && mStaff && !m.readByUser) { m.readByUser = true; changed = true; }
        }
      }
      if (changed) await saveDb(db);
      const threads = isStaff ? [...threadsMap.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt))) : [];
      return sendJson(res, { ok: true, isStaff, username: usr.username, selectedUser: selUser, threads, staffRoom, messages: outMsgs.slice(-400), unreadTotal });
    }

    if (pathname === "/api/support/messages" && req.method === "POST") {
      const db = await loadDb();
      const usr = findSessionUser(db, req);
      if (!usr) return sendJson(res, { ok: false, error: "Login diperlukan untuk Chat Admin." }, 401);
      const prof = getUserProfilePayload(db, usr);
      const isStaff = prof.isAdmin || prof.isHelper;
      const body = await readBody(req);
      const text = String(body.message || "").trim().slice(0, 1000);
      if (!text) return sendJson(res, { ok: false, error: "Pesan tidak boleh kosong." }, 400);
      const targetUser = isStaff
        ? String(body.toUser || body.targetUser || body.username || "__staff__").trim() || "__staff__"
        : usr.username;
      if (!isStaff && targetUser === "__staff__") {
        return sendJson(res, { ok: false, error: "Akses khusus Admin & Helper." }, 403);
      }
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
          discordConfig: { hasBotToken: Boolean(cfg.discordBotToken), discordChannelId: cfg.discordChannelId || "", minDonorAmount: cfg.minDonorAmount || 2000 },
        });
      }

      const body = await readBody(req);
      const targetLow = String(body.username || "").trim().toLowerCase();
      const target = db.users.find((u) => String(u.username || "").toLowerCase() === targetLow);

      if (pathname === "/api/admin/user/badge" && req.method === "POST") {
        if (!isAdm) return sendJson(res, { ok: false, error: "Khusus Admin." }, 403);
        if (!target) return sendJson(res, { ok: false, error: "User tidak ditemukan." }, 404);
        const key = String(body.badgeType || body.badge || "").trim().toLowerCase();
        const grant = Boolean(body.grant);
        if (key === "donor") {
          target.isDonor = grant;
          if (grant) {
            target.donorRevokedAt = 0;
            if (!db.donors.find((d) => String(d.username || "").toLowerCase() === targetLow)) {
              db.donors.push({ username: target.username, totalDonated: 2000, updatedAt: new Date().toISOString() });
            }
          } else {
            target.donorRevokedAt = Date.now();
            db.donors = db.donors.filter((d) => String(d.username || "").toLowerCase() !== targetLow);
          }
        } else if (key === "creator") {
          target.isCreator = grant;
        } else if (key === "helper") {
          target.isHelper = grant;
        } else if (key === "vip") {
          target.isVip = grant;
        } else if (key === "admin") {
          target.isAdmin = grant;
        } else {
          return sendJson(res, { ok: false, error: "Jenis badge tidak valid." }, 400);
        }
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
        const dur = String(body.duration || "").toLowerCase();
        const isUnban = body.unban === true || body.ban === false || dur === "unban";
        if (isUnban) {
          target.isBannedPermanent = false;
          target.bannedUntilMs = 0;
        } else if (body.permanent === true || dur === "permanent") {
          target.isBannedPermanent = true;
          target.bannedUntilMs = 0;
          if (target.lastIp && !db.bannedIps.includes(target.lastIp)) db.bannedIps.push(target.lastIp);
          db.testimonials = db.testimonials.filter((t) => String(t.username || t.name || "").toLowerCase() !== targetLow);
        } else {
          const daysMap = { "1d": 1, "3d": 3, "7d": 7, "30d": 30 };
          const hrs = daysMap[dur] ? daysMap[dur] * 24 : Number(body.hours || 24);
          target.isBannedPermanent = false;
          target.bannedUntilMs = Date.now() + hrs * 3600 * 1000;
          db.testimonials = db.testimonials.filter((t) => String(t.username || t.name || "").toLowerCase() !== targetLow);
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
      const db = await loadDb();
      const r = await syncDiscordDonations(db);
      return sendJson(res, { ok: true, ...r });
    }
    if (pathname === "/api/donations/status") {
      const db = await loadDb();
      const cfg = await loadConfig();
      return sendJson(res, { ok: true, minDonorAmount: cfg.minDonorAmount, donorCount: db.donors.length, donors: db.donors, hasDiscordBot: Boolean(cfg.discordBotToken && cfg.discordChannelId) });
    }

    // --- YOUTUBE ANALYZER ---
    if (pathname === "/api/analyze") {
      const url = parsedUrl.searchParams.get("url") || "";
      const dur = Number(parsedUrl.searchParams.get("duration") || 30);
      const maxClips = Number(parsedUrl.searchParams.get("maxClips") || 6);
      const result = await analyzeYouTubeVideo(url, dur, maxClips);
      return sendJson(res, result);
    }

    if (pathname === "/api/scan-frames" || pathname === "/api/frame" || pathname === "/api/segment-frames") {
      return sendJson(res, { ok: true, frames: [], dataUrl: "" });
    }

    if (pathname === "/api/prepare-clip" || pathname === "/api/clip") {
      return sendJson(res, { ok: false, error: "Render MP4 otomatis membutuhkan engine FFmpeg & yt-dlp (mode preview YouTube tetap aktif)." }, 503);
    }

    return sendJson(res, { ok: false, error: "Endpoint tidak ditemukan." }, 404);
  } catch (err) {
    console.error("[Vercel API Error]", err);
    return sendJson(res, { ok: false, error: err?.message || "Internal server error" }, 500);
  }
};
