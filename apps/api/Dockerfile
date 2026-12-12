# Nexus API (also used for the demo-media service). Build context: repository root.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install -g pnpm@10.28.0 && pnpm --version
WORKDIR /app

FROM base AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/database/package.json packages/database/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter "@nexus/api..." --filter "@nexus/database..." --filter nexus
COPY packages packages
COPY apps/api apps/api
COPY scripts scripts
# Generates the Prisma client and downloads the schema engine used by `migrate deploy`.
RUN pnpm --filter @nexus/database generate && pnpm --filter @nexus/api build

FROM base AS runtime
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core openssl ca-certificates tini && rm -rf /var/lib/apt/lists/* \
  && groupadd --system nexus && useradd --system --gid nexus --home /app nexus \
  && mkdir -p /data/media /data/cache && chown -R nexus:nexus /data
COPY --from=build --chown=nexus:nexus /app /app
COPY --chown=nexus:nexus docker/api-entrypoint.sh /usr/local/bin/api-entrypoint.sh
RUN chmod +x /usr/local/bin/api-entrypoint.sh
USER nexus
WORKDIR /app
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/usr/local/bin/api-entrypoint.sh"]
