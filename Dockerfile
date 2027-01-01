FROM node:24-alpine

LABEL maintainer="gurrrrrrett3 <gart@gart.sh>"
LABEL version="1.0"
LABEL description="a Jellyfin client for VRChat."

RUN apk add --no-cache python3 py3-pip ffmpeg \
    && pip3 install --break-system-packages --no-cache-dir "yt-dlp[default]"

WORKDIR /app

COPY package.json /app/package.json
COPY package-lock.json /app/package-lock.json
COPY . /app

RUN npm install
RUN npm run build

# Exact versions, so anyone can fetch the matching source (licenses/THIRD_PARTY_NOTICES.md).
RUN { apk list --installed; pip3 freeze; } > /app/THIRD_PARTY_PACKAGES.txt
LABEL org.opencontainers.image.licenses="MIT AND GPL-2.0-only AND GPL-3.0-or-later"

# Watchtower, when run with lifecycle hooks enabled, waits for the app to be
# idle before replacing it (#302).
LABEL com.centurylinklabs.watchtower.lifecycle.pre-update="node /app/scripts/watchtower-pre-update.js"

# Prod must not use nodemon: JSON stores under /data (and similar) rewrite on
# boot and would restart-loop the process. Local compose can override to start:docker.
CMD ["npm", "start"]

# docker build -t bloomroom .