"""
Kestrel Central Orchestrator (Oracle Cloud ARM VM Brain)
Routes high-level tasks across:
  - Self-Hosted GitHub Actions (long-running >6h / heavy compute)
  - BrowserPod 4.0 (short-lived parallelizable browser tasks)
  - Direct Oracle VM CRUD / lightweight operations

Dual-writes all decisions and results to Neon (Primary) and Supabase (Backup),
stores large artifacts in Oracle Object Storage (S3 API), and retries unavailable
GitHub Actions dispatches every 5 minutes.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Literal, Optional
from urllib.parse import quote

import boto3
import psycopg
import requests
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

RouteTarget = Literal["github-actions", "browserpod", "oracle-crud"]

NEON_DATABASE_URL = os.environ.get("NEON_DATABASE_URL", "").strip()
SUPABASE_DATABASE_URL = os.environ.get("SUPABASE_DATABASE_URL", "").strip()

GITHUB_TOKEN = os.environ.get("GITHUB_TOKEN", "").strip()
GITHUB_REPO_OWNER = os.environ.get("GITHUB_REPO_OWNER", "").strip()
GITHUB_REPO_NAME = os.environ.get("GITHUB_REPO_NAME", "").strip()
GITHUB_WORKFLOW_FILE = os.environ.get("GITHUB_WORKFLOW_FILE", "heavy-compute.yml").strip()
GITHUB_REF = os.environ.get("GITHUB_REF", "main").strip()
CALLBACK_BASE_URL = os.environ.get("PRIMARY_HEALTH_URL", "").strip().removesuffix("/health").rstrip("/")

OCI_S3_ENDPOINT = os.environ.get("OCI_S3_ENDPOINT", "").strip()
OCI_S3_REGION = os.environ.get("OCI_S3_REGION", "us-ashburn-1").strip()
OCI_S3_BUCKET = os.environ.get("OCI_S3_BUCKET", "").strip()
OCI_S3_ACCESS_KEY_ID = os.environ.get("OCI_S3_ACCESS_KEY_ID", "").strip()
OCI_S3_SECRET_ACCESS_KEY = os.environ.get("OCI_S3_SECRET_ACCESS_KEY", "").strip()

ORCHESTRATOR_CALLBACK_TOKEN = os.environ.get("ORCHESTRATOR_CALLBACK_TOKEN", "").strip()

RETRY_INTERVAL_SECONDS = 300  # 5 minutes
MAX_RETRY_ATTEMPTS = 12
MAX_RETRY_QUEUE_SIZE = 50
SAFE_SLUG_RE = re.compile(r"^[a-zA-Z0-9._-]+$")

app = FastAPI(title="Kestrel Central Orchestrator", version="1.0.0")
retry_lock = threading.Lock()
retry_queue: dict[str, dict[str, Any]] = {}
retry_hydrated = False


class TaskDispatchRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    prompt: str = Field(..., min_length=1, max_length=20000)
    preferred_route: Optional[Literal["auto", "github-actions", "browserpod", "oracle-crud"]] = "auto"
    estimated_duration_minutes: int = 0
    parallelizable: bool = False
    store_artifact: bool = False


class FallbackRequest(BaseModel):
    reason: str = "BrowserPod execution error"


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def verify_token(token: Optional[str]) -> None:
    if not ORCHESTRATOR_CALLBACK_TOKEN:
        return
    if not token or not hmac.compare_digest(token, ORCHESTRATOR_CALLBACK_TOKEN):
        raise HTTPException(status_code=401, detail="Unauthorized orchestrator token")


def get_s3_client():
    if not (OCI_S3_ENDPOINT and OCI_S3_BUCKET and OCI_S3_ACCESS_KEY_ID and OCI_S3_SECRET_ACCESS_KEY):
        return None
    return boto3.client(
        "s3",
        endpoint_url=OCI_S3_ENDPOINT,
        region_name=OCI_S3_REGION,
        aws_access_key_id=OCI_S3_ACCESS_KEY_ID,
        aws_secret_access_key=OCI_S3_SECRET_ACCESS_KEY,
    )


def exec_dual_write(query: str, params: tuple[Any, ...]) -> dict[str, bool]:
    """Write to Neon first, then replicate to Supabase backup."""
    status = {"neon": False, "supabase": False}
    for label, dsn in (("neon", NEON_DATABASE_URL), ("supabase", SUPABASE_DATABASE_URL)):
        if not dsn:
            continue
        try:
            with psycopg.connect(dsn, connect_timeout=8) as conn:
                with conn.cursor() as cur:
                    cur.execute(query, params)
                conn.commit()
            status[label] = True
        except Exception as exc:
            print(f"[dual-write] {label} failed: {exc}")
    return status


def read_with_failover(query: str, params: tuple[Any, ...] = ()) -> tuple[list[dict[str, Any]], str]:
    """Read from Neon; fall back to Supabase if Neon is unreachable."""
    for label, dsn in (("neon", NEON_DATABASE_URL), ("supabase", SUPABASE_DATABASE_URL)):
        if not dsn:
            continue
        try:
            with psycopg.connect(dsn, connect_timeout=8) as conn:
                with conn.cursor() as cur:
                    cur.execute(query, params)
                    cols = [desc[0] for desc in cur.description] if cur.description else []
                    rows = [dict(zip(cols, row)) for row in cur.fetchall()]
            return rows, label
        except Exception as exc:
            print(f"[read-failover] {label} failed: {exc}")
    return [], "none"


def append_log(task_id: str, level: str, message: str, source_layer: str) -> None:
    exec_dual_write(
        """
        INSERT INTO task_logs (id, task_id, level, message, source_layer, created_at)
        VALUES (%s, %s, %s, %s, %s, %s)
        """,
        (f"log-{uuid.uuid4()}", task_id, level, message, source_layer, utc_now()),
    )


def upload_large_artifact(task_id: str, payload: dict[str, Any], force: bool = False) -> Optional[str]:
    raw = json.dumps(payload, indent=2).encode("utf-8")
    if not force and len(raw) < 2048:
        return None
    s3 = get_s3_client()
    if not s3:
        return None

    object_key = f"artifacts/tasks/{task_id}-output.json"
    res = s3.put_object(
        Bucket=OCI_S3_BUCKET,
        Key=object_key,
        Body=raw,
        ContentType="application/json",
    )
    etag = str(res.get("ETag", "")).strip('"') or None
    exec_dual_write(
        """
        INSERT INTO storage_artifacts (id, task_id, object_key, file_name, content_type, size_bytes, provider, etag, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (object_key) DO UPDATE SET size_bytes = EXCLUDED.size_bytes, etag = EXCLUDED.etag
        """,
        (
            f"art-{uuid.uuid4()}",
            task_id,
            object_key,
            f"{task_id}-output.json",
            "application/json",
            len(raw),
            "oracle-s3",
            etag,
            utc_now(),
        ),
    )
    return object_key


def classify_task(req: TaskDispatchRequest) -> tuple[RouteTarget, str]:
    if req.preferred_route and req.preferred_route != "auto":
        return req.preferred_route, f"Explicit operator route: {req.preferred_route}"

    text = f"{req.title} {req.prompt}".lower()
    heavy_terms = ("build", "scrape", "dataset", "video", "batch", "train", "compile", "heavy", "etl")
    if req.estimated_duration_minutes > 360 or any(term in text for term in heavy_terms):
        return "github-actions", "Long-running or heavy compute routed to GitHub self-hosted runner."

    parallel_terms = ("browserpod", "parallel", "analyze", "transform", "parse", "matrix", "hash")
    if req.parallelizable or any(term in text for term in parallel_terms):
        return "browserpod", "Short-lived parallelizable task routed to BrowserPod."

    return "oracle-crud", "Lightweight CRUD operation handled directly on Oracle VM."


def trigger_github_actions(task_id: str, title: str, prompt: str) -> tuple[bool, str]:
    if not (GITHUB_TOKEN and GITHUB_REPO_OWNER and GITHUB_REPO_NAME):
        return False, "GitHub Actions secrets are not configured."
    if not (
        SAFE_SLUG_RE.match(GITHUB_REPO_OWNER)
        and SAFE_SLUG_RE.match(GITHUB_REPO_NAME)
        and SAFE_SLUG_RE.match(GITHUB_WORKFLOW_FILE)
        and SAFE_SLUG_RE.match(GITHUB_REF)
    ):
        return False, "GitHub repository configuration contains invalid characters."

    url = (
        f"https://api.github.com/repos/{quote(GITHUB_REPO_OWNER, safe='')}/{quote(GITHUB_REPO_NAME, safe='')}"
        f"/actions/workflows/{quote(GITHUB_WORKFLOW_FILE, safe='')}/dispatches"
    )
    inputs: dict[str, str] = {
        "task_id": task_id,
        "title": title[:200],
        "prompt": prompt[:4000],
    }
    if CALLBACK_BASE_URL.startswith("https://"):
        inputs["callback_url"] = f"{CALLBACK_BASE_URL}/api/orchestrator/tasks/{task_id}/complete"

    try:
        resp = requests.post(
            url,
            headers={
                "Authorization": f"Bearer {GITHUB_TOKEN}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "kestrel-python-orchestrator",
            },
            json={
                "ref": GITHUB_REF,
                "inputs": inputs,
            },
            timeout=15,
        )
    except requests.RequestException as exc:
        return False, f"GitHub API request error: {exc}"

    if resp.status_code in (200, 204):
        return True, f"Dispatched {GITHUB_WORKFLOW_FILE} on {GITHUB_REPO_OWNER}/{GITHUB_REPO_NAME}."
    return False, f"GitHub API {resp.status_code}: {resp.text[:200]}"


def enqueue_retry(task_id: str, title: str, prompt: str) -> None:
    with retry_lock:
        if len(retry_queue) >= MAX_RETRY_QUEUE_SIZE and task_id not in retry_queue:
            oldest_key = next(iter(retry_queue))
            retry_queue.pop(oldest_key, None)
        retry_queue[task_id] = {"title": title, "prompt": prompt, "attempts": 1}


def hydrate_retry_queue_from_db() -> None:
    global retry_hydrated
    if retry_hydrated:
        return
    rows, _ = read_with_failover(
        "SELECT id, title, prompt FROM orchestration_tasks "
        "WHERE route_target = 'github-actions' AND status = 'queued' "
        "ORDER BY created_at ASC LIMIT %s",
        (MAX_RETRY_QUEUE_SIZE,),
    )
    with retry_lock:
        for row in rows:
            tid = str(row.get("id", ""))
            if tid and tid not in retry_queue:
                retry_queue[tid] = {
                    "title": str(row.get("title", "")),
                    "prompt": str(row.get("prompt", "")),
                    "attempts": 1,
                }
        retry_hydrated = True


def retry_worker_loop() -> None:
    hydrate_retry_queue_from_db()
    while True:
        time.sleep(RETRY_INTERVAL_SECONDS)
        with retry_lock:
            items = list(retry_queue.items())
        for task_id, item in items:
            ok, msg = trigger_github_actions(task_id, item["title"], item["prompt"])
            if ok:
                exec_dual_write(
                    "UPDATE orchestration_tasks SET status = %s, updated_at = %s WHERE id = %s",
                    ("running", utc_now(), task_id),
                )
                append_log(task_id, "success", f"Retry succeeded: {msg}", "retry-worker")
                with retry_lock:
                    retry_queue.pop(task_id, None)
            else:
                with retry_lock:
                    current = retry_queue.get(task_id)
                    if not current:
                        continue
                    current["attempts"] += 1
                    attempts = current["attempts"]
                if attempts >= MAX_RETRY_ATTEMPTS:
                    exec_dual_write(
                        "UPDATE orchestration_tasks SET status = %s, error_message = %s, updated_at = %s WHERE id = %s",
                        ("failed", msg, utc_now(), task_id),
                    )
                    append_log(task_id, "error", f"Retry exhausted: {msg}", "retry-worker")
                    with retry_lock:
                        retry_queue.pop(task_id, None)


threading.Thread(target=retry_worker_loop, daemon=True).start()


@app.get("/health")
def health() -> dict[str, Any]:
    with retry_lock:
        queue_size = len(retry_queue)
    return {
        "ok": True,
        "service": "kestrel-oracle-orchestrator",
        "neonConfigured": bool(NEON_DATABASE_URL),
        "supabaseConfigured": bool(SUPABASE_DATABASE_URL),
        "s3Configured": bool(get_s3_client()),
        "retryQueueSize": queue_size,
        "timestamp": utc_now().isoformat(),
    }


@app.get("/tasks")
def list_tasks() -> dict[str, Any]:
    rows, source = read_with_failover(
        "SELECT id, title, route_target, status, storage_key, created_at, updated_at "
        "FROM orchestration_tasks ORDER BY created_at DESC LIMIT 50"
    )
    return {"source": source, "tasks": rows}


@app.post("/dispatch")
def dispatch_task(
    req: TaskDispatchRequest,
    x_orchestrator_token: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    verify_token(x_orchestrator_token)
    route, reason = classify_task(req)
    task_id = f"task-{uuid.uuid4()}"
    now = utc_now()

    sync = exec_dual_write(
        """
        INSERT INTO orchestration_tasks (id, title, prompt, route_target, status, priority, payload_json, created_at, updated_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s)
        """,
        (
            task_id,
            req.title,
            req.prompt,
            route,
            "queued",
            "high" if req.estimated_duration_minutes > 360 else "normal",
            json.dumps({"estimated_duration_minutes": req.estimated_duration_minutes}),
            now,
            now,
        ),
    )
    append_log(task_id, "info", reason, "orchestrator.py")

    if route == "github-actions":
        ok, msg = trigger_github_actions(task_id, req.title, req.prompt)
        if ok:
            exec_dual_write(
                "UPDATE orchestration_tasks SET status = %s, updated_at = %s WHERE id = %s",
                ("running", utc_now(), task_id),
            )
            append_log(task_id, "success", msg, "github-actions")
        else:
            enqueue_retry(task_id, req.title, req.prompt)
            append_log(task_id, "warn", f"{msg} Queued for 5m retry.", "retry-worker")
        return {"taskId": task_id, "route": route, "dispatched": ok, "message": msg, "dbSync": sync}

    if route == "browserpod":
        exec_dual_write(
            "UPDATE orchestration_tasks SET status = %s, updated_at = %s WHERE id = %s",
            ("running", utc_now(), task_id),
        )
        return {
            "taskId": task_id,
            "route": "browserpod",
            "instruction": {"taskId": task_id, "title": req.title, "prompt": req.prompt},
            "dbSync": sync,
        }

    result = {
        "taskId": task_id,
        "executedOn": "oracle-vm-crud",
        "sha256": hashlib.sha256(req.prompt.encode("utf-8")).hexdigest(),
        "completedAt": utc_now().isoformat(),
    }
    storage_key = upload_large_artifact(task_id, result, force=req.store_artifact)
    exec_dual_write(
        "UPDATE orchestration_tasks SET status = %s, result_json = %s::jsonb, storage_key = %s, updated_at = %s WHERE id = %s",
        ("completed", json.dumps(result), storage_key, utc_now(), task_id),
    )
    append_log(task_id, "success", "Oracle CRUD completed.", "oracle-crud")
    return {"taskId": task_id, "route": route, "result": result, "storageKey": storage_key, "dbSync": sync}


@app.post("/tasks/{task_id}/fallback")
def browserpod_fallback(
    task_id: str,
    body: FallbackRequest,
    x_orchestrator_token: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    verify_token(x_orchestrator_token)
    append_log(task_id, "warn", f"BrowserPod failed ({body.reason}); running scoped Oracle fallback.", "fallback")
    result = {
        "taskId": task_id,
        "executedOn": "oracle-vm-scoped-fallback",
        "recoveredFrom": "browserpod",
        "completedAt": utc_now().isoformat(),
    }
    exec_dual_write(
        "UPDATE orchestration_tasks SET status = %s, result_json = %s::jsonb, updated_at = %s WHERE id = %s",
        ("retried", json.dumps(result), utc_now(), task_id),
    )
    append_log(task_id, "success", "Scoped Oracle fallback completed.", "fallback")
    return {"taskId": task_id, "status": "retried", "result": result}
