import type {
  ConnectedSiteDTO,
  SiteInspectionSummary,
} from '../../shared/connectedSiteSchema.ts';
import type {SandboxModuleDTO} from '../../shared/layer2Schema.ts';
import {safePublicFetch} from '../security/urlGuard.ts';
import {auditSandboxCode} from './layer2Sandbox.ts';

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function extractMetaTag(html: string, nameOrProp: string): string | null {
  const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(
    `<meta\\b[^>]*\\b(?:name|property)\\s*=\\s*["']${escaped}["'][^>]*\\bcontent\\s*=\\s*["']([^"']*)["'][^>]*>`,
    'i',
  );
  const re2 = new RegExp(
    `<meta\\b[^>]*\\bcontent\\s*=\\s*["']([^"']*)["'][^>]*\\b(?:name|property)\\s*=\\s*["']${escaped}["'][^>]*>`,
    'i',
  );
  const match = html.match(re1) ?? html.match(re2);
  return match?.[1] ? decodeBasicHtmlEntities(match[1]) : null;
}

function detectTechStack(html: string): string[] {
  const lower = html.toLowerCase();
  const stack: string[] = [];
  if (lower.includes('/_next/') || lower.includes('__next_data__')) stack.push('Next.js');
  if (lower.includes('data-reactroot') || lower.includes('react')) stack.push('React');
  if (lower.includes('wp-content/') || lower.includes('wp-includes/')) stack.push('WordPress');
  if (lower.includes('cdn.shopify.com')) stack.push('Shopify');
  if (lower.includes('vite') || lower.includes('@vite')) stack.push('Vite');
  if (lower.includes('tailwind')) stack.push('Tailwind CSS');
  if (lower.includes('astro')) stack.push('Astro');
  if (stack.length === 0) stack.push('Web HTML/JS');
  return stack.slice(0, 6);
}

export async function inspectExternalSite(params: {
  siteUrl: string;
  verificationToken: string;
}): Promise<SiteInspectionSummary> {
  const res = await safePublicFetch(params.siteUrl, {
    method: 'GET',
    timeoutMs: 9_000,
    maxBytes: 450_000,
    headers: {
      'User-Agent': 'Kestrel-Site-Federation-Inspector/1.0',
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
    },
  });

  const html = res.bodyText || '';
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]
    ? decodeBasicHtmlEntities(titleMatch[1]).slice(0, 120)
    : new URL(res.finalUrl).hostname;
  const description = (extractMetaTag(html, 'description') ?? '').slice(0, 240);
  const themeColor = extractMetaTag(html, 'theme-color')?.slice(0, 40) ?? null;
  const metaVerify = extractMetaTag(html, 'kestrel-owner-verify');

  let hasVerifyMeta = Boolean(metaVerify && metaVerify.trim() === params.verificationToken);

  if (!hasVerifyMeta) {
    try {
      const origin = new URL(res.finalUrl).origin;
      const wellKnownUrl = `${origin}/.well-known/kestrel-owner.json`;
      const wk = await safePublicFetch(wellKnownUrl, {
        method: 'GET',
        timeoutMs: 5_000,
        maxBytes: 32_000,
      });
      if (wk.ok) {
        const parsed = JSON.parse(wk.bodyText) as {token?: unknown};
        if (typeof parsed.token === 'string' && parsed.token.trim() === params.verificationToken) {
          hasVerifyMeta = true;
        }
      }
    } catch {
      // Optional .well-known fallback
    }
  }

  return {
    title,
    description,
    themeColor,
    detectedStack: detectTechStack(html),
    hasVerifyMeta,
    statusCode: res.status,
    finalUrl: res.finalUrl,
    checkedAt: new Date().toISOString(),
  };
}

export interface SiteBridgeManifest {
  siteId: string;
  name: string;
  verified: boolean;
  updatedAt: string;
  ui: ConnectedSiteDTO['siteUiConfig'];
  tools: Array<{
    id: string;
    title: string;
    description: string;
    inputSchema: SandboxModuleDTO['inputSchema'];
    code: string;
  }>;
}

export function buildSiteBridgeManifest(
  site: ConnectedSiteDTO,
  allSandboxModules: SandboxModuleDTO[],
): SiteBridgeManifest {
  const pinnedSet = new Set(site.pinnedModuleIds);
  const tools = allSandboxModules
    .filter(
      (m) =>
        m.enabled &&
        pinnedSet.has(m.id) &&
        m.runtime === 'browser-worker' &&
        auditSandboxCode(m.code).ok,
    )
    .slice(0, 8)
    .map((m) => ({
      id: m.id,
      title: m.title,
      description: m.description,
      inputSchema: m.inputSchema,
      code: m.code,
    }));

  return {
    siteId: site.id,
    name: site.name,
    verified: site.verified,
    updatedAt: site.updatedAt,
    ui: site.siteUiConfig,
    tools,
  };
}

/**
 * Generates an XSS-safe, zero-dependency vanilla JS bridge that external owner sites load once.
 * Uses only textContent/createElement and an isolated Blob Web Worker for sandboxed micro-apps.
 */
export function buildExternalBridgeScript(params: {
  siteId: string;
  kestrelBaseUrl: string;
}): string {
  const safeBase = JSON.stringify(params.kestrelBaseUrl.replace(/\/+$/, ''));
  const safeSiteId = JSON.stringify(params.siteId);

  return `(function () {
  'use strict';
  if (window.__KESTREL_BRIDGE_LOADED__) return;
  window.__KESTREL_BRIDGE_LOADED__ = true;

  var BASE = ${safeBase};
  var SITE_ID = ${safeSiteId};
  var MANIFEST_URL = BASE + '/api/evolve/bridge/' + encodeURIComponent(SITE_ID) + '/manifest.json';

  function isSafeHref(raw) {
    if (!raw || typeof raw !== 'string') return false;
    var trimmed = raw.trim();
    return trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/');
  }

  var PALETTE_ACCENTS = {
    'arctic-cobalt': '#1D4ED8',
    'emerald-pine': '#047857',
    'warm-sandstone': '#B45309',
    'royal-plum': '#7E22CE',
    'crimson-graphite': '#BE123C'
  };

  function applyTheme(appearance) {
    if (!appearance || typeof appearance !== 'object') return;
    var root = document.documentElement;
    var accent = appearance.accentOverride || PALETTE_ACCENTS[appearance.paletteId] || '#1D4ED8';
    var surface = appearance.surfaceOverride || '#F8FAFC';
    var radiusMap = { sharp: '6px', balanced: '12px', rounded: '18px' };
    var radius = radiusMap[appearance.borderRadiusScale] || '12px';
    var fontMap = { sm: '95%', md: '100%', lg: '108%' };

    root.style.setProperty('--k-accent', String(accent));
    root.style.setProperty('--k-radius', radius);
    if (appearance.bgOverride) {
      document.body.style.backgroundColor = String(appearance.bgOverride);
    }
    if (fontMap[appearance.fontScale]) {
      root.style.fontSize = fontMap[appearance.fontScale];
    }

    var styleEl = document.getElementById('kestrel-bridge-vars');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'kestrel-bridge-vars';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent =
      '.kestrel-ext-btn{border-radius:var(--k-radius,12px);background:' +
      accent +
      ';color:#fff;border:none;padding:8px 14px;font-weight:600;cursor:pointer;font-family:system-ui,sans-serif;font-size:13px;}' +
      '.kestrel-ext-banner{width:100%;box-sizing:border-box;padding:10px 16px;font-family:system-ui,sans-serif;font-size:13px;display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid rgba(148,163,184,.25);background:' +
      surface +
      ';color:#0F172A;z-index:2147483000;position:relative;}';
  }

  function renderBannersAndWidgets(ui) {
    var existing = document.getElementById('kestrel-ext-overlay-root');
    if (existing) existing.remove();
    var widgets = (ui && ui.slots && Array.isArray(ui.slots.overviewWidgets)) ? ui.slots.overviewWidgets : [];
    var headerBtns = (ui && ui.slots && Array.isArray(ui.slots.headerActions)) ? ui.slots.headerActions : [];
    if (!widgets.length && !headerBtns.length) return;

    var container = document.createElement('div');
    container.id = 'kestrel-ext-overlay-root';

    widgets.slice(0, 3).forEach(function (w) {
      var bar = document.createElement('div');
      bar.className = 'kestrel-ext-banner';
      var left = document.createElement('div');
      var titleEl = document.createElement('strong');
      titleEl.textContent = String(w.title || 'Update');
      left.appendChild(titleEl);
      var detailText = w.subtitle || w.value || '';
      if (detailText) {
        var span = document.createElement('span');
        span.textContent = ' — ' + String(detailText);
        left.appendChild(span);
      }
      bar.appendChild(left);
      container.appendChild(bar);
    });

    if (document.body.firstChild) {
      document.body.insertBefore(container, document.body.firstChild);
    } else {
      document.body.appendChild(container);
    }
  }

  function runToolWorker(code, inputObj, cb) {
    var script = "'use strict';self.onmessage=async function(e){try{var fetch=undefined,XMLHttpRequest=undefined,WebSocket=undefined,importScripts=undefined,indexedDB=undefined,caches=undefined,navigator=undefined,location=undefined,BroadcastChannel=undefined,eval=undefined,Function=undefined;" +
      code +
      ";var __in=JSON.parse(" + JSON.stringify(JSON.stringify(inputObj || {})) + ");var __out=await run(__in,{log:function(){}});self.postMessage({ok:true,out:JSON.parse(JSON.stringify(__out))});}catch(err){self.postMessage({ok:false,error:err&&err.message?err.message:'Failed'});}};";
    var blob = new Blob([script], { type: 'application/javascript' });
    var url = URL.createObjectURL(blob);
    var worker = new Worker(url);
    var timer = setTimeout(function () {
      worker.terminate();
      URL.revokeObjectURL(url);
      cb({ ok: false, error: 'Timed out after 2.5s' });
    }, 2500);
    worker.onmessage = function (ev) {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      cb(ev.data || { ok: false, error: 'Empty output' });
    };
    worker.postMessage({ start: true });
  }

  function renderToolsLauncher(tools) {
    if (!Array.isArray(tools) || !tools.length) return;
    var dock = document.createElement('div');
    dock.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483500;font-family:system-ui,sans-serif;';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kestrel-ext-btn';
    btn.textContent = 'Tools (' + tools.length + ')';

    var panel = document.createElement('div');
    panel.style.cssText = 'display:none;position:fixed;right:18px;bottom:64px;width:320px;max-height:70vh;overflow:auto;background:#fff;color:#0F172A;border:1px solid #CBD5E1;border-radius:14px;padding:14px;box-shadow:0 18px 40px rgba(15,23,42,.18);';

    btn.addEventListener('click', function () {
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    });

    tools.forEach(function (tool) {
      var card = document.createElement('div');
      card.style.cssText = 'border:1px solid #E2E8F0;border-radius:10px;padding:10px;margin-bottom:10px;';
      var h = document.createElement('div');
      h.style.cssText = 'font-weight:700;font-size:13px;';
      h.textContent = tool.title;
      card.appendChild(h);

      var formInputs = {};
      (tool.inputSchema || []).forEach(function (field) {
        var wrap = document.createElement('div');
        wrap.style.marginTop = '6px';
        var lbl = document.createElement('label');
        lbl.style.cssText = 'display:block;font-size:11px;color:#475569;margin-bottom:2px;';
        lbl.textContent = field.label || field.name;
        var inp = document.createElement('input');
        inp.type = field.type === 'number' ? 'number' : 'text';
        inp.value = String(field.defaultValue !== undefined ? field.defaultValue : '');
        inp.style.cssText = 'width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #CBD5E1;border-radius:6px;font-size:12px;';
        formInputs[field.name] = { el: inp, type: field.type };
        wrap.appendChild(lbl);
        wrap.appendChild(inp);
        card.appendChild(wrap);
      });

      var runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'kestrel-ext-btn';
      runBtn.style.marginTop = '8px';
      runBtn.textContent = 'Run';

      var outBox = document.createElement('pre');
      outBox.style.cssText = 'margin-top:8px;padding:8px;background:#F8FAFC;border-radius:6px;font-size:11px;white-space:pre-wrap;display:none;';

      runBtn.addEventListener('click', function () {
        var payload = {};
        Object.keys(formInputs).forEach(function (k) {
          var item = formInputs[k];
          payload[k] = item.type === 'number' ? Number(item.el.value) : item.el.value;
        });
        runToolWorker(tool.code, payload, function (res) {
          outBox.style.display = 'block';
          outBox.textContent = res.ok
            ? (res.out && res.out.summary ? String(res.out.summary) : JSON.stringify(res.out, null, 2))
            : ('Error: ' + String(res.error));
        });
      });

      card.appendChild(runBtn);
      card.appendChild(outBox);
      panel.appendChild(card);
    });

    dock.appendChild(panel);
    dock.appendChild(btn);
    document.body.appendChild(dock);
  }

  fetch(MANIFEST_URL, { mode: 'cors' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (manifest) {
      if (!manifest || !manifest.ui) return;
      applyTheme(manifest.ui.appearance);
      renderBannersAndWidgets(manifest.ui);
      renderToolsLauncher(manifest.tools);
    })
    .catch(function () {});
})();
`;
}
