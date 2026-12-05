(() => {
  "use strict";

  const API_BASE =
    (typeof window !== "undefined" && window.ALI_API_BASE
      ? String(window.ALI_API_BASE).replace(/\/+$/, "")
      : "") ||
    (window.location.protocol.startsWith("http")
      ? ""
      : "http://localhost:8765");

  const IS_LOCAL_HOST =
    window.location.protocol === "file:" ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";

  let CLIP_ENGINE_BASE =
    IS_LOCAL_HOST
      ? API_BASE
      : (typeof window !== "undefined" && window.ALI_CLIP_ENGINE_BASE
          ? String(window.ALI_CLIP_ENGINE_BASE).replace(/\/+$/, "")
          : "http://127.0.0.1:8765");

  const state = {
    mode: "youtube", // 'youtube' | 'local'
    serverOnline: false,
    canExportMp4: false,
    hasYtDlp: false,
    hasFfmpeg: false,

    videoId: null,
    videoUrl: "",
    title: "",
    author: "",
    duration: 0,
    thumbnail: "",
    sourceMethod: "",
    heatmap: [],
    clips: [],
    activeClipId: null,
    sortBy: "score",

    targetDuration: 30, // 0..180 (0 = auto)
    maxClips: 3,
    userIsDonor: false,
    userIsAdmin: false,
    userIsHelper: false,
    currentUsername: "",
    currentEmail: "",
    pendingAuthAction: null,
    sensitivity: "medium",
    aspect: "9:16",          // '9:16' | '16:9' | '1:1'
    contentCategory: "gameplay", // 'gameplay' | 'podcast'
    gameplayScreens: "2",    // '1' (Fokus Game) | '2' (Facecam & Gameplay)
    podcastScreens: "1",     // '1' (1 Layar Auto-Tracking Wajah Smooth)
    splitOrder: "cam-top",   // 'cam-top' | 'game-top'
    camRatio: 0.38,
    facecam: { x: 0.02, y: 0.65, w: 0.28, h: 0.30 },
    facecamZoneLabel: "Kiri Bawah",

    isRendering: false,
    renderTimer: null,
    renderStartTime: 0,

    // Playback state
    usingFinalVideo: false,
    ytPlayer: null,
    ytPlayerReady: false,
    isPlaying: false,
    playbackTimer: null,

    // Local upload scratch
    localObjectUrl: null,
  };

  const el = {
    serverStatusPill: document.getElementById("serverStatusPill"),
    serverStatusText: document.getElementById("serverStatusText"),
    btnToolsInfo: document.getElementById("btnToolsInfo"),

    modeTabs: document.querySelectorAll(".mode-tab"),
    panelYoutube: document.getElementById("panelYoutube"),
    panelLocal: document.getElementById("panelLocal"),

    youtubeUrlInput: document.getElementById("youtubeUrlInput"),
    btnPasteUrl: document.getElementById("btnPasteUrl"),
    btnAnalyze: document.getElementById("btnAnalyze"),
    analyzeSpinner: document.getElementById("analyzeSpinner"),
    analyzeBtnText: document.getElementById("analyzeBtnText"),
    sampleChips: document.querySelectorAll(".chip-sample"),

    dropZone: document.getElementById("dropZone"),
    localFileInput: document.getElementById("localFileInput"),
    btnChooseLocal: document.getElementById("btnChooseLocal"),
    localFileName: document.getElementById("localFileName"),

    durationSlider: document.getElementById("durationSlider"),
    durationNumber: document.getElementById("durationNumber"),
    durationBadge: document.getElementById("durationBadge"),
    durationPresets: document.getElementById("durationPresets"),
    maxClipsSelect: document.getElementById("maxClipsSelect"),
    sensitivitySelect: document.getElementById("sensitivitySelect"),
    aspectSelect: document.getElementById("aspectSelect"),
    contentCategoryField: document.getElementById("contentCategoryField"),
    btnCatGameplay: document.getElementById("btnCatGameplay"),
    btnCatPodcast: document.getElementById("btnCatPodcast"),
    gameplayOptionsWrap: document.getElementById("gameplayOptionsWrap"),
    btnGame1Screen: document.getElementById("btnGame1Screen"),
    btnGame2Screen: document.getElementById("btnGame2Screen"),
    facecamOrderSubWrap: document.getElementById("facecamOrderSubWrap"),
    btnSetupCamTop: document.getElementById("btnSetupCamTop"),
    btnSetupGameTop: document.getElementById("btnSetupGameTop"),
    podcastOptionsWrap: document.getElementById("podcastOptionsWrap"),
    btnPod1Screen: document.getElementById("btnPod1Screen"),
    btnPod2Screen: document.getElementById("btnPod2Screen"),
    landscapeModeNotice: document.getElementById("landscapeModeNotice"),
    rstep2Title: document.getElementById("rstep2Title"),
    rstep2Sub: document.getElementById("rstep2Sub"),

    // Render Loading Screen
    renderScreen: document.getElementById("renderScreen"),
    renderCard: document.getElementById("renderCard"),
    renderDonorBoostBanner: document.getElementById("renderDonorBoostBanner"),
    renderSubTag: document.getElementById("renderSubTag"),
    renderPctBig: document.getElementById("renderPctBig"),
    renderTitle: document.getElementById("renderTitle"),
    renderDetail: document.getElementById("renderDetail"),
    renderBarFill: document.getElementById("renderBarFill"),
    renderClipCounter: document.getElementById("renderClipCounter"),
    renderElapsed: document.getElementById("renderElapsed"),
    rstep1: document.getElementById("rstep1"),
    rstep2: document.getElementById("rstep2"),
    rstep3: document.getElementById("rstep3"),
    rstep3Sub: document.getElementById("rstep3Sub"),
    renderClipPills: document.getElementById("renderClipPills"),

    // Final Read-Only Results Section
    studioSection: document.getElementById("studioSection"),
    metaThumb: document.getElementById("metaThumb"),
    metaTitle: document.getElementById("metaTitle"),
    metaAuthor: document.getElementById("metaAuthor"),
    metaDuration: document.getElementById("metaDuration"),
    metaMethodBadge: document.getElementById("metaMethodBadge"),
    metaLayoutBadge: document.getElementById("metaLayoutBadge"),
    btnDownloadAllMp4: document.getElementById("btnDownloadAllMp4"),
    btnNewAutoClip: document.getElementById("btnNewAutoClip"),

    heatmapCanvas: document.getElementById("heatmapCanvas"),
    axisMid: document.getElementById("axisMid"),
    axisEnd: document.getElementById("axisEnd"),

    clipCountBadge: document.getElementById("clipCountBadge"),
    clipsList: document.getElementById("clipsList"),
    sortBtns: document.querySelectorAll(".sort-btn"),

    activeClipRank: document.getElementById("activeClipRank"),
    activeClipCategoryBadge: document.getElementById("activeClipCategoryBadge"),
    activeClipScore: document.getElementById("activeClipScore"),
    activeClipRange: document.getElementById("activeClipRange"),
    activeClipFileBadge: document.getElementById("activeClipFileBadge"),
    activeClipTitleDisplay: document.getElementById("activeClipTitleDisplay"),

    videoStage: document.getElementById("videoStage"),
    finalVideoWrapper: document.getElementById("finalVideoWrapper"),
    finalVideoEl: document.getElementById("finalVideoEl"),
    ytPlayerWrapper: document.getElementById("ytPlayerWrapper"),
    safeZoneOverlay: document.getElementById("safeZoneOverlay"),
    btnMuteToggle: document.getElementById("btnMuteToggle"),

    btnPlayToggle: document.getElementById("btnPlayToggle"),
    btnReplayClip: document.getElementById("btnReplayClip"),
    clipProgressTrack: document.getElementById("clipProgressTrack"),
    clipProgressFill: document.getElementById("clipProgressFill"),
    clipCurrentTime: document.getElementById("clipCurrentTime"),
    clipTotalTime: document.getElementById("clipTotalTime"),
    toggleAutoLoop: document.getElementById("toggleAutoLoop"),

    btnDownloadClip: document.getElementById("btnDownloadClip"),
    btnCopyTimestampLink: document.getElementById("btnCopyTimestampLink"),
    exportStatusNote: document.getElementById("exportStatusNote"),

    toolsModal: document.getElementById("toolsModal"),
    btnCloseModal: document.getElementById("btnCloseModal"),
    btnOkModal: document.getElementById("btnOkModal"),
    btnRefreshStatus: document.getElementById("btnRefreshStatus"),
    modalServerState: document.getElementById("modalServerState"),
    modalYtdlpState: document.getElementById("modalYtdlpState"),
    modalFfmpegState: document.getElementById("modalFfmpegState"),

    toastContainer: document.getElementById("toastContainer"),

    ovSupportAutoClip: document.getElementById("ovSupportAutoClip"),
    btnCloseSupportAc: document.getElementById("btnCloseSupportAc"),
    acSupportCopyWrap: document.getElementById("acSupportCopyWrap"),
    btnAcCopyUser: document.getElementById("btnAcCopyUser"),
    acSupportAgree: document.getElementById("acSupportAgree"),
    acSupportTermsAgree: document.getElementById("acSupportTermsAgree"),
    btnAcSupportNow: document.getElementById("btnAcSupportNow"),
    btnAcSupportCancel: document.getElementById("btnAcSupportCancel"),

    ovAuthModalAc: document.getElementById("ovAuthModalAc"),
    btnCloseAuthAc: document.getElementById("btnCloseAuthAc"),
    ovLocalEngineModal: document.getElementById("ovLocalEngineModal"),
    btnCloseLocalEngineModal: document.getElementById("btnCloseLocalEngineModal"),
    leLockedUserTag: document.getElementById("leLockedUserTag"),
    btnCopyLeUser: document.getElementById("btnCopyLeUser"),
    btnSwitchToLocalUploadFromModal: document.getElementById("btnSwitchToLocalUploadFromModal"),
    btnRecheckLocalEngine: document.getElementById("btnRecheckLocalEngine"),
    acAuthTitle: document.getElementById("acAuthTitle"),
    acAuthLoginPane: document.getElementById("acAuthLoginPane"),
    acAuthDaftarPane: document.getElementById("acAuthDaftarPane"),
    acLoginUser: document.getElementById("acLoginUser"),
    acLoginPass: document.getElementById("acLoginPass"),
    btnAcLoginSubmit: document.getElementById("btnAcLoginSubmit"),
    linkAcToDaftar: document.getElementById("linkAcToDaftar"),
    acDaftarUser: document.getElementById("acDaftarUser"),
    acDaftarEmail: document.getElementById("acDaftarEmail"),
    acDaftarPass: document.getElementById("acDaftarPass"),
    btnAcDaftarSubmit: document.getElementById("btnAcDaftarSubmit"),
    linkAcToLogin: document.getElementById("linkAcToLogin"),
  };

  // --- Utilities ---
  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(rem)}` : `${pad(m)}:${pad(rem)}`;
  }

  function formatSizeMb(bytes) {
    if (!bytes) return "";
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function extractYouTubeId(input) {
    if (!input) return null;
    const trimmed = input.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    const patterns = [
      /(?:youtube\.com\/watch\?.*v=)([a-zA-Z0-9_-]{11})/,
      /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
      /(?:youtube\.com\/live\/)([a-zA-Z0-9_-]{11})/,
      /(?:youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
      /(?:youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
    ];
    for (const rx of patterns) {
      const m = trimmed.match(rx);
      if (m) return m[1];
    }
    return null;
  }

  function showToast(msg, type = "info") {
    const t = document.createElement("div");
    t.className = `toast ${type === "success" ? "toast-success" : type === "error" ? "toast-error" : ""}`;
    t.textContent = msg;
    el.toastContainer.appendChild(t);
    setTimeout(() => {
      t.style.opacity = "0";
      t.style.transform = "translateY(8px)";
      t.style.transition = "all 0.2s ease";
      setTimeout(() => t.remove(), 220);
    }, 3600);
  }

  function clampDuration(val) {
    const n = Math.round(Number(val));
    if (Number.isNaN(n)) return 30;
    return Math.min(180, Math.max(0, n));
  }

  function needsSupportUpgrade() {
    if (state.userIsDonor) return false;
    const dur = Number(state.targetDuration) || 0;
    const cnt = Number(el.maxClipsSelect ? el.maxClipsSelect.value : state.maxClips) || 3;
    return dur > 60 || cnt > 6;
  }

  function syncAccessCtaUI() {
    if (!el.btnAnalyze || state.isRendering) return;
    const locked = needsSupportUpgrade();
    el.btnAnalyze.classList.toggle("btn-support", locked);
    el.btnAnalyze.classList.toggle("btn-primary", !locked);
    if (el.analyzeBtnText) {
      el.analyzeBtnText.textContent = locked ? "💛 SUPPORT" : "✨ Auto Klip Sekarang";
    }
  }

  function syncDurationUI(val) {
    const v = clampDuration(val);
    state.targetDuration = v;
    el.durationSlider.value = String(v);
    el.durationNumber.value = String(v);
    el.durationBadge.textContent = v === 0 ? "Auto (15–60d)" : `${v} detik`;
    el.durationPresets.querySelectorAll(".pill").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.dur) === v);
    });
    syncAccessCtaUI();
  }

  function getEffectiveRenderAspect() {
    if (state.aspect === "16:9") return "16:9";
    if (state.aspect === "1:1") return "1:1";
    if (state.contentCategory === "podcast") {
      return "9:16-podcast-1";
    }
    return state.gameplayScreens === "1" ? "9:16-game-only" : "9:16-split";
  }

  function syncSetupAspectUI() {
    state.aspect = el.aspectSelect.value;
    const isLandscape = state.aspect === "16:9";
    const isGameplay = state.contentCategory === "gameplay";
    const isPodcast = state.contentCategory === "podcast";

    if (el.contentCategoryField) el.contentCategoryField.classList.toggle("hidden", isLandscape);
    if (el.landscapeModeNotice) el.landscapeModeNotice.classList.toggle("hidden", !isLandscape);
    if (el.gameplayOptionsWrap) el.gameplayOptionsWrap.classList.toggle("hidden", isLandscape || !isGameplay);
    if (el.podcastOptionsWrap) el.podcastOptionsWrap.classList.toggle("hidden", isLandscape || !isPodcast);
    if (el.facecamOrderSubWrap) el.facecamOrderSubWrap.classList.toggle("hidden", state.gameplayScreens !== "2");

    if (el.btnCatGameplay) el.btnCatGameplay.classList.toggle("active", isGameplay);
    if (el.btnCatPodcast) el.btnCatPodcast.classList.toggle("active", isPodcast);
    if (el.btnGame1Screen) el.btnGame1Screen.classList.toggle("active", state.gameplayScreens === "1");
    if (el.btnGame2Screen) el.btnGame2Screen.classList.toggle("active", state.gameplayScreens === "2");
    if (el.btnPod1Screen) el.btnPod1Screen.classList.toggle("active", state.podcastScreens === "1");
    if (el.btnPod2Screen) el.btnPod2Screen.classList.toggle("active", state.podcastScreens === "2");
    if (el.btnSetupCamTop) el.btnSetupCamTop.classList.toggle("active", state.splitOrder !== "game-top");
    if (el.btnSetupGameTop) el.btnSetupGameTop.classList.toggle("active", state.splitOrder === "game-top");
  }

  function applyStageAspectClass() {
    const eff = getEffectiveRenderAspect();
    el.videoStage.classList.remove("aspect-9-16", "aspect-9-16-blur", "aspect-9-16-split", "aspect-16-9", "aspect-1-1");
    if (eff === "9:16-split") {
      el.videoStage.classList.add("aspect-9-16-split");
      el.safeZoneOverlay.textContent = state.splitOrder === "game-top"
        ? "MP4 FINAL • GAME ATAS / CAM BAWAH"
        : "MP4 FINAL • CAM ATAS / GAME BAWAH";
    } else if (eff === "9:16-podcast-2") {
      el.videoStage.classList.add("aspect-9-16-split");
      el.safeZoneOverlay.textContent = "MP4 FINAL • PODCAST 2 LAYAR";
    } else if (eff === "9:16-podcast-1") {
      el.videoStage.classList.add("aspect-9-16");
      el.safeZoneOverlay.textContent = "MP4 FINAL • PODCAST PEMBICARA";
    } else if (eff === "9:16-game-only") {
      el.videoStage.classList.add("aspect-9-16");
      el.safeZoneOverlay.textContent = "MP4 FINAL • 1 LAYAR GAMEPLAY";
    } else if (eff === "16:9") {
      el.videoStage.classList.add("aspect-16-9");
      el.safeZoneOverlay.textContent = "MP4 FINAL • 16:9 ASLI";
    } else {
      el.videoStage.classList.add("aspect-1-1");
      el.safeZoneOverlay.textContent = "MP4 FINAL • 1:1 SQUARE";
    }
  }

  function setBusyControls(busy) {
    state.isRendering = busy;
    el.btnAnalyze.disabled = busy;
    el.analyzeSpinner.classList.toggle("hidden", !busy);
    if (busy) {
      el.analyzeBtnText.textContent = "Sedang Merender...";
    } else {
      syncAccessCtaUI();
    }
  }

  // --- Cinematic Render Loading Screen Controller ---
  function setStepState(stepEl, status, stateText) {
    stepEl.classList.remove("active", "done");
    const iconEl = stepEl.querySelector(".rstep-icon");
    const stateEl = stepEl.querySelector(".rstep-state");
    if (status === "active") {
      stepEl.classList.add("active");
      stateEl.textContent = stateText || "Memproses...";
    } else if (status === "done") {
      stepEl.classList.add("done");
      iconEl.textContent = "✓";
      stateEl.textContent = stateText || "Selesai";
    } else {
      stateEl.textContent = stateText || "Menunggu";
    }
  }

  function startRenderScreen(title, detail) {
    pauseActivePlayer();
    el.studioSection.classList.add("hidden");
    el.renderScreen.classList.remove("hidden");

    const isDonor = !!state.userIsDonor;
    if (el.renderCard) el.renderCard.classList.toggle("donor-boost", isDonor);
    if (el.renderDonorBoostBanner) el.renderDonorBoostBanner.classList.toggle("hidden", !isDonor);
    if (el.renderSubTag) el.renderSubTag.textContent = isDonor ? "BOOST +25%" : "RENDERING";

    el.rstep1.querySelector(".rstep-icon").textContent = "1";
    el.rstep2.querySelector(".rstep-icon").textContent = "2";
    el.rstep3.querySelector(".rstep-icon").textContent = "3";
    setStepState(el.rstep1, "pending", "Menunggu");
    setStepState(el.rstep2, "pending", "Menunggu");
    setStepState(el.rstep3, "pending", "Menunggu");
    el.renderClipPills.innerHTML = "";

    updateRenderProgress(3, title, detail, "Memulai pipeline...");
    state.renderStartTime = Date.now();
    if (state.renderTimer) clearInterval(state.renderTimer);
    el.renderElapsed.textContent = "00:00";
    state.renderTimer = setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - state.renderStartTime) / 1000);
      el.renderElapsed.textContent = formatTime(elapsedSec);
    }, 500);

    el.renderScreen.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function updateRenderProgress(pct, title, detail, counterText) {
    const p = Math.min(100, Math.max(0, Math.round(pct)));
    el.renderPctBig.textContent = `${p}%`;
    el.renderBarFill.style.width = `${p}%`;
    if (title) el.renderTitle.textContent = title;
    if (detail) el.renderDetail.textContent = detail;
    if (counterText) el.renderClipCounter.textContent = counterText;
  }

  function renderClipPillsProgress(clips, currentIdx) {
    el.renderClipPills.innerHTML = "";
    clips.forEach((c, idx) => {
      const span = document.createElement("span");
      const isDone = c.mp4Status === "ready";
      const isNow = idx === currentIdx && !isDone;
      span.className = `rclip-pill ${isDone ? "done" : isNow ? "rendering" : ""}`;
      span.textContent = isDone
        ? `✓ Klip #${idx + 1} (${formatSizeMb(c.sizeBytes) || "MP4"})`
        : isNow
        ? `⚙ Render Klip #${idx + 1}...`
        : `• Klip #${idx + 1}`;
      el.renderClipPills.appendChild(span);
    });
  }

  function stopRenderScreen() {
    if (state.renderTimer) {
      clearInterval(state.renderTimer);
      state.renderTimer = null;
    }
    el.renderScreen.classList.add("hidden");
  }

  function getEngineHeaders(extra = {}) {
    const h = { ...extra };
    const u = state.currentUsername || localStorage.getItem("ali_current_user") || "";
    const tok = localStorage.getItem("ali_auth_token") || "";
    if (u) h["X-Ali-User"] = u;
    if (tok) h["Authorization"] = `Bearer ${tok}`;
    return h;
  }

  function openLocalEngineModal() {
    if (!el.ovLocalEngineModal) return;
    const u = state.currentUsername || localStorage.getItem("ali_current_user") || "username";
    if (el.leLockedUserTag) el.leLockedUserTag.textContent = `@${u}`;
    el.ovLocalEngineModal.classList.remove("hidden");
  }

  function closeLocalEngineModal() {
    if (el.ovLocalEngineModal) el.ovLocalEngineModal.classList.add("hidden");
  }

  // --- Server Status Check ---
  async function checkServerStatus() {
    const candidates = IS_LOCAL_HOST
      ? [CLIP_ENGINE_BASE]
      : [...new Set([CLIP_ENGINE_BASE, "http://127.0.0.1:8765", "http://localhost:8765"].filter(Boolean))];

    let connected = false;
    for (const base of candidates) {
      try {
        const res = await fetch(`${base}/api/status`, { cache: "no-store" });
        if (!res.ok) continue;
        const data = await res.json();
        if (data && data.ok) {
          CLIP_ENGINE_BASE = base;
          state.serverOnline = true;
          state.hasYtDlp = !!data.hasYtDlp;
          state.hasFfmpeg = !!data.hasFfmpeg;
          state.canExportMp4 = !!data.canExportMp4;
          if (IS_LOCAL_HOST && data.lockedOwner && !localStorage.getItem("ali_current_user")) {
            localStorage.setItem("ali_current_user", data.lockedOwner);
            state.currentUsername = data.lockedOwner;
            if (data.lockedToken) localStorage.setItem("ali_auth_token", data.lockedToken);
            localStorage.setItem("ali_is_donor", data.lockedDonor ? "1" : "0");
            state.userIsDonor = !!data.lockedDonor;
          }
          connected = true;
          break;
        }
      } catch {}
    }
    if (!connected) {
      state.serverOnline = false;
      state.hasYtDlp = false;
      state.hasFfmpeg = false;
      state.canExportMp4 = false;
    }

    if (el.serverStatusPill && el.serverStatusText) {
      el.serverStatusPill.classList.remove("status-checking", "status-online", "status-offline");
      if (state.serverOnline) {
        el.serverStatusPill.classList.add("status-online");
        el.serverStatusText.textContent = state.canExportMp4
          ? "Engine Aktif • Auto Render MP4 Siap"
          : "Engine Aktif • Butuh yt-dlp/FFmpeg";
      } else {
        el.serverStatusPill.classList.add("status-offline");
        el.serverStatusText.textContent = IS_LOCAL_HOST
          ? "Server Offline (Jalankan START_AUTOCLIP.bat)"
          : "Local Engine PC Belum Aktif (Jalankan START_AUTOCLIP.bat di PC kamu / pakai Upload Lokal)";
      }
    }

    if (el.modalServerState) {
      el.modalServerState.textContent = state.serverOnline ? "Aktif (localhost:8765)" : "Offline";
      el.modalServerState.className = state.serverOnline ? "tag-ok" : "tag-warn";
    }
    if (el.modalYtdlpState) {
      el.modalYtdlpState.textContent = state.hasYtDlp ? "Terpasang" : "Belum Terpasang";
      el.modalYtdlpState.className = state.hasYtDlp ? "tag-ok" : "tag-warn";
    }
    if (el.modalFfmpegState) {
      el.modalFfmpegState.textContent = state.hasFfmpeg ? "Terpasang" : "Belum Terpasang";
      el.modalFfmpegState.className = state.hasFfmpeg ? "tag-ok" : "tag-warn";
    }
  }

  async function syncAutoClipUserRole() {
    state.currentUsername = localStorage.getItem("ali_current_user") || "";
    state.currentEmail = localStorage.getItem("ali_email") || "";
    state.userIsAdmin = localStorage.getItem("ali_is_admin") === "1";
    state.userIsDonor = localStorage.getItem("ali_is_donor") === "1";
    state.userIsHelper = localStorage.getItem("ali_is_helper") === "1";

    const prevDonor = !!state.userIsDonor;
    const tok = localStorage.getItem("ali_auth_token") || "";
    if (tok) {
      try {
        const res = await fetch(`${API_BASE}/api/auth/me`, {
          headers: { Authorization: "Bearer " + tok },
          cache: "no-store",
        });
        if (res.ok) {
          const data = await res.json();
          if (data.ok && data.username) {
            state.currentUsername = data.username;
            state.currentEmail = data.email || "";
            state.userIsAdmin = !!data.isAdmin;
            state.userIsDonor = !!data.isDonor;
            state.userIsHelper = !!data.isHelper;
            localStorage.setItem("ali_current_user", data.username);
            if (data.email) localStorage.setItem("ali_email", data.email);
            localStorage.setItem("ali_is_admin", data.isAdmin ? "1" : "0");
            localStorage.setItem("ali_is_donor", data.isDonor ? "1" : "0");
            localStorage.setItem("ali_is_helper", data.isHelper ? "1" : "0");
            if (!prevDonor && state.userIsDonor && state.currentUsername) {
              showToast("👑 Support diterima! Badge & akses Donatur otomatis aktif!", "success");
            }
          }
        } else if (res.status === 401 || res.status === 403) {
          const hadUser = !!state.currentUsername;
          state.currentUsername = "";
          state.currentEmail = "";
          state.userIsAdmin = false;
          state.userIsDonor = false;
          state.userIsHelper = false;
          localStorage.removeItem("ali_auth_token");
          localStorage.removeItem("ali_current_user");
          localStorage.removeItem("ali_display_name");
          localStorage.removeItem("ali_email");
          localStorage.removeItem("ali_avatar");
          localStorage.removeItem("ali_is_admin");
          localStorage.removeItem("ali_is_donor");
          localStorage.removeItem("ali_is_creator");
          localStorage.removeItem("ali_is_helper");
          localStorage.removeItem("ali_is_vip");
          localStorage.removeItem("ali_muted_until");
          localStorage.removeItem("ali_muted_until_ms");
          if (res.status === 403 && hadUser) {
            showToast("⛔ Akun kamu telah terbanned dan otomatis logout!", "error");
          }
        }
      } catch {}
    }

    if (el.btnToolsInfo) {
      el.btnToolsInfo.classList.toggle("hidden", !state.userIsAdmin);
    }
    syncAccessCtaUI();
  }

  function isAcLoggedIn() {
    return !!(localStorage.getItem("ali_auth_token") && (state.currentUsername || localStorage.getItem("ali_current_user")));
  }

  function openAcAuthModal(pendingFn, mode = "login") {
    state.pendingAuthAction = typeof pendingFn === "function" ? pendingFn : null;
    if (!el.ovAuthModalAc) return;
    switchAcAuthTab(mode);
    el.ovAuthModalAc.classList.remove("hidden");
  }

  function closeAcAuthModal() {
    if (el.ovAuthModalAc) el.ovAuthModalAc.classList.add("hidden");
  }

  function switchAcAuthTab(mode) {
    const isReg = mode === "daftar";
    if (el.acAuthTitle) el.acAuthTitle.textContent = isReg ? "📝 Daftar Akun ALI" : "🔑 Login Akun ALI";
    if (el.acAuthLoginPane) el.acAuthLoginPane.classList.toggle("hidden", isReg);
    if (el.acAuthDaftarPane) el.acAuthDaftarPane.classList.toggle("hidden", !isReg);
  }

  function applyAcAuthSuccess(data) {
    localStorage.setItem("ali_auth_token", data.token);
    localStorage.setItem("ali_current_user", data.username);
    localStorage.setItem("ali_display_name", data.displayName || data.username);
    if (data.email) localStorage.setItem("ali_email", data.email);
    localStorage.setItem("ali_avatar", data.avatar || "");
    localStorage.setItem("ali_is_admin", data.isAdmin ? "1" : "0");
    localStorage.setItem("ali_is_donor", data.isDonor ? "1" : "0");
    localStorage.setItem("ali_is_creator", data.isCreator ? "1" : "0");
    localStorage.setItem("ali_is_helper", data.isHelper ? "1" : "0");
    state.currentUsername = data.username;
    state.currentEmail = data.email || "";
    state.userIsAdmin = !!data.isAdmin;
    state.userIsDonor = !!data.isDonor;
    state.userIsHelper = !!data.isHelper;
    if (el.btnToolsInfo) el.btnToolsInfo.classList.toggle("hidden", !state.userIsAdmin);
    syncAccessCtaUI();
    closeAcAuthModal();
    const cb = state.pendingAuthAction;
    state.pendingAuthAction = null;
    if (cb) cb();
  }

  async function submitAcLogin() {
    const u = (el.acLoginUser ? el.acLoginUser.value : "").trim();
    const p = el.acLoginPass ? el.acLoginPass.value : "";
    if (!u || !p) { showToast("Username dan password wajib diisi!", "error"); return; }
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: u, password: p }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) { showToast(data.error || "Login gagal!", "error"); return; }
      showToast(`Berhasil Login sebagai ${data.username}!`, "success");
      applyAcAuthSuccess(data);
    } catch { showToast("Gagal terhubung ke server.", "error"); }
  }

  async function submitAcDaftar() {
    const u = (el.acDaftarUser ? el.acDaftarUser.value : "").trim().replace(/^@+/, "");
    const e = (el.acDaftarEmail ? el.acDaftarEmail.value : "").trim();
    const p = el.acDaftarPass ? el.acDaftarPass.value : "";
    if (!u || !e || !p) { showToast("Semua kolom wajib diisi!", "error"); return; }
    if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(u)) { showToast("Username harus 3-24 karakter tanpa spasi (huruf/angka/._-)!", "error"); return; }
    if (!e.includes("@")) { showToast("Format email salah!", "error"); return; }
    if (p.length < 6) { showToast("Password minimal 6 karakter!", "error"); return; }
    try {
      const res = await fetch(`${API_BASE}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: u, email: e, password: p }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) { showToast(data.error || "Gagal daftar!", "error"); return; }
      showToast("AKUN TELAH TERDAFTAR! Selamat datang " + data.username, "success");
      applyAcAuthSuccess(data);
    } catch { showToast("Gagal terhubung ke server.", "error"); }
  }

  function openAutoClipSupportModal() {
    if (!isAcLoggedIn()) {
      showToast("Silakan Login atau Daftar akun terlebih dahulu sebelum melakukan Support!", "info");
      openAcAuthModal(() => openAutoClipSupportModal());
      return;
    }
    if (!el.ovSupportAutoClip) return;
    if (el.acSupportAgree) el.acSupportAgree.checked = false;
    if (el.acSupportTermsAgree) el.acSupportTermsAgree.checked = false;
    if (el.btnAcSupportNow) {
      el.btnAcSupportNow.disabled = true;
      el.btnAcSupportNow.style.opacity = "0.5";
    }
    if (el.acSupportCopyWrap) {
      el.acSupportCopyWrap.classList.remove("hidden");
    }
    el.ovSupportAutoClip.classList.remove("hidden");
  }

  function closeAutoClipSupportModal() {
    if (el.ovSupportAutoClip) el.ovSupportAutoClip.classList.add("hidden");
  }

  // --- Facecam Auto-Scanner (Used automatically inside pipeline) ---
  function clampFacecamBox(box) {
    const w = Math.max(0.10, Math.min(0.65, Number(box.w) || 0.28));
    const h = Math.max(0.10, Math.min(0.65, Number(box.h) || 0.30));
    const x = Math.max(0, Math.min(1 - w, Number(box.x) || 0));
    const y = Math.max(0, Math.min(1 - h, Number(box.y) || 0));
    return { x, y, w, h };
  }

  function describeZone(cx, cy) {
    const horiz = cx < 0.45 ? "Kiri" : cx > 0.55 ? "Kanan" : "Tengah";
    const vert = cy < 0.45 ? "Atas" : cy > 0.55 ? "Bawah" : "Tengah";
    return `${horiz} ${vert}`;
  }

  // --- REAL AI FACECAM & PODCAST VISION ENGINE (Google MediaPipe Face + Pose + Object AI) ---
  let mpVisionRuntimePromise = null;
  let mpFaceDetectorPromise = null;
  let mpFaceLandmarkerPromise = null;
  let mpPoseLandmarkerPromise = null;
  let mpObjectDetectorPromise = null;

  async function getMediaPipeVisionRuntime() {
    if (mpVisionRuntimePromise) return mpVisionRuntimePromise;
    mpVisionRuntimePromise = (async () => {
      try {
        const vision = await import(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs"
        );
        const fileset = await vision.FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
        );
        return { vision, fileset };
      } catch (err) {
        console.warn("MediaPipe vision runtime load failed:", err);
        return null;
      }
    })();
    return mpVisionRuntimePromise;
  }

  async function getMediaPipeFaceDetector() {
    if (mpFaceDetectorPromise) return mpFaceDetectorPromise;
    mpFaceDetectorPromise = (async () => {
      try {
        const rt = await getMediaPipeVisionRuntime();
        if (!rt) return null;
        return await rt.vision.FaceDetector.createFromOptions(rt.fileset, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite",
            delegate: "CPU",
          },
          runningMode: "IMAGE",
          minDetectionConfidence: 0.18,
        });
      } catch (err) {
        console.warn("MediaPipe BlazeFace load failed:", err);
        return null;
      }
    })();
    return mpFaceDetectorPromise;
  }

  async function getMediaPipeFaceLandmarker() {
    if (mpFaceLandmarkerPromise) return mpFaceLandmarkerPromise;
    mpFaceLandmarkerPromise = (async () => {
      try {
        const rt = await getMediaPipeVisionRuntime();
        if (!rt) return null;
        return await rt.vision.FaceLandmarker.createFromOptions(rt.fileset, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
            delegate: "CPU",
          },
          runningMode: "IMAGE",
          numFaces: 6,
          outputFaceBlendshapes: true,
          minFaceDetectionConfidence: 0.20,
          minFacePresenceConfidence: 0.20,
        });
      } catch (err) {
        console.warn("MediaPipe FaceLandmarker load failed:", err);
        return null;
      }
    })();
    return mpFaceLandmarkerPromise;
  }

  async function getMediaPipePoseLandmarker() {
    if (mpPoseLandmarkerPromise) return mpPoseLandmarkerPromise;
    mpPoseLandmarkerPromise = (async () => {
      try {
        const rt = await getMediaPipeVisionRuntime();
        if (!rt) return null;
        return await rt.vision.PoseLandmarker.createFromOptions(rt.fileset, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
            delegate: "CPU",
          },
          runningMode: "IMAGE",
          numPoses: 5,
          minPoseDetectionConfidence: 0.24,
          minPosePresenceConfidence: 0.24,
        });
      } catch (err) {
        console.warn("MediaPipe PoseLandmarker load failed:", err);
        return null;
      }
    })();
    return mpPoseLandmarkerPromise;
  }

  async function getMediaPipeObjectDetector() {
    if (mpObjectDetectorPromise) return mpObjectDetectorPromise;
    mpObjectDetectorPromise = (async () => {
      try {
        const rt = await getMediaPipeVisionRuntime();
        if (!rt) return null;
        return await rt.vision.ObjectDetector.createFromOptions(rt.fileset, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite",
            delegate: "CPU",
          },
          runningMode: "IMAGE",
          maxResults: 12,
          scoreThreshold: 0.20,
        });
      } catch (err) {
        console.warn("MediaPipe ObjectDetector load failed:", err);
        return null;
      }
    })();
    return mpObjectDetectorPromise;
  }

  async function detectFacesWithNativeApi(canvasEl) {
    if (typeof window.FaceDetector !== "function") return [];
    try {
      const fd = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 6 });
      const res = await fd.detect(canvasEl);
      const w = canvasEl.width || 640, h = canvasEl.height || 360;
      return (res || []).map((f) => {
        const bb = f.boundingBox;
        return {
          x: bb.x / w,
          y: bb.y / h,
          w: bb.width / w,
          h: bb.height / h,
          cx: (bb.x + bb.width / 2) / w,
          cy: (bb.y + bb.height / 2) / h,
          eyeY: (bb.y + bb.height * 0.36) / h,
          conf: 0.78,
        };
      });
    } catch {
      return [];
    }
  }

  function frameCentralSingleBox(face, targetAspect, opts = {}) {
    const srcRatio = opts.srcRatio || (16 / 9);
    const minH = opts.minH || 0.26;
    const maxH = opts.maxH || 0.90;
    const headMult = opts.headMult || 4.1;
    const targetCx = typeof opts.anchorCx === "number" ? opts.anchorCx : face.cx;

    let bh = Math.max(minH, Math.min(maxH, (face.h || 0.14) * headMult));
    let bw = (bh * targetAspect) / srcRatio;

    if (!opts.allowEdgeShift) {
      // Gameplay facecam: tighten cleanly near screen edges so face stays dead-center horizontally
      const maxBwFromCenter = Math.max(0.16, Math.min(0.94, 2 * Math.min(targetCx, 1 - targetCx)));
      if (bw > maxBwFromCenter) {
        bw = Math.max(bw * 0.68, maxBwFromCenter);
        bh = Math.max(minH, Math.min(maxH, (bw * srcRatio) / targetAspect));
        bw = (bh * targetAspect) / srcRatio;
      }
    }
    bw = Math.max(0.14, Math.min(0.96, bw));
    bh = Math.max(0.16, Math.min(0.99, (bw * srcRatio) / targetAspect));
    if (bh < minH) {
      bh = Math.min(0.99, minH);
      bw = Math.max(0.14, Math.min(0.96, (bh * targetAspect) / srcRatio));
    }

    const bx = Math.max(0, Math.min(1 - bw, targetCx - bw / 2));
    const eyeY = typeof face.eyeY === "number" ? face.eyeY : (face.cy - (face.h || 0.14) * 0.14);
    const headTop = eyeY - (face.h || 0.14) * 0.48;
    const headroomRatio = typeof opts.headroomRatio === "number" ? opts.headroomRatio : 0.12;
    const by = opts.fullHeightFromTop
      ? Math.max(0, Math.min(1 - bh, headTop - bh * 0.16))
      : Math.max(0, Math.min(1 - bh, headTop - bh * headroomRatio));

    return {
      x: Number(bx.toFixed(4)),
      y: Number(by.toFixed(4)),
      w: Number(bw.toFixed(4)),
      h: Number(bh.toFixed(4)),
      cx: Number((bx + bw / 2).toFixed(4)),
      cy: Number((by + bh / 2).toFixed(4)),
      contain: false,
    };
  }

  function frameCentralGroupBox(p1, p2, targetAspect, srcRatio = 16 / 9) {
    // Full-body vertical framing for 2 close/couch people (zooms out smoothly if needed so neither person is sliced in half!)
    const groupCx = (p1.cx + p2.cx) / 2;
    const bh = targetAspect < 0.8 ? 0.98 : 0.92;
    const minNeededW = Math.min(0.96, Math.abs(p1.cx - p2.cx) + Math.max(p1.w || 0.14, p2.w || 0.14) * 3.0);
    const exactAspectW = (bh * targetAspect) / srcRatio;
    const bw = Math.max(exactAspectW, Math.min(0.76, minNeededW));
    const useContain = bw > exactAspectW * 1.12;
    const bx = Math.max(0, Math.min(1 - bw, groupCx - bw / 2));
    const minEyeY = Math.min(
      typeof p1.eyeY === "number" ? p1.eyeY : p1.cy - 0.05,
      typeof p2.eyeY === "number" ? p2.eyeY : p2.cy - 0.05
    );
    const by = targetAspect < 0.8 ? 0.01 : Math.max(0, Math.min(1 - bh, minEyeY - bh * 0.28));

    return {
      x: Number(bx.toFixed(4)),
      y: Number(by.toFixed(4)),
      w: Number(bw.toFixed(4)),
      h: Number(bh.toFixed(4)),
      cx: Number((bx + bw / 2).toFixed(4)),
      cy: Number((by + bh / 2).toFixed(4)),
      contain: useContain,
    };
  }

  function clusterAiFaceDetections(allFaces) {
    if (!allFaces || allFaces.length === 0) return null;

    let bestCluster = null;
    let bestScore = -1;

    for (const seed of allFaces) {
      const members = allFaces.filter(
        (o) => Math.hypot(o.cx - seed.cx, o.cy - seed.cy) < 0.09
      );
      const distinctFrames = new Set(members.map((m) => m.fi)).size;
      const avgConf = members.reduce((s, m) => s + (m.conf || 0.5), 0) / members.length;
      const avgCx = members.reduce((s, m) => s + m.cx, 0) / members.length;
      const avgCy = members.reduce((s, m) => s + m.cy, 0) / members.length;
      const avgW = members.reduce((s, m) => s + m.w, 0) / members.length;
      const avgH = members.reduce((s, m) => s + m.h, 0) / members.length;
      const eyeMembers = members.filter((m) => typeof m.eyeY === "number");
      const avgEyeY = eyeMembers.length > 0
        ? eyeMembers.reduce((s, m) => s + m.eyeY, 0) / eyeMembers.length
        : avgCy - avgH * 0.14;
      const humanVerified = members.some((m) => m.landmarkVerified);

      // Anchor stability across frames: webcam barely drifts across time compared to moving game avatars!
      const maxSpread = members.reduce((mx, m) => Math.max(mx, Math.hypot(m.cx - avgCx, m.cy - avgCy)), 0);
      const stabilityMult = maxSpread < 0.04 ? 1.35 : maxSpread < 0.08 ? 1.1 : 0.7;

      // Streamer webcam sits around perimeter/corners!
      const isCorner = (avgCx < 0.35 || avgCx > 0.65) && (avgCy < 0.36 || avgCy > 0.60);
      const isPerimeter = avgCx < 0.35 || avgCx > 0.65 || avgCy < 0.32 || avgCy > 0.64;
      const isDeadCenterGame = avgCx > 0.37 && avgCx < 0.63 && avgCy > 0.32 && avgCy < 0.70;

      const zoneMult = isCorner ? 2.2 : isPerimeter ? 1.65 : isDeadCenterGame ? 0.22 : 0.65;

      const clusterScore =
        distinctFrames * 140 * zoneMult * stabilityMult +
        (humanVerified ? 130 : 0) +
        avgConf * 60 +
        members.length * 6;

      if (clusterScore > bestScore) {
        bestScore = clusterScore;
        bestCluster = {
          cx: avgCx,
          cy: avgCy,
          eyeY: avgEyeY,
          w: avgW,
          h: avgH,
          distinctFrames,
          avgConf,
          humanVerified,
        };
      }
    }

    if (!bestCluster) return null;

    const targetPanelAspect = 1080 / Math.max(300, 1920 * state.camRatio);
    const framed = frameCentralSingleBox(bestCluster, targetPanelAspect, {
      minH: 0.24,
      maxH: 0.44,
      headMult: 3.45,
      allowEdgeShift: false,
    });

    return {
      box: clampFacecamBox(framed),
      zoneLabel: `${describeZone(bestCluster.cx, bestCluster.cy)} • AI ${Math.round(bestCluster.avgConf * 100)}%`,
      distinctFrames: bestCluster.distinctFrames,
      face: { h: bestCluster.h, w: bestCluster.w, cx: bestCluster.cx, cy: bestCluster.cy, verified: !!bestCluster.humanVerified },
    };
  }

  // Video ini sebenarnya podcast/obrolan (orang asli di scene utama), BUKAN gameplay dengan webcam kecil di pojok?
  function facecamLooksLikeRealScene(face) {
    if (!face || typeof face.h !== "number") return false;
    const bigFace = face.h >= 0.135 || face.w >= 0.10;
    const centered = face.cx > 0.30 && face.cx < 0.70 && face.cy > 0.18 && face.cy < 0.70;
    return bigFace || (centered && face.verified);
  }

  async function verifyFacesWithLandmarker(landmarker, canvasEl) {
    if (!landmarker) return [];
    try {
      const res = landmarker.detect(canvasEl);
      if (!res || !res.faceLandmarks) return [];
      return res.faceLandmarks.map((lms, idx) => {
        let minX = 1, maxX = 0, minY = 1, maxY = 0;
        for (const p of lms) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        const upLip = lms[13], lowLip = lms[14];
        const lMouth = lms[78], rMouth = lms[308];
        const fw = Math.max(0.02, maxX - minX);
        const fh = Math.max(0.02, maxY - minY);
        const lipOpen = upLip && lowLip ? Math.abs(lowLip.y - upLip.y) / fh : 0;
        const mouthWidth = lMouth && rMouth ? Math.abs(rMouth.x - lMouth.x) / fw : 0;

        let jawOpen = 0, smile = 0;
        if (res.faceBlendshapes && res.faceBlendshapes[idx] && res.faceBlendshapes[idx].categories) {
          for (const cat of res.faceBlendshapes[idx].categories) {
            if (cat.categoryName === "jawOpen") jawOpen = cat.score;
            if (cat.categoryName === "mouthSmileLeft" || cat.categoryName === "mouthSmileRight") {
              smile = Math.max(smile, cat.score);
            }
          }
        }
        const eyeY = lms[159] && lms[386] ? (lms[159].y + lms[386].y) / 2 : minY + fh * 0.36;
        return {
          x: minX,
          y: minY,
          w: fw,
          h: fh,
          cx: (minX + maxX) / 2,
          cy: (minY + maxY) / 2,
          eyeY,
          lipOpen,
          mouthWidth,
          jawOpen,
          smile,
        };
      });
    } catch {
      return [];
    }
  }

  async function detectFacecamAcrossFrames(frameElements) {
    if (!frameElements || frameElements.length === 0) {
      return { box: { x: 0.02, y: 0.62, w: 0.30, h: 0.36 }, zoneLabel: "Default" };
    }

    // Proportional 16:9 tiles (rw === rh) so zero geometric face distortion! Covers all corners, edges & bottom/top bars
    const tiles = [
      { rx: 0.00, ry: 0.00, rw: 1.00, rh: 1.00 },
      { rx: 0.00, ry: 0.62, rw: 0.38, rh: 0.38 }, // Bottom-Left tight
      { rx: 0.62, ry: 0.62, rw: 0.38, rh: 0.38 }, // Bottom-Right tight
      { rx: 0.00, ry: 0.00, rw: 0.38, rh: 0.38 }, // Top-Left tight
      { rx: 0.62, ry: 0.00, rw: 0.38, rh: 0.38 }, // Top-Right tight
      { rx: 0.00, ry: 0.50, rw: 0.50, rh: 0.50 }, // Bottom-Left medium
      { rx: 0.50, ry: 0.50, rw: 0.50, rh: 0.50 }, // Bottom-Right medium
      { rx: 0.00, ry: 0.00, rw: 0.50, rh: 0.50 }, // Top-Left medium
      { rx: 0.50, ry: 0.00, rw: 0.50, rh: 0.50 }, // Top-Right medium
      { rx: 0.00, ry: 0.30, rw: 0.40, rh: 0.40 }, // Mid-Left edge
      { rx: 0.60, ry: 0.30, rw: 0.40, rh: 0.40 }, // Mid-Right edge
    ];

    const tileCanvas = document.createElement("canvas");
    tileCanvas.width = 640;
    tileCanvas.height = 360;
    const tileCtx = tileCanvas.getContext("2d");

    const zoomCanvas = document.createElement("canvas");
    zoomCanvas.width = 256;
    zoomCanvas.height = 256;
    const zoomCtx = zoomCanvas.getContext("2d");

    const [mpDetector, mpLandmarker] = await Promise.all([
      getMediaPipeFaceDetector(),
      getMediaPipeFaceLandmarker(),
    ]);

    const runDetectionPass = async (filterStr, confBonus) => {
      const found = [];
      for (let fi = 0; fi < frameElements.length; fi++) {
        const src = frameElements[fi];
        const sw = src.naturalWidth || src.videoWidth || src.width || 1280;
        const sh = src.naturalHeight || src.videoHeight || src.height || 720;

        for (const t of tiles) {
          const sx = Math.floor(t.rx * sw);
          const sy = Math.floor(t.ry * sh);
          const sWidth = Math.max(16, Math.floor(t.rw * sw));
          const sHeight = Math.max(16, Math.floor(t.rh * sh));

          tileCtx.save();
          tileCtx.clearRect(0, 0, tileCanvas.width, tileCanvas.height);
          if (filterStr) tileCtx.filter = filterStr;
          tileCtx.drawImage(src, sx, sy, sWidth, sHeight, 0, 0, tileCanvas.width, tileCanvas.height);
          tileCtx.restore();

          let tileDetections = [];
          if (mpDetector) {
            try {
              const result = mpDetector.detect(tileCanvas);
              if (result && result.detections) {
                for (const det of result.detections) {
                  const bb = det.boundingBox;
                  const conf = det.categories && det.categories[0] ? det.categories[0].score : 0.45;
                  if (!bb || bb.width < 10 || bb.height < 10 || conf < 0.22) continue;
                  tileDetections.push({
                    bx: bb.originX / tileCanvas.width,
                    by: bb.originY / tileCanvas.height,
                    bw: bb.width / tileCanvas.width,
                    bh: bb.height / tileCanvas.height,
                    conf,
                    keypoints: det.keypoints,
                  });
                }
              }
            } catch {}
          }

          if (tileDetections.length === 0) {
            const natFaces = await detectFacesWithNativeApi(tileCanvas);
            for (const nf of natFaces) {
              tileDetections.push({
                bx: nf.x, by: nf.y, bw: nf.w, bh: nf.h, conf: nf.conf || 0.72, keypoints: null,
              });
            }
          }

          // Zoom into each BlazeFace/native hit & verify with 478-landmark FaceLandmarker!
          for (const td of tileDetections) {
            const fw = td.bw * t.rw;
            const fh = td.bh * t.rh;
            if (fw > 0.44 || fh > 0.55) continue;

            let cx = t.rx + (td.bx + td.bw / 2) * t.rw;
            let cy = t.ry + (td.by + td.bh / 2) * t.rh;
            let eyeY = t.ry + (td.by + td.bh * 0.36) * t.rh;
            if (td.keypoints && td.keypoints.length >= 2) {
              const kp0 = td.keypoints[0], kp1 = td.keypoints[1];
              if (kp0 && kp1 && typeof kp0.y === "number" && typeof kp1.y === "number") {
                eyeY = t.ry + ((kp0.y + kp1.y) / 2) * t.rh;
              }
            }
            let landmarkVerified = false;
            let finalConf = td.conf;

            if (mpLandmarker) {
              const pad = Math.max(fw, fh) * 0.75;
              const zx = Math.max(0, cx - pad);
              const zy = Math.max(0, cy - pad);
              const zw = Math.min(1 - zx, pad * 2);
              const zh = Math.min(1 - zy, pad * 2);
              if (zw > 0.04 && zh > 0.04) {
                zoomCtx.save();
                zoomCtx.clearRect(0, 0, 256, 256);
                if (filterStr) zoomCtx.filter = filterStr;
                zoomCtx.drawImage(src, zx * sw, zy * sh, zw * sw, zh * sh, 0, 0, 256, 256);
                zoomCtx.restore();
                const verified = await verifyFacesWithLandmarker(mpLandmarker, zoomCanvas);
                if (verified.length > 0) {
                  const vf = verified[0];
                  cx = zx + vf.cx * zw;
                  cy = zy + vf.cy * zh;
                  eyeY = zy + vf.eyeY * zh;
                  landmarkVerified = true;
                  finalConf = Math.max(finalConf, 0.90) + confBonus;
                }
              }
            }

            found.push({
              fi,
              cx,
              cy,
              eyeY,
              w: fw,
              h: fh,
              conf: finalConf,
              landmarkVerified,
            });
          }

          // Backup direct Landmarker scan on corner tiles if BlazeFace missed an angled face
          if (mpLandmarker && tileDetections.length === 0 && t.rw <= 0.5) {
            const lmFaces = await verifyFacesWithLandmarker(mpLandmarker, tileCanvas);
            for (const lf of lmFaces) {
              const fw = lf.w * t.rw;
              const fh = lf.h * t.rh;
              if (fw > 0.44 || fh > 0.55) continue;
              found.push({
                fi,
                cx: t.rx + lf.cx * t.rw,
                cy: t.ry + lf.cy * t.rh,
                eyeY: t.ry + lf.eyeY * t.rh,
                w: fw,
                h: fh,
                conf: 0.88 + confBonus,
                landmarkVerified: true,
              });
            }
          }
        }
      }
      return found;
    };

    if (mpDetector || mpLandmarker || typeof window.FaceDetector === "function") {
      try {
        let allFaces = await runDetectionPass("", 0);
        const hasCornerFace = allFaces.some((f) => f.cx < 0.36 || f.cx > 0.64);
        if (!hasCornerFace) {
          const pass2 = await runDetectionPass("brightness(1.36) contrast(1.22)", -0.04);
          allFaces = [...allFaces, ...pass2];
        }
        const aiResult = clusterAiFaceDetections(allFaces);
        if (aiResult) {
          console.info("[AutoClip AI Facecam Locked]:", aiResult);
          return aiResult;
        }
      } catch (err) {
        console.warn("AI Facecam scan error:", err);
      }
    }

    // STAGE 3 (FALLBACK ONLY IF AI UNAVAILABLE): PiP Border + Temporal Stability + Centered Skin Detector across 6 webcam spots
    const aw = 200, ah = 112;
    const offA = document.createElement("canvas");
    offA.width = aw; offA.height = ah;
    const ctxA = offA.getContext("2d", { willReadFrequently: true });
    const frameDatas = [];
    for (const fe of frameElements) {
      ctxA.drawImage(fe, 0, 0, aw, ah);
      frameDatas.push(ctxA.getImageData(0, 0, aw, ah).data);
    }

    const spots = [
      { name: "Kiri Bawah", rx: 0.01, ry: 0.58, rw: 0.27, rh: 0.38 },
      { name: "Kanan Bawah", rx: 0.72, ry: 0.58, rw: 0.27, rh: 0.38 },
      { name: "Kiri Atas", rx: 0.01, ry: 0.03, rw: 0.27, rh: 0.38 },
      { name: "Kanan Atas", rx: 0.72, ry: 0.03, rw: 0.27, rh: 0.38 },
      { name: "Kiri Tengah", rx: 0.01, ry: 0.30, rw: 0.27, rh: 0.38 },
      { name: "Kanan Tengah", rx: 0.72, ry: 0.30, rw: 0.27, rh: 0.38 },
    ];
    let bestSpot = spots[0];
    let bestScore = -1;

    for (const cn of spots) {
      const x0 = Math.floor(cn.rx * aw), x1 = Math.floor((cn.rx + cn.rw) * aw);
      const y0 = Math.floor(cn.ry * ah), y1 = Math.floor((cn.ry + cn.rh) * ah);
      let centerSkinCount = 0, stableCount = 0, motionSum = 0, total = 0;

      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const i = (py * aw + px) * 4;
          const r = frameDatas[0][i], g = frameDatas[0][i + 1], b = frameDatas[0][i + 2];
          const maxC = Math.max(r, g, b), minC = Math.min(r, g, b);
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          const isSkin = r > 58 && g > 36 && b > 22 && r > g && sat >= 0.08 && sat <= 0.52 && luma > 44 && luma < 245 && cb >= 78 && cb <= 135 && cr >= 131 && cr <= 174;
          const relPx = (px - x0) / Math.max(1, x1 - x0);
          const relPy = (py - y0) / Math.max(1, y1 - y0);
          const inHeadZone = relPx > 0.22 && relPx < 0.78 && relPy > 0.10 && relPy < 0.65;
          if (isSkin && inHeadZone) centerSkinCount++;

          if (frameDatas.length >= 2) {
            const dPrev = frameDatas[frameDatas.length - 1];
            const diff = (Math.abs(r - dPrev[i]) + Math.abs(g - dPrev[i + 1]) + Math.abs(b - dPrev[i + 2])) / (3 * 255);
            motionSum += diff;
            if (diff < 0.08) stableCount++;
          }
          total++;
        }
      }
      const skinRatio = centerSkinCount / Math.max(1, total);
      const stabRatio = frameDatas.length >= 2 ? (stableCount / Math.max(1, total)) : 0.5;
      const avgMotion = frameDatas.length >= 2 ? (motionSum / Math.max(1, total)) : 0.08;
      const motionBonus = avgMotion >= 0.008 && avgMotion <= 0.25 ? 1.6 : 0.55;
      const score = (skinRatio * 110 + stabRatio * 18) * motionBonus;
      if (score > bestScore) {
        bestScore = score;
        bestSpot = cn;
      }
    }

    return {
      box: clampFacecamBox({ x: bestSpot.rx, y: bestSpot.ry, w: bestSpot.rw, h: bestSpot.rh }),
      zoneLabel: `${bestSpot.name} (Smart Scan)`,
    };
  }

  function loadImageEl(dataUrl) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = reject;
      im.src = dataUrl;
    });
  }

  async function autoScanYouTubeFacecam(videoId, clips, duration) {
    try {
      let framesList = [];
      // 1. Extract 4 crisp frames directly from the ACTUAL Clip #1 segment using FFmpeg!
      if (clips && clips.length > 0) {
        const segRes = await fetch(`${CLIP_ENGINE_BASE}/api/segment-frames`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            videoId,
            start: clips[0].start,
            end: clips[0].end,
            mode: "gameplay",
          }),
        });
        if (segRes.ok) {
          const sj = await segRes.json();
          if (sj.ok && Array.isArray(sj.frames)) framesList = sj.frames;
        }
      }

      // Fallback to /api/scan-frames if needed
      if (framesList.length === 0) {
        const sampleTimes = (clips || []).slice(0, 3).map((c) => Math.floor(c.peakTime || c.start || 15));
        while (sampleTimes.length < 3) sampleTimes.push(Math.max(5, Math.floor((duration || 300) * (sampleTimes.length + 1) / 4)));
        const res = await fetch(`${CLIP_ENGINE_BASE}/api/scan-frames?videoId=${encodeURIComponent(videoId)}&times=${sampleTimes.join(",")}`);
        const json = await res.json();
        if (res.ok && json.ok && json.frames) framesList = json.frames;
      }

      const loadedImgs = [];
      for (const dataUrl of framesList) {
        try { loadedImgs.push(await loadImageEl(dataUrl)); } catch {}
      }
      if (loadedImgs.length === 0) throw new Error("Frame gagal dimuat.");

      const det = await detectFacecamAcrossFrames(loadedImgs);
      if ((!det.zoneLabel || det.zoneLabel.includes("Smart Scan")) && clips && clips.length > 1) {
        try {
          const segRes2 = await fetch(`${CLIP_ENGINE_BASE}/api/segment-frames`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              videoId,
              start: clips[1].start,
              end: clips[1].end,
              mode: "gameplay",
            }),
          });
          if (segRes2.ok) {
            const sj2 = await segRes2.json();
            if (sj2.ok && Array.isArray(sj2.frames) && sj2.frames.length > 0) {
              const imgs2 = [];
              for (const du of sj2.frames) {
                try { imgs2.push(await loadImageEl(du)); } catch {}
              }
              if (imgs2.length > 0) {
                const det2 = await detectFacecamAcrossFrames([...loadedImgs, ...imgs2]);
                if (det2 && det2.zoneLabel && det2.zoneLabel.includes("AI ")) {
                  state.facecam = det2.box;
                  state.facecamZoneLabel = det2.zoneLabel;
                  state.facecamFace = det2.face || null;
                  return;
                }
              }
            }
          }
        } catch {}
      }
      state.facecam = det.box;
      state.facecamZoneLabel = det.zoneLabel;
      state.facecamFace = det.face || null;
    } catch (e) {
      console.warn("Auto-scan facecam fallback:", e);
      state.facecam = { x: 0.01, y: 0.58, w: 0.28, h: 0.39 };
      state.facecamZoneLabel = "Kiri Bawah";
      state.facecamFace = null;
    }
  }

  // --- PODCAST AI: Deteksi Mulut Bergerak + 2 Orang Berbeda Selalu di Layar Atas/Bawah ---
  function arePeopleClose(a, b) {
    if (!a || !b) return false;
    return Math.abs(a.cx - b.cx) < 0.28 && Math.abs(a.cy - b.cy) < 0.25;
  }

  function buildPersonFocusSpan(person, includeFocus = true) {
    const fw = Math.max(0.06, Math.min(0.24, person.w || 0.13));
    const fh = Math.max(0.08, Math.min(0.32, person.h || 0.16));
    const eyeY = typeof person.eyeY === "number" ? person.eyeY : (person.cy - fh * 0.14);
    const fX0 = Math.max(0, person.cx - fw * 1.15);
    const fX1 = Math.min(1, person.cx + fw * 1.15);
    const fY0 = Math.max(0, eyeY - fh * 0.65);
    const fY1 = Math.min(1, eyeY + fh * 1.05);

    const b = (includeFocus && person.focusBox) ? person.focusBox : person.bodyBox;
    if (!b) {
      // Fallback estimasi full badan duduk/berdiri jika tidak ada Pose/Object box
      const estW = Math.max(0.34, fw * 3.6);
      const x0 = Math.max(0, Math.min(fX0, person.cx - estW / 2));
      const x1 = Math.min(1, Math.max(fX1, person.cx + estW / 2));
      const y0 = Math.max(0, Math.min(fY0, eyeY - fh * 0.72));
      const y1 = Math.min(0.99, Math.max(fY1, eyeY + fh * 4.4, 0.90));
      return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2 };
    }
    const x0 = Math.max(0, Math.min(fX0, b.x));
    const y0 = Math.max(0, Math.min(fY0, b.y));
    const x1 = Math.min(1, Math.max(fX1, b.x + b.w));
    const y1 = Math.min(0.99, Math.max(fY1, b.y + b.h, eyeY + fh * 3.8));
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2 };
  }

  function frameBoxForPodcastPanel(face, targetAspect, clampBounds = null) {
    const span = buildPersonFocusSpan(face, true);
    if (targetAspect >= 0.85) {
      // Split 2 Layar Panel (1080x960 = 1.125): FULL badan + wajah utuh + objek yg ditunjukkan!
      const minX = clampBounds && typeof clampBounds.minX === "number" ? clampBounds.minX : 0.0;
      const maxX = clampBounds && typeof clampBounds.maxX === "number" ? clampBounds.maxX : 1.0;
      const availW = Math.max(0.30, maxX - minX);

      const bh = Math.max(0.84, Math.min(0.98, span.h + 0.06));
      const idealBw = (bh * targetAspect) / (16 / 9);
      let bw = Math.max(0.36, Math.min(availW, Math.max(span.w + 0.06, idealBw)));

      let bx = Math.max(minX, Math.min(maxX - bw, span.cx - bw / 2));
      const safeMargin = Math.min(0.08, bw * 0.16);
      if (face.cx - safeMargin < bx) bx = Math.max(minX, face.cx - safeMargin);
      if (face.cx + safeMargin > bx + bw) bx = Math.min(maxX - bw, face.cx + safeMargin - bw);
      bx = Math.max(minX, Math.min(maxX - bw, bx));

      const by = Math.max(0, Math.min(1 - bh, span.y0 - 0.035));
      const cropAspect = (bw * (16 / 9)) / bh;
      // Aktifkan contain halus bila panel lebih sempit/lebar dari rasio 1080x960 agar tinggi badan TIDAK terpotong setengah!
      const needContain = cropAspect < targetAspect * 0.92 || cropAspect > targetAspect * 1.14;
      return {
        x: Number(bx.toFixed(4)),
        y: Number(by.toFixed(4)),
        w: Number(bw.toFixed(4)),
        h: Number(bh.toFixed(4)),
        cx: Number((bx + bw / 2).toFixed(4)),
        cy: Number((by + bh / 2).toFixed(4)),
        contain: needContain,
      };
    }

    // 1 Layar Full Vertical (1080x1920): full badan + wajah + auto-track HP/sponsor yg ditunjukkan (anti setengah/1-3 badan!)
    const bh = Math.max(0.86, Math.min(0.99, span.h + 0.07));
    const by = Math.max(0, Math.min(1 - bh, span.y0 - 0.04));
    const strictBw = (bh * targetAspect) / (16 / 9);
    const needBw = Math.max(strictBw, Math.min(0.76, span.w + 0.06));
    const useContain = needBw > strictBw * 1.10;
    const bw = useContain ? needBw : strictBw;

    let bx = Math.max(0, Math.min(1 - bw, span.cx - bw / 2));
    const faceSafe = Math.min(0.08, bw * 0.18);
    if (face.cx - faceSafe < bx) bx = Math.max(0, face.cx - faceSafe);
    if (face.cx + faceSafe > bx + bw) bx = Math.min(1 - bw, face.cx + faceSafe - bw);
    bx = Math.max(0, Math.min(1 - bw, bx));

    return {
      x: Number(bx.toFixed(4)),
      y: Number(by.toFixed(4)),
      w: Number(bw.toFixed(4)),
      h: Number(bh.toFixed(4)),
      cx: Number((bx + bw / 2).toFixed(4)),
      cy: Number((by + bh / 2).toFixed(4)),
      contain: useContain,
    };
  }

  function frameDisjointSplitPair(topFace, botFace, panelAspect) {
    // Pastikan panel Atas & panel Bawah mengunci sisi yang BENAR-BENAR BERBEDA namun cukup lebar untuk full badan!
    const dist = Math.abs(topFace.cx - botFace.cx);
    if (dist < 0.18) {
      return {
        topBox: frameBoxForPodcastPanel({ ...topFace, cx: 0.25 }, panelAspect, { minX: 0.0, maxX: 0.50 }),
        bottomBox: frameBoxForPodcastPanel({ ...botFace, cx: 0.75 }, panelAspect, { minX: 0.50, maxX: 1.0 }),
      };
    }
    const midX = (topFace.cx + botFace.cx) / 2;
    const topIsLeft = topFace.cx < botFace.cx;
    const splitBound = Math.max(0.36, Math.min(0.64, midX));
    const topBounds = topIsLeft
      ? { minX: 0.0, maxX: Math.min(0.66, splitBound + 0.02) }
      : { minX: Math.max(0.34, splitBound - 0.02), maxX: 1.0 };
    const botBounds = topIsLeft
      ? { minX: Math.max(0.34, splitBound - 0.02), maxX: 1.0 }
      : { minX: 0.0, maxX: Math.min(0.66, splitBound + 0.02) };
    return {
      topBox: frameBoxForPodcastPanel(topFace, panelAspect, topBounds),
      bottomBox: frameBoxForPodcastPanel(botFace, panelAspect, botBounds),
    };
  }

  function computeFaceAppearanceSig(ctx, w, h, face) {
    // Gabungkan warna baju/dada + patch 6x6 wajah/kepala + background sekitar agar 2 orang berbeda selalu terbedakan akurat
    const sx = Math.max(0, Math.min(w - 16, Math.floor((face.cx - face.w * 0.6) * w)));
    const sy = Math.max(0, Math.min(h - 16, Math.floor((face.cy + face.h * 0.7) * h)));
    const sw = Math.max(12, Math.min(w - sx, Math.floor(face.w * 1.2 * w)));
    const sh = Math.max(12, Math.min(h - sy, Math.floor(face.h * 1.3 * h)));
    const d = ctx.getImageData(sx, sy, sw, sh).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 8) {
      r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
    }
    const avgRgb = n > 0 ? [r / n, g / n, b / n] : [128, 128, 128];

    const grid = [];
    const fx0 = Math.max(0, face.cx - face.w * 0.8), fy0 = Math.max(0, face.cy - face.h * 0.6);
    const fw = Math.min(1 - fx0, face.w * 1.6), fh = Math.min(1 - fy0, face.h * 2.0);
    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        const px = Math.min(w - 1, Math.floor((fx0 + ((gx + 0.5) / 4) * fw) * w));
        const py = Math.min(h - 1, Math.floor((fy0 + ((gy + 0.5) / 4) * fh) * h));
        const p = ctx.getImageData(px, py, 1, 1).data;
        grid.push((p[0] + p[1] + p[2]) / (3 * 255));
      }
    }
    return { rgb: avgRgb, grid, cx: face.cx };
  }

  function sigDistance(s1, s2) {
    if (!s1 || !s2) return 0;
    const rgb1 = s1.rgb || s1, rgb2 = s2.rgb || s2;
    const dRgb = Math.hypot(rgb1[0] - rgb2[0], rgb1[1] - rgb2[1], rgb1[2] - rgb2[2]) / 441.67;
    let dGrid = 0;
    if (Array.isArray(s1.grid) && Array.isArray(s2.grid) && s1.grid.length === s2.grid.length) {
      for (let i = 0; i < s1.grid.length; i++) dGrid += Math.abs(s1.grid[i] - s2.grid[i]);
      dGrid /= s1.grid.length;
    }
    return dRgb * 0.75 + dGrid * 1.25;
  }

  function computeRegionPixelMotion(ctxA, ctxB, w, h, rx, ry, rw, rh) {
    const x0 = Math.max(0, Math.floor(rx * w)), x1 = Math.min(w, Math.floor((rx + rw) * w));
    const y0 = Math.max(0, Math.floor(ry * h)), y1 = Math.min(h, Math.floor((ry + rh) * h));
    const dA = ctxA.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
    const dB = ctxB.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
    let sum = 0;
    const step = 4 * 2;
    let n = 0;
    for (let i = 0; i < dA.length; i += step) {
      sum += Math.abs(dA[i] - dB[i]) + Math.abs(dA[i + 1] - dB[i + 1]) + Math.abs(dA[i + 2] - dB[i + 2]);
      n++;
    }
    return n > 0 ? sum / (n * 3 * 255) : 0;
  }

  function findActiveSkinMotionColumns(ctxA, ctxB, w, h) {
    const bins = 10;
    const scores = [];
    for (let bi = 0; bi < bins; bi++) {
      const rx = bi / bins;
      const x0 = Math.floor(rx * w), x1 = Math.max(x0 + 1, Math.floor((rx + 1 / bins) * w));
      const y0 = Math.floor(0.12 * h), y1 = Math.floor(0.88 * h);
      const dA = ctxA.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      const dB = ctxB.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let mot = 0, skin = 0, n = 0;
      for (let i = 0; i < dA.length; i += 16) {
        const r = dA[i], g = dA[i + 1], b = dA[i + 2];
        const diff = (Math.abs(r - dB[i]) + Math.abs(g - dB[i + 1]) + Math.abs(b - dB[i + 2])) / (3 * 255);
        mot += diff;
        if (r > 65 && g > 40 && b > 25 && r > g && r > b && (r - b) > 15) skin++;
        n++;
      }
      const mAvg = n > 0 ? mot / n : 0;
      const sRatio = n > 0 ? skin / n : 0;
      scores.push({ cx: rx + 0.05, score: mAvg * 8.0 + sRatio * 1.4 });
    }
    scores.sort((a, b) => b.score - a.score);
    return scores;
  }

  const PROP_TRACK_CATEGORIES = new Set([
    "cell phone", "laptop", "tv", "bottle", "cup", "wine glass", "book",
    "remote", "bowl", "handbag", "backpack", "keyboard", "mouse", "suitcase",
    "scissors", "toothbrush", "banana", "apple", "sandwich", "orange", "donut", "cake",
  ]);

  async function detectAllPeopleAndObjectsInFrame(landmarker, faceDet, poseLm, objDet, srcImg, fullCanvas, w, h) {
    const faces = [];
    const pushFace = (f) => {
      if (f.w < 0.025 || f.h < 0.035 || f.w > 0.45 || f.h > 0.62) return;
      if (!faces.some((m) => Math.hypot(m.cx - f.cx, m.cy - f.cy) < 0.10)) faces.push(f);
    };

    const scans = [
      { rx: 0.0, ry: 0.0, rw: 1.0, rh: 1.0, cEl: fullCanvas },
      { rx: 0.0, ry: 0.0, rw: 0.50, rh: 1.0 },
      { rx: 0.25, ry: 0.0, rw: 0.50, rh: 1.0 },
      { rx: 0.50, ry: 0.0, rw: 0.50, rh: 1.0 },
    ];
    const subCanvas = document.createElement("canvas");
    subCanvas.width = 480; subCanvas.height = 480;
    const subCtx = subCanvas.getContext("2d");
    const sw = srcImg.naturalWidth || srcImg.videoWidth || srcImg.width || 1024;
    const sh = srcImg.naturalHeight || srcImg.videoHeight || srcImg.height || 576;

    const poses = [];
    const personBoxes = [];
    const props = [];

    for (let si = 0; si < scans.length; si++) {
      const sc = scans[si];
      let cTarget = sc.cEl;
      if (!cTarget) {
        subCtx.clearRect(0, 0, 480, 480);
        subCtx.drawImage(srcImg, sc.rx * sw, sc.ry * sh, sc.rw * sw, sc.rh * sh, 0, 0, 480, 480);
        cTarget = subCanvas;
      }
      const cwT = cTarget.width || w, chT = cTarget.height || h;

      const lmFaces = await verifyFacesWithLandmarker(landmarker, cTarget);
      for (const lf of lmFaces) {
        pushFace({
          ...lf,
          x: sc.rx + lf.x * sc.rw,
          y: sc.ry + lf.y * sc.rh,
          w: lf.w * sc.rw,
          h: lf.h * sc.rh,
          cx: sc.rx + lf.cx * sc.rw,
          cy: sc.ry + lf.cy * sc.rh,
          eyeY: sc.ry + lf.eyeY * sc.rh,
        });
      }

      if (faceDet) {
        try {
          const res = faceDet.detect(cTarget);
          for (const det of (res?.detections || [])) {
            const bb = det.boundingBox;
            const conf = det.categories && det.categories[0] ? det.categories[0].score : 0.4;
            if (!bb || conf < 0.18) continue;
            const cx = sc.rx + ((bb.originX + bb.width / 2) / cwT) * sc.rw;
            const cy = sc.ry + ((bb.originY + bb.height / 2) / chT) * sc.rh;
            const fw = (bb.width / cwT) * sc.rw;
            const fh = (bb.height / chT) * sc.rh;
            let eyeY = sc.ry + ((bb.originY + bb.height * 0.36) / chT) * sc.rh;
            if (det.keypoints && det.keypoints.length >= 2) {
              eyeY = sc.ry + ((det.keypoints[0].y + det.keypoints[1].y) / 2) * sc.rh;
            }
            pushFace({
              x: sc.rx + (bb.originX / cwT) * sc.rw,
              y: sc.ry + (bb.originY / chT) * sc.rh,
              w: fw, h: fh, cx, cy, eyeY,
              lipOpen: 0, mouthWidth: 0, jawOpen: 0, smile: 0,
            });
          }
        } catch {}
      }

      // Jalankan PoseLandmarker + ObjectDetector pada Full Frame & Left/Right Half (skip overlap tengah supaya cepat!)
      if (si === 2) continue;
      if (poseLm) {
        try {
          const pr = poseLm.detect(cTarget);
          for (const lm of (pr?.landmarks || [])) {
            const headPts = [0, 2, 5, 7, 8].map((idx) => lm[idx]).filter((p) => p && (p.visibility === undefined || p.visibility > 0.20));
            const torsoPts = [0, 11, 12, 13, 14, 15, 16, 23, 24].map((idx) => lm[idx]).filter((p) => p && (p.visibility === undefined || p.visibility > 0.22));
            if (headPts.length === 0 && torsoPts.length < 2) continue;
            const allPts = [...headPts, ...torsoPts].map((p) => ({
              x: sc.rx + p.x * sc.rw,
              y: sc.ry + p.y * sc.rh,
            }));
            const hxs = (headPts.length ? headPts : torsoPts.slice(0, 2)).map((p) => sc.rx + p.x * sc.rw);
            const hys = (headPts.length ? headPts : torsoPts.slice(0, 2)).map((p) => sc.ry + p.y * sc.rh);
            const headCx = hxs.reduce((a, b) => a + b, 0) / hxs.length;
            const headCy = hys.reduce((a, b) => a + b, 0) / hys.length;
            if (poses.some((op) => Math.hypot(op.headCx - headCx, op.headCy - headCy) < 0.12)) continue;

            const xs = allPts.map((p) => p.x), ys = allPts.map((p) => p.y);
            const shL = lm[11], shR = lm[12];
            const shDist = (shL && shR) ? Math.abs((shL.x - shR.x) * sc.rw) : 0.20;
            const bX0 = Math.max(0, Math.min(...xs) - 0.045);
            const bX1 = Math.min(1, Math.max(...xs) + 0.045);
            const bY0 = Math.max(0, Math.min(...ys) - 0.08);
            const bY1 = Math.min(0.99, Math.max(Math.max(...ys) + 0.14, headCy + Math.max(0.45, shDist * 2.2)));
            const wrists = [15, 16, 19, 20]
              .map((idx) => lm[idx])
              .filter((p) => p && (p.visibility === undefined || p.visibility > 0.28))
              .map((p) => ({ x: sc.rx + p.x * sc.rw, y: sc.ry + p.y * sc.rh }));
            poses.push({
              headCx,
              headCy,
              eyeY: headCy - 0.02,
              headW: Math.max(0.08, Math.min(0.20, shDist * 0.62)),
              headH: Math.max(0.11, Math.min(0.24, shDist * 0.85)),
              bodyBox: { x: bX0, y: bY0, w: bX1 - bX0, h: bY1 - bY0 },
              wrists,
            });
          }
        } catch {}
      }

      if (objDet) {
        try {
          const or = objDet.detect(cTarget);
          for (const det of (or?.detections || [])) {
            const bb = det.boundingBox;
            const cat = det.categories && det.categories[0] ? String(det.categories[0].categoryName || "").toLowerCase() : "";
            const score = det.categories && det.categories[0] ? det.categories[0].score : 0;
            if (!bb || score < 0.22) continue;
            const ox = Math.max(0, sc.rx + (bb.originX / cwT) * sc.rw);
            const oy = Math.max(0, sc.ry + (bb.originY / chT) * sc.rh);
            const ow = Math.min(1 - ox, (bb.width / cwT) * sc.rw);
            const oh = Math.min(1 - oy, (bb.height / chT) * sc.rh);
            if (cat === "person" && ow >= 0.08 && oh >= 0.22) {
              if (!personBoxes.some((pb) => Math.hypot((pb.x + pb.w / 2) - (ox + ow / 2), (pb.y + pb.h / 2) - (oy + oh / 2)) < 0.14)) {
                personBoxes.push({ x: ox, y: oy, w: ow, h: oh, score });
              }
            } else if (PROP_TRACK_CATEGORIES.has(cat) && ow >= 0.025 && ow <= 0.45 && oh >= 0.03 && oh <= 0.55) {
              props.push({ cat, score, x: ox, y: oy, w: ow, h: oh, cx: ox + ow / 2, cy: oy + oh / 2 });
            }
          }
        } catch {}
      }
    }

    // Gabungkan Faces + Poses + ObjectDetector("person") sehingga orang menghadap samping / menunduk / pakai topi tetap terdeteksi penuh!
    const people = faces.map((f) => ({ ...f, bodyBox: null, wrists: [] }));
    for (const ps of poses) {
      const match = people.find((p) => Math.abs(p.cx - ps.headCx) < Math.max(0.14, ps.bodyBox.w * 0.45) && Math.abs(p.cy - ps.headCy) < 0.22);
      if (match) {
        match.bodyBox = ps.bodyBox;
        match.wrists = ps.wrists;
      } else {
        people.push({
          x: ps.headCx - ps.headW / 2,
          y: ps.headCy - ps.headH / 2,
          w: ps.headW,
          h: ps.headH,
          cx: ps.headCx,
          cy: ps.headCy,
          eyeY: ps.eyeY,
          lipOpen: 0, mouthWidth: 0, jawOpen: 0, smile: 0,
          bodyBox: ps.bodyBox,
          wrists: ps.wrists,
        });
      }
    }

    for (const pb of personBoxes) {
      const pbCx = pb.x + pb.w / 2;
      const match = people.find((p) => p.cx >= pb.x - 0.06 && p.cx <= pb.x + pb.w + 0.06);
      if (match) {
        if (!match.bodyBox) {
          match.bodyBox = { ...pb };
        } else {
          const x0 = Math.min(match.bodyBox.x, pb.x);
          const y0 = Math.min(match.bodyBox.y, pb.y);
          const x1 = Math.max(match.bodyBox.x + match.bodyBox.w, pb.x + pb.w);
          const y1 = Math.max(match.bodyBox.y + match.bodyBox.h, pb.y + pb.h);
          match.bodyBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        }
      } else {
        people.push({
          x: pb.x + pb.w * 0.25,
          y: pb.y + pb.h * 0.06,
          w: Math.min(0.16, pb.w * 0.42),
          h: Math.min(0.22, pb.h * 0.24),
          cx: pbCx,
          cy: pb.y + pb.h * 0.20,
          eyeY: pb.y + pb.h * 0.16,
          lipOpen: 0, mouthWidth: 0, jawOpen: 0, smile: 0,
          bodyBox: { ...pb },
          wrists: [],
        });
      }
    }

    return { people, props };
  }

  function computeAutoTrackFocusBox(person, matchB, propsA, propsB, ctxA, ctxB, cw, ch, isTalking) {
    const baseSpan = buildPersonFocusSpan(person, false);
    let x0 = baseSpan.x0, y0 = baseSpan.y0, x1 = baseSpan.x1, y1 = baseSpan.y1;
    let hasItemFocus = false;

    const wrists = [...(person.wrists || []), ...((matchB && matchB.wrists) || [])];
    // 1. Lacak pergelangan tangan / jari yang menjulur keluar menunjuk atau memegang sesuatu
    for (const wr of wrists) {
      if (Math.abs(wr.x - person.cx) > Math.max(0.11, baseSpan.w * 0.42)) {
        x0 = Math.min(x0, wr.x - 0.07);
        x1 = Math.max(x1, wr.x + 0.07);
        y0 = Math.min(y0, wr.y - 0.08);
        y1 = Math.max(y1, wr.y + 0.10);
        hasItemFocus = true;
      }
    }

    // 2. Lacak objek terdeteksi (HP, botol, snack/tas, laptop, buku, tablet sponsor) di dekat tangan / depan pembicara
    const allProps = [...(propsA || []), ...(propsB || [])];
    for (const pr of allProps) {
      const distPerson = Math.hypot(pr.cx - person.cx, (pr.cy - person.cy) * 0.7);
      const nearWrist = wrists.some((wr) => Math.hypot(pr.cx - wr.x, pr.cy - wr.y) < 0.22);
      const propMot = computeRegionPixelMotion(ctxA, ctxB, cw, ch, pr.x, pr.y, pr.w, pr.h);
      const isActiveProp = nearWrist || (distPerson < 0.30 && (pr.cat === "cell phone" || propMot > 0.022 || isTalking));
      if (isActiveProp) {
        x0 = Math.min(x0, pr.x - 0.04);
        x1 = Math.max(x1, pr.x + pr.w + 0.04);
        y0 = Math.min(y0, pr.y - 0.04);
        y1 = Math.max(y1, pr.y + pr.h + 0.04);
        hasItemFocus = true;
      }
    }

    // 3. Jika pembicara aktif & menggerakkan tangan/barang di kiri/kanan depannya (misal HP di pinggir frame yg tidak sempat terlabel)
    if (isTalking) {
      const zones = [
        { rx: Math.max(0, person.cx - 0.32), ry: Math.min(0.82, person.eyeY + 0.08), rw: 0.18, rh: 0.45 },
        { rx: Math.min(0.82, person.cx + 0.14), ry: Math.min(0.82, person.eyeY + 0.08), rw: 0.18, rh: 0.45 },
      ];
      for (const z of zones) {
        if (z.rx + z.rw > 1 || z.ry + z.rh > 1) continue;
        const zm = computeRegionPixelMotion(ctxA, ctxB, cw, ch, z.rx, z.ry, z.rw, z.rh);
        if (zm > 0.048) {
          x0 = Math.min(x0, z.rx);
          x1 = Math.max(x1, z.rx + z.rw);
          y1 = Math.max(y1, Math.min(0.98, z.ry + z.rh));
          hasItemFocus = true;
        }
      }
    }

    if (!hasItemFocus) return person.bodyBox || null;
    // Batasi agar tidak melebar ke pembicara lain yang jauh di sisi seberang (> 0.68 lebar frame)
    const clampedX0 = Math.max(0, Math.max(person.cx - 0.38, x0));
    const clampedX1 = Math.min(1, Math.min(person.cx + 0.38, x1));
    return { x: clampedX0, y: Math.max(0, y0), w: Math.max(0.24, clampedX1 - clampedX0), h: Math.min(0.99, y1) - Math.max(0, y0) };
  }

  // --- Smart Layout: 1 pembicara = 1 Layar penuh, 2 orang ngobrol = Split 2 Layar ---
  const TALK_ACTIVE_THRESHOLD = 0.22;

  function isDistinctTalker(a, b) {
    if (!a || !b) return false;
    const dx = Math.abs(a.cx - b.cx);
    if (dx >= 0.18) return true;
    return sigDistance(a.sigRGB, b.sigRGB) >= 0.12;
  }

  function detectTwoDistinctTalkers(rawSegs) {
    const wins = (rawSegs || []).filter((s) => Array.isArray(s.talkers));
    if (wins.length === 0) return false;
    let simultaneous = 0;
    const clusters = [];
    for (const s of wins) {
      const ts = s.talkers;
      let hasPair = false;
      for (let i = 0; i < ts.length && !hasPair; i++) {
        for (let j = i + 1; j < ts.length; j++) {
          if (Math.abs(ts[i].cx - ts[j].cx) >= 0.16) { hasPair = true; break; }
        }
      }
      if (hasPair) simultaneous++;
      for (const t of ts) {
        const c = clusters.find((k) => !isDistinctTalker(k, t));
        if (c) c.count++;
        else clusters.push({ cx: t.cx, sigRGB: t.sigRGB, count: 1 });
      }
    }
    clusters.sort((a, b) => b.count - a.count);
    const need = wins.length >= 6 ? 2 : 1;
    if (simultaneous >= need) return true;
    return clusters.length >= 2 && clusters[1].count >= need;
  }

  async function analyzePodcastWindowPair(landmarker, imgA, imgB, isDual) {
    const res = await analyzePodcastWindowPairCore(landmarker, imgA, imgB, isDual);
    const people = Array.isArray(res.people) ? res.people : [];
    let singleBox;
    if (people.length > 0) {
      const sp = [...people].sort((a, b) => b.talkScore - a.talkScore)[0];
      const buddy = people.find((p) => p !== sp && arePeopleClose(sp, p));
      singleBox = buddy ? frameCentralGroupBox(sp, buddy, 9 / 16) : frameBoxForPodcastPanel(sp, 9 / 16);
    } else if (!isDual && res.topBox) {
      singleBox = res.topBox;
    } else {
      const tcx = res.topBox && typeof res.topBox.cx === "number" ? res.topBox.cx : 0.5;
      const bx = Math.max(0, Math.min(0.48, tcx - 0.26));
      singleBox = { x: bx, y: 0.03, w: 0.52, h: 0.94, cx: bx + 0.26, cy: 0.5, contain: true };
    }
    const talkers = people
      .filter((p) => p.talkScore >= TALK_ACTIVE_THRESHOLD)
      .map((p) => ({ cx: p.cx, sigRGB: p.sigRGB, talkScore: p.talkScore }));
    return { ...res, singleBox, talkers };
  }

  function splitTimelineHasDuplicatePerson(segs, rawSegs) {
    const placeholderCount = (rawSegs || []).filter((s) => s.usedPlaceholder).length;
    if (rawSegs && rawSegs.length > 0 && placeholderCount / rawSegs.length >= 0.3) return true;
    for (const s of segs || []) {
      const t = s.topBox, b = s.bottomBox;
      if (!t || !b) continue;
      const tAlt = t.altStart ?? null, bAlt = b.altStart ?? null;
      if (tAlt !== bAlt) continue; // diambil dari shot/waktu berbeda (kamera bergantian) -> sudah dibedakan via signature
      const ov = Math.max(0, Math.min(t.x + t.w, b.x + b.w) - Math.max(t.x, b.x));
      if (ov / Math.max(0.01, Math.min(t.w, b.w)) > 0.45) return true;
    }
    return false;
  }

  function toSingleScreenTimeline(rawSegs) {
    return mergeTimelineSegments(
      rawSegs.map((s) => ({
        start: s.start,
        end: s.end,
        topBox: s.singleBox || s.topBox,
        bottomBox: null,
        isGroup: !!s.isGroup,
      }))
    );
  }

  async function analyzePodcastWindowPairCore(landmarker, imgA, imgB, isDual) {
    const cw = 640, ch = 360;
    const cA = document.createElement("canvas"); cA.width = cw; cA.height = ch;
    const ctxA = cA.getContext("2d", { willReadFrequently: true });
    ctxA.drawImage(imgA, 0, 0, cw, ch);

    const cB = document.createElement("canvas"); cB.width = cw; cB.height = ch;
    const ctxB = cB.getContext("2d", { willReadFrequently: true });
    ctxB.drawImage(imgB, 0, 0, cw, ch);

    const [faceDetector, poseLm, objDet] = await Promise.all([
      getMediaPipeFaceDetector(),
      getMediaPipePoseLandmarker(),
      getMediaPipeObjectDetector(),
    ]);
    const detA = await detectAllPeopleAndObjectsInFrame(landmarker, faceDetector, poseLm, objDet, imgA, cA, cw, ch);
    const detB = await detectAllPeopleAndObjectsInFrame(landmarker, faceDetector, poseLm, objDet, imgB, cB, cw, ch);

    const people = [];
    for (const fa of detA.people) {
      let bestMatch = null, bestDist = 0.18;
      for (const fb of detB.people) {
        const d = Math.hypot(fa.cx - fb.cx, fa.cy - fb.cy);
        if (d < bestDist) { bestDist = d; bestMatch = fb; }
      }
      const dJaw = bestMatch ? Math.abs(bestMatch.jawOpen - fa.jawOpen) : fa.jawOpen * 0.4;
      const dLip = bestMatch ? Math.abs(bestMatch.lipOpen - fa.lipOpen) : fa.lipOpen * 0.4;
      const dWidth = bestMatch ? Math.abs(bestMatch.mouthWidth - fa.mouthWidth) : 0;
      const maxOpen = Math.max(fa.jawOpen, bestMatch ? bestMatch.jawOpen : 0, fa.lipOpen * 1.4, bestMatch ? bestMatch.lipOpen * 1.4 : 0);

      const pixMotion = computeRegionPixelMotion(ctxA, ctxB, cw, ch, Math.max(0, fa.cx - fa.w), Math.max(0, fa.cy - fa.h * 0.6), Math.min(0.45, fa.w * 2), Math.min(0.65, fa.h * 2.2));
      const mouthPixMotion = computeRegionPixelMotion(ctxA, ctxB, cw, ch, Math.max(0, fa.cx - fa.w * 0.35), Math.max(0, fa.cy + fa.h * 0.08), Math.min(0.25, fa.w * 0.7), Math.min(0.25, fa.h * 0.45));
      const talkScore = dJaw * 8.0 + dLip * 10.0 + dWidth * 3.0 + maxOpen * 1.25 + mouthPixMotion * 4.5;
      const headMotion = bestMatch ? Math.hypot(fa.cx - bestMatch.cx, fa.cy - bestMatch.cy) * 5.0 : 0;
      const listenScore = pixMotion * 4.0 + headMotion + (bestMatch ? Math.abs(bestMatch.smile - fa.smile) * 2.0 : 0) + 0.05;
      const sigRGB = computeFaceAppearanceSig(ctxA, cw, ch, fa);

      if (!people.some((p) => Math.hypot(p.cx - fa.cx, p.cy - fa.cy) < 0.11)) {
        const focusBox = computeAutoTrackFocusBox(fa, bestMatch, detA.props, detB.props, ctxA, ctxB, cw, ch, talkScore >= 0.18);
        people.push({ ...fa, focusBox, talkScore, listenScore, sigRGB });
      }
    }

    const panelAspect = isDual ? (1080 / 960) : (9 / 16);
    if (people.length === 0) {
      // Fallback cerdas berbasis gerak + warna kulit nyata, TIDAK lagi mengasumsikan 0.25/0.75 secara membabi-buta!
      const cols = findActiveSkinMotionColumns(ctxA, ctxB, cw, ch);
      const peakCx = Math.max(0.10, Math.min(0.90, cols[0] ? cols[0].cx : 0.50));
      const primaryF = { cx: peakCx, cy: 0.34, w: 0.16, h: 0.24, eyeY: 0.28, bodyBox: { x: Math.max(0, peakCx - 0.22), y: 0.03, w: 0.44, h: 0.94 } };
      if (!isDual) {
        return { topBox: frameBoxForPodcastPanel(primaryF, panelAspect), bottomBox: null, isGroup: false, people };
      }
      const oppCand = cols.find((c) => Math.abs(c.cx - peakCx) >= 0.32);
      const oppCx = oppCand ? oppCand.cx : (peakCx < 0.5 ? 0.80 : 0.20);
      const oppF = { cx: oppCx, cy: 0.34, w: 0.16, h: 0.24, eyeY: 0.28, bodyBox: { x: Math.max(0, oppCx - 0.22), y: 0.03, w: 0.44, h: 0.94 } };
      const pairBoxes = frameDisjointSplitPair(primaryF, oppF, panelAspect);
      return { ...pairBoxes, isGroup: false, people, usedPlaceholder: true };
    }

    const byTalk = [...people].sort((a, b) => b.talkScore - a.talkScore);
    const speaker1 = byTalk[0];

    if (!isDual) {
      const closeBuddy = people.find((p) => p !== speaker1 && arePeopleClose(speaker1, p));
      if (closeBuddy) {
        return {
          topBox: frameCentralGroupBox(speaker1, closeBuddy, 9 / 16),
          bottomBox: null,
          isGroup: true,
          people,
        };
      }
      return {
        topBox: frameBoxForPodcastPanel(speaker1, 9 / 16),
        bottomBox: null,
        isGroup: false,
        people,
      };
    }

    // Podcast 2 Layar: SELALU 2 orang berbeda (disjoint bounding boxes!)
    const others = people.filter((p) => Math.abs(p.cx - speaker1.cx) >= 0.16);
    if (others.length > 0) {
      others.sort((a, b) => {
        const aTalking = a.talkScore >= 0.25 ? a.talkScore * 2.0 : 0;
        const bTalking = b.talkScore >= 0.25 ? b.talkScore * 2.0 : 0;
        return (bTalking + b.listenScore) - (aTalking + a.listenScore);
      });
      const secondPerson = others[0];
      const pairBoxes = frameDisjointSplitPair(speaker1, secondPerson, panelAspect);
      return { ...pairBoxes, isGroup: false, people };
    }

    // Only 1 face detected in this frame (either single-cam cut OR partner side was momentarily hidden)
    const soloCenter = speaker1.cx >= 0.34 && speaker1.cx <= 0.66;
    if (soloCenter) {
      return {
        topBox: frameBoxForPodcastPanel(speaker1, panelAspect),
        bottomBox: frameBoxForPodcastPanel(speaker1, panelAspect),
        isGroup: false,
        soloPerson: speaker1,
        needsPartnerShot: true,
        people,
      };
    }

    const oppCx = speaker1.cx < 0.5 ? 0.78 : 0.22;
    const partnerPlaceholder = { cx: oppCx, cy: speaker1.cy, w: speaker1.w, h: speaker1.h, eyeY: speaker1.eyeY, bodyBox: { x: Math.max(0, oppCx - 0.20), y: 0.04, w: 0.40, h: 0.92 } };
    const pairBoxes = frameDisjointSplitPair(speaker1, partnerPlaceholder, panelAspect);
    return { ...pairBoxes, isGroup: false, people, usedPlaceholder: true };
  }

  function resolveCameraCutSegments(rawSegs) {
    // Jika Podcast memakai kamera bergantian (Solo A lalu Solo B), pasangkan Top = Pembicara A, Bottom = Pembicara B agar TIDAK pernah 2 layar 1 orang!
    if (!rawSegs || rawSegs.length === 0) return { segments: rawSegs, needsCrossClipPartner: false, soloShots: [] };
    const soloSegs = rawSegs.filter((s) => s.needsPartnerShot && s.soloPerson);
    const nonSoloPeople = [];
    for (const s of rawSegs) {
      if (!s.needsPartnerShot && Array.isArray(s.allPeople) && s.allPeople.length >= 2) {
        for (const p of s.allPeople) nonSoloPeople.push({ sigRGB: p.sigRGB, absStart: s.absStart, absEnd: s.absEnd, box: frameBoxForPodcastPanel(p, 1080 / 960), cx: p.cx });
      }
    }
    if (soloSegs.length === 0) return { segments: rawSegs, needsCrossClipPartner: false, soloShots: nonSoloPeople };

    const soloShots = soloSegs.map((s) => ({
      sigRGB: s.soloPerson.sigRGB,
      absStart: s.absStart,
      absEnd: s.absEnd,
      box: s.topBox,
      cx: s.soloPerson.cx,
    }));

    const basePerson = soloSegs[0].soloPerson;
    let partnerSeg = null;
    let bestDiff = 0;
    for (let i = 1; i < soloSegs.length; i++) {
      const cand = soloSegs[i];
      const sigD = sigDistance(basePerson.sigRGB, cand.soloPerson.sigRGB);
      const posD = Math.abs(basePerson.cx - cand.soloPerson.cx);
      const score = sigD * 1.5 + posD;
      if (score > bestDiff && (sigD >= 0.07 || posD >= 0.14)) {
        bestDiff = score;
        partnerSeg = cand;
      }
    }

    if (!partnerSeg) {
      return {
        segments: rawSegs,
        needsCrossClipPartner: true,
        soloShots: [...soloShots, ...nonSoloPeople],
        primaryShot: soloShots[0],
      };
    }

    const firstSeg = soloSegs[0];
    const resolved = rawSegs.map((s) => {
      if (!s.needsPartnerShot || !s.soloPerson) return s;
      const dFirst = sigDistance(s.soloPerson.sigRGB, firstSeg.soloPerson.sigRGB) + Math.abs(s.soloPerson.cx - firstSeg.soloPerson.cx);
      const dPartner = sigDistance(s.soloPerson.sigRGB, partnerSeg.soloPerson.sigRGB) + Math.abs(s.soloPerson.cx - partnerSeg.soloPerson.cx);
      if (dFirst <= dPartner) {
        return {
          start: s.start,
          end: s.end,
          topBox: { ...s.topBox },
          bottomBox: { ...partnerSeg.topBox, altStart: partnerSeg.start, altEnd: partnerSeg.end },
          isGroup: false,
        };
      } else {
        return {
          start: s.start,
          end: s.end,
          topBox: { ...firstSeg.topBox, altStart: firstSeg.start, altEnd: firstSeg.end },
          bottomBox: { ...s.topBox },
          isGroup: false,
        };
      }
    });
    return { segments: resolved, needsCrossClipPartner: false, soloShots: [...soloShots, ...nonSoloPeople] };
  }

  function mergeTimelineSegments(segments) {
    if (!segments || segments.length === 0) return [];
    const merged = [segments[0]];
    for (let i = 1; i < segments.length; i++) {
      const prev = merged[merged.length - 1];
      const cur = segments[i];
      const sameGroup = !!prev.isGroup === !!cur.isGroup;
      const prevAlt = `${prev.topBox?.altStart ?? ""}|${prev.bottomBox?.altStart ?? ""}`;
      const curAlt = `${cur.topBox?.altStart ?? ""}|${cur.bottomBox?.altStart ?? ""}`;
      const sameTop = Math.hypot(prev.topBox.cx - cur.topBox.cx, prev.topBox.cy - cur.topBox.cy) < 0.045
        && Math.abs(prev.topBox.w - cur.topBox.w) < 0.05
        && !!prev.topBox.contain === !!cur.topBox.contain;
      const sameBot = (!prev.bottomBox && !cur.bottomBox) ||
        (prev.bottomBox && cur.bottomBox
          && Math.hypot(prev.bottomBox.cx - cur.bottomBox.cx, prev.bottomBox.cy - cur.bottomBox.cy) < 0.045
          && Math.abs(prev.bottomBox.w - cur.bottomBox.w) < 0.05
          && !!prev.bottomBox.contain === !!cur.bottomBox.contain);
      if (sameGroup && prevAlt === curAlt && sameTop && sameBot) {
        prev.end = cur.end;
      } else {
        merged.push(cur);
      }
    }
    return merged;
  }

  async function scanPodcastClipTimeline(videoId, clip, isDual) {
    try {
      const segRes = await fetch(`${CLIP_ENGINE_BASE}/api/segment-frames`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId,
          start: clip.start,
          end: clip.end,
          mode: "podcast",
        }),
      });
      if (!segRes.ok) return null;
      const sj = await segRes.json();
      if (!sj.ok || !Array.isArray(sj.pairs) || sj.pairs.length === 0) return null;

      const landmarker = await getMediaPipeFaceLandmarker();
      const rawSegs = [];
      for (const pair of sj.pairs) {
        try {
          const [imgA, imgB] = await Promise.all([loadImageEl(pair.frameA), loadImageEl(pair.frameB)]);
          const resBoxes = await analyzePodcastWindowPair(landmarker, imgA, imgB, isDual);
          rawSegs.push({
            start: pair.start,
            end: pair.end,
            absStart: clip.start + pair.start,
            absEnd: clip.start + pair.end,
            topBox: resBoxes.topBox,
            bottomBox: resBoxes.bottomBox,
            isGroup: !!resBoxes.isGroup,
            soloPerson: resBoxes.soloPerson || null,
            needsPartnerShot: !!resBoxes.needsPartnerShot,
            allPeople: resBoxes.people || [],
            singleBox: resBoxes.singleBox || null,
            talkers: resBoxes.talkers || [],
            usedPlaceholder: !!resBoxes.usedPlaceholder,
          });
        } catch {}
      }
      if (!isDual) {
        clip._castShots = [];
        clip._needsCrossPartner = false;
        return mergeTimelineSegments(rawSegs);
      }
      // Hanya 1 orang yang ngomong sepanjang klip -> 1 Layar penuh (tidak dipaksa split agar tidak ngebug)
      if (rawSegs.length > 0 && !detectTwoDistinctTalkers(rawSegs)) {
        clip._castShots = [];
        clip._needsCrossPartner = false;
        clip.forceSingleScreen = true;
        clip.partnerSegment = null;
        return toSingleScreenTimeline(rawSegs);
      }
      clip.forceSingleScreen = false;
      const resCut = resolveCameraCutSegments(rawSegs);
      clip._castShots = resCut.soloShots || [];
      clip._needsCrossPartner = !!resCut.needsCrossClipPartner;
      clip._primaryShot = resCut.primaryShot || (clip._castShots[0] || null);
      const finalSegs = mergeTimelineSegments(resCut.segments);
      // Pengaman terakhir: jika masih ada segmen yg atas & bawah menampilkan ORANG YANG SAMA / kursi kosong -> 1 Layar saja
      if (!clip._needsCrossPartner && splitTimelineHasDuplicatePerson(finalSegs, rawSegs)) {
        clip._castShots = [];
        clip.forceSingleScreen = true;
        clip.partnerSegment = null;
        return toSingleScreenTimeline(rawSegs);
      }
      return finalSegs;
    } catch {
      return null;
    }
  }

  function findDistinctPartnerFromCast(primaryShot, castShots) {
    if (!primaryShot || !Array.isArray(castShots) || castShots.length === 0) return null;
    let best = null;
    let bestScore = 0;
    for (const c of castShots) {
      if (!c || !c.sigRGB) continue;
      const sigD = sigDistance(primaryShot.sigRGB, c.sigRGB);
      const posD = Math.abs((primaryShot.cx || 0.5) - (c.cx || 0.5));
      const score = sigD * 1.5 + posD * 0.7;
      if ((sigD >= 0.07 || posD >= 0.16) && score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  // --- FULL AUTOMATIC YOUTUBE PIPELINE (Analyze -> Scan Facecam -> Render ALL MP4 -> Reveal Locked Results) ---
  async function runYouTubeAutoClipPipeline() {
    if (!isAcLoggedIn()) {
      openAcAuthModal(() => runYouTubeAutoClipPipeline());
      return;
    }

    const rawUrl = el.youtubeUrlInput.value.trim();
    const videoId = extractYouTubeId(rawUrl);
    if (!videoId) {
      showToast("Link YouTube tidak valid! Paste link video / live stream YouTube.", "error");
      el.youtubeUrlInput.focus();
      return;
    }

    await checkServerStatus();
    if (!state.serverOnline || !state.canExportMp4) {
      openLocalEngineModal();
      return;
    }

    state.mode = "youtube";
    state.maxClips = Number(el.maxClipsSelect.value);
    state.sensitivity = el.sensitivitySelect.value;
    state.aspect = el.aspectSelect.value;

    setBusyControls(true);
    startRenderScreen(
      "Sedang Memproses Auto-Klip YouTube...",
      "Mengambil metadata stream & membaca puncak momen paling seru..."
    );
    setStepState(el.rstep1, "active", "Menganalisis...");

    try {
      // STEP 1: Analyze YouTube video & detect exciting moments
      let data = null;
      if (state.serverOnline) {
        const qs = new URLSearchParams({
          url: rawUrl,
          duration: String(state.targetDuration),
          maxClips: String(state.maxClips),
          sensitivity: state.sensitivity,
        });
        updateRenderProgress(12, "Mendeteksi Momen Paling Seru...", "Membaca data Most Replayed Heatmap & Chapters YouTube...", "Langkah 1/3 • Analisis Video");
        const res = await fetch(`${CLIP_ENGINE_BASE}/api/analyze?${qs.toString()}`, {
          headers: getEngineHeaders(),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          throw new Error(json.error || "Gagal menganalisis video YouTube.");
        }
        data = json;
      } else {
        throw new Error(
          IS_LOCAL_HOST
            ? "Server lokal belum aktif! Jalankan START_AUTOCLIP.bat di PC kamu."
            : "Local Engine PC belum aktif. Jalankan START_AUTOCLIP.bat, atau pakai tab Upload Video Lokal."
        );
      }

      if (!data.clips || data.clips.length === 0) {
        throw new Error("Tidak ada segmen klip yang berhasil dideteksi dari video ini.");
      }

      setStepState(el.rstep1, "done", `${data.clips.length} Momen Ditemukan`);
      updateRenderProgress(26, "Momen Seru Ditemukan!", `Berhasil mendeteksi ${data.clips.length} momen terbaik dari "${data.title}".`, "Langkah 2/3 • Analisis Kamera & Layout");

      let effAspect = getEffectiveRenderAspect();
      // STEP 2: Auto-Scan Facecam (Gameplay 2 Layar) or Mouth/Listener Tracking (Podcast)
      setStepState(el.rstep2, "active", "Memindai Video...");
      if (effAspect === "9:16-split") {
        updateRenderProgress(34, "Memindai Wajah Streamer (Facecam)...", "Mengambil frame asli untuk mengunci wajah/orang di facecam secara akurat...", "Langkah 2/3 • Scan Facecam Multi-Frame");
        state.facecamFace = null;
        await autoScanYouTubeFacecam(data.videoId, data.clips, data.duration);
        if (facecamLooksLikeRealScene(state.facecamFace)) {
          // Bukan gameplay ber-webcam: ini orang asli di scene utama (podcast/obrolan) -> pakai Smart Podcast agar atas & bawah BEDA orang
          effAspect = "9:16-podcast-2";
          showToast("Terdeteksi video podcast/obrolan (bukan gameplay) — otomatis pakai Smart Podcast: atas & bawah beda orang.", "info");
        } else {
          setStepState(el.rstep2, "done", `Facecam (${state.facecamZoneLabel})`);
        }
      }
      if (effAspect === "9:16-podcast-1" || effAspect === "9:16-podcast-2") {
        const isDualPod = effAspect === "9:16-podcast-2";
        updateRenderProgress(32, "Mendeteksi Mulut Bicara & Pembicara Berbeda...", isDualPod ? "Memetakan 2 pembicara/penyimak berbeda agar layar atas & bawah tidak duplikat..." : "Melacak pembicara dengan gerakan mulut aktif untuk layout 1 layar...", "Langkah 2/3 • Podcast Vision AI");
        const globalCastShots = [];
        for (let i = 0; i < data.clips.length; i++) {
          const clip = data.clips[i];
          setStepState(el.rstep2, "active", `Scan Podcast ${i + 1}/${data.clips.length}`);
          clip.timelineSegments = await scanPodcastClipTimeline(data.videoId, clip, isDualPod);
          if (Array.isArray(clip._castShots)) globalCastShots.push(...clip._castShots);
        }

        // Jika ada klip monolog 1 kamera, cari lawan bicara/tamu di klip lain atau titik lain video yang sama!
        if (isDualPod && data.clips.some((c) => c._needsCrossPartner)) {
          let probedVideoWide = false;
          for (const clip of data.clips) {
            if (!clip._needsCrossPartner || !clip._primaryShot) continue;
            let partnerShot = findDistinctPartnerFromCast(clip._primaryShot, globalCastShots);
            if (!partnerShot && !probedVideoWide && data.duration > 30) {
              probedVideoWide = true;
              setStepState(el.rstep2, "active", "Mencari Lawan Bicara...");
              const probeFracs = [0.16, 0.40, 0.65, 0.86];
              for (const f of probeFracs) {
                const ps = Math.max(0, Math.floor(data.duration * f));
                const pe = Math.min(data.duration, ps + 6);
                if (pe - ps < 2) continue;
                const probeClip = { start: ps, end: pe };
                await scanPodcastClipTimeline(data.videoId, probeClip, true);
                if (Array.isArray(probeClip._castShots)) globalCastShots.push(...probeClip._castShots);
              }
              partnerShot = findDistinctPartnerFromCast(clip._primaryShot, globalCastShots);
            }
            if (partnerShot) {
              clip.partnerSegment = {
                start: partnerShot.absStart,
                end: Math.min(data.duration, Math.max(partnerShot.absStart + 5, partnerShot.absEnd)),
                box: partnerShot.box,
              };
            } else {
              // Video benar-benar hanya berisi 1 pembicara tunggal: hindari menduplikasi muka yang sama di 2 layar!
              clip.forceSingleScreen = true;
            }
          }
        }
        const singleCount = data.clips.filter((c) => c.forceSingleScreen).length;
        setStepState(el.rstep2, "done", isDualPod ? `Smart Podcast (${data.clips.length - singleCount} Split • ${singleCount} 1 Layar)` : "Podcast 1 Layar (Mulut Aktif)");
      } else if (effAspect === "16:9") {
        setStepState(el.rstep2, "done", "Asli 16:9 (Tanpa Gerakan Kamera)");
      } else if (effAspect === "9:16-game-only") {
        setStepState(el.rstep2, "done", "Gameplay 1 Layar");
      } else if (effAspect !== "9:16-split") {
        setStepState(el.rstep2, "done", `Format ${effAspect}`);
      }

      // STEP 3: Render ALL Clips into real .MP4 files!
      if (!state.canExportMp4) {
        throw new Error(
          IS_LOCAL_HOST
            ? "yt-dlp / FFmpeg belum terpasang. Jalankan INSTALL_EXPORT_TOOLS.bat lalu restart START_AUTOCLIP.bat."
            : "yt-dlp / FFmpeg belum terpasang di PC kamu, atau gunakan tab Upload Video Lokal."
        );
      }

      const totalClips = data.clips.length;
      setStepState(el.rstep3, "active", `0 / ${totalClips} MP4`);
      el.rstep3Sub.textContent = `Memotong & merender ${totalClips} file MP4 siap download...`;

      let renderedCount = 0;
      for (let i = 0; i < totalClips; i++) {
        const clip = data.clips[i];
        renderClipPillsProgress(data.clips, i);

        const basePct = 40 + (i / totalClips) * 56;
        updateRenderProgress(
          basePct,
          `Merender Klip #${i + 1} dari ${totalClips} ke File .MP4...`,
          `${clip.title} (${formatTime(clip.start)} → ${formatTime(clip.end)} • ${clip.duration} detik)`,
          `Render MP4: ${i + 1} / ${totalClips}`
        );
        setStepState(el.rstep3, "active", `Klip ${i + 1}/${totalClips}`);

        const clipHeaders = getEngineHeaders({ "Content-Type": "application/json" });

        const res = await fetch(`${CLIP_ENGINE_BASE}/api/prepare-clip`, {
          method: "POST",
          headers: clipHeaders,
          body: JSON.stringify({
            videoId: data.videoId,
            start: clip.start,
            end: clip.end,
            aspect: (clip.renderAspect = clip.forceSingleScreen ? "9:16-podcast-1" : effAspect),
            facecam: state.facecam,
            splitOrder: state.splitOrder,
            camRatio: state.camRatio,
            timelineSegments: clip.timelineSegments || null,
            partnerSegment: clip.partnerSegment || null,
            donorBoost: !!state.userIsDonor,
          }),
        });
        const prep = await res.json();
        if (!res.ok || !prep.ok) {
          throw new Error(prep.error || `Gagal merender Klip #${i + 1} ke MP4.`);
        }

        clip.mp4Url = prep.mp4Url;
        clip.rawUrl = prep.rawUrl;
        clip.fileName = prep.fileName;
        clip.sizeBytes = prep.sizeBytes;
        clip.mp4Status = "ready";
        renderedCount++;
        renderClipPillsProgress(data.clips, i);
      }

      setStepState(el.rstep3, "done", `${renderedCount}/${totalClips} MP4 Siap`);
      updateRenderProgress(
        100,
        "Semua Klip MP4 Selesai Dirender! 🎉",
        `${renderedCount} file klip .MP4 sudah jadi dan siap diputar & diunduh.`,
        `Selesai • ${renderedCount} File MP4`
      );

      // Brief smooth completion beat before showing locked final results
      await new Promise((r) => setTimeout(r, 650));
      stopRenderScreen();
      revealFinalResults(data);
      showToast(`Selesai! ${renderedCount} klip MP4 sudah jadi & siap download!`, "success");
    } catch (err) {
      stopRenderScreen();
      showToast(err.message || "Gagal memproses auto-klip.", "error");
    } finally {
      setBusyControls(false);
    }
  }

  // --- FULL AUTOMATIC LOCAL VIDEO PIPELINE ---
  async function handleLocalVideoFile(file) {
    if (!file || state.isRendering) return;
    if (needsSupportUpgrade()) {
      openAutoClipSupportModal();
      return;
    }
    state.mode = "local";
    state.maxClips = Number(el.maxClipsSelect.value);
    state.sensitivity = el.sensitivitySelect.value;
    state.aspect = el.aspectSelect.value;

    if (state.localObjectUrl) URL.revokeObjectURL(state.localObjectUrl);
    state.localObjectUrl = URL.createObjectURL(file);

    el.localFileName.textContent = `📁 ${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`;
    el.localFileName.classList.remove("hidden");

    setBusyControls(true);
    startRenderScreen(
      "Memproses Rekaman Stream Lokal...",
      "Menganalisis lonjakan audio (teriakan/tawa/momen seru) & merender klip video..."
    );
    setStepState(el.rstep1, "active", "Analisis Audio...");

    const srcVideo = document.createElement("video");
    srcVideo.src = state.localObjectUrl;
    srcVideo.muted = true;
    srcVideo.playsInline = true;

    try {
      await new Promise((resolve, reject) => {
        srcVideo.onloadedmetadata = resolve;
        srcVideo.onerror = () => reject(new Error("Format video tidak didukung oleh browser."));
      });

      const dur = Math.floor(srcVideo.duration || 0);
      if (dur <= 1) throw new Error("Durasi video terlalu pendek.");

      const thumbDataUrl = await captureVideoThumb(srcVideo);
      updateRenderProgress(18, "Mendeteksi Puncak Suara Seru...", "Memindai energi audio rekaman stream via Web Audio API...", "Langkah 1/3 • Audio Peak AI");

      let heatmap = [];
      let methodLabel = "audio_peaks";
      if (file.size <= 220 * 1024 * 1024) {
        try {
          const arrBuf = await file.arrayBuffer();
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          const ctx = new AudioCtx();
          const audioBuf = await ctx.decodeAudioData(arrBuf);
          const chData = audioBuf.getChannelData(0);
          const bucketSec = Math.max(1, Math.ceil(dur / 180));
          const samplesPerBucket = Math.floor(audioBuf.sampleRate * bucketSec);

          const rawRms = [];
          let maxRms = 0.0001;
          for (let offset = 0; offset < chData.length; offset += samplesPerBucket) {
            let sumSq = 0, count = 0;
            const end = Math.min(chData.length, offset + samplesPerBucket);
            const step = Math.max(1, Math.floor((end - offset) / 2000));
            for (let i = offset; i < end; i += step) {
              sumSq += chData[i] * chData[i];
              count++;
            }
            const rms = Math.sqrt(sumSq / Math.max(1, count));
            rawRms.push(rms);
            if (rms > maxRms) maxRms = rms;
          }
          await ctx.close();

          heatmap = rawRms.map((rms, idx) => ({
            startSec: idx * bucketSec,
            durationSec: bucketSec,
            intensity: Number(Math.min(1, Math.pow(rms / maxRms, 0.85)).toFixed(4)),
          }));
        } catch {
          methodLabel = "smart_pacing";
        }
      } else {
        methodLabel = "smart_pacing";
      }

      let clips = [];
      if (heatmap.length >= 5) {
        clips = detectClipsFromHeatmapClient(heatmap, dur, state.targetDuration, state.maxClips, state.sensitivity);
      } else {
        const gen = generateSmartClipsFromCurve(dur, state.targetDuration, state.maxClips);
        heatmap = gen.heatmap;
        clips = gen.clips;
      }

      setStepState(el.rstep1, "done", `${clips.length} Momen Ditemukan`);

      let effAspect = getEffectiveRenderAspect();
      // STEP 2: Auto-Scan Facecam (Gameplay 2 Layar) or Podcast Tracking across frames of uploaded video
      setStepState(el.rstep2, "active", "Memindai Video...");
      if (effAspect === "9:16-split") {
        updateRenderProgress(32, "Memindai Wajah Streamer (Facecam)...", "Mengambil 4 frame tajam dari rekaman untuk mengunci posisi wajah/orang secara akurat...", "Langkah 2/3 • Scan Facecam Multi-Frame");
        const localCanvases = [];
        const localTimes = [
          clips[0] ? clips[0].peakTime || clips[0].start : dur * 0.2,
          clips[0] ? Math.min(dur - 0.5, (clips[0].start || 0) + 2) : dur * 0.35,
          clips[1] ? clips[1].peakTime || clips[1].start : dur * 0.55,
          clips[2] ? clips[2].peakTime || clips[2].start : dur * 0.8,
        ];
        for (const t of localTimes) {
          srcVideo.currentTime = Math.max(0.5, Math.min(dur - 0.5, t));
          await new Promise((r) => {
            const h = () => { srcVideo.removeEventListener("seeked", h); r(); };
            srcVideo.addEventListener("seeked", h);
            setTimeout(r, 1200);
          });
          const fc = document.createElement("canvas");
          fc.width = 640; fc.height = 360;
          fc.getContext("2d").drawImage(srcVideo, 0, 0, 640, 360);
          localCanvases.push(fc);
        }
        const det = await detectFacecamAcrossFrames(localCanvases);
        state.facecam = det.box;
        state.facecamZoneLabel = det.zoneLabel;
        state.facecamFace = det.face || null;
        if (facecamLooksLikeRealScene(state.facecamFace)) {
          effAspect = "9:16-podcast-2";
          showToast("Terdeteksi video podcast/obrolan (bukan gameplay) — otomatis pakai Smart Podcast: atas & bawah beda orang.", "info");
        } else {
          setStepState(el.rstep2, "done", `Facecam (${state.facecamZoneLabel})`);
        }
      }
      if (effAspect === "9:16-podcast-1" || effAspect === "9:16-podcast-2") {
        const isDualPod = effAspect === "9:16-podcast-2";
        updateRenderProgress(32, "Mendeteksi Mulut Bicara & Penyimak Podcast...", "Memindai pasangan frame dari rekaman lokal untuk mengikuti pembicara...", "Langkah 2/3 • Podcast Vision AI");
        const landmarker = await getMediaPipeFaceLandmarker();
        for (let ci = 0; ci < clips.length; ci++) {
          const clip = clips[ci];
          const clipLen = Math.max(2, clip.end - clip.start);
          const stepSec = Math.max(1.2, clipLen / 16);
          const rawWin = [];
          for (let offset = 0.2; offset < clipLen - 0.4; offset += stepSec) {
            const tA = Math.min(dur - 0.5, clip.start + offset);
            const tB = Math.min(dur - 0.1, tA + 0.35);
            const grabLocal = async (t) => {
              srcVideo.currentTime = t;
              await new Promise((r) => {
                const h = () => { srcVideo.removeEventListener("seeked", h); r(); };
                srcVideo.addEventListener("seeked", h);
                setTimeout(r, 900);
              });
              const fc = document.createElement("canvas");
              fc.width = 640; fc.height = 360;
              fc.getContext("2d").drawImage(srcVideo, 0, 0, 640, 360);
              return fc;
            };
            const fcA = await grabLocal(tA);
            const fcB = await grabLocal(tB);
            const resBoxes = await analyzePodcastWindowPair(landmarker, fcA, fcB, isDualPod);
            rawWin.push({
              start: Number(offset.toFixed(2)),
              end: Number(Math.min(clipLen, offset + stepSec).toFixed(2)),
              topBox: resBoxes.topBox,
              bottomBox: resBoxes.bottomBox,
              isGroup: !!resBoxes.isGroup,
              soloPerson: resBoxes.soloPerson || null,
              needsPartnerShot: !!resBoxes.needsPartnerShot,
              singleBox: resBoxes.singleBox || null,
              talkers: resBoxes.talkers || [],
              usedPlaceholder: !!resBoxes.usedPlaceholder,
            });
          }
          if (isDualPod && rawWin.length > 0 && !detectTwoDistinctTalkers(rawWin)) {
            clip.forceSingleScreen = true;
            clip.timelineSegments = toSingleScreenTimeline(rawWin);
            continue;
          }
          clip.forceSingleScreen = false;
          const resolvedLocal = isDualPod ? resolveCameraCutSegments(rawWin).segments : rawWin;
          clip.timelineSegments = mergeTimelineSegments(resolvedLocal);
          if (isDualPod && splitTimelineHasDuplicatePerson(clip.timelineSegments, rawWin)) {
            clip.forceSingleScreen = true;
            clip.timelineSegments = toSingleScreenTimeline(rawWin);
          }
        }
        setStepState(el.rstep2, "done", isDualPod ? "Podcast 2 Layar (Pembicara + Penyimak)" : "Podcast 1 Layar (Mulut Aktif)");
      } else if (effAspect === "16:9") {
        setStepState(el.rstep2, "done", "Asli 16:9 (Tanpa Gerakan Kamera)");
      } else if (effAspect !== "9:16-split") {
        setStepState(el.rstep2, "done", `Format ${effAspect}`);
      }

      // STEP 3: Render all local clips in browser into ready Blob URLs
      setStepState(el.rstep3, "active", `0 / ${clips.length} Video`);
      for (let i = 0; i < clips.length; i++) {
        const clip = clips[i];
        renderClipPillsProgress(clips, i);
        const pct = 40 + (i / clips.length) * 56;
        updateRenderProgress(
          pct,
          `Merender Klip Lokal #${i + 1} dari ${clips.length}...`,
          `${clip.title} (${clip.duration} detik • real-time capture)`,
          `Render Klip: ${i + 1} / ${clips.length}`
        );
        setStepState(el.rstep3, "active", `Klip ${i + 1}/${clips.length}`);

        const blob = await renderLocalClipBlob(srcVideo, clip, effAspect);
        const safeName = file.name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 28);
        clip.mp4Url = URL.createObjectURL(blob);
        clip.fileName = `AutoClip_${safeName}_${clip.start}-${clip.end}s.webm`;
        clip.sizeBytes = blob.size;
        clip.mp4Status = "ready";
        renderClipPillsProgress(clips, i);
      }

      setStepState(el.rstep3, "done", `${clips.length}/${clips.length} Video Siap`);
      updateRenderProgress(100, "Semua Klip Selesai Dirender! 🎉", "Semua video klip sudah jadi dan siap download.", `Selesai • ${clips.length} Video`);

      await new Promise((r) => setTimeout(r, 550));
      stopRenderScreen();
      revealFinalResults({
        videoId: null,
        url: "",
        title: file.name.replace(/\.[^.]+$/, ""),
        author: "Rekaman Lokal (OBS / Stream)",
        duration: dur,
        thumbnail: thumbDataUrl,
        sourceMethod: methodLabel,
        heatmap,
        clips,
      });
      showToast(`Selesai! ${clips.length} klip video sudah jadi & siap download!`, "success");
    } catch (err) {
      stopRenderScreen();
      showToast(err.message || "Gagal memproses video lokal.", "error");
    } finally {
      setBusyControls(false);
    }
  }

  function drawCoverRect(ctx, source, sx, sy, sw, sh, dx, dy, dw, dh) {
    const srcRatio = sw / Math.max(1, sh);
    const dstRatio = dw / Math.max(1, dh);
    let cropX = sx, cropY = sy, cropW = sw, cropH = sh;
    if (srcRatio > dstRatio) {
      cropW = sh * dstRatio;
      cropX = sx + (sw - cropW) / 2;
    } else {
      cropH = sw / dstRatio;
      cropY = sy + (sh - cropH) / 2;
    }
    ctx.drawImage(source, cropX, cropY, cropW, cropH, dx, dy, dw, dh);
  }

  async function renderLocalClipBlob(video, clip, aspectOverride) {
    const effAspect = aspectOverride || getEffectiveRenderAspect();
    clip.renderAspect = clip.forceSingleScreen && effAspect === "9:16-podcast-2" ? "9:16-podcast-1" : effAspect;
    const canvas = document.createElement("canvas");
    if (effAspect.startsWith("9:16")) {
      canvas.width = 720;
      canvas.height = 1280;
    } else if (effAspect === "1:1") {
      canvas.width = 720;
      canvas.height = 720;
    } else {
      canvas.width = 1280;
      canvas.height = 720;
    }
    const ctx = canvas.getContext("2d");
    const tracks = [...canvas.captureStream(30).getVideoTracks()];
    if (video.captureStream) {
      video.captureStream().getAudioTracks().forEach((t) => tracks.push(t));
    }
    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : "video/webm";
    const recorder = new MediaRecorder(new MediaStream(tracks), { mimeType, videoBitsPerSecond: 4000000 });
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    const stopped = new Promise((res) => { recorder.onstop = res; });

    video.muted = true;
    video.currentTime = clip.start;
    await new Promise((r) => {
      const h = () => { video.removeEventListener("seeked", h); r(); };
      video.addEventListener("seeked", h);
    });

    recorder.start(200);
    await video.play();

    const draw = () => {
      const vw = video.videoWidth || 1280;
      const vh = video.videoHeight || 720;
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.fillStyle = "#08090e";
      ctx.fillRect(0, 0, cw, ch);

      if (effAspect === "16:9") {
        // Landscape original: NO camera movement or cropping, preserve full original framing
        const s = Math.min(cw / vw, ch / vh);
        ctx.drawImage(video, (cw - vw * s) / 2, (ch - vh * s) / 2, vw * s, vh * s);
      } else if (effAspect === "9:16-split") {
        const camH = Math.round(ch * state.camRatio);
        const gameH = ch - camH;
        const camY = state.splitOrder === "game-top" ? gameH : 0;
        const gameY = state.splitOrder === "game-top" ? 0 : camH;
        drawCoverRect(ctx, video, state.facecam.x * vw, state.facecam.y * vh, state.facecam.w * vw, state.facecam.h * vh, 0, camY, cw, camH);
        drawCoverRect(ctx, video, 0, 0, vw, vh, 0, gameY, cw, gameH);
      } else if (effAspect === "9:16-podcast-1" || effAspect === "9:16-podcast-2") {
        // Constant 9:16 crop window (zero zoom in/out) + smooth real-time horizontal face auto-tracking
        const relT = Math.max(0, video.currentTime - clip.start);
        const segs = Array.isArray(clip.timelineSegments) && clip.timelineSegments.length ? clip.timelineSegments : null;

        let targetCx = 0.5;
        if (segs) {
          const kfs = segs.map((s) => {
            const b = s.topBox || { x: 0.25, w: 0.5 };
            const cx = Math.max(0.05, Math.min(0.95, (Number(b.x) || 0) + (Number(b.w) || 0.5) / 2));
            const tMid = ((Number(s.start) || 0) + (Number(s.end) || 0)) / 2;
            return { t: tMid, cx };
          }).sort((a, b) => a.t - b.t);

          if (kfs.length === 1 || relT <= kfs[0].t) {
            targetCx = kfs[0].cx;
          } else if (relT >= kfs[kfs.length - 1].t) {
            targetCx = kfs[kfs.length - 1].cx;
          } else {
            for (let ki = 0; ki < kfs.length - 1; ki++) {
              const a = kfs[ki];
              const b = kfs[ki + 1];
              if (relT >= a.t && relT <= b.t) {
                const span = Math.max(0.001, b.t - a.t);
                const rawP = (relT - a.t) / span;
                // Smoothstep easing for natural synchronized pan without sudden jerks
                const p = rawP * rawP * (3 - 2 * rawP);
                targetCx = a.cx + (b.cx - a.cx) * p;
                break;
              }
            }
          }
        }

        const cropH = vh;
        const cropW = Math.min(vw, Math.round((vh * 9) / 16));
        const maxSx = Math.max(0, vw - cropW);
        const sx = Math.max(0, Math.min(maxSx, targetCx * vw - cropW / 2));
        ctx.drawImage(video, sx, 0, cropW, cropH, 0, 0, cw, ch);
      } else if (effAspect === "9:16-blur") {
        ctx.save();
        ctx.filter = "blur(22px) brightness(0.6)";
        drawCoverRect(ctx, video, 0, 0, vw, vh, 0, 0, cw, ch);
        ctx.restore();
        const s = Math.min(cw / vw, ch / vh);
        ctx.drawImage(video, (cw - vw * s) / 2, (ch - vh * s) / 2, vw * s, vh * s);
      } else {
        drawCoverRect(ctx, video, 0, 0, vw, vh, 0, 0, cw, ch);
      }

      if (video.currentTime < clip.end && !video.ended) {
        requestAnimationFrame(draw);
      } else {
        video.pause();
        if (recorder.state !== "inactive") recorder.stop();
      }
    };
    requestAnimationFrame(draw);
    await stopped;
    return new Blob(chunks, { type: "video/webm" });
  }

  function captureVideoThumb(videoEl) {
    return new Promise((resolve) => {
      const fallback = "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" fill="#151826"><rect width="320" height="180"/><text x="50%" y="52%" fill="#9aa2be" font-family="sans-serif" font-size="16" text-anchor="middle">LOCAL VIDEO</text></svg>');
      const onSeeked = () => {
        videoEl.removeEventListener("seeked", onSeeked);
        try {
          const c = document.createElement("canvas");
          c.width = 320; c.height = 180;
          c.getContext("2d").drawImage(videoEl, 0, 0, 320, 180);
          resolve(c.toDataURL("image/jpeg", 0.75));
        } catch { resolve(fallback); }
      };
      videoEl.addEventListener("seeked", onSeeked);
      try { videoEl.currentTime = Math.min(2, (videoEl.duration || 1) * 0.1); } catch { resolve(fallback); }
      setTimeout(() => resolve(fallback), 1500);
    });
  }

  function generateSmartClipsFromCurve(durationSec, targetDur, maxClips) {
    const dur = Math.max(15, Math.floor(durationSec));
    const clipLen = targetDur === 0 ? Math.min(30, dur) : Math.min(dur, Math.max(1, targetDur));
    const bins = 60, binDur = dur / bins, heatmap = [];
    for (let i = 0; i < bins; i++) {
      heatmap.push({ startSec: Number((i * binDur).toFixed(1)), durationSec: Number(binDur.toFixed(1)), intensity: Number((0.25 + 0.25 * Math.abs(Math.sin(i * 0.35 + 1.1))).toFixed(3)) });
    }
    const usableStart = Math.min(10, Math.floor(dur * 0.05));
    const span = Math.max(1, dur - usableStart - clipLen - 5);
    const count = Math.min(maxClips, Math.max(1, Math.floor(dur / Math.max(12, clipLen))));
    const clips = [];
    for (let i = 0; i < count; i++) {
      const start = Math.floor(usableStart + span * (count === 1 ? 0.25 : i / (count - 1)));
      const end = Math.min(dur, start + clipLen);
      const peak = Math.floor(start + (end - start) / 2);
      const isDeep = count >= 2 && i === count - 1;
      clips.push({
        id: `clip_${i + 1}`,
        rank: i + 1,
        category: isDeep ? "deep_talk" : "hype",
        badgeLabel: isDeep ? "🎭 Deep Talk / Obrolan Serius" : "🔥 Momen Seru",
        title: isDeep ? `🎭 Obrolan Dalam & Serius (${formatTime(start)})` : `Momen Seru #${i + 1} (${formatTime(start)})`,
        start, end, duration: end - start, peakTime: peak,
        score: isDeep ? Math.max(82, 92 - i * 2) : Math.max(70, 90 - i * 3),
        source: isDeep ? "Deep Talk Pacing" : "Smart Pacing",
      });
    }
    return { heatmap, clips };
  }

  function detectClipsFromHeatmapClient(heatmap, durationSec, targetDur, maxClips, sensitivity) {
    const threshold = sensitivity === "high" ? 0.35 : sensitivity === "low" ? 0.7 : 0.5;
    const candidates = [];
    for (let i = 0; i < heatmap.length; i++) {
      const curr = heatmap[i];
      const prev = i > 0 ? heatmap[i - 1].intensity : 0;
      const next = i < heatmap.length - 1 ? heatmap[i + 1].intensity : 0;
      if (curr.intensity >= prev && curr.intensity >= next && curr.intensity >= threshold) {
        candidates.push({ peakTime: curr.startSec + curr.durationSec / 2, intensity: curr.intensity });
      }
    }
    if (candidates.length < 3) {
      [...heatmap].sort((a, b) => b.intensity - a.intensity).slice(0, maxClips * 3).forEach((pt) => {
        candidates.push({ peakTime: pt.startSec + pt.durationSec / 2, intensity: pt.intensity });
      });
    }
    candidates.sort((a, b) => b.intensity - a.intensity);

    const len = targetDur === 0 ? 30 : Math.min(180, Math.max(1, targetDur));
    const clipLen = Math.min(durationSec, len);

    // Pick at least 1 Deep Talk / Serious sustained conversational segment when maxClips >= 2
    let deepCandidate = null;
    if (maxClips >= 2 && heatmap.length >= 6) {
      let bestDeepScore = -1;
      for (let i = 0; i < heatmap.length - 4; i++) {
        const win = heatmap.slice(i, Math.min(heatmap.length, i + 6));
        const avg = win.reduce((s, w) => s + w.intensity, 0) / win.length;
        const meanDiff = win.reduce((s, w) => s + Math.abs(w.intensity - avg), 0) / win.length;
        if (avg >= 0.22 && avg <= 0.74) {
          const steadyScore = (1 - Math.min(1, meanDiff * 3)) * 0.65 + (1 - Math.abs(avg - 0.45)) * 0.35;
          if (steadyScore > bestDeepScore) {
            bestDeepScore = steadyScore;
            const midPt = win[Math.floor(win.length / 2)];
            deepCandidate = { peakTime: midPt.startSec + midPt.durationSec / 2, intensity: avg, steadyScore };
          }
        }
      }
    }

    const chosen = [];
    const hypeLimit = deepCandidate ? Math.max(1, maxClips - 1) : maxClips;
    for (const c of candidates) {
      if (chosen.length >= hypeLimit) break;
      let start = Math.floor(c.peakTime - clipLen * 0.35);
      if (start < 0) start = 0;
      let end = start + clipLen;
      if (end > durationSec) { end = durationSec; start = Math.max(0, end - clipLen); }
      if (chosen.some((ex) => Math.min(end, ex.end) - Math.max(start, ex.start) > Math.min(clipLen, ex.duration) * 0.25)) continue;
      chosen.push({
        id: `clip_${chosen.length + 1}`, rank: chosen.length + 1,
        category: "hype", badgeLabel: "🔥 Momen Seru",
        title: `Momen Hype #${chosen.length + 1} (${formatTime(start)})`,
        start, end, duration: end - start, peakTime: Math.round(c.peakTime),
        score: Math.min(99, Math.max(60, Math.round(58 + c.intensity * 41))), source: "Web Audio Peak",
      });
    }

    if (deepCandidate && chosen.length < maxClips) {
      let start = Math.floor(deepCandidate.peakTime - clipLen * 0.35);
      if (start < 0) start = 0;
      let end = start + clipLen;
      if (end > durationSec) { end = durationSec; start = Math.max(0, end - clipLen); }
      const overlaps = chosen.some((ex) => Math.min(end, ex.end) - Math.max(start, ex.start) > Math.min(clipLen, ex.duration) * 0.45);
      if (!overlaps) {
        chosen.push({
          id: `clip_${chosen.length + 1}`, rank: chosen.length + 1,
          category: "deep_talk", badgeLabel: "🎭 Deep Talk / Obrolan Serius",
          title: `🎭 Obrolan Dalam & Serius (${formatTime(start)})`,
          start, end, duration: end - start, peakTime: Math.round(deepCandidate.peakTime),
          score: Math.min(95, Math.max(82, Math.round(78 + deepCandidate.steadyScore * 16))),
          source: "Deep Talk Audio AI",
        });
      }
    }
    return chosen;
  }

  // --- Reveal Final Locked Results (Read-Only!) ---
  function revealFinalResults(data) {
    state.videoId = data.videoId || null;
    state.videoUrl = data.url || "";
    state.title = data.title || "Video Tanpa Judul";
    state.author = data.author || "";
    state.duration = Math.max(1, Number(data.duration) || 60);
    state.thumbnail = data.thumbnail || "";
    state.sourceMethod = data.sourceMethod || "smart_pacing";
    state.heatmap = Array.isArray(data.heatmap) ? data.heatmap : [];
    state.clips = Array.isArray(data.clips) ? data.clips : [];

    el.metaThumb.src = state.thumbnail;
    el.metaTitle.textContent = state.title;
    el.metaAuthor.textContent = state.author;
    el.metaDuration.textContent = formatTime(state.duration);
    el.axisMid.textContent = formatTime(state.duration / 2);
    el.axisEnd.textContent = formatTime(state.duration);

    const methodMap = {
      heatmap: "YouTube Most Replayed",
      chapters: "YouTube Chapters",
      audio_peaks: "Web Audio Peak AI",
      smart_pacing: "Smart Auto Pacing",
    };
    el.metaMethodBadge.textContent = methodMap[state.sourceMethod] || state.sourceMethod;

    const effAspect = getEffectiveRenderAspect();
    if (effAspect === "9:16-split") {
      el.metaLayoutBadge.textContent = state.splitOrder === "game-top"
        ? `🎮 2 Layar: Gameplay Atas • Facecam Bawah (${state.facecamZoneLabel})`
        : `🎮 2 Layar: Facecam Atas (${state.facecamZoneLabel}) • Gameplay Bawah`;
    } else if (effAspect === "9:16-game-only") {
      el.metaLayoutBadge.textContent = "🎮 9:16 Gameplay 1 Layar";
    } else if (effAspect === "9:16-podcast-1") {
      el.metaLayoutBadge.textContent = "🎙️ 9:16 Podcast 1 Layar (Mulut Aktif)";
    } else if (effAspect === "9:16-podcast-2") {
      el.metaLayoutBadge.textContent = "🎙️ 9:16 Podcast 2 Layar (Pembicara & Penyimak)";
    } else if (effAspect === "16:9") {
      el.metaLayoutBadge.textContent = "🎞️ 16:9 Landscape Asli (Tanpa Gerak)";
    } else {
      el.metaLayoutBadge.textContent = `Format ${effAspect}`;
    }

    el.btnCopyTimestampLink.classList.toggle("hidden", state.mode === "local");
    el.studioSection.classList.remove("hidden");
    applyStageAspectClass();

    if (state.clips.length > 0) {
      state.activeClipId = state.clips[0].id;
    }

    renderClipsList();
    renderHeatmap();
    if (state.clips[0]) {
      playFinalClip(state.clips[0], true);
    }

    el.studioSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function getActiveClip() {
    return state.clips.find((c) => c.id === state.activeClipId) || state.clips[0] || null;
  }

  function renderClipsList() {
    el.clipCountBadge.textContent = String(state.clips.length);
    const sorted = [...state.clips].sort((a, b) =>
      state.sortBy === "time" ? a.start - b.start : b.score - a.score
    );

    el.clipsList.innerHTML = "";
    sorted.forEach((clip, idx) => {
      const div = document.createElement("div");
      div.className = `clip-item ${clip.id === state.activeClipId ? "active" : ""}`;
      const sizeStr = formatSizeMb(clip.sizeBytes);
      const extLabel = state.mode === "local" ? "VIDEO" : "MP4";
      const isDeep = clip.category === "deep_talk";
      const catBadgeHtml = isDeep
        ? `<span class="badge-pill" style="background:rgba(168,85,247,0.22);border:1px solid rgba(168,85,247,0.5);color:#e9d5ff;">🎭 Deep Talk</span>`
        : "";
      div.innerHTML = `
        <div class="clip-item-top">
          <div class="clip-badges">
            <span class="rank-pill">#${idx + 1}</span>
            <span class="score-pill">🔥 ${clip.score}/100</span>
            ${catBadgeHtml}
          </div>
          <span class="dur-pill">${clip.duration}d</span>
        </div>
        <div class="clip-item-title">${escapeHtml(clip.title)}</div>
        <div class="clip-item-meta">
          <span class="mono">${formatTime(clip.start)} → ${formatTime(clip.end)}</span>
          <span>${escapeHtml(clip.source || "")}</span>
        </div>
        <div class="clip-card-footer">
          <span class="mp4-badge-ready">✅ ${extLabel} Siap ${sizeStr ? `(${sizeStr})` : ""}</span>
          <button type="button" class="btn-card-dl" data-dl-clip="${clip.id}">⬇ Download ${extLabel}</button>
        </div>
      `;

      div.querySelector("[data-dl-clip]").addEventListener("click", (e) => {
        e.stopPropagation();
        downloadClipFile(clip);
      });
      div.addEventListener("click", () => {
        state.activeClipId = clip.id;
        renderClipsList();
        renderHeatmap();
        playFinalClip(clip, true);
      });
      el.clipsList.appendChild(div);
    });
  }

  // --- Read-Only Final MP4 Video Player ---
  async function playFinalClip(clip, autoPlay = true) {
    if (!clip) return;
    const idx = state.clips.findIndex((c) => c.id === clip.id);
    el.activeClipRank.textContent = `#${idx + 1}`;
    el.activeClipScore.textContent = `🔥 Skor ${clip.score}`;
    if (el.activeClipCategoryBadge) {
      el.activeClipCategoryBadge.textContent = clip.badgeLabel || (clip.category === "deep_talk" ? "🎭 Deep Talk / Obrolan Serius" : "🔥 Momen Seru");
      el.activeClipCategoryBadge.classList.toggle("is-deep-talk", clip.category === "deep_talk");
    }
    el.activeClipRange.textContent = `${formatTime(clip.start)} → ${formatTime(clip.end)} (${clip.duration}d)`;
    el.activeClipTitleDisplay.textContent = clip.title;
    el.activeClipFileBadge.textContent = clip.sizeBytes
      ? `✅ MP4 Final (${formatSizeMb(clip.sizeBytes)})`
      : "✅ MP4 Final";
    el.btnDownloadClip.textContent = clip.sizeBytes
      ? `⬇ Download Klip MP4 Ini (${formatSizeMb(clip.sizeBytes)})`
      : "⬇ Download Klip MP4 Ini";

    el.clipCurrentTime.textContent = "00:00";
    el.clipTotalTime.textContent = formatTime(clip.duration);
    el.clipProgressFill.style.width = "0%";
    el.exportStatusNote.classList.add("hidden");

    if (!clip.mp4Url) return;

    const clipAspect = clip.renderAspect || getEffectiveRenderAspect();
    if (el.safeZoneOverlay && (clipAspect === "9:16-podcast-1" || clipAspect === "9:16-podcast-2")) {
      el.videoStage.classList.remove("aspect-9-16", "aspect-9-16-split");
      el.videoStage.classList.add(clipAspect === "9:16-podcast-2" ? "aspect-9-16-split" : "aspect-9-16");
      el.safeZoneOverlay.textContent = clipAspect === "9:16-podcast-1"
        ? (clip.forceSingleScreen ? "MP4 FINAL • PODCAST 1 LAYAR (1 PEMBICARA)" : "MP4 FINAL • PODCAST PEMBICARA")
        : "MP4 FINAL • PODCAST 2 LAYAR (BEDA ORANG)";
    }

    state.usingFinalVideo = true;
    el.ytPlayerWrapper.classList.add("hidden");
    el.finalVideoWrapper.classList.remove("hidden");
    el.btnMuteToggle.classList.remove("hidden");

    const src = clip.mp4Url.startsWith("blob:") ? clip.mp4Url : `${CLIP_ENGINE_BASE}${clip.mp4Url}`;
    if (el.finalVideoEl.dataset.loadedSrc !== src) {
      el.finalVideoEl.dataset.loadedSrc = src;
      el.finalVideoEl.src = src;
      el.finalVideoEl.load();
    }
    el.finalVideoEl.currentTime = 0;

    if (autoPlay) {
      try {
        el.finalVideoEl.muted = false;
        await el.finalVideoEl.play();
        el.btnMuteToggle.textContent = "🔊 Suara";
      } catch {
        try {
          el.finalVideoEl.muted = true;
          await el.finalVideoEl.play();
          el.btnMuteToggle.textContent = "🔇 Klik Nyalakan Suara";
        } catch {}
      }
      state.isPlaying = !el.finalVideoEl.paused;
      el.btnPlayToggle.textContent = state.isPlaying ? "⏸ Jeda" : "▶ Putar Klip";
      startPlaybackMonitor();
    }
  }

  function playActivePlayer() {
    if (!state.usingFinalVideo) return;
    if (el.finalVideoEl.ended) el.finalVideoEl.currentTime = 0;
    el.finalVideoEl.play().catch(() => {});
    state.isPlaying = true;
    el.btnPlayToggle.textContent = "⏸ Jeda";
    startPlaybackMonitor();
  }

  function pauseActivePlayer() {
    if (el.finalVideoEl) el.finalVideoEl.pause();
    state.isPlaying = false;
    el.btnPlayToggle.textContent = "▶ Putar Klip";
  }

  function startPlaybackMonitor() {
    if (state.playbackTimer) clearInterval(state.playbackTimer);
    state.playbackTimer = setInterval(() => {
      if (!state.usingFinalVideo || !state.isPlaying) return;
      const cur = el.finalVideoEl.currentTime || 0;
      const total = el.finalVideoEl.duration || Math.max(1, (getActiveClip() || {}).duration || 30);
      const pct = Math.min(100, (cur / Math.max(0.5, total)) * 100);
      el.clipProgressFill.style.width = `${pct}%`;
      el.clipCurrentTime.textContent = formatTime(cur);
      el.clipTotalTime.textContent = formatTime(total);

      if (el.finalVideoEl.ended || cur >= total - 0.12) {
        if (el.toggleAutoLoop.checked) {
          el.finalVideoEl.currentTime = 0;
          el.finalVideoEl.play().catch(() => {});
        } else {
          pauseActivePlayer();
          el.finalVideoEl.currentTime = 0;
        }
      }
    }, 150);
  }

  // --- Read-Only Heatmap Canvas ---
  function renderHeatmap() {
    const canvas = el.heatmapCanvas;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(300, rect.width || 800);
    const height = 100;
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const dur = Math.max(1, state.duration);
    ctx.strokeStyle = "rgba(255,255,255,0.05)";
    ctx.lineWidth = 1;
    for (let y = 20; y < height; y += 20) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }

    state.clips.forEach((clip) => {
      const x1 = (clip.start / dur) * width;
      const x2 = (clip.end / dur) * width;
      const isActive = clip.id === state.activeClipId;
      ctx.fillStyle = isActive ? "rgba(255, 45, 85, 0.30)" : "rgba(124, 58, 237, 0.22)";
      ctx.fillRect(x1, 0, Math.max(3, x2 - x1), height);
      ctx.strokeStyle = isActive ? "#ff2d55" : "rgba(196, 181, 253, 0.55)";
      ctx.lineWidth = isActive ? 2 : 1;
      ctx.strokeRect(x1, 1, Math.max(3, x2 - x1), height - 2);
    });

    const pts = state.heatmap;
    if (pts && pts.length > 1) {
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, "rgba(255, 45, 85, 0.65)");
      grad.addColorStop(0.7, "rgba(124, 58, 237, 0.22)");
      grad.addColorStop(1, "rgba(124, 58, 237, 0.02)");

      ctx.beginPath();
      ctx.moveTo(0, height);
      pts.forEach((p) => {
        const x = ((p.startSec + (p.durationSec || 0) / 2) / dur) * width;
        const y = height - Math.max(4, p.intensity * (height - 14));
        ctx.lineTo(x, y);
      });
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      pts.forEach((p, i) => {
        const x = ((p.startSec + (p.durationSec || 0) / 2) / dur) * width;
        const y = height - Math.max(4, p.intensity * (height - 14));
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = "#ff4d73";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // --- Instant 0-Second Downloads (Wajib Login terlebih dahulu) ---
  function downloadClipFile(clip, skipAuthCheck) {
    if (!skipAuthCheck && !isAcLoggedIn()) {
      showToast("Silakan Login atau Daftar akun terlebih dahulu untuk download/export klip!", "info");
      openAcAuthModal(() => downloadClipFile(clip, true));
      return;
    }
    if (!clip || !clip.mp4Url) {
      showToast("File MP4 klip ini belum tersedia.", "error");
      return;
    }
    const url = clip.mp4Url.startsWith("blob:")
      ? clip.mp4Url
      : `${CLIP_ENGINE_BASE}${clip.mp4Url}?download=1`;
    const a = document.createElement("a");
    a.href = url;
    a.download = clip.fileName || `AutoClip_${clip.id}.mp4`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast(`Mengunduh ${clip.fileName || "file MP4"}...`, "success");
  }

  function downloadAllClips(skipAuthCheck) {
    if (!skipAuthCheck && !isAcLoggedIn()) {
      showToast("Silakan Login atau Daftar akun terlebih dahulu untuk download/export semua klip!", "info");
      openAcAuthModal(() => downloadAllClips(true));
      return;
    }
    const ready = state.clips.filter((c) => c.mp4Url);
    if (!ready.length) return;
    showToast(`Mengunduh semua ${ready.length} file MP4...`, "success");
    ready.forEach((clip, idx) => {
      setTimeout(() => downloadClipFile(clip, true), idx * 450);
    });
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg, "success");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(successMsg, "success");
    }
  }

  // --- Event Bindings ---
  function bindEvents() {
    el.modeTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        const mode = tab.dataset.mode;
        el.modeTabs.forEach((t) => {
          t.classList.toggle("active", t.dataset.mode === mode);
          t.setAttribute("aria-selected", t.dataset.mode === mode ? "true" : "false");
        });
        el.panelYoutube.classList.toggle("hidden", mode !== "youtube");
        el.panelLocal.classList.toggle("hidden", mode !== "local");
      });
    });

    el.btnPasteUrl.addEventListener("click", async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          el.youtubeUrlInput.value = text.trim();
          showToast("Link berhasil ditempel!", "success");
        }
      } catch {
        el.youtubeUrlInput.focus();
        showToast("Tekan Ctrl+V untuk menempel link.", "info");
      }
    });

    el.youtubeUrlInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !state.isRendering) {
        if (needsSupportUpgrade()) openAutoClipSupportModal();
        else runYouTubeAutoClipPipeline();
      }
    });
    el.btnAnalyze.addEventListener("click", () => {
      if (state.isRendering) return;
      if (needsSupportUpgrade()) openAutoClipSupportModal();
      else runYouTubeAutoClipPipeline();
    });

    if (el.maxClipsSelect) {
      el.maxClipsSelect.addEventListener("change", () => {
        state.maxClips = Number(el.maxClipsSelect.value);
        syncAccessCtaUI();
      });
    }

    if (el.btnCloseSupportAc) el.btnCloseSupportAc.addEventListener("click", closeAutoClipSupportModal);
    if (el.btnAcSupportCancel) el.btnAcSupportCancel.addEventListener("click", closeAutoClipSupportModal);
    if (el.ovSupportAutoClip) {
      el.ovSupportAutoClip.addEventListener("click", (e) => {
        if (e.target === el.ovSupportAutoClip) closeAutoClipSupportModal();
      });
    }
    if (el.btnCloseLocalEngineModal) {
      el.btnCloseLocalEngineModal.addEventListener("click", closeLocalEngineModal);
    }
    if (el.ovLocalEngineModal) {
      el.ovLocalEngineModal.addEventListener("click", (e) => {
        if (e.target === el.ovLocalEngineModal) closeLocalEngineModal();
      });
    }
    if (el.btnCopyLeUser) {
      el.btnCopyLeUser.addEventListener("click", async () => {
        const u = state.currentUsername || localStorage.getItem("ali_current_user") || "";
        if (!u) return;
        try { await navigator.clipboard.writeText(u); } catch {}
        showToast(`Username "${u}" disalin! Paste saat membuka START_ENGINE.bat.`, "success");
      });
    }
    if (el.btnSwitchToLocalUploadFromModal) {
      el.btnSwitchToLocalUploadFromModal.addEventListener("click", () => {
        closeLocalEngineModal();
        const localTab = document.querySelector('[data-mode="local"]');
        if (localTab) localTab.click();
        showToast("Mode Upload Video Lokal aktif — langsung drag & drop video kamu!", "success");
      });
    }
    if (el.btnRecheckLocalEngine) {
      el.btnRecheckLocalEngine.addEventListener("click", async () => {
        await checkServerStatus();
        if (state.serverOnline && state.canExportMp4) {
          closeLocalEngineModal();
          showToast("✅ Local Engine terhubung! Siap render Link YouTube.", "success");
        } else {
          showToast("Local Engine belum terdeteksi. Pastikan START_ENGINE.bat sudah berjalan.", "error");
        }
      });
    }
    if (el.acSupportAgree && el.btnAcSupportNow) {
      const syncAcSupportBtn = () => {
        const ok = Boolean(el.acSupportAgree.checked && (!el.acSupportTermsAgree || el.acSupportTermsAgree.checked));
        el.btnAcSupportNow.disabled = !ok;
        el.btnAcSupportNow.style.opacity = ok ? "1" : "0.5";
      };
      el.acSupportAgree.addEventListener("change", syncAcSupportBtn);
      if (el.acSupportTermsAgree) el.acSupportTermsAgree.addEventListener("change", syncAcSupportBtn);
    }
    if (el.btnAcSupportNow) {
      el.btnAcSupportNow.addEventListener("click", () => {
        if (!isAcLoggedIn()) {
          closeAutoClipSupportModal();
          openAcAuthModal(() => openAutoClipSupportModal());
          return;
        }
        state.supportSyncUntil = Date.now() + 180000;
        window.open("https://tako.id/Aliluther/gift", "_blank");
        showToast("⏳ Menunggu konfirmasi Tako... Akses Donatur otomatis aktif tanpa refresh!", "info");
        closeAutoClipSupportModal();
      });
    }
    if (el.btnAcCopyUser) {
      el.btnAcCopyUser.addEventListener("click", async () => {
        const u = state.currentUsername || localStorage.getItem("ali_current_user") || "";
        if (!u) {
          closeAutoClipSupportModal();
          openAcAuthModal(() => openAutoClipSupportModal());
          return;
        }
        let em = state.currentEmail || localStorage.getItem("ali_email") || "";
        if (!em && localStorage.getItem("ali_auth_token")) {
          try {
            const res = await fetch(`${API_BASE}/api/auth/me`, {
              headers: { Authorization: "Bearer " + localStorage.getItem("ali_auth_token") },
              cache: "no-store",
            });
            if (res.ok) {
              const d = await res.json();
              if (d.email) { em = d.email; state.currentEmail = em; localStorage.setItem("ali_email", em); }
            }
          } catch {}
        }
        const fmt = `username: ${u}\nemail: ${em || "(isi email akunmu)"}`;
        await copyText(fmt, "✅ Format telah tercopy! Paste di pesan Tako.");
        el.btnAcCopyUser.textContent = "✅ Format Telah Tercopy!";
        setTimeout(() => {
          el.btnAcCopyUser.textContent = "📋 COPY FORMAT";
        }, 2200);
      });
    }
    if (el.btnCloseAuthAc) el.btnCloseAuthAc.addEventListener("click", closeAcAuthModal);
    if (el.ovAuthModalAc) {
      el.ovAuthModalAc.addEventListener("click", (e) => {
        if (e.target === el.ovAuthModalAc) closeAcAuthModal();
      });
    }
    if (el.linkAcToDaftar) el.linkAcToDaftar.addEventListener("click", (e) => { e.preventDefault(); switchAcAuthTab("daftar"); });
    if (el.linkAcToLogin) el.linkAcToLogin.addEventListener("click", (e) => { e.preventDefault(); switchAcAuthTab("login"); });
    if (el.btnAcLoginSubmit) el.btnAcLoginSubmit.addEventListener("click", submitAcLogin);
    if (el.btnAcDaftarSubmit) el.btnAcDaftarSubmit.addEventListener("click", submitAcDaftar);
    if (el.acLoginPass) el.acLoginPass.addEventListener("keydown", (e) => { if (e.key === "Enter") submitAcLogin(); });
    if (el.acDaftarPass) el.acDaftarPass.addEventListener("keydown", (e) => { if (e.key === "Enter") submitAcDaftar(); });

    el.sampleChips.forEach((chip) => {
      chip.addEventListener("click", () => {
        if (state.isRendering) return;
        el.youtubeUrlInput.value = chip.dataset.url;
        runYouTubeAutoClipPipeline();
      });
    });

    // Local Upload
    el.btnChooseLocal.addEventListener("click", (e) => { e.stopPropagation(); el.localFileInput.click(); });
    el.dropZone.addEventListener("click", () => el.localFileInput.click());
    el.localFileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) handleLocalVideoFile(e.target.files[0]);
    });
    el.dropZone.addEventListener("dragover", (e) => { e.preventDefault(); el.dropZone.classList.add("drag-over"); });
    el.dropZone.addEventListener("dragleave", () => el.dropZone.classList.remove("drag-over"));
    el.dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      el.dropZone.classList.remove("drag-over");
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handleLocalVideoFile(file);
    });

    // Setup Controls (0 - 60s Duration, Format, Facecam Top/Bottom)
    el.durationSlider.addEventListener("input", (e) => syncDurationUI(e.target.value));
    el.durationNumber.addEventListener("input", (e) => syncDurationUI(e.target.value));
    el.durationPresets.querySelectorAll(".pill").forEach((btn) => {
      btn.addEventListener("click", () => syncDurationUI(btn.dataset.dur));
    });

    el.aspectSelect.addEventListener("change", syncSetupAspectUI);
    if (el.btnCatGameplay) {
      el.btnCatGameplay.addEventListener("click", () => {
        state.contentCategory = "gameplay";
        syncSetupAspectUI();
      });
    }
    if (el.btnCatPodcast) {
      el.btnCatPodcast.addEventListener("click", () => {
        state.contentCategory = "podcast";
        syncSetupAspectUI();
      });
    }
    if (el.btnGame1Screen) {
      el.btnGame1Screen.addEventListener("click", () => {
        state.gameplayScreens = "1";
        syncSetupAspectUI();
      });
    }
    if (el.btnGame2Screen) {
      el.btnGame2Screen.addEventListener("click", () => {
        state.gameplayScreens = "2";
        syncSetupAspectUI();
      });
    }
    if (el.btnPod1Screen) {
      el.btnPod1Screen.addEventListener("click", () => {
        state.podcastScreens = "1";
        syncSetupAspectUI();
      });
    }
    if (el.btnPod2Screen) {
      el.btnPod2Screen.addEventListener("click", () => {
        state.podcastScreens = "2";
        syncSetupAspectUI();
      });
    }
    el.btnSetupCamTop.addEventListener("click", () => {
      state.splitOrder = "cam-top";
      syncSetupAspectUI();
    });
    el.btnSetupGameTop.addEventListener("click", () => {
      state.splitOrder = "game-top";
      syncSetupAspectUI();
    });

    // Results Actions (Read-Only)
    el.btnDownloadAllMp4.addEventListener("click", () => downloadAllClips(false));
    el.btnNewAutoClip.addEventListener("click", () => {
      pauseActivePlayer();
      el.studioSection.classList.add("hidden");
      el.youtubeUrlInput.value = "";
      el.youtubeUrlInput.focus();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    el.sortBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sortBy = btn.dataset.sort;
        el.sortBtns.forEach((b) => b.classList.toggle("active", b === btn));
        renderClipsList();
      });
    });

    // Read-only heatmap click: only switches to an existing rendered clip (no manual clip creation)
    el.heatmapCanvas.addEventListener("click", (e) => {
      if (!state.duration || !state.clips.length) return;
      const rect = el.heatmapCanvas.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const sec = Math.floor(ratio * state.duration);
      const hit = state.clips.find((c) => sec >= c.start && sec <= c.end);
      if (hit) {
        state.activeClipId = hit.id;
        renderClipsList();
        renderHeatmap();
        playFinalClip(hit, true);
      }
    });

    // Playback Controls
    el.btnPlayToggle.addEventListener("click", () => {
      if (state.isPlaying) pauseActivePlayer();
      else playActivePlayer();
    });
    el.btnReplayClip.addEventListener("click", () => {
      if (!state.usingFinalVideo) return;
      el.finalVideoEl.currentTime = 0;
      playActivePlayer();
    });
    el.clipProgressTrack.addEventListener("click", (e) => {
      if (!state.usingFinalVideo || !el.finalVideoEl.duration) return;
      const rect = el.clipProgressTrack.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      el.finalVideoEl.currentTime = ratio * el.finalVideoEl.duration;
    });
    el.btnMuteToggle.addEventListener("click", () => {
      el.finalVideoEl.muted = !el.finalVideoEl.muted;
      el.btnMuteToggle.textContent = el.finalVideoEl.muted ? "🔇 Klik Nyalakan Suara" : "🔊 Suara";
    });

    el.finalVideoEl.addEventListener("play", () => {
      state.isPlaying = true;
      el.btnPlayToggle.textContent = "⏸ Jeda";
      startPlaybackMonitor();
    });
    el.finalVideoEl.addEventListener("pause", () => {
      state.isPlaying = false;
      el.btnPlayToggle.textContent = "▶ Putar Klip";
    });

    el.btnDownloadClip.addEventListener("click", () => downloadClipFile(getActiveClip(), false));
    el.btnCopyTimestampLink.addEventListener("click", async () => {
      const clip = getActiveClip();
      if (!clip || !state.videoId) return;
      const link = `https://youtu.be/${state.videoId}?t=${clip.start}`;
      await copyText(link, `Link timestamp disalin: ${link}`);
    });

    // Modal
    if (el.btnToolsInfo) {
      el.btnToolsInfo.addEventListener("click", () => { checkServerStatus(); el.toolsModal.classList.remove("hidden"); });
    }
    el.btnCloseModal.addEventListener("click", () => el.toolsModal.classList.add("hidden"));
    el.btnOkModal.addEventListener("click", () => el.toolsModal.classList.add("hidden"));
    el.btnRefreshStatus.addEventListener("click", async () => {
      await checkServerStatus();
      showToast("Status engine diperbarui.", "info");
    });
    el.toolsModal.addEventListener("click", (e) => {
      if (e.target === el.toolsModal) el.toolsModal.classList.add("hidden");
    });

    window.addEventListener("resize", () => {
      if (!el.studioSection.classList.contains("hidden")) renderHeatmap();
    });
  }

  // Init
  syncDurationUI(30);
  syncSetupAspectUI();
  bindEvents();
  checkServerStatus();
  syncAutoClipUserRole();
  let acSyncTick = 0;
  setInterval(() => {
    if (document.hidden) return;
    acSyncTick++;
    const inBurst = state.supportSyncUntil && Date.now() < state.supportSyncUntil;
    const modalOpen = el.ovSupportAutoClip && !el.ovSupportAutoClip.classList.contains("hidden");
    if (inBurst || modalOpen || acSyncTick % 2 === 0) {
      syncAutoClipUserRole();
    }
  }, 2600);
  window.addEventListener("focus", syncAutoClipUserRole);
  // Preload MediaPipe BlazeFace neural network in background so scanning is instant
  setTimeout(() => { getMediaPipeFaceDetector(); }, 800);
})();
