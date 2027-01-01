#!/usr/bin/env bash
set -euo pipefail

echo "=== ShopFlow Environment Pre-Flight Check ==="

echo ""
echo "[1/3] Checking RabbitMQ..."
if command -v rabbitmqctl >/dev/null 2>&1; then
  if rabbitmqctl status >/dev/null 2>&1; then
    echo "  OK: rabbitmqctl status succeeded."
  else
    echo "  FAIL: RabbitMQ is installed but not running."
    exit 1
  fi
else
  echo "  WARN: rabbitmqctl not in PATH; checking port 5672..."
  nc -z localhost 5672 && echo "  OK: Port 5672 is open." || echo "  FAIL: Port 5672 closed."
fi

echo ""
echo "[2/3] Checking PostgreSQL (localhost:5432)..."
if command -v pg_isready >/dev/null 2>&1; then
  pg_isready -h localhost -p 5432
else
  nc -z localhost 5432 && echo "  OK: Port 5432 is open." || echo "  FAIL: Port 5432 closed."
fi

echo ""
echo "[3/3] Checking service ports (3000-3005)..."
for port in 3000 3001 3002 3003 3004 3005; do
  if lsof -i :"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "  CONFLICT: Port $port is already in use."
  else
    echo "  FREE: Port $port is available."
  fi
done
