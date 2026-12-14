#!/bin/sh
set -eu
if [ "$#" -ne 0 ]; then
  echo "Usage: sh init-keys.sh" >&2
  exit 1
fi
volume="${COMPOSE_PROJECT_NAME:-at-fire-sync}_sync-key"
docker volume create "$volume" >/dev/null
docker run --rm -v "$volume:/keys" node:24-alpine node -e '
    const fs = require("node:fs"), path="/keys/db.key"
    if (!fs.existsSync(path)) {
      fs.writeFileSync(path, require("node:crypto").randomBytes(32).toString("hex"), {flag:"wx",mode:0o400})
      fs.chownSync(path,1000,1000)
    }
    const signingKey = "/keys/oauth.jwk"
    if (!fs.existsSync(signingKey)) {
      const { privateKey } = require("node:crypto").generateKeyPairSync("ec", { namedCurve: "P-256" })
      const jwk = { ...privateKey.export({format:"jwk"}), alg:"ES256", use:"sig", kid:"sync-1" }
      fs.writeFileSync(signingKey, JSON.stringify(jwk), {flag:"wx",mode:0o400})
      fs.chownSync(signingKey,1000,1000)
    }
'
