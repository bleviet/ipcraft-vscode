const { it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { validateManifest } = require('../check-vsix');

const repoRoot = path.resolve(__dirname, '..', '..');

it('requires the MIT SPDX declaration and packaged license file', () => {
  assert.doesNotThrow(() =>
    validateManifest({ license: 'MIT' }, new Set(['extension/LICENSE.txt']))
  );
  assert.throws(
    () => validateManifest({ license: 'Apache-2.0' }, new Set(['extension/LICENSE.txt'])),
    /MIT SPDX license/
  );
  assert.throws(() => validateManifest({ license: 'MIT' }, new Set()), /extension\/LICENSE.txt/);
});

function packagedFiles() {
  const vscePath = path.join(repoRoot, 'node_modules', '@vscode', 'vsce', 'vsce');
  return execFileSync(process.execPath, [vscePath, 'ls', '--no-dependencies'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
    .trim()
    .split('\n');
}

it('excludes the release pipeline and the waveform reader sources from the packaged file set', () => {
  const files = packagedFiles();

  assert.equal(files.includes('azure-pipelines/marketplace-release.yml'), false);
  // dist/resources/waveform.wasm is the shipped copy.
  assert.equal(files.includes('resources/waveform.wasm'), false);
  assert.deepEqual(
    files.filter((file) => file.startsWith('wasm/')),
    []
  );
});
