// =========================================================================
// Konfigurasi URL Backend Website ALI
// =========================================================================

// 1. API Utama (Login, Daftar, Badge Donatur, Chat Public, Chat Admin, Admin Panel)
//    Biarkan kosong '' agar otomatis memakai server yang sama (24/7 di Vercel + Supabase, atau lokal).
window.ALI_API_BASE = '';

// 2. Engine Render MP4 AutoClip (khusus yt-dlp + FFmpeg)
//    - Saat dijalankan lokal lewat START_AUTOCLIP.bat: biarkan kosong '' (otomatis lokal).
//    - Saat website di-host di Vercel dan ingin mengaktifkan Render MP4:
//      jalankan PUBLIC_ONLINE.bat (atau VPS), lalu isi URL HTTPS-nya di sini (tanpa '/' di akhir),
//      contoh: window.ALI_CLIP_ENGINE_BASE = 'https://xxxx.trycloudflare.com';
window.ALI_CLIP_ENGINE_BASE = 'https://paths-differ-hundreds-trademarks.trycloudflare.com';
