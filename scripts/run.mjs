/** node scripts/run.mjs FILE.ts [args]: bundles a TypeScript tool and runs it from the project's root. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

const [file, ...args] = process.argv.slice(2);
mkdirSync('node_modules/.cache', { recursive: true });
const out = `node_modules/.cache/run-${process.pid}.mjs`;
await build({ entryPoints: [file], bundle: true, platform: 'node', format: 'esm', outfile: out, packages: 'external', logLevel: 'error' });
const r = spawnSync(process.execPath, [out, ...args], { stdio: 'inherit' });
rmSync(out, { force: true });
process.exit(r.status ?? 1);
