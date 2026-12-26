FROM node:24-trixie-slim

# package.json の @cloudflare/sandbox と同じ版にする。版が違うとバックアップが失敗しうる
COPY --from=docker.io/cloudflare/sandbox:1.0.3 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim

WORKDIR /opt/dsh
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY entrypoint.sh forward.mjs deployment.patch.yml ./

ENTRYPOINT ["sh", "/opt/dsh/entrypoint.sh"]
