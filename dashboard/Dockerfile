# --- Build ---
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

# --- Runtime ---
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
# Adresse des Apex-Core, an den /api weitergeleitet wird
ENV APEX_API_URL=http://apex-core:8080
# Adresse von Ollama, an den /ollama weitergeleitet wird
ENV OLLAMA_URL=http://ollama:11434
# DNS-Server für die Auflösung (127.0.0.11 = Docker-internes DNS)
ENV NGINX_RESOLVER=127.0.0.11
# Nur diese Variablen ersetzen, nginx-eigene $-Variablen unangetastet lassen
ENV NGINX_ENVSUBST_FILTER=^(APEX_API_URL|OLLAMA_URL|NGINX_RESOLVER)$
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/healthz || exit 1
