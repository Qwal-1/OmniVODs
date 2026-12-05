ARG BUILDPLATFORM=linux/amd64

# Stage 1: Build React + TypeScript frontend natively on build host
FROM --platform=$BUILDPLATFORM node:22-alpine AS web-builder
ARG APP_VERSION=dev
ARG APP_REPO_URL=https://github.com/Qwal-1/OmniVODs
ENV VITE_APP_VERSION=$APP_VERSION
ENV VITE_APP_REPO_URL=$APP_REPO_URL
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN npm install
COPY web/ ./
RUN npm run build

# Stage 2: Cross-compile static Go binary natively on build host
FROM --platform=$BUILDPLATFORM golang:1.23-alpine AS go-builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
WORKDIR /src
COPY go.mod go.sum* ./
COPY cmd/ ./cmd/
COPY internal/ ./internal/
RUN go mod tidy && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -ldflags="-s -w" -o /out/omnivods ./cmd/server

# Stage 3: Minimal stateless non-root runtime (target platform)
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata && \
    addgroup -g 1000 -S omnivods && \
    adduser -u 1000 -S -G omnivods -H -D omnivods

WORKDIR /app
COPY --from=go-builder /out/omnivods /app/omnivods
COPY --from=web-builder /src/web/dist /app/web/dist

ENV LISTEN_ADDR=:8080
ENV STATIC_DIR=/app/web/dist
EXPOSE 8080

USER 1000:1000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["/app/omnivods"]
