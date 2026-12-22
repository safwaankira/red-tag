// Bundles src/index.ts with the bundler inside the Atlassian CLI, the same step `forge deploy`
// runs, and checks that every manifest handler comes out. Needs no login. Local only:
// pass the CLI's node_modules folder as the first argument.
import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const cli = process.argv[2] ?? new URL('../../.tools/node_modules/@forge/cli', import.meta.url).pathname;
const { getNodeBundler } = await import(pathToFileURL(`${cli}/node_modules/@forge/bundler/out/index.js`).href);
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
process.chdir(root);
// The CLI adds Atlassian's own runtime wrapper from its CDN. It is not part of this check.
const quiet = { info() {}, debug() {}, trace() {}, warn: console.warn, error: console.error };
const wrapper = { getNodeRuntimeWrapper: async () => ({ script: '' }), getNodeRuntimeLoader: async () => ({ script: '', version: 'none' }) };
const config = { readConfig: async () => ({ app: {} }) };
const out = await getNodeBundler(quiet, wrapper, config).bundle({ appDirectory: root, entryPoints: [{ name: 'index', path: './src/index.ts' }] });
const file = readdirSync(out.outputDir).find((f) => f.startsWith('index') && !f.endsWith('.map'));
const code = readFileSync(`${out.outputDir}/${file}`, 'utf8');
const names = ['handler', 'checkTicket', 'listOpenRecalls', 'traceTicket', 'onIssueDeleted'];
const missing = names.filter((n) => !code.includes(n));
console.log(missing.length ? `missing: ${missing}` : `Forge bundler: ${file}, ${Math.round(code.length / 1024)} kB, all ${names.length} handlers present`);
process.exit(missing.length ? 1 : 0);
