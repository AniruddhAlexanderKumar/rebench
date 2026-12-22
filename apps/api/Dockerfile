# Rebench API — build from repo root: docker build -f apps/api/Dockerfile .
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm install --ignore-scripts=false
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY database database
RUN npm run build:shared && npm run build -w @rebench/api

FROM node:20-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/database ./database
RUN mkdir -p /app/apps/api/uploads /app/apps/api/outbox
EXPOSE 4000
CMD ["node", "apps/api/dist/index.js"]
