// Stops with a clear message when Node is older than `devEngines` asks for. npm 10 ignores
// `devEngines`, and `node --test` on an old Node only says that it found no test files.
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const range = pkg.devEngines.runtime.version;
const needed = Number(/^>=(\d+)/.exec(range)?.[1]);
const current = Number(process.versions.node.split('.')[0]);

if (!Number.isInteger(needed)) {
  console.error(
    `scripts/check-node.js cannot read devEngines.runtime.version "${range}".`,
  );
  process.exit(1);
}
if (current < needed) {
  console.error(
    `This project needs Node ${needed} or later, but this is Node ${process.versions.node}.`,
  );
  process.exit(1);
}
