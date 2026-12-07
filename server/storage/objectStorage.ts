import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {isRealSecret, validateSafeBaseUrl} from '../aiProviders.ts';

export type StorageMode = 'oracle-s3' | 'ephemeral-preview';

export interface StorageConfigStatus {
  configured: boolean;
  mode: StorageMode;
  bucket: string | null;
  region: string | null;
  endpointHost: string | null;
  missingVars: string[];
}

export interface StoredObjectSummary {
  key: string;
  sizeBytes: number;
  lastModified: string;
  etag?: string;
  contentType?: string;
  mode: StorageMode;
}

interface MemoryStoredObject {
  key: string;
  body: Buffer;
  contentType: string;
  etag: string;
  lastModified: string;
}

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB safety bound per object
const MAX_PREVIEW_OBJECTS = 30;
const memoryObjectStore = new Map<string, MemoryStoredObject>();

function getOciConfig() {
  const endpointRaw = process.env.OCI_S3_ENDPOINT?.trim();
  const region = process.env.OCI_S3_REGION?.trim() || 'us-ashburn-1';
  const bucket = process.env.OCI_S3_BUCKET?.trim();
  const accessKeyId = process.env.OCI_S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.OCI_S3_SECRET_ACCESS_KEY?.trim();

  const endpoint = endpointRaw ? validateSafeBaseUrl(endpointRaw) : null;
  const configured = Boolean(
    endpoint &&
      isRealSecret(bucket) &&
      isRealSecret(accessKeyId) &&
      isRealSecret(secretAccessKey),
  );

  return {
    configured,
    endpoint,
    region,
    bucket: bucket ?? '',
    accessKeyId: accessKeyId ?? '',
    secretAccessKey: secretAccessKey ?? '',
  };
}

function createOciS3Client(): {client: S3Client; bucket: string} | null {
  const cfg = getOciConfig();
  if (!cfg.configured || !cfg.endpoint) return null;
  const client = new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });
  return {client, bucket: cfg.bucket};
}

export function sanitizeContentType(raw: string | undefined): string {
  const cleaned = (raw ?? '')
    .replace(/[\r\n\0]/g, '')
    .trim()
    .slice(0, 120);
  return cleaned || 'application/octet-stream';
}

export function sanitizeObjectKey(rawKey: string): string | null {
  const trimmed = rawKey.trim().replace(/^\/+/, '').replace(/\/{2,}/g, '/');
  if (!trimmed || trimmed.length > 240) return null;
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('\0')) {
    return null;
  }
  const safe = trimmed.replace(/[^a-zA-Z0-9._/-]/g, '_');
  if (!safe || safe.startsWith('/')) return null;
  const segments = safe.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null;
  }
  return safe;
}

function sanitizePrefix(rawPrefix: string): string {
  const trimmed = rawPrefix.trim().replace(/^\/+/, '').replace(/\/{2,}/g, '/');
  if (!trimmed) return '';
  const hasTrailingSlash = trimmed.endsWith('/');
  const core = sanitizeObjectKey(trimmed.replace(/\/+$/, ''));
  if (!core) return '';
  return hasTrailingSlash ? `${core}/` : core;
}

export function getStorageStatus(): StorageConfigStatus {
  const cfg = getOciConfig();
  const missingVars: string[] = [];
  if (!cfg.endpoint) missingVars.push('OCI_S3_ENDPOINT');
  if (!isRealSecret(cfg.bucket)) missingVars.push('OCI_S3_BUCKET');
  if (!isRealSecret(cfg.accessKeyId)) missingVars.push('OCI_S3_ACCESS_KEY_ID');
  if (!isRealSecret(cfg.secretAccessKey)) missingVars.push('OCI_S3_SECRET_ACCESS_KEY');

  let endpointHost: string | null = null;
  if (cfg.endpoint) {
    try {
      endpointHost = new URL(cfg.endpoint).hostname;
    } catch {
      endpointHost = null;
    }
  }

  return {
    configured: cfg.configured,
    mode: cfg.configured ? 'oracle-s3' : 'ephemeral-preview',
    bucket: cfg.configured ? cfg.bucket : null,
    region: cfg.configured ? cfg.region : null,
    endpointHost,
    missingVars,
  };
}

export async function checkStorageHealth(): Promise<{
  ok: boolean;
  mode: StorageMode;
  message: string;
}> {
  const s3 = createOciS3Client();
  if (!s3) {
    return {
      ok: false,
      mode: 'ephemeral-preview',
      message: 'Oracle Object Storage secrets not configured; using ephemeral preview buffer.',
    };
  }

  try {
    await s3.client.send(new HeadBucketCommand({Bucket: s3.bucket}));
    return {
      ok: true,
      mode: 'oracle-s3',
      message: `Oracle Object Storage bucket "${s3.bucket}" is reachable.`,
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'oracle-s3',
      message: err instanceof Error ? err.message : 'Unable to reach Oracle Object Storage bucket.',
    };
  }
}

export async function uploadArtifactObject(params: {
  key: string;
  data: Buffer;
  contentType: string;
}): Promise<{
  key: string;
  sizeBytes: number;
  etag: string | null;
  mode: StorageMode;
}> {
  const safeKey = sanitizeObjectKey(params.key);
  if (!safeKey) {
    throw new Error('Invalid object key.');
  }
  if (params.data.byteLength === 0 || params.data.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error(`Object size must be between 1 byte and ${MAX_UPLOAD_BYTES} bytes.`);
  }

  const safeContentType = sanitizeContentType(params.contentType);

  const s3 = createOciS3Client();
  if (s3) {
    const out = await s3.client.send(
      new PutObjectCommand({
        Bucket: s3.bucket,
        Key: safeKey,
        Body: params.data,
        ContentType: safeContentType,
      }),
    );
    return {
      key: safeKey,
      sizeBytes: params.data.byteLength,
      etag: out.ETag?.replace(/"/g, '') ?? null,
      mode: 'oracle-s3',
    };
  }

  // Ephemeral preview store when OCI S3 credentials are not configured yet
  if (memoryObjectStore.size >= MAX_PREVIEW_OBJECTS && !memoryObjectStore.has(safeKey)) {
    const oldestKey = memoryObjectStore.keys().next().value;
    if (oldestKey) memoryObjectStore.delete(oldestKey);
  }
  const etag = `preview-${Date.now().toString(16)}`;
  memoryObjectStore.set(safeKey, {
    key: safeKey,
    body: params.data,
    contentType: safeContentType,
    etag,
    lastModified: new Date().toISOString(),
  });

  return {
    key: safeKey,
    sizeBytes: params.data.byteLength,
    etag,
    mode: 'ephemeral-preview',
  };
}

export async function listArtifactObjects(prefix = ''): Promise<{
  objects: StoredObjectSummary[];
  mode: StorageMode;
}> {
  const safePrefix = prefix ? sanitizePrefix(prefix) : '';
  const s3 = createOciS3Client();

  if (s3) {
    const res = await s3.client.send(
      new ListObjectsV2Command({
        Bucket: s3.bucket,
        Prefix: safePrefix || undefined,
        MaxKeys: 100,
      }),
    );
    const objects: StoredObjectSummary[] = (res.Contents ?? [])
      .filter((item) => Boolean(item.Key))
      .map((item) => ({
        key: item.Key!,
        sizeBytes: item.Size ?? 0,
        lastModified: item.LastModified?.toISOString() ?? new Date().toISOString(),
        etag: item.ETag?.replace(/"/g, ''),
        mode: 'oracle-s3',
      }));
    return {objects, mode: 'oracle-s3'};
  }

  const objects: StoredObjectSummary[] = Array.from(memoryObjectStore.values())
    .filter((item) => !safePrefix || item.key.startsWith(safePrefix))
    .map((item) => ({
      key: item.key,
      sizeBytes: item.body.byteLength,
      lastModified: item.lastModified,
      etag: item.etag,
      contentType: item.contentType,
      mode: 'ephemeral-preview' as const,
    }))
    .sort((a, b) => b.lastModified.localeCompare(a.lastModified));

  return {objects, mode: 'ephemeral-preview'};
}

export async function downloadArtifactObject(rawKey: string): Promise<{
  key: string;
  body: Buffer;
  contentType: string;
  mode: StorageMode;
} | null> {
  const safeKey = sanitizeObjectKey(rawKey);
  if (!safeKey) return null;

  const s3 = createOciS3Client();
  if (s3) {
    try {
      const out = await s3.client.send(
        new GetObjectCommand({
          Bucket: s3.bucket,
          Key: safeKey,
        }),
      );
      if (!out.Body) return null;
      const bytes = await out.Body.transformToByteArray();
      return {
        key: safeKey,
        body: Buffer.from(bytes),
        contentType: out.ContentType || 'application/octet-stream',
        mode: 'oracle-s3',
      };
    } catch (err: unknown) {
      const s3Err = err as {name?: string; Code?: string; $metadata?: {httpStatusCode?: number}};
      if (
        s3Err?.name === 'NoSuchKey' ||
        s3Err?.Code === 'NoSuchKey' ||
        s3Err?.name === 'NotFound' ||
        s3Err?.$metadata?.httpStatusCode === 404
      ) {
        return null;
      }
      throw err;
    }
  }

  const mem = memoryObjectStore.get(safeKey);
  if (!mem) return null;
  return {
    key: mem.key,
    body: mem.body,
    contentType: mem.contentType,
    mode: 'ephemeral-preview',
  };
}

export async function deleteArtifactObject(rawKey: string): Promise<{
  deleted: boolean;
  mode: StorageMode;
}> {
  const safeKey = sanitizeObjectKey(rawKey);
  if (!safeKey) {
    return {deleted: false, mode: getStorageStatus().mode};
  }

  const s3 = createOciS3Client();
  if (s3) {
    await s3.client.send(
      new DeleteObjectCommand({
        Bucket: s3.bucket,
        Key: safeKey,
      }),
    );
    return {deleted: true, mode: 'oracle-s3'};
  }

  const existed = memoryObjectStore.delete(safeKey);
  return {deleted: existed, mode: 'ephemeral-preview'};
}
