ARG BUILDPLATFORM=linux/amd64
ARG BUILD_BASE_IMAGE=node:22-bookworm-slim
ARG TARGETPLATFORM=linux/amd64
ARG RUNTIME_BASE_IMAGE=node:22-bookworm-slim
FROM --platform=$BUILDPLATFORM $BUILD_BASE_IMAGE AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY server ./server
COPY shared ./shared
COPY test ./test
COPY web ./web
RUN npm run build && npm test
RUN npm prune --omit=dev
RUN install -d -m 0700 -o node -g node /goo-buddy-data

FROM --platform=$TARGETPLATFORM $RUNTIME_BASE_IMAGE AS runtime

ENV NODE_ENV=production \
    GOO_BUDDY_HOST=0.0.0.0 \
    GOO_BUDDY_PORT=3080 \
    GOO_BUDDY_DATA_DIR=/var/lib/goo-buddy

WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY web ./web
COPY --from=build --chown=node:node /goo-buddy-data /var/lib/goo-buddy
USER node
EXPOSE 3080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3080/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/server/index.js"]
