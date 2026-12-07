# Kestrel Multi-Cloud Deployment Guide

This guide documents how to deploy each external layer alongside the `Kestrel OS` control plane (`server.ts`).

---

## 1. Dual Databases (Neon Primary + Supabase Backup)

1. Create a **Neon** PostgreSQL project and copy `NEON_DATABASE_URL`.
2. Create a **Supabase** project and copy:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_DATABASE_URL` (used for SQL migrations & weekly keep-alive)
3. Apply `deploy/db/schema.sql` identically to both Neon and Supabase:
   ```bash
   psql "$NEON_DATABASE_URL" -f deploy/db/schema.sql
   psql "$SUPABASE_DATABASE_URL" -f deploy/db/schema.sql
   ```
   You can also initialize Neon tables directly from **System Hub -> Init Neon Schema**.

---

## 2. Oracle Object Storage (Always Free 20 GB S3 Bucket)

1. In Oracle Cloud Console, create an Object Storage bucket (e.g. `kestrel-artifacts`).
2. Generate an S3-compatible **Customer Secret Key** for your user.
3. Configure `.env`:
   - `OCI_S3_ENDPOINT=https://<namespace>.compat.objectstorage.<region>.oraclecloud.com`
   - `OCI_S3_REGION=<region>`
   - `OCI_S3_BUCKET=kestrel-artifacts`
   - `OCI_S3_ACCESS_KEY_ID=...`
   - `OCI_S3_SECRET_ACCESS_KEY=...`

---

## 3. Oracle Cloud Always Free ARM VM (`setup-vm.sh`)

1. Provision an `VM.Standard.A1.Flex` Ubuntu 22.04/24.04 VM (2 OCPUs, 12 GB RAM).
2. Clone your repository into `/opt/kestrel` and run:
   ```bash
   sudo bash /opt/kestrel/deploy/oracle/setup-vm.sh
   ```
3. Fill `/opt/kestrel/.env` (including `SESSION_SECRET` and `ORCHESTRATOR_CALLBACK_TOKEN`).
4. Start both services:
   ```bash
   sudo systemctl start kestrel-app kestrel-orchestrator
   ```
5. Install the keep-alive and failover cron schedule:
   ```bash
   crontab /opt/kestrel/deploy/oracle/crontab.example
   ```

---

## 4. GitHub Actions Self-Hosted Runner (Heavy Compute)

1. On the Oracle VM (under a dedicated non-root runner user):
   ```bash
   mkdir -p ~/actions-runner && cd ~/actions-runner
   # Download the Linux ARM64 runner tarball from GitHub -> Settings -> Actions -> Runners
   ./config.sh --url https://github.com/<owner>/<repo> --token <RUNNER_TOKEN>
   sudo ./svc.sh install
   sudo ./svc.sh start
   ```
2. Set `GITHUB_REPO_OWNER`, `GITHUB_REPO_NAME`, `GITHUB_TOKEN` (PAT with `actions:write` / `repo` scope), and `GITHUB_WORKFLOW_FILE=heavy-compute.yml` in `.env`.
3. Optionally configure GitHub repository secret `ORCHESTRATOR_CALLBACK_TOKEN` matching your server `ORCHESTRATOR_CALLBACK_TOKEN` so `heavy-compute.yml` can post signed completion callbacks.

---

## 5. Cloudflare Pages + Edge Worker (`<10ms CPU`)

1. **Cloudflare Pages** (Frontend + BrowserPod COOP/COEP headers):
   - Build command: `npm run build`
   - Output directory: `dist`
   - `public/_headers` is copied into `dist/_headers` automatically to enable `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` for BrowserPod 4.3 shared memory (`SharedArrayBuffer`) without blocking external CDN assets.
2. **Cloudflare Worker** (`deploy/cloudflare/worker.ts`):
   - Edit `deploy/cloudflare/wrangler.toml` with your `PRIMARY_API_ORIGIN`, `BACKUP_API_ORIGIN`, and `ALLOWED_ORIGIN`.
   - Set shared HMAC secret:
     ```bash
     npx wrangler secret put SESSION_SECRET --config deploy/cloudflare/wrangler.toml
     npx wrangler deploy --config deploy/cloudflare/wrangler.toml
     ```
   - Add `EDGE_CHECK_URL=https://<your-worker>.workers.dev` to `.env`.

---

## 6. Render Backup API (Read-Only Failover)

1. Deploy `deploy/render/` as a Render Web Service using `deploy/render/render.yaml` (`npm start` -> `node server.mjs`).
2. Add `NEON_DATABASE_URL`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` (and optionally `SESSION_SECRET` to enforce passkey Bearer auth on mirrored `/api/system/*` and `/api/backup/*` routes) to Render environment variables.
3. Add `BACKUP_API_URL=https://<your-service>.onrender.com` to `.env`.
4. `deploy/oracle/crontab.example` pings `${BACKUP_API_URL%/}/health` every 10 minutes to prevent free-tier spin-down.

---

## 7. WebAuthn Passkeys (Private Biometric Auth)

Set these in `.env` on your deployed origin:
- `WEBAUTHN_RP_ID=<your-domain>` (e.g. `app.example.com`)
- `WEBAUTHN_ORIGIN=https://<your-domain>`
- `SESSION_SECRET=<32+ byte random secret>` (must match Cloudflare Worker `SESSION_SECRET` if edge `/api/auth/check` validation is used)

---

## 8. Terraform OCI Golden Image Auto-Cloning & GCP `e2-micro` Backup

1. Capture a Custom Golden Image OCID of your configured Oracle VM after `setup-vm.sh` succeeds.
2. Copy `deploy/terraform/terraform.tfvars.example` to `deploy/terraform/terraform.tfvars` and fill in your OCI (and optional GCP) credentials.
3. Initialize and validate:
   ```bash
   cd deploy/terraform
   terraform init
   terraform validate
   ```
4. Set `PRIMARY_HEALTH_URL=https://<your-primary-api>/health` in cron so `deploy/oracle/auto_clone.sh` automatically provisions a replacement instance if 3 consecutive health checks fail.
