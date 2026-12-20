import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const shadeAssetsDir = resolve(here, '../lw-shade-002/public/assets');
const daylightManifestPath = resolve(here, 'public/data/manifest.json');
const ephemerisManifestPath = resolve(here, 'public/data/solar_ephemeris_manifest.json');
const shadeManifestPath = resolve(shadeAssetsDir, 'manifest.json');
const hourlyManifestPath = resolve(here, 'public/data/hourly/hourly_manifest.json');

const sha256File = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

const FROZEN_SHADE_FILES = ['manifest.json', 'spec.json', 'shade_full.glb'];

function reuseFrozenShadeAssets() {
  return {
    name: 'reuse-frozen-lw-shade-002-assets',
    configureServer(server) {
      server.middlewares.use('/frozen', (req, res, next) => {
        const clean = (req.url || '/').split('?')[0].replace(/^\/+/, '');
        if (!FROZEN_SHADE_FILES.includes(clean)) return next();
        const filePath = join(shadeAssetsDir, clean);
        if (!existsSync(filePath)) return next();
        const ext = clean.split('.').pop();
        const mime = ext === 'glb' ? 'model/gltf-binary' : 'application/json; charset=utf-8';
        res.setHeader('Content-Type', mime);
        res.setHeader('Cache-Control', 'no-store');
        res.end(readFileSync(filePath));
      });
    },
    writeBundle(options) {
      const outDir = options.dir || resolve(here, 'dist');
      const targetDir = join(outDir, 'frozen');
      mkdirSync(targetDir, { recursive: true });
      for (const file of FROZEN_SHADE_FILES) {
        copyFileSync(join(shadeAssetsDir, file), join(targetDir, file));
      }
    },
  };
}

export default defineConfig({
  root: `${here}/viewer`,
  publicDir: `${here}/public`,
  base: './',
  plugins: [reuseFrozenShadeAssets()],
  define: {
    __LW_DAYLIGHT_MANIFEST_SHA256__: JSON.stringify(sha256File(daylightManifestPath)),
    __LW_SOLAR_EPHEMERIS_MANIFEST_SHA256__: JSON.stringify(sha256File(ephemerisManifestPath)),
    __LW_SHADE_MANIFEST_SHA256__: JSON.stringify(sha256File(shadeManifestPath)),
    __LW_HOURLY_MANIFEST_SHA256__: JSON.stringify(existsSync(hourlyManifestPath) ? sha256File(hourlyManifestPath) : null),
  },
  build: {
    outDir: `${here}/dist`,
    emptyOutDir: true,
    assetsDir: 'static',
    chunkSizeWarningLimit: 700,
  },
});
