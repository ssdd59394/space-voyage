import { defineConfig, type Plugin } from 'vite';
import { readdirSync, existsSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Scans public/textures/{2k,4k,8k} and exposes the list of files that exist
 * as `virtual:texture-manifest`. The app only requests files that are really
 * there, so missing textures never cause 404s; it falls back to procedural
 * textures generated on the GPU instead.
 */
function textureManifest(): Plugin {
  const VIRTUAL = 'virtual:texture-manifest';
  const RESOLVED = '\0' + VIRTUAL;
  const root = resolve(here, 'public/textures');
  const tiers = ['2k', '4k', '8k'];

  const scan = () => {
    const out: Record<string, string[]> = {};
    for (const tier of tiers) {
      const dir = join(root, tier);
      out[tier] = existsSync(dir)
        ? readdirSync(dir).filter((f) => /\.(jpe?g|png|webp|avif)$/i.test(f))
        : [];
    }
    return out;
  };

  return {
    name: 'texture-manifest',
    resolveId(id) {
      if (id === VIRTUAL) return RESOLVED;
    },
    load(id) {
      if (id === RESOLVED) return `export default ${JSON.stringify(scan())};`;
    },
    configureServer(server) {
      server.watcher.add(root);
      const onChange = (file: string) => {
        if (!file.startsWith(root)) return;
        const mod = server.moduleGraph.getModuleById(RESOLVED);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('add', onChange);
      server.watcher.on('unlink', onChange);
    },
  };
}

export default defineConfig({
  plugins: [textureManifest()],
  server: { host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
