export interface StarterTemplatePreset {
  id: string;
  title: string;
  summary: string;
  prompt: string;
  palettePreference: string;
  html: string;
}

export const STARTER_BLUEPRINT_PROMPTS: Array<{
  id: string;
  label: string;
  prompt: string;
  palette: string;
}> = [
  {
    id: 'saas-landing',
    label: 'SaaS Product Launch',
    prompt:
      'Build a sleek SaaS developer platform landing page with a responsive navigation bar, hero section with live architecture schematic, interactive monthly/annual pricing toggle, throughput calculator, and working waitlist signup form.',
    palette: 'Crisp off-white canvas (#F6F7F9), ink slate (#111318), cobalt accent (#1E40AF)',
  },
  {
    id: 'analytics-console',
    label: 'Operations Dashboard',
    prompt:
      'Create an interactive operations & telemetry dashboard with sortable incident table, live search & severity filters, inline SVG sparkline trends, KPI summary cards with tabular numbers, and a detail slide-over drawer.',
    palette: 'Deep slate dark mode (#0B0D11), elevated charcoal (#11141B), emerald & cobalt accents',
  },
  {
    id: 'editorial-portfolio',
    label: 'Design & Architecture Studio',
    prompt:
      'Design a refined architectural & digital product studio portfolio featuring bold serif/display typography, interactive project category filters, custom inline SVG geometric emblems, and a working project inquiry form.',
    palette: 'Warm travertine stone (#F7F5F0), espresso ink (#161412), terracotta bronze (#9A3412)',
  },
  {
    id: 'bilingual-commerce',
    label: 'Hardware Storefront (EN/BN)',
    prompt:
      'Build an audio hardware storefront with an interactive English/Bengali language toggle, cart drawer with quantity updates & total calculation, specification comparison table, and inline SVG product blueprints.',
    palette: 'Pure alabaster (#FAFAFA), obsidian (#0F172A), industrial amber (#B45309)',
  },
];

export const STARTER_TEMPLATES: StarterTemplatePreset[] = [
  {
    id: 'meridian-cloud',
    title: 'Meridian Edge — SaaS Compute Platform',
    summary: 'Interactive SaaS landing page with pricing toggle, latency calculator & live form validation.',
    prompt: STARTER_BLUEPRINT_PROMPTS[0].prompt,
    palettePreference: STARTER_BLUEPRINT_PROMPTS[0].palette,
    html: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Meridian Edge — Distributed Compute Infrastructure</title>
    <meta name="description" content="Deploy deterministic edge workers and resilient state pipelines across 38 global PoPs with sub-25ms cold starts." />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=JetBrains+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
    <style>
      :root {
        --bg: #F6F7F9;
        --surface: #FFFFFF;
        --surface-muted: #EEF1F6;
        --border: #E2E6EE;
        --text: #111318;
        --muted: #525866;
        --accent: #1E40AF;
        --accent-hover: #1D4ED8;
        --success: #15803D;
      }
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html { scroll-behavior: smooth; font-family: "Plus Jakarta Sans", system-ui, sans-serif; background: var(--bg); color: var(--text); }
      body { line-height: 1.6; overflow-x: hidden; }
      h1, h2, h3, .font-display { font-family: "Bricolage Grotesque", system-ui, sans-serif; letter-spacing: -0.02em; }
      .font-mono { font-family: "JetBrains Mono", monospace; font-variant-numeric: tabular-nums; }
      .container { width: 100%; max-width: 1160px; margin: 0 auto; padding: 0 24px; }
      a { color: inherit; text-decoration: none; }
      button:focus-visible, a:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

      header { position: sticky; top: 0; z-index: 40; background: rgba(255,255,255,0.92); backdrop-filter: blur(10px); border-bottom: 1px solid var(--border); }
      .nav-bar { display: flex; align-items: center; justify-content: space-between; gap: 32px; height: 64px; }
      .brand { font-family: "Bricolage Grotesque", sans-serif; font-weight: 700; font-size: 18px; white-space: nowrap; }
      .nav-links { display: flex; align-items: center; gap: 24px; font-size: 14px; font-weight: 500; color: var(--muted); }
      .nav-links a:hover { color: var(--text); text-decoration: underline; text-underline-offset: 6px; }
      .btn-primary { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 10px 18px; border-radius: 8px; background: var(--text); color: #fff; font-size: 13px; font-weight: 600; border: none; cursor: pointer; white-space: nowrap; transition: background 150ms ease; }
      .btn-primary:hover { background: var(--accent); }
      .btn-secondary { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 10px 18px; border-radius: 8px; background: var(--surface); color: var(--text); border: 1px solid var(--border); font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; }
      .btn-secondary:hover { border-color: #CBD2DF; background: var(--surface-muted); }
      .mobile-toggle { display: none; min-height: 40px; min-width: 40px; border: 1px solid var(--border); background: var(--surface); border-radius: 8px; cursor: pointer; align-items: center; justify-content: center; }

      .hero { padding: 72px 0 56px; }
      .hero-grid { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 40px; align-items: stretch; }
      .kicker { font-size: 13px; font-weight: 600; color: var(--accent); margin-bottom: 12px; }
      h1 { font-size: clamp(2.25rem, 4.2vw, 3.5rem); line-height: 1.08; text-wrap: balance; margin-bottom: 18px; }
      .hero-copy { font-size: 16px; color: var(--muted); max-width: 56ch; margin-bottom: 28px; }
      .hero-actions { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 36px; }
      .metrics-strip { display: grid; grid-template-columns: repeat(3, 1fr); border-top: 1px solid var(--border); padding-top: 20px; gap: 16px; }
      .metric-val { font-size: 22px; font-weight: 700; color: var(--text); }
      .metric-lbl { font-size: 12px; color: var(--muted); margin-top: 2px; }

      .schematic-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 24px; display: flex; flex-direction: column; justify-content: space-between; }
      .section { padding: 64px 0; border-top: 1px solid var(--border); }
      .section-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; margin-bottom: 32px; flex-wrap: wrap; }
      .section-head h2 { font-size: 28px; text-wrap: balance; }
      .section-head p { color: var(--muted); font-size: 15px; max-width: 52ch; }

      .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; }
      .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 24px; }
      .card h3 { font-size: 18px; margin-bottom: 8px; }
      .card p { font-size: 14px; color: var(--muted); }

      .calc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 28px; }
      .range-input { width: 100%; accent-color: var(--accent); margin: 12px 0 20px; }

      .billing-switch { display: inline-flex; background: var(--surface-muted); padding: 4px; border-radius: 8px; border: 1px solid var(--border); }
      .billing-btn { padding: 8px 14px; border: none; background: transparent; border-radius: 6px; font-size: 13px; font-weight: 600; color: var(--muted); cursor: pointer; min-height: 36px; }
      .billing-btn.active { background: var(--surface); color: var(--text); box-shadow: 0 1px 2px rgba(0,0,0,0.06); }
      .price-num { font-size: 34px; font-weight: 700; margin: 14px 0 6px; }
      .feature-list { list-style: none; margin: 18px 0 24px; space-y: 8px; font-size: 13px; color: var(--muted); }
      .feature-list li { padding: 5px 0; border-bottom: 1px solid var(--surface-muted); }

      .cta-box { background: var(--text); color: #fff; border-radius: 12px; padding: 40px; display: grid; grid-template-columns: 1fr 1fr; gap: 32px; align-items: center; }
      .cta-form { display: flex; gap: 10px; flex-wrap: wrap; }
      .cta-input { flex: 1; min-width: 210px; min-height: 44px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.2); background: rgba(255,255,255,0.08); color: #fff; padding: 10px 14px; font-size: 14px; }
      .cta-input::placeholder { color: rgba(255,255,255,0.55); }
      .form-feedback { margin-top: 10px; font-size: 13px; color: #86EFAC; min-height: 20px; }

      footer { border-top: 1px solid var(--border); padding: 28px 0; font-size: 13px; color: var(--muted); }
      .footer-row { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; }

      @media (max-width: 900px) {
        .hero-grid, .grid-3, .calc-grid, .cta-box { grid-template-columns: 1fr; }
        .nav-links { display: none; position: absolute; top: 64px; left: 0; right: 0; background: var(--surface); border-bottom: 1px solid var(--border); flex-direction: column; padding: 16px 24px; align-items: flex-start; gap: 14px; }
        .nav-links.open { display: flex; }
        .mobile-toggle { display: inline-flex; }
      }
    </style>
  </head>
  <body>
    <header>
      <div class="container nav-bar">
        <a href="#top" class="brand">Meridian Edge</a>
        <nav id="primary-nav" class="nav-links" aria-label="Main navigation">
          <a href="#architecture">Architecture</a>
          <a href="#calculator">Estimator</a>
          <a href="#pricing">Pricing</a>
          <a href="#access">Early Access</a>
        </nav>
        <div style="display:flex;align-items:center;gap:10px;">
          <a href="#access" class="btn-primary">Deploy Now</a>
          <button id="menu-btn" type="button" class="mobile-toggle" aria-expanded="false" aria-label="Toggle navigation">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
          </button>
        </div>
      </div>
    </header>

    <main id="top">
      <section class="hero">
        <div class="container hero-grid">
          <div>
            <p class="kicker">Deterministic Edge Infrastructure</p>
            <h1>Ship global compute pipelines with zero cold-start jitter.</h1>
            <p class="hero-copy">Meridian Edge routes latency-sensitive API workloads across 38 edge regions while mirroring transactional state to redundant PostgreSQL replicas.</p>
            <div class="hero-actions">
              <a href="#access" class="btn-primary">Start Free Cluster</a>
              <a href="#calculator" class="btn-secondary">Estimate Throughput</a>
            </div>
            <div class="metrics-strip">
              <div>
                <p class="metric-val font-mono">18 ms</p>
                <p class="metric-lbl">Global p95 routing</p>
              </div>
              <div>
                <p class="metric-val font-mono">99.99%</p>
                <p class="metric-lbl">Multi-region SLA</p>
              </div>
              <div>
                <p class="metric-val font-mono">38 PoPs</p>
                <p class="metric-lbl">Active edge nodes</p>
              </div>
            </div>
          </div>

          <div class="schematic-card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
              <strong class="font-display" style="font-size:15px;">Topology Schematic</strong>
              <span class="font-mono" style="font-size:12px;color:var(--muted);">Active Failover</span>
            </div>
            <svg viewBox="0 0 420 230" width="420" height="230" style="width:100%;height:auto;display:block;" role="img" aria-label="Edge compute routing schematic">
              <rect x="1" y="1" width="418" height="228" rx="10" fill="#F8FAFC" stroke="#E2E6EE"/>
              <path d="M90 115 L205 60 M90 115 L205 170 M205 60 L330 115 M205 170 L330 115" stroke="#94A3B8" stroke-width="1.5" stroke-dasharray="4 4"/>
              <rect x="24" y="88" width="94" height="54" rx="8" fill="#FFFFFF" stroke="#CBD5E1"/>
              <text x="71" y="112" text-anchor="middle" font-size="11" font-weight="600" fill="#111318">Client Edge</text>
              <text x="71" y="128" text-anchor="middle" font-size="10" fill="#64748B">Anycast TLS</text>
              <rect x="165" y="34" width="110" height="50" rx="8" fill="#1E40AF"/>
              <text x="220" y="57" text-anchor="middle" font-size="11" font-weight="600" fill="#FFFFFF">Primary Pool</text>
              <text x="220" y="72" text-anchor="middle" font-size="10" fill="#DBEAFE">Neon / Postgres</text>
              <rect x="165" y="146" width="110" height="50" rx="8" fill="#FFFFFF" stroke="#1E40AF"/>
              <text x="220" y="169" text-anchor="middle" font-size="11" font-weight="600" fill="#111318">Failover Mirror</text>
              <text x="220" y="184" text-anchor="middle" font-size="10" fill="#525866">Supabase Sync</text>
              <rect x="304" y="88" width="94" height="54" rx="8" fill="#111318"/>
              <text x="351" y="112" text-anchor="middle" font-size="11" font-weight="600" fill="#FFFFFF">Object Vault</text>
              <text x="351" y="128" text-anchor="middle" font-size="10" fill="#94A3B8">S3 Artifacts</text>
            </svg>
            <p style="font-size:12px;color:var(--muted);margin-top:12px;">Requests verify passkey tokens at the edge before dispatching compute jobs.</p>
          </div>
        </div>
      </section>

      <section id="architecture" class="section">
        <div class="container">
          <div class="section-head">
            <h2>Built for zero-downtime engineering teams</h2>
            <p>Every layer is isolated so regional outages fail over cleanly without dropping active user sessions.</p>
          </div>
          <div class="grid-3">
            <article class="card">
              <h3>01. Edge Request Gate</h3>
              <p>Validates session signatures and rate budgets within 4ms before forwarding payloads to compute runners.</p>
            </article>
            <article class="card">
              <h3>02. Dual-Sync Persistence</h3>
              <p>Writes commit to your primary serverless PostgreSQL cluster while replicating asynchronously to backup storage.</p>
            </article>
            <article class="card">
              <h3>03. Verifiable Build Artifacts</h3>
              <p>Immutable snapshots and compiled bundles stream directly into S3-compatible object buckets with checksum verification.</p>
            </article>
          </div>
        </div>
      </section>

      <section id="calculator" class="section">
        <div class="container">
          <div class="section-head">
            <h2>Workload &amp; Cost Estimator</h2>
            <p>Adjust expected monthly requests to estimate active edge compute allocation.</p>
          </div>
          <div class="calc-grid">
            <div>
              <label for="req-slider" style="font-size:14px;font-weight:600;">Monthly Edge Invocations: <span id="req-label" class="font-mono">5M</span></label>
              <input id="req-slider" class="range-input" type="range" min="1" max="50" value="5" />
              <label for="storage-slider" style="font-size:14px;font-weight:600;">Artifact Storage (GB): <span id="storage-label" class="font-mono">25 GB</span></label>
              <input id="storage-slider" class="range-input" type="range" min="5" max="500" step="5" value="25" />
            </div>
            <div style="background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:24px;display:flex;flex-direction:column;justify-content:center;">
              <span style="font-size:12px;color:var(--muted);">Estimated Monthly Allocation</span>
              <p id="est-price" class="font-display font-mono" style="font-size:38px;font-weight:700;margin:8px 0;">$29 / mo</p>
              <p id="est-note" style="font-size:13px;color:var(--muted);">Includes automatic regional failover and 5M edge invocations.</p>
            </div>
          </div>
        </div>
      </section>

      <section id="pricing" class="section">
        <div class="container">
          <div class="section-head">
            <div>
              <h2>Transparent Infrastructure Tiers</h2>
              <p>Switch billing cadence to compare annual savings.</p>
            </div>
            <div class="billing-switch" role="group" aria-label="Billing interval">
              <button type="button" class="billing-btn active" data-billing="monthly">Monthly</button>
              <button type="button" class="billing-btn" data-billing="annual">Annual (Save 20%)</button>
            </div>
          </div>
          <div class="grid-3">
            <div class="card">
              <h3>Starter</h3>
              <p>For solo builders &amp; prototypes</p>
              <p class="price-num font-mono" data-monthly="$0" data-annual="$0">$0</p>
              <ul class="feature-list">
                <li>1M edge requests / month</li>
                <li>5 GB S3 artifact storage</li>
                <li>Community failover routing</li>
              </ul>
              <a href="#access" class="btn-secondary" style="width:100%;">Select Starter</a>
            </div>
            <div class="card" style="border-color:var(--accent);">
              <h3>Production Pro</h3>
              <p>For growing SaaS teams</p>
              <p class="price-num font-mono" data-monthly="$49" data-annual="$39">$49</p>
              <ul class="feature-list">
                <li>25M edge requests / month</li>
                <li>100 GB S3 artifact storage</li>
                <li>Dual-DB active sync &amp; SLA</li>
              </ul>
              <a href="#access" class="btn-primary" style="width:100%;">Select Pro</a>
            </div>
            <div class="card">
              <h3>Dedicated Mesh</h3>
              <p>For regulated workloads</p>
              <p class="price-num font-mono" data-monthly="$199" data-annual="$159">$199</p>
              <ul class="feature-list">
                <li>250M edge requests / month</li>
                <li>1 TB S3 artifact storage</li>
                <li>Dedicated hardware runners</li>
              </ul>
              <a href="#access" class="btn-secondary" style="width:100%;">Contact Sales</a>
            </div>
          </div>
        </div>
      </section>

      <section id="access" class="section">
        <div class="container">
          <div class="cta-box">
            <div>
              <h2 style="font-size:28px;margin-bottom:10px;">Provision your workspace in 30 seconds.</h2>
              <p style="font-size:14px;color:rgba(255,255,255,0.75);">Enter your engineering email to receive sandbox credentials and CLI setup instructions.</p>
            </div>
            <div>
              <form id="access-form" class="cta-form">
                <label for="email-input" style="position:absolute;left:-9999px;">Work email</label>
                <input id="email-input" class="cta-input" type="email" required placeholder="engineer@company.com" />
                <button type="submit" class="btn-primary" style="background:#1E40AF;min-height:44px;">Request Access</button>
              </form>
              <p id="form-feedback" class="form-feedback" role="status"></p>
            </div>
          </div>
        </div>
      </section>
    </main>

    <footer>
      <div class="container footer-row">
        <span>Meridian Edge Systems</span>
        <span>Built with Kestrel Web Forge</span>
      </div>
    </footer>

    <script>
      (function() {
        const menuBtn = document.getElementById('menu-btn');
        const nav = document.getElementById('primary-nav');
        if (menuBtn && nav) {
          menuBtn.addEventListener('click', () => {
            const isOpen = nav.classList.toggle('open');
            menuBtn.setAttribute('aria-expanded', String(isOpen));
          });
        }

        const reqSlider = document.getElementById('req-slider');
        const storageSlider = document.getElementById('storage-slider');
        const reqLabel = document.getElementById('req-label');
        const storageLabel = document.getElementById('storage-label');
        const estPrice = document.getElementById('est-price');
        const estNote = document.getElementById('est-note');

        function updateEstimate() {
          if (!reqSlider || !storageSlider || !reqLabel || !storageLabel || !estPrice || !estNote) return;
          const reqs = Number(reqSlider.value);
          const gb = Number(storageSlider.value);
          reqLabel.textContent = reqs + 'M';
          storageLabel.textContent = gb + ' GB';
          const cost = Math.max(0, Math.round(reqs * 2.4 + gb * 0.18 + 12));
          estPrice.textContent = '$' + cost + ' / mo';
          estNote.textContent = 'Includes automatic regional failover, ' + reqs + 'M invocations, and ' + gb + ' GB S3 storage.';
        }
        if (reqSlider) reqSlider.addEventListener('input', updateEstimate);
        if (storageSlider) storageSlider.addEventListener('input', updateEstimate);
        updateEstimate();

        const billingBtns = document.querySelectorAll('.billing-btn');
        const priceEls = document.querySelectorAll('.price-num');
        billingBtns.forEach((btn) => {
          btn.addEventListener('click', () => {
            billingBtns.forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
            const mode = btn.getAttribute('data-billing');
            priceEls.forEach((el) => {
              const nextVal = el.getAttribute(mode === 'annual' ? 'data-annual' : 'data-monthly');
              if (nextVal) el.textContent = nextVal;
            });
          });
        });

        const form = document.getElementById('access-form');
        const emailInput = document.getElementById('email-input');
        const feedback = document.getElementById('form-feedback');
        if (form && emailInput && feedback) {
          form.addEventListener('submit', (e) => {
            e.preventDefault();
            const val = emailInput.value.trim();
            if (!val) return;
            feedback.textContent = 'Provisioning invite queued for ' + val + '. Check your inbox shortly.';
            emailInput.value = '';
          });
        }
      })();
    </script>
  </body>
</html>`,
  },
];
