import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const digest = content => createHash('sha256').update(content).digest('hex');
async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.filter(e => !e.name.startsWith('._') && e.name !== '.DS_Store').map(async entry => {
    const name = path.posix.join(directory, entry.name);
    return entry.isDirectory() ? files(name) : [name];
  }))).flat();
}
const sourcePaths = [...await files('src'), ...await files('db'), ...await files('scripts'),
  'server.ts', 'package.json', 'package-lock.json', 'Dockerfile', 'tsconfig.json', 'vite.config.ts', 'vitest.config.ts', 'index.html'].sort();
const hashes = async paths => Object.fromEntries(await Promise.all(paths.map(async name => [name, digest(await readFile(name))])));
const sources = await hashes(sourcePaths);
const artifacts = await hashes((await files('dist')).filter(name => !name.endsWith('/release-manifest.json')).sort());
const schemaText = await readFile('db/schema.sql', 'utf8');
const ruleText = await readFile('src/shared/prize-rules.ts', 'utf8');
const strategyText = await readFile('src/shared/coverage-core.ts', 'utf8');
const manifest = { ruleVersion: ruleText.match(/PRIZE_RULE_VERSION = '([^']+)'/)?.[1],
  strategyVersions: ['random-v1', 'coverage-any-prize-v1', 'coverage-any-prize-v2', 'random-deduplicated-v2', 'coverage-objective-v3', 'coverage-objective-v4', 'iching-seeded-uniform-v1'],
  schemaVersions: [...schemaText.matchAll(/\('([0-9]{8}[^']*)'\)/g)].map(match => match[1]),
  schemaDigest: digest(schemaText), ruleDigest: digest(ruleText), strategyDigest: digest(strategyText),
  version: JSON.parse(await readFile('package.json', 'utf8')).version,
  builtAt: new Date().toISOString(), node: process.version, sourceDigest: digest(JSON.stringify(sources)), sources, artifacts };
await writeFile('dist/release-manifest.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(`Release ${manifest.version}: ${manifest.sourceDigest}`);
