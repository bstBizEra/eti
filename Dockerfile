FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json vite.config.ts index.html ./
COPY public ./public
COPY server ./server
COPY shared ./shared
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
# Optional commit for etravel_build_info on /api/v1/metrics (ADR-048, ADR-097): --build-arg GIT_SHA=$(git rev-parse HEAD)
ARG GIT_SHA=unknown
ENV NODE_ENV=production PORT=4180 DEV_LOGIN=false GIT_SHA=${GIT_SHA}
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/server/migrations ./server/migrations
COPY --chown=node:node package.json ./
USER node
EXPOSE 4180
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:4180/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server/main.js"]
