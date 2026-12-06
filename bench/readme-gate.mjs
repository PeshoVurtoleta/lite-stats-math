// bench/readme-gate.mjs -- publish gate (prepublishOnly). Not part of `npm test`.
// Exit 1 while the benchmark docs still wait for a quiet run:
//   - README.md, llms.txt or CHANGELOG.md contains the marker PENDING-QUIET-RUN (a missing file also fails), or
//   - README.md has no provenance line matching /^Provenance: \d{4}-\d{2}-\d{2}, .*node v\d+/m.
// Exit 0 otherwise.

import { readFileSync } from 'node:fs';

const MARKER = 'PENDING-QUIET-RUN';
const PROVENANCE = /^Provenance: \d{4}-\d{2}-\d{2}, .*node v\d+/m;
const FILES = ['README.md', 'llms.txt', 'CHANGELOG.md'];

const problems = [];
let readme = null;
for (const name of FILES) {
  let text;
  try {
    text = readFileSync(new URL('../' + name, import.meta.url), 'utf8');
  } catch (e) {
    problems.push(name + ': cannot read (' + e.code + ')');
    continue;
  }
  if (name === 'README.md') readme = text;
  let line = 0;
  for (const l of text.split('\n')) {
    line++;
    if (l.includes(MARKER)) problems.push(name + ':' + line + ': ' + MARKER);
  }
}
if (readme !== null && !PROVENANCE.test(readme)) {
  problems.push('README.md: no line matching ' + PROVENANCE);
}

if (problems.length > 0) {
  console.log('readme-gate FAIL (' + problems.length + '): the benchmark docs still wait for a quiet run');
  for (const p of problems) console.log('  ' + p);
  process.exitCode = 1;
} else {
  console.log('readme-gate OK: no ' + MARKER + ' marker, README provenance line present');
}
