# ─── Stage 1: Install dependencies ─────────────────────
FROM node:20-alpine AS deps
WORKDIR /app
# git: @whiskeysockets/baileys pulls `libsignal` from a git URL
RUN apk add --no-cache git
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# ─── Stage 2: Production image ────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# ffmpeg: H.264 transcode of uploaded videos (self-hosted media storage)
RUN apk add --no-cache ffmpeg

# Security: run as non-root (fixed uid/gid so the bind-mounted media dir can be chowned)
RUN addgroup -S -g 1500 appgroup && adduser -S -u 1500 -G appgroup appuser

# Copy dependencies and source
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Remove dev files
RUN rm -rf .env .env.example tests/ .github/ .vscode/ *.md

# Set ownership
RUN mkdir -p /app/uploads && chown -R appuser:appgroup /app
USER appuser

# Expose port (matches Fastify listen port)
EXPOSE 3000

# Health check
HEALTHCHECK --interval=15s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health/ready || exit 1

# Start
CMD ["node", "src/server.js"]
