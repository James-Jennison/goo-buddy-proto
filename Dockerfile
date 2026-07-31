FROM node:22-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY server ./server
COPY shared ./shared
COPY test ./test
RUN npm run build && npm test

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    GOO_BUDDY_HOST=0.0.0.0 \
    GOO_BUDDY_PORT=3080

WORKDIR /app
COPY --from=build /app/dist ./dist
COPY web ./web
USER node
EXPOSE 3080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3080/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/server/index.js"]

