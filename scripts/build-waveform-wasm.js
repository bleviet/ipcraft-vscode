#!/usr/bin/env node
/**
 * Builds resources/waveform.wasm from the Rust crate wasm/waveform. The result is checked in, so
 * only a change of the crate needs this script and a Rust toolchain.
 *
 * Usage: npm run build:waveform-wasm
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TARGET = 'wasm32-unknown-unknown';
const root = path.resolve(__dirname, '..');
const crate = path.join(root, 'wasm', 'waveform');
const output = path.join(root, 'resources', 'waveform.wasm');

function run(command, args, options) {
  const result = spawnSync(command, args, { cwd: crate, encoding: 'utf8', ...options });
  if (result.error) {
    throw new Error(
      `Cannot run ${command}: ${result.error.message}. Install Rust from https://rustup.rs`
    );
  }
  return result;
}

function checkTarget() {
  const { stdout } = run('rustc', ['--print', 'target-libdir', '--target', TARGET]);
  if (!fs.existsSync(stdout.trim())) {
    throw new Error(
      `The Rust target ${TARGET} is missing. Add it with: rustup target add ${TARGET}`
    );
  }
}

function main() {
  checkTarget();
  // Panic messages carry source paths: keep the home folder of whoever builds out of the file.
  const cargoHome = process.env.CARGO_HOME ?? path.join(os.homedir(), '.cargo');
  const remap = `--remap-path-prefix=${path.join(cargoHome, 'registry', 'src')}=crates`;
  const build = run('cargo', ['build', '--release', '--locked', '--target', TARGET], {
    stdio: 'inherit',
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: remap },
  });
  if (build.status !== 0) {
    throw new Error('cargo build failed');
  }
  fs.copyFileSync(path.join(crate, 'target', TARGET, 'release', 'ipcraft_waveform.wasm'), output);
  // cargo marks its output as executable.
  fs.chmodSync(output, 0o644);
  process.stdout.write(`${path.relative(root, output)}: ${fs.statSync(output).size} bytes\n`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
