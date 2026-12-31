#!/bin/sh
# Creates .env with fresh secrets. Does nothing if .env already exists.
set -eu
cd "$(dirname "$0")"
if [ -e .env ]; then echo ".env already exists; leaving it alone"; exit 0; fi
secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
sed -e "s/^INTERNAL_SECRET=.*/INTERNAL_SECRET=$(secret)/" \
    -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(secret)/" .env.example > .env
chmod 600 .env
echo "Created .env. Add your AI_API_KEY there, then run: docker compose up --build"
