FROM node:20-bookworm-slim

WORKDIR /app

# sqlite3 is a native dependency; build tools are required on platforms
# where a prebuilt binary for this Node version is unavailable.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY backend/package.json backend/package-lock.json ./backend/
RUN cd backend && npm ci --omit=dev

COPY backend ./backend
COPY index.html style.css config.js script.js manifest.json sw.js ./

ENV NODE_ENV=production \
    DATA_DIR=/app/data \
    PORT=5000

RUN mkdir -p /app/data

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "backend/server.js"]
