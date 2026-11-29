FROM node:22-alpine
WORKDIR /opt/posterr-ps5
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY bridge ./bridge
COPY posterr ./posterr
RUN mkdir -p /data/private /data/state /data/art && chown -R node:node /data && chmod 700 /data/private
USER node
ENV PS5_PRIVATE_DIR=/data/private PS5_STATE_DIR=/data/state PS5_ART_DIR=/data/art
CMD ["node", "bridge/run.mjs"]
