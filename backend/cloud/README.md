---
title: Website ALI Backend
emoji: 🎬
colorFrom: purple
colorTo: pink
sdk: docker
app_port: 7860
pinned: false
---

# Website ALI + AutoClip Studio — Cloud Backend

Backend 24/7 gratis untuk **Website ALI** (Auth, Badge Donatur, Chat Public, Chat Admin, Sync Discord Tako, dan AutoClip YouTube dengan FFmpeg + yt-dlp).

## Environment Secrets yang Wajib Diisi (Settings → Variables and secrets)

- `SUPABASE_URL` → Project URL dari Supabase (`https://xxxxx.supabase.co`)
- `SUPABASE_SERVICE_ROLE_KEY` → Secret key / `service_role` key dari Supabase

### Opsional
- `DISCORD_BOT_TOKEN` → Token Bot Discord untuk auto-sync donatur Tako
- `DISCORD_CHANNEL_ID` → ID Channel Discord notifikasi Tako
- `YOUTUBE_COOKIES` → Isi file `cookies.txt` YouTube (jika suatu saat YouTube membatasi yt-dlp di cloud)
