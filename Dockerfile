# syntax=docker/dockerfile:1.7
# Production image: the API serves the built web client from the same origin.
#   docker build -t pluma .
#   docker run -p 5000:5000 --env-file backend/.env pluma

ARG NODE_VERSION=22

# ---- Build the web client ----------------------------------------------------
FROM node:${NODE_VERSION}-slim AS client-build
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY client/ ./
# Public build-time settings only (they end up in browser JavaScript).
ARG VITE_GOOGLE_CLIENT_ID=""
ENV VITE_API_URL=/api VITE_GOOGLE_CLIENT_ID=${VITE_GOOGLE_CLIENT_ID}
RUN npm run build

# ---- Install API production dependencies -------------------------------------
FROM node:${NODE_VERSION}-slim AS api-deps
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund

# ---- Runtime -------------------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS runtime
ENV NODE_ENV=production \
    PORT=5000 \
    CLIENT_DIST_DIR=/app/client/dist \
    NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app/backend
COPY --from=api-deps --chown=node:node /app/backend/node_modules ./node_modules
COPY --chown=node:node backend/package.json ./
COPY --chown=node:node backend/src ./src
COPY --chown=node:node backend/scripts ./scripts
COPY --from=client-build --chown=node:node /app/client/dist /app/client/dist
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Node handles SIGTERM itself (graceful shutdown in src/index.js).
CMD ["node", "src/index.js"]
