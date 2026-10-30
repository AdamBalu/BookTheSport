# syntax=docker/dockerfile:1
# Build context: api/. Dependencies are installed inside the alpine image, so native packages get their linuxmusl
# builds (sharp's libvips/librsvg prebuilt) instead of whatever the build host has.

FROM node:24-alpine AS build
WORKDIR /app
# postinstall runs `prisma generate`, which needs the schema and prisma.config.ts.
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma/ ./prisma/
RUN npm ci
COPY tsconfig.json nest-cli.json ./
COPY src/ ./src/
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production
ENV TZ=UTC
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules/ ./node_modules/
COPY --from=build /app/generated/ ./generated/
COPY --from=build /app/dist/ ./dist/

# Document store, filesystem driver (ADR-0025 draft): uploaded logos, photos and map images. Mount a persistent
# volume here and set DOCUMENT_STORE_DIR=/var/lib/bookthesport/documents (stage and production require an absolute
# path). Without a volume every restart loses the files while their Document rows remain (they then answer 500).
RUN mkdir -p /var/lib/bookthesport/documents \
  && chown 1000:1000 /var/lib/bookthesport/documents \
  && chmod 750 /var/lib/bookthesport/documents
VOLUME ["/var/lib/bookthesport/documents"]
# Snapshot store, filesystem driver (ADR-0034 draft): encrypted single-centre archives, never in the document store.
# Mount a separate persistent volume and set SNAPSHOT_STORE_DIR=/var/lib/bookthesport/snapshots (owner only).
RUN mkdir -p /var/lib/bookthesport/snapshots \
  && chown 1000:1000 /var/lib/bookthesport/snapshots \
  && chmod 700 /var/lib/bookthesport/snapshots
VOLUME ["/var/lib/bookthesport/snapshots"]

USER 1000:1000

CMD [ "node", "dist/main.js" ]
