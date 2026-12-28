const fs = require('fs');
const path = require('path');
const { readVsixArchive } = require('./vsix-archive');

// Budgets include the elkjs layout engine, shipped once as dist/elk.bundled.js for the
// system diagram webview and the CLI (issues #239, #268), the resvg WebAssembly
// rasterizer for PNG and JPG output of `ipcraft render` (issue #268), the waveform
// viewer with its WebAssembly reader, and room for further features; see
// docs/architecture/vsix-packaging.md.
const COMPRESSED_BUDGET_BYTES = 10 * 1024 * 1024;
const UNPACKED_BUDGET_BYTES = 25 * 1024 * 1024;
const repoRoot = path.resolve(__dirname, '..');
const vsixPath = path.resolve(process.argv[2] ?? 'artifacts/ipcraft-vscode.vsix');

const exactAllowedFiles = new Set([
  '[Content_Types].xml',
  'extension.vsixmanifest',
  'extension/LICENSE.txt',
  'extension/SECURITY.md',
  'extension/SUPPORT.md',
  'extension/THIRD_PARTY_NOTICES.md',
  'extension/changelog.md',
  'extension/package.json',
  'extension/readme.md',
  'extension/resources/concepts/icon-c-circle.md',
  'extension/resources/icon.png',
]);

const allowedPatterns = [
  /^extension\/dist\/(extension|cli|waveformWorker|webview|ipcore|dataInspector|systemDiagram|waveform)\.js$/,
  /^extension\/dist\/(extension|cli|waveformWorker|webview|ipcore|dataInspector|systemDiagram|waveform)\.js\.LICENSE\.txt$/,
  /^extension\/dist\/(webview|ipcore|dataInspector|systemDiagram|waveform)\.css$/,
  /^extension\/dist\/elk\.bundled\.js$/,
  /^extension\/dist\/[a-f0-9]+\.ttf$/,
  /^extension\/dist\/packs\/[A-Za-z0-9._/-]+\.(j2|md|yml)$/,
  /^extension\/dist\/resources\/bus_definitions\/[A-Za-z0-9._-]+\.yml$/,
  /^extension\/dist\/resources\/fonts\/ibm-plex-(sans|mono)-latin-\d+-normal\.woff$/,
  /^extension\/dist\/resources\/(resvg|waveform)\.wasm$/,
  /^extension\/dist\/resources\/schemas\/[A-Za-z0-9._-]+\.json$/,
  /^extension\/dist\/templates\/[A-Za-z0-9._-]+\.j2$/,
  /^extension\/syntaxes\/(vhdl\.tmLanguage|verilog\.tmLanguage|systemverilog\.tmLanguage|vhdl\.language-configuration|verilog\.language-configuration)\.json$/,
  /^extension\/media\/walkthrough\/[A-Za-z0-9._/-]+\.md$/,
];

const requiredFiles = new Set([
  ...exactAllowedFiles,
  'extension/dist/extension.js',
  'extension/dist/cli.js',
  'extension/dist/webview.js',
  'extension/dist/webview.css',
  'extension/dist/ipcore.js',
  'extension/dist/ipcore.css',
  'extension/dist/dataInspector.js',
  'extension/dist/dataInspector.css',
  'extension/dist/systemDiagram.js',
  'extension/dist/systemDiagram.css',
  'extension/dist/waveform.js',
  'extension/dist/waveform.css',
  'extension/dist/waveformWorker.js',
  'extension/dist/elk.bundled.js',
  'extension/dist/resources/resvg.wasm',
  'extension/dist/resources/waveform.wasm',
  'extension/dist/resources/fonts/ibm-plex-sans-latin-400-normal.woff',
  'extension/dist/resources/fonts/ibm-plex-sans-latin-600-normal.woff',
  'extension/dist/resources/fonts/ibm-plex-mono-latin-400-normal.woff',
]);

function addRequiredTree(sourceDir, archiveDir) {
  const absoluteSourceDir = path.join(repoRoot, sourceDir);
  for (const entry of fs.readdirSync(absoluteSourceDir, { withFileTypes: true })) {
    const relativePath = path.join(sourceDir, entry.name);
    const archivePath = `${archiveDir}/${entry.name}`;
    if (entry.isDirectory()) {
      addRequiredTree(relativePath, archivePath);
    } else {
      requiredFiles.add(archivePath.replaceAll(path.sep, '/'));
    }
  }
}

addRequiredTree('src/generator/templates', 'extension/dist/templates');
addRequiredTree('src/generator/packs', 'extension/dist/packs');
addRequiredTree('ipcraft-spec/bus_definitions', 'extension/dist/resources/bus_definitions');
addRequiredTree('media/walkthrough', 'extension/media/walkthrough');
addRequiredTree('syntaxes', 'extension/syntaxes');
for (const schema of [
  'bus_definition.schema.json',
  'data_inspector.schema.json',
  'ip_core.schema.json',
  'memory_map.schema.json',
  'packet_format.schema.json',
  'packet_map.schema.json',
]) {
  requiredFiles.add(`extension/dist/resources/schemas/${schema}`);
}

function validateManifest(manifest, archiveFiles) {
  const errors = [];
  if (manifest.license !== 'MIT') {
    errors.push('extension/package.json must declare the MIT SPDX license');
  }
  if (!archiveFiles.has('extension/LICENSE.txt')) {
    errors.push('VSIX is missing extension/LICENSE.txt');
  }
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }
}

async function main() {
  if (!fs.existsSync(vsixPath)) {
    throw new Error(`VSIX not found: ${vsixPath}`);
  }

  const { entries, manifest, archiveFiles } = await readVsixArchive(vsixPath);
  validateManifest(manifest, archiveFiles);
  const duplicateFiles = entries
    .map((entry) => entry.name)
    .filter((name, index, names) => names.indexOf(name) !== index);
  const unexpectedFiles = entries
    .map((entry) => entry.name)
    .filter(
      (name) =>
        !exactAllowedFiles.has(name) && !allowedPatterns.some((pattern) => pattern.test(name))
    );
  const missingFiles = [...requiredFiles].filter((name) => !archiveFiles.has(name));
  const compressedBytes = fs.statSync(vsixPath).size;
  const unpackedBytes = entries.reduce((total, entry) => total + entry.size, 0);

  process.stdout.write(
    `${entries
      .map((entry) => entry.name)
      .sort()
      .join('\n')}\n`
  );
  process.stdout.write(
    `VSIX size: ${compressedBytes} compressed bytes, ${unpackedBytes} unpacked bytes\n`
  );
  process.stdout.write(
    `VSIX budget: ${COMPRESSED_BUDGET_BYTES} compressed bytes, ${UNPACKED_BUDGET_BYTES} unpacked bytes\n`
  );

  const errors = [];
  if (duplicateFiles.length > 0) {
    errors.push(`Duplicate archive files:\n${duplicateFiles.join('\n')}`);
  }
  if (unexpectedFiles.length > 0) {
    errors.push(`Files outside the production allowlist:\n${unexpectedFiles.join('\n')}`);
  }
  if (missingFiles.length > 0) {
    errors.push(`Required runtime files are missing:\n${missingFiles.join('\n')}`);
  }
  if (compressedBytes > COMPRESSED_BUDGET_BYTES) {
    errors.push(`Compressed size exceeds the ${COMPRESSED_BUDGET_BYTES}-byte budget`);
  }
  if (unpackedBytes > UNPACKED_BUDGET_BYTES) {
    errors.push(`Unpacked size exceeds the ${UNPACKED_BUDGET_BYTES}-byte budget`);
  }
  if (errors.length > 0) {
    throw new Error(errors.join('\n\n'));
  }

  process.stdout.write('VSIX contents and size are within the production contract.\n');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

module.exports = { validateManifest };
