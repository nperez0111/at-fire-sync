FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
RUN npm install -g "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:26-alpine
WORKDIR /app
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
    && mkdir /data && chown node:node /data
COPY --from=build /app/.output ./.output
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8000 DB=/data/service.sqlite TMPDIR=/data SQLITE_TMPDIR=/data
HEALTHCHECK --interval=30s --timeout=5s --start-period=8s CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1))"]
CMD ["node",".output/server/index.mjs"]
