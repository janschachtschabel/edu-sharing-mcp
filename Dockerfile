# Pinned by digest for reproducible builds (tag kept for readability).
# node:24-alpine @ v24.23.0 — refresh the digest when bumping the base image.
FROM node:24-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

FROM node:24-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS runner
WORKDIR /app
ENV NODE_ENV=production
# No repository is baked in: the server refuses to start without one. Set it
# at run time, e.g.:
#   docker run -e REPOSITORY_URL=https://repository.example.org/edu-sharing ghcr.io/janschachtschabel/edu-sharing-mcp
ENV PORT=3000
# Serve real SSE by default — ChatGPT developer mode on the vServer needs it.
# The reverse proxy in front MUST disable response buffering (see docker-compose.yml).
# Override with -e MCP_SSE=0 for plain JSON responses (curl / simple clients).
ENV MCP_SSE=1
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
# Widget HTML (built in the builder stage) and the public launcher + skills must
# ship in the image: resources.ts reads dist-widgets/ and rest/static|skills read
# public/ (both resolved at the repo root, one level above dist/). Without them
# widgets silently degrade and /launcher.html + /api/skills 500.
COPY --from=builder /app/dist-widgets ./dist-widgets
COPY public/ ./public/
# Built-in metadata profiles (profile.ts reads profiles/<id>.json, one level
# above dist/). Without them the server refuses to start: no profile loads.
COPY profiles/ ./profiles/
# Served at /openapi.yaml (src/rest/openapi.ts) — the one file of docs/ the image carries.
COPY docs/openapi.yaml ./docs/openapi.yaml

EXPOSE 3000

# The one writable path: the access-block allow-list (AUTH_REGISTRY_PATH,
# a named volume in docker-compose.yml). Created HERE and owned by `node`,
# because Docker initialises an empty named volume from the image's directory —
# ownership included. Without this the volume is created root:root, the server
# runs as uid 1000, and the registry cannot be written. That failure is silent
# in the worst way: the read answers ENOENT, which reads as "first start", so
# the boot log says `access blocks are enabled` and the first person to fetch a
# block gets the error instead (measured 2026-08-05).
RUN mkdir -p /data && chown node:node /data

# Run as the unprivileged `node` user (uid 1000, ships with the base image)
# instead of root, shrinking the blast radius of any RCE.
USER node

# Liveness probe hits the built-in /health endpoint (busybox wget ships in
# alpine). Uses the configured PORT via the shell form so ${PORT} expands.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/health" >/dev/null 2>&1 || exit 1

# Default: HTTP server (use CMD override for stdio)
CMD ["node", "dist/http.js"]
