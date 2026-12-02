FROM oven/bun:1-alpine AS builder
WORKDIR /app

COPY package.json ./
RUN bun install --verbose --network-concurrency 4

COPY . .
ARG VITE_API_URL=/api
ENV VITE_API_URL=${VITE_API_URL}
RUN bun run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
