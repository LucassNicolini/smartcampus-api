FROM node:24-bookworm-slim AS base

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma ./prisma
COPY prisma.config.ts ./
# Generating the client does not require a running database.
RUN DATABASE_URL=postgresql://postgres:postgres@localhost:5432/smartcampus npm run prisma:generate
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3333
# Prisma CLI and tsx are retained for migrations and the optional seed command.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/prisma.config.ts ./
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/dist ./dist
RUN mkdir -p storage/uploads && chown -R node:node storage
USER node
EXPOSE 3333
CMD ["sh", "-c", "npm run prisma:deploy && exec node dist/server.js"]
