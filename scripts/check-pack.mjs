// Fails if the npm tarball would ship env files, scratch files or secrets, or
// would miss an entry point. Runs in prepublishOnly and CI.
// It checks the file list npm itself reports, so untracked local files count.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, normalize } from 'node:path';

const isForbidden = (path) => {
  const name = basename(path).toLowerCase();

  return (
    (name.includes('.env') && name !== '.env.example') ||
    name === '.npmrc' ||
    /\.(sh|pem|key)$/.test(name) ||
    // Source and scratch TypeScript (t1.ts). Only declarations may ship.
    (/\.[cm]?tsx?$/.test(name) && !/\.d\.[cm]?ts$/.test(name))
  );
};

const secrets = {
  'API key': /[0-9a-f]{64}/g,
  'key in a string literal':
    /(?:api[_-]?key|secret|token|password)["']?\s*[:=]\s*["'`][\w.-]{16,}["'`]/gi,
  JWT: /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+/g,
  'vendor token':
    /\b(?:sk-[\w-]{20,}|gh[pousr]_\w{30,}|npm_\w{30,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|xox[abprs]-[\w-]{10,}|hf_\w{30,})/g,
  'private key': /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  'IP address': /(?<![\w.])(?!127\.|0\.)(?:\d{1,3}\.){3}\d{1,3}(?![\w.])/g
};

const entryPoints = (value) =>
  typeof value === 'string'
    ? [normalize(value)]
    : Object.values(value ?? {}).flatMap(entryPoints);

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const output = JSON.parse(
  execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    shell: process.platform === 'win32'
  })
);
// npm returns an array; tolerate an object keyed by package name too.
const files = Object.values(output)[0].files.map((file) => file.path);
const problems = [];

for (const path of files) {
  if (isForbidden(path)) problems.push(`${path}: must not be published`);

  const text = readFileSync(path, 'utf8');
  for (const [kind, pattern] of Object.entries(secrets)) {
    // Report the line only. CI logs are public, so never echo the match.
    for (const match of text.matchAll(pattern)) {
      const line = text.slice(0, match.index).split('\n').length;
      problems.push(
        `${path}:${line}: looks like it contains a secret (${kind})`
      );
    }
  }
}

const { main, module, types, exports } = pkg;
for (const path of new Set(entryPoints({ main, module, types, exports }))) {
  if (!files.map(normalize).includes(path)) {
    problems.push(`${path}: entry point is missing from the package`);
  }
}

if (problems.length) {
  console.error(`Package check failed:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}

console.log(
  `Package check passed (${files.length} files):\n  ${files.join('\n  ')}`
);
