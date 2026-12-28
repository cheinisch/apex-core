# --- Build ---
FROM rust:1-alpine AS build
RUN apk add --no-cache musl-dev
WORKDIR /app
# Abhängigkeiten zuerst und einzeln: Diese Schicht bleibt im Cache, solange sich Cargo.toml und Cargo.lock nicht ändern.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && cargo build --release --locked && rm -r src
COPY src ./src
RUN touch src/main.rs && cargo build --release --locked

# --- Runtime ---
# Ein einzelnes Programm ohne weitere Abhängigkeiten; SQLite ist eingebaut.
FROM alpine:3
COPY --from=build /app/target/release/apex-core /usr/local/bin/apex-core

ENV PORT=8080
ENV APEX_DB_PATH=/data/apex.db
# Dateien (Profil, Chats, Erinnerungen, Aufgaben) liegen im Volume /data. Ohne diese Angabe fiele der Core auf ./data (Container-Layer) zurück und die Dateien gingen beim Neubau verloren.
ENV APEX_FILES_DIR=/data
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["apex-core"]
