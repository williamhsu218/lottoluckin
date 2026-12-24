import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
const root = path.resolve(process.argv[2] || '.');
const read = name => readFile(path.join(root, name));
const hash = data => createHash('sha256').update(data).digest('hex');
const manifest = JSON.parse(await read('dist/release-manifest.json'));
const pkg = JSON.parse(await read('package.json'));
if (pkg.version !== manifest.version) throw new Error('Package and release versions differ');
if (hash(await read('db/schema.sql')) !== manifest.schemaDigest) throw new Error('Schema digest mismatch');
let checked = 0;
for (const [name,expected] of Object.entries(manifest.artifacts)) {
  if (!name.startsWith('dist/') || path.normalize(name).split(path.sep).includes('..')) throw new Error('Invalid artifact path');
  if (hash(await read(name)) !== expected) throw new Error(`Artifact mismatch: ${name}`);
  checked++;
}
if (checked < 3 || !manifest.ruleVersion || !manifest.strategyVersions?.length) throw new Error('Release manifest is incomplete');
console.log(JSON.stringify({version:manifest.version,sourceDigest:manifest.sourceDigest,schemaDigest:manifest.schemaDigest,ruleVersion:manifest.ruleVersion,artifactsChecked:checked,verified:true},null,2));
