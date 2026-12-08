import dns from 'dns/promises';
import net from 'net';

/**
 * Checks whether an IPv4 or IPv6 literal falls in loopback, private,
 * link-local, metadata, CGNAT, multicast, or ULA restricted ranges.
 */
export function isBlockedIpAddress(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb')
    ) {
      return true; // Link-local
    }
    return false;
  }
  return true;
}

/**
 * Parses a URL, restricts protocol to http/https, blocks embedded credentials,
 * blocks private/internal hostnames, and resolves DNS to reject private IPs.
 */
export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Enter a valid http or https URL.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http and https URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Private, loopback, and internal network URLs are blocked.');
  }

  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      throw new Error('Direct private or link-local IP addresses are blocked.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, {all: true});
  if (!records.length) {
    throw new Error('Could not resolve target hostname.');
  }
  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error('Target hostname resolves to a restricted private IP range.');
    }
  }
  return parsed;
}

/**
 * Executes a public HTTP/HTTPS request with manual redirect validation,
 * timeout enforcement, and bounded response buffering.
 */
export async function safePublicFetch(
  rawUrl: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    maxBytes?: number;
    maxRedirects?: number;
  } = {},
): Promise<{
  finalUrl: string;
  status: number;
  ok: boolean;
  contentType: string;
  bodyText: string;
}> {
  let currentUrl = await assertSafePublicUrl(rawUrl);
  const maxRedirects = options.maxRedirects ?? 3;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 1_500_000;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let resp: Response;
    try {
      resp = await fetch(currentUrl.toString(), {
        method: options.method ?? 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: options.headers,
        body: options.body,
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      if (hop === maxRedirects) {
        throw new Error('Too many redirects while fetching target URL.');
      }
      const location = resp.headers.get('location');
      if (!location) {
        throw new Error('Redirect response missing Location header.');
      }
      const resolvedNext = new URL(location, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(resolvedNext);
      continue;
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    const bounded = buf.subarray(0, maxBytes).toString('utf8');
    return {
      finalUrl: currentUrl.toString(),
      status: resp.status,
      ok: resp.ok,
      contentType: (resp.headers.get('content-type') || 'text/plain').toLowerCase(),
      bodyText: bounded,
    };
  }

  throw new Error('Too many redirects while fetching target URL.');
}
