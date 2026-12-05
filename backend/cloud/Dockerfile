FROM node:20-slim

# Install FFmpeg, Python3, dan yt-dlp terbaru
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    ca-certificates \
    curl \
 && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
 && chmod a+rx /usr/local/bin/yt-dlp \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json server.js ./

# Pastikan folder cache/clips bisa ditulis oleh user non-root (Hugging Face Spaces UID 1000)
RUN mkdir -p /app/data /app/clips && chmod -R 777 /app/data /app/clips

ENV PORT=7860
EXPOSE 7860

CMD ["node", "server.js"]
