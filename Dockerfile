# Đóng gói Song Nguyệt thành một dịch vụ duy nhất: trang web + máy chủ phòng chơi (WebSocket) trên cùng một cổng.
#   docker build -t song-nguyet .
#   docker run -p 8080:8080 song-nguyet        →  http://localhost:8080
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "dist-server/index.mjs"]
