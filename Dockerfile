# Runs on the build machine whatever the target is: the output is JavaScript, and
# better-sqlite3 ships a prebuilt binary for every platform inside its package.
# That spares an emulated build, which takes many times longer.
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /src
RUN corepack enable

# Dependencies come first so that changing the code does not download them again.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch --frozen-lockfile

COPY . .
RUN pnpm install --offline --frozen-lockfile
RUN pnpm build

# The API bundle inlines the workspace packages, so only its production
# dependencies are left to install.
RUN pnpm --filter @mainquest/api deploy --prod --legacy /prod
RUN mkdir /empty

FROM node:24-slim
ENV NODE_ENV=production DATA_DIR=/data WEB_DIR=/app/web
WORKDIR /app
COPY --from=build /prod ./
COPY --from=build /src/apps/web/dist ./web
COPY docker-entrypoint.sh /usr/local/bin/
# Copied rather than created, so that this stage needs no emulation either.
COPY --from=build --chown=1000:1000 /empty /data

VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 3000}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/index.mjs"]
