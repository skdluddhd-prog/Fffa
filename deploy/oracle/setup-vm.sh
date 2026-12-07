#!/usr/bin/env bash
set -euo pipefail

# Kestrel Oracle Cloud Always Free ARM VM Bootstrap (Ubuntu 22.04 / 24.04)
# Installs Docker, Node.js 22, Python 3 + venv, Git, PostgreSQL client, Terraform,
# and configures systemd units for the control plane and Python orchestrator.

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run as root (e.g. sudo bash deploy/oracle/setup-vm.sh)." >&2
  exit 1
fi

APP_DIR="${APP_DIR:-/opt/kestrel}"
SERVICE_USER="${SUDO_USER:-ubuntu}"

echo "[setup-vm] Updating base packages..."
apt-get update -y
apt-get install -y --no-install-recommends \
  ca-certificates \
  curl \
  git \
  gnupg \
  jq \
  lsb-release \
  postgresql-client \
  python3 \
  python3-pip \
  python3-venv \
  unzip \
  docker.io

systemctl enable --now docker
usermod -aG docker "${SERVICE_USER}" || true

echo "[setup-vm] Installing Node.js 22 LTS..."
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "[setup-vm] Installing HashiCorp Terraform..."
if ! command -v terraform >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://apt.releases.hashicorp.com/gpg | gpg --dearmor -o /etc/apt/keyrings/hashicorp-archive-keyring.gpg
  chmod a+r /etc/apt/keyrings/hashicorp-archive-keyring.gpg
  echo "deb [signed-by=/etc/apt/keyrings/hashicorp-archive-keyring.gpg] https://apt.releases.hashicorp.com $(lsb_release -cs) main" > /etc/apt/sources.list.d/hashicorp.list
  apt-get update -y
  apt-get install -y terraform
fi

if [[ ! -d "${APP_DIR}" ]]; then
  echo "[setup-vm] ERROR: Expected repository at ${APP_DIR}. Clone your repo into ${APP_DIR} first." >&2
  exit 1
fi

echo "[setup-vm] Building Node.js control plane..."
cd "${APP_DIR}"
npm ci || npm install
npm run build

echo "[setup-vm] Setting up Python FastAPI orchestrator virtualenv..."
python3 -m venv "${APP_DIR}/deploy/oracle/.venv"
"${APP_DIR}/deploy/oracle/.venv/bin/pip" install --upgrade pip
"${APP_DIR}/deploy/oracle/.venv/bin/pip" install -r "${APP_DIR}/deploy/oracle/requirements.txt"

if [[ ! -f "${APP_DIR}/.env" ]]; then
  cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"
  echo "[setup-vm] Created ${APP_DIR}/.env from .env.example — fill in secrets before starting services."
fi

cat > /etc/systemd/system/kestrel-app.service <<EOF
[Unit]
Description=Kestrel OS Express Control Plane
After=network.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/node ${APP_DIR}/server.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/kestrel-orchestrator.service <<EOF
[Unit]
Description=Kestrel Python Central Orchestrator (FastAPI)
After=network.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${APP_DIR}/deploy/oracle
EnvironmentFile=${APP_DIR}/.env
ExecStart=${APP_DIR}/deploy/oracle/.venv/bin/uvicorn orchestrator:app --host 0.0.0.0 --port 8080
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

chmod +x "${APP_DIR}/deploy/oracle/auto_clone.sh"
systemctl daemon-reload
systemctl enable kestrel-app.service kestrel-orchestrator.service

echo "[setup-vm] Bootstrap complete."
echo "Next steps:"
echo "  1. Populate secrets in ${APP_DIR}/.env"
echo "  2. Run: sudo systemctl start kestrel-app kestrel-orchestrator"
echo "  3. Install cron jobs: crontab ${APP_DIR}/deploy/oracle/crontab.example"
echo "  4. Register GitHub Actions self-hosted runner (see deploy/DEPLOYMENT_GUIDE.md)"
