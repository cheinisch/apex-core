# --- Build ---
FROM node:22-alpine AS build
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# --- Runtime ---
# node_modules wird aus der Build-Stufe übernommen, damit better-sqlite3
# (nativer Code) nicht nochmal auf einem anderen Image kompiliert werden muss.
FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

ENV PORT=8080
ENV APEX_DB_PATH=/data/apex.db
# Dateien (Profil, Chats, Erinnerungen, Aufgaben) liegen im Volume /data. Ohne diese Angabe fiele der Core auf ./data (Container-Layer) zurück und die Dateien gingen beim Neubau verloren.
ENV APEX_FILES_DIR=/data
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "dist/index.js"]
