import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/workers/demo-media.ts', 'src/workers/generate-samples.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  splitting: true,
  // Bundle the workspace packages (they ship TypeScript sources); keep npm deps external.
  noExternal: ['@nexus/shared', '@nexus/database'],
  external: ['@prisma/client', '@prisma/adapter-pg', 'pg', 'webtorrent', 'bcrypt'],
});
