FROM node:26-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends firefox-esr python3-venv openssl libnss3-tools fonts-dejavu-core ca-certificates && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/driver && /opt/driver/bin/pip install --no-cache-dir marionette_driver==3.8.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
RUN npm install -g "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile
COPY . .
COPY test/e2e/desktop/mocks.client.js app/plugins/desktop.client.js
# Keep the production Nitro preset (including public assets), replacing only
# the listener so the fixture can supply its service and terminate local TLS.
RUN mv nuxt.config.ts production.config.ts
COPY <<'EOF' nuxt.config.ts
import config from './production.config.ts'
config.nitro.entry = '/app/test/e2e/desktop/entry.ts'
export default config
EOF
RUN pnpm build
USER node
CMD ["/opt/driver/bin/python","-u","test/e2e/desktop/firefox.py"]
