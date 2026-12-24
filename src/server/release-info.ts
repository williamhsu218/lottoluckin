import { readFileSync } from 'node:fs';
import path from 'node:path';
let release: { version: string; sourceDigest?: string; ruleVersion?: string; strategyVersions?: string[]; schemaDigest?: string } = { version: 'unknown' };
try {
  const pkg = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
  release = { version: pkg.version };
  const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'dist/release-manifest.json'), 'utf8'));
  if (manifest.version === pkg.version) Object.assign(release, { sourceDigest:manifest.sourceDigest, ruleVersion:manifest.ruleVersion, strategyVersions:manifest.strategyVersions, schemaDigest:manifest.schemaDigest });
} catch { /* Development and tests may have no built release manifest. */ }
export const releaseInfo = Object.freeze(release);
