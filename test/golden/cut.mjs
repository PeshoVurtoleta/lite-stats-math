// test/golden/cut.mjs -- cut the parity golden vectors from a StatsMath build.
//
// Usage: node test/golden/cut.mjs <build.js> <commit> [out.json]
//   <build.js>  path to the StatsMath build to cut from (the FROZEN 1.0.1 build, never the live file)
//   <commit>    the commit that build came from (recorded in the file; e.g. e043467)
//   [out.json]  default: test/golden/parity-<commit>.json next to this script
//
// The output records the source commit, the sha256 of the build bytes, the PRNG seed and a digest
// of every input dataset, so parity.test.mjs can fail closed when either side drifts.

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import {
  SEED, DATASET_NAMES, GOLDEN_NS, GOLDEN_PS, COMPUTE_FIELDS, datasetDigest, cutRows,
} from '../_datasets.mjs';

const [buildArg, commit, outArg] = process.argv.slice(2);
if (!buildArg || !commit || !/^[0-9a-f]{7,40}$/.test(commit)) {
  console.error('usage: node test/golden/cut.mjs <build.js> <commit-sha> [out.json]');
  process.exit(2);
}

const buildPath = resolve(buildArg);
const sha256 = createHash('sha256').update(readFileSync(buildPath)).digest('hex');
const { StatsMath } = await import(pathToFileURL(buildPath).href);
if (typeof StatsMath !== 'function') {
  console.error('cut: ' + buildPath + ' does not export StatsMath');
  process.exit(2);
}

const rows = cutRows(StatsMath);
const doc = {
  format: 'lite-stats-math-golden/1',
  source: { commit, sha256, file: buildArg },
  prng: { kind: 'xorshift32(13,17,5)', seed: '0x' + SEED.toString(16).toUpperCase() },
  datasets: DATASET_NAMES,
  ns: GOLDEN_NS,
  ps: GOLDEN_PS,
  computeFields: COMPUTE_FIELDS,
  datasetDigest: datasetDigest(DATASET_NAMES, GOLDEN_NS),
  encoding: 'String(v); -0 as "-0"',
  rowCount: rows.length,
  rows,
};

const here = fileURLToPath(new URL('.', import.meta.url));
const outPath = outArg ? resolve(outArg) : resolve(here, 'parity-' + commit + '.json');
writeFileSync(outPath, JSON.stringify(doc, null, 1) + '\n');
console.log('cut ' + rows.length + ' rows from ' + buildArg + ' (sha256 ' + sha256 + ') -> ' + outPath);
