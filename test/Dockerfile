FROM node:26-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends firefox-esr python3-venv openssl libnss3-tools fonts-dejavu-core ca-certificates && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/driver && /opt/driver/bin/pip install --no-cache-dir marionette_driver==3.8.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
RUN npm install -g "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
USER node
CMD ["/opt/driver/bin/python","-u","test/desktop.py"]
