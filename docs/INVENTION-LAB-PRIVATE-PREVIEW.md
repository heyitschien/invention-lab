# Invention Lab — Private Cloudflare Preview Portal Runbook

Repeatable static packaging, local verification, and private Cloudflare **Workers Static Assets** deployment guide for the frozen **Invention Lab v1.0** baseline (`b1a2d6c79b5a74db34a0f0212d9888db55037448`) and completed follow-up experiments (including **M1 `LW-LIGHT-001`** from PR #49).

- **Separate permanent experiences:** `/lw-shade-002/` (clean mechanical 51-part Living Window) and `/lw-light-001/` (direct-beam scientific optics study sharing the frozen CAD/GLB source by provenance) are permanently preserved as distinct routes and viewers — neither replaces the other, and the frozen `invention-lab-v1.0` tag is never mutated.
- **Zero new frameworks or npm dependencies** — uses existing staged `vite` and `playwright` via `LAB_NODE`.
- **Zero CAD regeneration or engineering source edits** — packages exact tracked CAD-derived bytes and verifies every SHA-256 against each experiment's `manifest.json` and `src/assets/blender-tentacle.glb`.
- **No generated `dist/` or credentials committed** — default output (`dist/private-preview/`) is gitignored.

---

## 1. Target Cloudflare Configuration (Personal Account Only)

| Setting | Required Value |
| --- | --- |
| Deployment model | **Workers Static Assets** (not a new Pages project) |
| Account ID (personal only) | `1a910cb06eeca88a0ce8d303897ce338` |
| Dedicated Worker | `invention-lab-preview` |
| Exact Hostname | `https://invention-lab-preview.heyitschien.workers.dev` |
| Cloudflare Access App ID | `5b64dc3e-0faf-471d-ae53-a8c39569576b` (owner-only allow policy) |
| Routing Constraints | `workers_dev: true`, `preview_urls: false`, zero extra routes or custom domains |

Do **not** broaden permissions, alter Access policies, touch other Workers, or deploy to any public fallback URL.

---

## 2. Build & Verify Static Preview Locally

From the repository root using the approved `LAB_NODE` runtime:

```sh
# Build dist/private-preview/, audit SHA-256 integrity, subpaths, size limits & hygiene,
# and run desktop + mobile-emulation Playwright QA:
"$LAB_NODE" scripts/package-private-preview.mjs --verify

# Optional: serve the assembled bundle locally on 127.0.0.1:4180 for manual inspection
"$LAB_NODE" scripts/package-private-preview.mjs --serve --port 4180
```

### Reproducible Standalone Local Launch Commands (All Completed Experiments)

```sh
# 1. OCTO Studio v1.0
npm run dev                                        # http://127.0.0.1:5173/

# 2. LW-SHADE-001 (2-slat mechanical coupon)
npm run lw-shade:build
node -e "import('./experiments/invention-lab/lw-shade-001/browser.mjs').then(async ({ serve }) => { const s = await serve('experiments/invention-lab/lw-shade-001/dist'); console.log('LW-SHADE-001:', s.url); })"

# 3. LW-SHADE-002 (Full 51-part mechanical Living Window — preserved untouched)
npm run lw-shade-002:build && npm run lw-shade-002:serve   # http://127.0.0.1:4177/

# 4. LW-LIGHT-001 (Direct-beam geometric optics — PR #49, separate viewer)
npm run lw-light-001:build && npm run lw-light-001:serve   # http://127.0.0.1:4182/

# 5. Unified 4-Route Private Portal (auto-includes /lw-light-001/ when present)
node scripts/package-private-preview.mjs --verify --serve --port 4180   # http://127.0.0.1:4180/
```

### Packaged Routes & Verified Asset Integrity

| Route | Purpose | Files | Total Size | Largest File (`< 25 MiB` limit) | Verified Integrity |
| --- | --- | ---: | ---: | --- | --- |
| `/` (portal + `_headers` + `favicon.ico`) | Unified navigation portal | 3 | `~8 KB` | `index.html` (`~7.8 KB`) | `X-Robots-Tag: noindex, nofollow` |
| `/octo/` | OCTO Studio v1.0 (+ `?tentacle=blender`) | 5 | `914.1 KB` | `octo/assets/index-*.js` (`662.0 KB`) | `blender-tentacle-*.glb`: `cd0eaaee...` |
| `/lw-shade-001/` | 2-slat mechanical coupon (6 parts) | 20 | `3.15 MB` | `lw-shade-001/assets/hero.png` (`1.36 MB`) | `manifest.json` (`0860ea8b...`, 16/16 exact) |
| `/lw-shade-002/` | Full Living Window mechanical (51 parts) | 16 | `14.42 MB` | `lw-shade-002/assets/shade_full.glb` (`3.39 MB`) | `manifest.json` (`67c5c089...`, 12/12 exact) |
| `/lw-light-001/` *(auto-included when PR #49 present)* | Direct-beam geometric optics (78 cases) | 12 | `4.29 MB` | `lw-light-001/frozen/shade_full.glb` (`3.39 MB`) | `data/manifest.json` (`27592102...`, 5/5 exact) + frozen GLB byte-identical to `LW-SHADE-002` |
| **Total (v1.0 + M1)** | **All 4 experiments** | **56** | **22.79 MB** | `shade_full.glb` (**3.39 MB**) | `cloudflare_25mib_limit_ok: true`, `hygiene_ok: true` |

Notes:
- `--verify` runs Playwright Chromium (`PLAYWRIGHT_BROWSERS_PATH=0`) in both desktop (`1440×900`) and mobile-emulation (`390×844`, touch orbit via CDP) profiles. Mobile QA is browser emulation, not physical iPhone QA.
- In loopback-restricted sandboxes, `--verify` automatically falls back to Playwright's in-memory `https://preview.local` router (`transport: "playwright-route"`). Locally outside a sandbox, it uses `http://127.0.0.1` (`transport: "http-loopback"`).

---

## 3. Pre-Deploy Safety Gate (Required Before Upload)

Before uploading any static engineering assets, verify ALL of the following:

1. **Unauthenticated edge requests redirect to Cloudflare Access login** (not bare `200`, not unauthenticated placeholder `403`):
   ```sh
   for p in / /octo /octo/ /lw-shade-001 /lw-shade-001/ /lw-shade-002 /lw-shade-002/ \
     /lw-light-001 /lw-light-001/ /lw-shade-001/assets/shade.glb \
     /lw-shade-002/assets/shade_full.glb /lw-light-001/data/results.json \
     /octo/assets/blender-tentacle-DISq_GSQ.glb; do
     echo "=== $p ==="
     curl -sSI --max-time 10 "https://invention-lab-preview.heyitschien.workers.dev${p}" \
       | grep -iE '^(HTTP/|location:|www-authenticate:)'
   done
   ```
   Expected on every path: `HTTP/2 302`, `location: https://*.cloudflareaccess.com/cdn-cgi/access/login/invention-lab-preview.heyitschien.workers.dev?...`, and `www-authenticate: Cloudflare-Access ...`.

2. **Official Cloudflare `cf` CLI availability & authentication** (use existing `cf` if installed, or a narrowly scoped temporary npm prefix with zero global or repository dependency edits):
   ```sh
   # Temporary isolated install of official Cloudflare cf CLI (no repo or global changes):
   mkdir -p /tmp/cf-cli-tmp
   "$LAB_NPM" install --prefix /tmp/cf-cli-tmp --cache /tmp/npm-cache-cf \
     --ignore-scripts --no-audit --no-fund --no-save cf@1.0.0-rc.6
   CF_BIN=/tmp/cf-cli-tmp/node_modules/.bin/cf
   "$CF_BIN" --version
   ```
   Check authentication status, and if not logged in, complete interactive owner sign-in (never use `--temporary-account`, never commit credentials, and never bypass interactive auth):
   ```sh
   "$CF_BIN" auth whoami
   # If authenticated is false, owner runs interactive OAuth login:
   "$CF_BIN" auth login
   # (Or on a remote/headless session: "$CF_BIN" auth login --no-browser)
   "$CF_BIN" auth whoami
   ```

3. **Target Worker and Access policy verification via authenticated `cf` CLI** (do not alter Access policies or other apps):
   ```sh
   # Confirm personal account 1a910cb06eeca88a0ce8d303897ce338, Worker workers.dev enabled,
   # preview URLs disabled, and no extra routes or custom domains:
   CLOUDFLARE_ACCOUNT_ID=1a910cb06eeca88a0ce8d303897ce338 \
     "$CF_BIN" workers get invention-lab-preview

   # Confirm Access app 5b64dc3e-0faf-471d-ae53-a8c39569576b covers exact hostname
   # invention-lab-preview.heyitschien.workers.dev with the owner-only allow policy:
   CLOUDFLARE_ACCOUNT_ID=1a910cb06eeca88a0ce8d303897ce338 \
     "$CF_BIN" zero-trust access applications get 5b64dc3e-0faf-471d-ae53-a8c39569576b
   ```

If any pre-deploy check fails or an authorized `cf` session is unavailable, **stop and leave the existing protected deployment intact**.

---

## 4. Deploy Static Assets Only (`cf` CLI — Workers Static Assets)

Stage a non-committed `cloudflare.config.ts` in a temporary directory **outside** both the repository and `dist/private-preview` so only the verified static assets directory is uploaded (zero source, config, or secret files):

```sh
rm -rf /tmp/cf-deploy-stage && mkdir -p /tmp/cf-deploy-stage
cat > /tmp/cf-deploy-stage/cloudflare.config.ts << 'EOF'
export default {
  accountId: "1a910cb06eeca88a0ce8d303897ce338",
  worker: {
    name: "invention-lab-preview",
    compatibilityDate: "2026-11-28",
    workersDev: true,
    previewUrls: false,
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "none",
    },
  },
};
EOF
```

Preview the generated Build Output first with `--dry-run`, confirm `.cloudflare/output/v1/config.json` (`accountId`) and `.cloudflare/output/v1/workers/default/worker.config.json` (`name: "invention-lab-preview"`, `workersDev: true`, `previewUrls: false`, 43 files staged), and then deploy:

```sh
REPO_ROOT="$(pwd)"
cd /tmp/cf-deploy-stage

# 1. Dry-run build output validation (no upload):
"$CF_BIN" deploy "${REPO_ROOT}/dist/private-preview" --dry-run

# 2. Live static assets-only upload (requires authenticated cf session):
"$CF_BIN" deploy "${REPO_ROOT}/dist/private-preview"
```

---

## 5. Post-Deploy Verification & Emergency Rollback

1. **Re-run Worker route settings check and unauthenticated edge checks immediately after deploy**:
   - Re-run `CLOUDFLARE_ACCOUNT_ID=1a910cb06eeca88a0ce8d303897ce338 "$CF_BIN" workers get invention-lab-preview` to verify `workers.dev` remains enabled, preview URLs remain disabled, and no extra routes or custom domains exist.
   - Re-run the Section 3 `curl` loop across `/`, `/octo`, `/octo/`, `/lw-shade-001`, `/lw-shade-001/`, `/lw-shade-002`, `/lw-shade-002/`, `/lw-shade-001/assets/shade.glb`, `/lw-shade-002/assets/shade_full.glb`, and `/octo/assets/blender-tentacle-DISq_GSQ.glb`. Every path MUST return `HTTP/2 302` to Cloudflare Access login.
2. **Verify authenticated session** in an owner browser session signed in through Cloudflare Access:
   - Root `/` portal loads and links to `/octo/`, `/lw-shade-001/`, `/lw-shade-002/`.
   - `/octo/` renders and orbits/resets cleanly (and `/octo/?tentacle=blender` loads the Blender arm GLB).
   - `/lw-shade-001/` and `/lw-shade-002/` report ready state (`6` and `51` components, SHA-256 verified) with working angle slider, orbit, explode/reassemble, and reset.
3. **Emergency rollback (if unexpected exposure is observed):** immediately disable ONLY `invention-lab-preview`'s `workers.dev` route by changing `workersDev: false` in `/tmp/cf-deploy-stage/cloudflare.config.ts` and re-running `"$CF_BIN" deploy "${REPO_ROOT}/dist/private-preview"` (or toggling `workers.dev` off for `invention-lab-preview` in the Cloudflare dashboard). Do not modify any other Worker or Access policy.

---

## 6. Deployment & Verification Status Log

### Attempt `invention-lab-preview-deploy-002` (2026-11-29) — `NEEDS_OWNER_ACTION` (Not Deployed)

- **Source / PR commit:** `b240a9a558e5e2407e7a5f063cddac869c88e092` (PR #30 packaging candidate over frozen v1.0 baseline `b1a2d6c79b5a74db34a0f0212d9888db55037448`; zero model/CAD/dependency edits).
- **Resolved temporary CLI:** official npm package `cf@1.0.0-rc.6` (`maintainers: wrangler-publisher <workers-devprod@cloudflare.com>`, `integrity: sha512-w/L+DmEPrcOVJ9TrqtVJiZ2htnx+/fctGlDMrUZhuuEJSxayfc9QuEk2k3yaeXHPZIF5srovQLFxwB3YfVuwig==`), installed in temporary `/tmp/cf-cli-tmp` with `--ignore-scripts --no-save` using `LAB_NODE` `v26.13.0` / `LAB_NPM` `11.20.0`.
- **Local package build & QA (`"$LAB_NODE" scripts/package-private-preview.mjs --verify`):** **PASS** — `43` files, `18,500,621` bytes (`18.50 MB`), largest file `lw-shade-002/assets/shade_full.glb` (`3,391,372` bytes `< 25 MiB`), `hygiene_ok: true`, `relative_subpaths_ok: true`, SHA-256 verified (`16/16` `lw-shade-001`, `12/12` `lw-shade-002`, `blender-tentacle-DISq_GSQ.glb`), Chromium `159.0.8154.6` desktop + mobile-emulation (`playwright-route`) passed with `0` browser errors.
- **Unauthenticated edge Access check (`curl -sSI` across 10 routes/assets):** **PASS** — all 10 paths (`/`, `/octo`, `/octo/`, `/lw-shade-001`, `/lw-shade-001/`, `/lw-shade-002`, `/lw-shade-002/`, `/lw-shade-001/assets/shade.glb`, `/lw-shade-002/assets/shade_full.glb`, `/octo/assets/blender-tentacle-DISq_GSQ.glb`) returned `HTTP/2 302` redirecting to `https://sparkling-wind-d0da.cloudflareaccess.com/cdn-cgi/access/login/invention-lab-preview.heyitschien.workers.dev?...` with `www-authenticate: Cloudflare-Access`.
- **`cf` CLI dry-run checks:** **PASS** — verified exact API targets (`workers get` and `zero-trust access applications get` against account `1a910cb06eeca88a0ce8d303897ce338`) and `cf deploy <dist/private-preview> --dry-run` (both `workersDev: true` deploy and `workersDev: false` rollback configs generated valid Build Output with `previewUrls: false` and `43` staged files).
- **Concrete Blocker (`NEEDS_OWNER_ACTION`):** `"$CF_BIN" auth whoami` returned `{"authenticated": false, "error": "Not logged in"}` and no `CLOUDFLARE_API_TOKEN` is present in the environment. Because interactive OAuth sign-in is required and pre-deploy authenticated Worker/Access inspection could not run, **no live upload was executed**.
- **Owner Action Required:** Run interactive authentication on an authorized host shell using `cf auth login` (or `cf auth login --no-browser`), confirm `"$CF_BIN" auth whoami` resolves to personal account `1a910cb06eeca88a0ce8d303897ce338`, then execute Sections 3–5 above.
