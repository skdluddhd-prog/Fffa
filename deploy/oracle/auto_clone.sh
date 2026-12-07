#!/usr/bin/env bash
set -euo pipefail

# Kestrel Health-Check Failover & OCI Clone Controller
# Checks PRIMARY_HEALTH_URL (3 retries, 10s apart). If unreachable, provisions an
# additional OCI instance from the configured Golden Image via Terraform.

ENV_FILE="${ENV_FILE:-/opt/kestrel/.env}"
if [[ -z "${PRIMARY_HEALTH_URL:-}" && -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck source=/dev/null
  . "${ENV_FILE}"
  set +a
fi

PRIMARY_HEALTH_URL="${PRIMARY_HEALTH_URL:-}"
TERRAFORM_DIR="${TERRAFORM_DIR:-/opt/kestrel/deploy/terraform}"
MAX_CLONES="${MAX_CLONES:-2}"
RETRIES="${RETRIES:-3}"
RETRY_SLEEP_SECONDS="${RETRY_SLEEP_SECONDS:-10}"
DRY_RUN="${1:-}"

if [[ -z "${PRIMARY_HEALTH_URL}" ]]; then
  echo "[auto-clone] ERROR: PRIMARY_HEALTH_URL is not set (e.g. https://oracle-primary.example.com/health)." >&2
  exit 1
fi

if [[ ! "${PRIMARY_HEALTH_URL}" =~ ^https?:// ]]; then
  echo "[auto-clone] ERROR: PRIMARY_HEALTH_URL must start with http:// or https://." >&2
  exit 1
fi

LOCK_DIR="/tmp/kestrel-auto-clone.lock"
if ! mkdir "${LOCK_DIR}" 2>/dev/null; then
  echo "[auto-clone] Another auto_clone run is already active. Exiting."
  exit 0
fi
trap 'rmdir "${LOCK_DIR}" 2>/dev/null || true' EXIT

is_healthy=false
for attempt in $(seq 1 "${RETRIES}"); do
  if curl -fsS --max-time 10 "${PRIMARY_HEALTH_URL}" >/dev/null 2>&1; then
    is_healthy=true
    break
  fi
  echo "[auto-clone] Health check attempt ${attempt}/${RETRIES} failed for ${PRIMARY_HEALTH_URL}"
  if [[ "${attempt}" -lt "${RETRIES}" ]]; then
    sleep "${RETRY_SLEEP_SECONDS}"
  fi
done

if [[ "${is_healthy}" == "true" ]]; then
  echo "[auto-clone] Primary is healthy at $(date -u +%Y-%m-%dT%H:%M:%SZ). No clone action needed."
  exit 0
fi

if [[ ! -d "${TERRAFORM_DIR}" ]]; then
  echo "[auto-clone] ERROR: Terraform directory not found at ${TERRAFORM_DIR}." >&2
  exit 1
fi

if ! command -v terraform >/dev/null 2>&1; then
  echo "[auto-clone] ERROR: terraform binary is not installed on PATH." >&2
  exit 1
fi

cd "${TERRAFORM_DIR}"
terraform init -input=false >/dev/null

EXISTING_CLONES=0
if terraform state list >/dev/null 2>&1; then
  EXISTING_CLONES="$(terraform state list | grep -c 'oci_core_instance.kestrel_clone' || true)"
fi

if [[ "${EXISTING_CLONES}" -ge "${MAX_CLONES}" ]]; then
  echo "[auto-clone] Clone limit reached (${EXISTING_CLONES}/${MAX_CLONES}). Skipping new VM provisioning."
  exit 0
fi

CLONE_NAME="kestrel-clone-$(date -u +%Y%m%d%H%M%S)"
echo "[auto-clone] Primary unreachable after ${RETRIES} attempts. Triggering Terraform clone: ${CLONE_NAME}"

if [[ "${DRY_RUN}" == "--dry-run" ]]; then
  terraform plan -input=false -var="instance_name=${CLONE_NAME}"
  exit 0
fi

terraform apply -auto-approve -input=false -var="instance_name=${CLONE_NAME}"
echo "[auto-clone] Failover clone provisioning completed for ${CLONE_NAME}."
