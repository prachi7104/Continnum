// Fails when package-lock.json omits a dependency that another locked package needs.
// npm 11.6.1 prunes nested optional packages for other platforms, and its own npm ci accepts the result.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

type Locked = {
  dependencies?: Record<string, string>; devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

export function missingFromLock(packages: Record<string, Locked>): string[] {
  const missing: string[] = [];
  for (const [path, entry] of Object.entries(packages)) {
    const needed = { ...entry.dependencies, ...entry.devDependencies, ...entry.optionalDependencies };
    for (const [name, range] of Object.entries(needed)) {
      // Node resolution order: the package's own node_modules, then each ancestor's.
      let base = path;
      let found = Object.hasOwn(packages, (base ? base + '/' : '') + 'node_modules/' + name);
      while (!found && base) {
        base = base.slice(0, Math.max(0, base.lastIndexOf('/node_modules/')));
        found = Object.hasOwn(packages, (base ? base + '/' : '') + 'node_modules/' + name);
      }
      if (!found) missing.push(name + '@' + range + ' needed by ' + (path || 'the project'));
    }
  }
  return missing;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')) as { packages: Record<string, Locked> };
  const missing = missingFromLock(lock.packages);
  if (missing.length) {
    console.error('FAIL package-lock.json is incomplete:\n' + missing.join('\n') +
      '\nRestore it from Git, or regenerate it with: npx npm@11.21.3 install --package-lock-only --ignore-scripts');
    process.exitCode = 1;
  } else console.log('PASS package-lock.json resolves every dependency on every platform');
}
