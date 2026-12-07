# "VPS" de staging simulado para probar los scripts de operación (Docs/13 §1).
# Ubuntu 24.04 con systemd como PID 1. Lo construye y usa scripts/probar-staging-docker.sh.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
ARG PNPM_VERSION=12.18.0

# Base: systemd, cron, jq, curl, rsync, git y utilidades que usan los scripts
RUN apt-get update && apt-get install -y --no-install-recommends \
      systemd systemd-sysv dbus sudo ca-certificates curl gnupg cron jq rsync git openssl \
      iproute2 procps openssh-client less util-linux hostname \
  && rm -rf /var/lib/apt/lists/*

# Node 24 (NodeSource)
RUN curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
  && apt-get install -y --no-install-recommends nodejs && rm -rf /var/lib/apt/lists/*

# PostgreSQL 18 (PGDG)
RUN install -d /usr/share/postgresql-common/pgdg \
  && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
  && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt noble-pgdg main" \
       > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update && apt-get install -y --no-install-recommends postgresql-18 \
  && rm -rf /var/lib/apt/lists/*

# Caddy (repositorio oficial)
RUN curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
       | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg \
  && curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
       > /etc/apt/sources.list.d/caddy-stable.list \
  && apt-get update && apt-get install -y --no-install-recommends caddy \
  && rm -rf /var/lib/apt/lists/*

# pm2 global y pnpm con Corepack (versión de "packageManager")
RUN npm install -g pm2 && corepack enable && corepack prepare "pnpm@${PNPM_VERSION}" --activate

# Usuario de servicio (Docs/13 §1)
RUN useradd -m -s /bin/bash mise

STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
