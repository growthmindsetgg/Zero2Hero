# Zero2Hero: one container running the API, the live chain readers and the built site.
# Data (SQLite) lives in /app/data: mount a volume there so it survives restarts.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production HOST=0.0.0.0 MONKING_PORT=8787
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/web/dist ./web/dist
COPY package.json ./
COPY server ./server
COPY shared ./shared
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 8787
# Every request from outside the container counts as public, so the site is read-only to visitors.
CMD ["node", "server/index.js"]
