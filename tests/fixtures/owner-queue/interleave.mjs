// Preload for the owner-queue race tests: node --import <this file> <script>.
// On the first read of INTERLEAVE_FILE, it lets "another writer" act between that read and whatever the
// script writes next:
//   INTERLEAVE_APPEND=<line>        appends that line to the file;
//   INTERLEAVE_RUN=<JSON argv>      runs that command to completion (without this preload).
// node:fs is patched through syncBuiltinESMExports, so named imports of readFileSync see the wrapper too.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const target = process.env.INTERLEAVE_FILE;
const original = fs.readFileSync;
let done = false;

fs.readFileSync = function readFileSync(file, ...rest) {
  const out = original.call(this, file, ...rest);
  if (!done && target && String(file) === target) {
    done = true;
    if (process.env.INTERLEAVE_APPEND) fs.appendFileSync(target, `${process.env.INTERLEAVE_APPEND}\n`);
    if (process.env.INTERLEAVE_RUN) {
      const [cmd, ...args] = JSON.parse(process.env.INTERLEAVE_RUN);
      const env = { ...process.env };
      for (const k of ['INTERLEAVE_FILE', 'INTERLEAVE_APPEND', 'INTERLEAVE_RUN', 'NODE_OPTIONS']) delete env[k];
      const r = spawnSync(cmd, args, { env, encoding: 'utf8' });
      if (r.status !== 0) process.stderr.write(`interleave: the other writer failed: ${r.stderr}\n`);
    }
  }
  return out;
};
syncBuiltinESMExports();
