/*
 * Copyright 2026 Evan Smalley.
 * SPDX-License-Identifier: LGPL-3.0-only
 */

/* eslint-disable no-restricted-syntax */
/* eslint-disable no-console */
/* Suite files are imported in order so the report reads predictably, and the
   console is this script's output device. */

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

import { runSuites } from './harness.js';

const benchDir = './bench';
const baselineFile = path.join(benchDir, 'baseline.json');

const args = process.argv.slice(2);
const save = args.includes('--save');
const timeArg = args.find((arg) => arg.startsWith('--time='));
const filter = args.find((arg) => !arg.startsWith('--'));

const time = timeArg ? Number(timeArg.split('=')[1]) : 500;

if (!Number.isFinite(time) || time <= 0) {
  console.error(`--time must be a positive number of milliseconds. Sent ${timeArg}`);
  process.exit(1);
}

function readBaseline() {
  if (save || !fs.existsSync(baselineFile)) {
    return {};
  }

  try {
    return JSON.parse(fs.readFileSync(baselineFile, 'utf8')).results ?? {};
  } catch (error) {
    console.error(`Ignoring unreadable baseline: ${error.message}`);
    return {};
  }
}

const files = fs.readdirSync(benchDir)
  // Suites import src directly; Node strips the types, as `npm test` relies on.
  .filter((file) => file.endsWith('.bench.ts'))
  .sort();

if (files.length === 0) {
  console.error(`No *.bench.ts files found in ${benchDir}`);
  process.exit(1);
}

for (const file of files) {
  // Sequential: each import registers its suites into the shared registry, and
  // the order decides the report order.
  // eslint-disable-next-line no-await-in-loop
  await import(pathToFileURL(path.resolve(benchDir, file)).href);
}

const baseline = readBaseline();

if (Object.keys(baseline).length > 0) {
  console.log(`Comparing against baseline from ${baselineFile}`);
}

const results = await runSuites({ filter, time, baseline });

if (save) {
  const payload = {
    savedAt: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    results,
  };

  fs.writeFileSync(baselineFile, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`\nSaved baseline to ${baselineFile}`);
} else {
  console.log('\nRun with --save to record these numbers as the baseline.');
}
