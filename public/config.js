// =========================================================================
// Konfigurasi URL Backend Website ALI
// =========================================================================

// 1. API Utama (Login, Daftar, Badge Donatur, Chat Public, Chat Admin, Admin Panel)
//    Biarkan kosong '' agar selalu berjalan 24/7 di Vercel + Supabase (atau lokal).
window.ALI_API_BASE = '';

// 2. Engine Render MP4 AutoClip (yt-dlp + FFmpeg)
//    Diarahkan ke 'http://localhost:8765' agar setiap pengunjung merender Link YouTube
//    memakai Local Engine di PC-nya sendiri (0% beban server, 100% gratis 24/7!).
window.ALI_CLIP_ENGINE_BASE = 'http://localhost:8765';
