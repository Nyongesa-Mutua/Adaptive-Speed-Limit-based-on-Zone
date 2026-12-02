FROM oven/bun:1-alpine
WORKDIR /app

COPY package.json ./
RUN bun install --production

COPY src ./src
RUN mkdir -p /app/data

ENV PORT=3000
ENV DB_PATH=/app/data/trips.db
EXPOSE 3000

CMD ["bun", "run", "src/server.ts"]
