ARG NODE_VERSION=26

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
COPY vite.config.ts ./
COPY scripts/wege.ts ./scripts/wege.ts
COPY shared ./shared
COPY web ./web
RUN npm run build

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-slim AS packages
WORKDIR /packages
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund \
  && find node_modules -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.map' -o -iname '*.md' \) -delete
WORKDIR /app
COPY --from=web /app/dist ./dist
COPY package.json ./
COPY agent/messen.jar ./agent/messen.jar
COPY shared ./shared
COPY server ./server
COPY install.sh install.ps1 install.cmd compose.yaml .env.example .env.en.example ./setup/
COPY docker ./setup/docker
RUN chmod -R a+rX /app /packages/node_modules

FROM node:${NODE_VERSION}-slim
ARG VERSION=dev
LABEL org.opencontainers.image.title="Headland" \
  org.opencontainers.image.description="Minecraft-Server in Docker verwalten" \
  org.opencontainers.image.source="https://github.com/MaximilianGT500/headland" \
  org.opencontainers.image.url="https://lunoxia-studio.de/headland/" \
  org.opencontainers.image.documentation="https://github.com/MaximilianGT500/headland#readme" \
  org.opencontainers.image.version="${VERSION}" \
  org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production \
  HOST=0.0.0.0 \
  PORT=8080 \
  DATA_DIR=/data
WORKDIR /app
COPY --from=packages /packages/node_modules ./node_modules
COPY --from=packages /app ./
COPY --chmod=755 docker/headland /usr/local/bin/headland
EXPOSE 8080 2022
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 CMD ["node", "server/pulse.ts"]
CMD ["node", "server/index.ts"]
