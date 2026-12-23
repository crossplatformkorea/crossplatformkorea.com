import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const manifest = (path: string) => JSON.parse(read(path)) as Record<string, any>;

describe('dependency pins', () => {
  test('shared packages use one version across the workspace', () => {
    const versions = new Map<string, Set<string>>();
    for (const path of ['package.json', 'apps/web/package.json']) {
      const { dependencies, devDependencies } = manifest(path);
      for (const [name, version] of Object.entries<string>({
        ...dependencies,
        ...devDependencies,
      })) {
        versions.set(name, (versions.get(name) ?? new Set()).add(version));
      }
    }
    const mismatched = [...versions].filter(([, set]) => set.size > 1).map(([name]) => name);
    expect(mismatched).toEqual([]);
  });

  // A lockfile written by one Bun version can be rejected by another.
  test('every workflow installs the same Bun and Node', () => {
    const workflows = readdirSync(join(root, '.github/workflows'))
      .map((file) => read(`.github/workflows/${file}`))
      .join('\n');
    const pins = (key: string) =>
      new Set([...workflows.matchAll(new RegExp(`${key}: '([^']+)'`, 'g'))].map((m) => m[1]));
    expect(pins('bun-version').size).toBe(1);
    expect(pins('node-version').size).toBe(1);
  });
});
