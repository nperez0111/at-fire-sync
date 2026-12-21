FROM node:26-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
RUN npm install -g "$(node -p 'require("./package.json").packageManager')" \
    && pnpm install --frozen-lockfile --ignore-scripts

FROM node:26-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f
WORKDIR /app
COPY --from=deps /app/node_modules/ node_modules/
COPY package.json ./
COPY tsconfig.standalone.json tsconfig.json
COPY src/ src/
COPY packages/client/ packages/client/
COPY scripts/*.ts scripts/
COPY test/convert.test.ts test/inventory.test.ts test/
USER node
ENTRYPOINT ["node", "--import", "tsx", "scripts/convert.ts"]
CMD ["check"]
