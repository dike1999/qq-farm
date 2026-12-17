'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const repo = path.resolve(__dirname, '../..');
const temporaryRoot = fs.realpathSync(os.tmpdir());
const prefix = path.resolve(temporaryRoot, 'farm-public-base-');
assert.equal(path.dirname(prefix), temporaryRoot);
const fixture = fs.mkdtempSync(prefix);
process.env.FARM_DATA_DIR = path.join(fixture, 'data');
process.env.FARM_PRIVATE_CONFIG_FILE = path.join(fixture, 'absent-private-config.json');
after(() => fs.rmSync(fixture, { recursive: true, force: true }));
function inside(relative) {
  const result = path.resolve(fixture, relative);
  assert.ok(result.startsWith(fixture + path.sep));
  return result;
}

test('a clean installation can load and start optional interfaces without files, timers, processes or network effects', () => {
  const files = ['src/services/evolution-issue-inbox.js',
    'src/services/private-config.js', 'src/config/runtime-paths.js', 'src/runtime/optional-module-provider.js'];
  for (const file of files) {
    const target = inside(`clean/server/${file}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(repo, 'server', file), target);
  }
  const clean = inside('clean');
  const script = String.raw`
    const assert = require('node:assert/strict'); const fs = require('node:fs');
    const cp = require('node:child_process'); const http = require('node:http'); const https = require('node:https'); const net = require('node:net');
    const effects = []; const deny = name => () => { effects.push(name); throw new Error(name); };
    for (const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']) cp[name] = deny(name);
    for (const name of ['writeFileSync','mkdirSync','appendFileSync','renameSync']) fs[name] = deny(name);
    http.request = http.get = https.request = https.get = net.connect = deny('network');
    global.setTimeout = global.setInterval = deny('timer');
    assert.equal(require('./server/src/services/evolution-issue-inbox').recordRuntimeIssue('plant_failed', 'error'), false);
    assert.deepEqual(effects, []);
    assert.equal(fs.existsSync('HANDOFF.md'), false); assert.equal(fs.existsSync('docs/skills'), false);
  `;
  const result = cp.spawnSync(process.execPath, ['-e', script], { cwd: clean, encoding: 'utf8',
    env: { PATH: process.env.PATH, FARM_DATA_DIR: inside('uncreated-data'), FARM_PRIVATE_CONFIG_FILE: inside('absent-config.json') } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(inside('uncreated-data')), false);
});
