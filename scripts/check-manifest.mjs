// Validates manifest.yml offline: against the schema that ships with @forge/manifest,
// plus the cross-references a schema cannot express. It does not replace `forge lint`.
import { existsSync, readFileSync } from 'node:fs';
import Ajv from 'ajv';
import * as yaml from 'js-yaml';

const root = new URL('..', import.meta.url).pathname;
const manifest = yaml.load(readFileSync(`${root}manifest.yml`, 'utf8'));
// Read by path: the package does not export its schema.
const schema = JSON.parse(readFileSync(`${root}node_modules/@forge/manifest/out/schema/manifest-schema.json`, 'utf8'));
const errors = [];

const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
if (!ajv.validate(schema, manifest)) errors.push(...ajv.errors.map((e) => `${e.instancePath || '/'} ${e.message}`));

const functions = new Set(manifest.modules.function.map((f) => f.key));
const actions = new Set(manifest.modules.action.map((a) => a.key));
const resources = new Map(manifest.resources.map((r) => [r.key, r.path]));
const source = readFileSync(`${root}src/index.ts`, 'utf8');

for (const [type, modules] of Object.entries(manifest.modules)) {
  for (const m of modules) {
    for (const fn of [m.resolver?.function, m.function, m.dynamicProperties?.function]) {
      if (fn && !functions.has(fn)) errors.push(`${type} ${m.key}: unknown function ${fn}`);
    }
    if (typeof m.resource === 'string' && !resources.has(m.resource)) errors.push(`${type} ${m.key}: unknown resource ${m.resource}`);
    for (const a of m.actions ?? []) if (!actions.has(a)) errors.push(`${m.key}: unknown action ${a}`);
    for (const field of ['icon', 'prompt']) {
      const match = /^resource:([^;]+);(.+)$/.exec(m[field] ?? '');
      if (!match) continue;
      const file = `${root}${resources.get(match[1])}/${match[2]}`;
      if (!existsSync(file)) errors.push(`${m.key}: ${field} file is missing (${file.slice(root.length)}). Build first.`);
    }
  }
}
for (const f of manifest.modules.function) {
  const name = f.handler.split('.')[1];
  if (!new RegExp(`export const ${name}\\b`).test(source)) errors.push(`handler ${f.handler} is not exported`);
}
if (manifest.permissions.external) errors.push('external permissions must stay empty: the app has no egress');

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`manifest.yml: valid (${functions.size} functions, ${actions.size} actions, scopes: ${manifest.permissions.scopes.join(', ')})`);
if (manifest.app.id.endsWith('00000000-0000-0000-0000-000000000000')) console.log('app id: still the placeholder; run `atlas-forge register` before deploying');
