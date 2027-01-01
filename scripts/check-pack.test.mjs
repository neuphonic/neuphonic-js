// Runs check-pack.mjs against small throwaway packages. Needs no API key.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-pack.mjs', import.meta.url));
// Built at runtime so secret scanners do not flag this file.
const fakeKey = `${'ab12'.repeat(16)}.00000000-0000-0000-0000-000000000000`;

const check = async (files) => {
  const cwd = await mkdtemp(join(tmpdir(), 'check-pack-'));
  const pkg = { name: 'x', version: '1.0.0', exports: { '.': './index.js' } };
  const all = { 'package.json': JSON.stringify(pkg), 'index.js': '', ...files };

  try {
    for (const [name, text] of Object.entries(all)) {
      if (text !== null) await writeFile(join(cwd, name), text);
    }
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [script], { cwd });
      let output = '';
      child.stdout.on('data', (data) => (output += data));
      child.stderr.on('data', (data) => (output += data));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, output }));
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};

describe('check-pack', { concurrency: 4 }, () => {
  test('passes a clean package, .env.example included', async () => {
    const { code, output } = await check({ '.env.example': 'API_KEY=\n' });
    assert.equal(code, 0, output);
  });

  const rejected = {
    '.env': { '.env': '' },
    '.env.local': { '.env.local': '' },
    'c.sh': { 'c.sh': '' },
    't1.ts': { 't1.ts': '' },
    'an API key': { 'index.js': `f("${fakeKey}")` },
    'a key in .env.example': { '.env.example': `API_KEY=${fakeKey}` },
    'a hardcoded key': { 'index.js': `f({ apiKey: "${'x1'.repeat(10)}" })` },
    'an IP address': { 'index.js': `f("${[203, 0, 113, 7].join('.')}")` },
    'a missing entry point': { 'index.js': null }
  };

  for (const [name, files] of Object.entries(rejected)) {
    test(`rejects ${name}`, async () => {
      const { code, output } = await check(files);
      assert.equal(code, 1, output);
      assert.match(output, /Package check failed/);
      assert.ok(!output.includes(fakeKey), 'the key must not be printed');
    });
  }
});
