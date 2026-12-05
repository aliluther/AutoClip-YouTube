# Website ALI + AutoClip Studio

Website resmi **ALI** lengkap dengan **AutoClip YouTube Studio**, **OBS Overlay Generator**, **OBS Stream Credits Generator**, sistem akun, badge Donatur, Chat Public, dan Chat Admin.

## Struktur Folder

```text
AutoClip-YouTube/
├── public/                       # Frontend website (Output Directory untuk Vercel)
│   ├── index.html                # Halaman Utama ALI
│   ├── autoclip.html             # AutoClip ALI
│   ├── overlay-generator.html    # OBS / Stream Overlay Generator
│   ├── credits-generator.html    # OBS Stream Credits Generator
│   ├── count.html                # OBS Countdown Timer
│   ├── config.js                 # Pengaturan URL Backend API (lokal / Vercel)
│   ├── css/
│   │   └── autoclip.css          # Stylesheet AutoClip
│   └── js/
│       └── autoclip.js           # Script utama AutoClip
├── backend/
│   └── server.ps1                # Server backend (API Auth, Chat, Donatur, yt-dlp & FFmpeg)
├── data/                         # Database & config lokal (di-ignore dari Git/Vercel)
├── clips/                        # Cache & hasil render MP4 (di-ignore dari Git/Vercel)
├── tools/                        # Binary yt-dlp / FFmpeg lokal (di-ignore dari Git/Vercel)
├── START_AUTOCLIP.bat            # Jalankan website secara lokal (http://localhost:8765)
├── PUBLIC_ONLINE.bat             # Jalankan backend online via Cloudflare Tunnel
├── INSTALL_EXPORT_TOOLS.bat      # Pasang yt-dlp & FFmpeg otomatis via WinGet
├── vercel.json                   # Konfigurasi deployment Vercel
└── .gitignore                    # Melindungi data/, clips/, tools/ agar tidak ikut ter-upload
```

## Cara Menjalankan di Lokal

1. Jika belum memasang `yt-dlp` dan `FFmpeg`, klik 2x `INSTALL_EXPORT_TOOLS.bat` sekali saja.
2. Klik 2x `START_AUTOCLIP.bat` untuk menjalankan server di `http://localhost:8765`.

## Cara Deploy Frontend ke Vercel (Semua Fitur Tetap Aktif)

Karena fitur **Login, Chat, Badge Donatur, dan Render MP4 AutoClip (`yt-dlp` + `FFmpeg`)** membutuhkan `backend/server.ps1`, hubungkan frontend Vercel ke backend kamu:

1. **Jalankan Backend Online:**
   - Klik 2x `PUBLIC_ONLINE.bat` (atau jalankan `backend/server.ps1` di VPS Windows dengan domain HTTPS, misal `https://api.domainkamu.com`).
   - Salin URL HTTPS backend yang aktif.
2. **Atur URL Backend di `public/config.js`:**
   ```js
   window.ALI_API_BASE = 'https://URL-BACKEND-KAMU';
   ```
   *(Tanpa garis miring `/` di akhir.)*
3. **Deploy ke Vercel:**
   - Push folder project ini ke GitHub (file sensitif di `data/`, `clips/`, dan `tools/` otomatis aman tidak ikut ter-upload berkat `.gitignore`), lalu **Import Project** di [vercel.com](https://vercel.com/).
   - Vercel otomatis membaca `vercel.json` dan men-serve folder `public/`.
   - Setiap kali kamu mengganti URL backend (misal ganti link tunnel), cukup update `public/config.js` lalu push/redeploy.
