import type { Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import * as YAML from 'yaml';
import type { DiagramCompare } from '../../src/shared/messages/systemDiagram';
import { diffFindings } from '../../src/services/systemDiagram/diff/diffFindings';
import { diffSystemGraphs } from '../../src/services/systemDiagram/diff/diffSystemGraphs';
import { unionAdditions } from '../../src/services/systemDiagram/diff/unionAdditions';
import { readSystemDesign } from '../../src/services/systemDiagram/readSystemDesign';
import { serveWaveform } from './waveformHost';

export type HarnessKind = 'memorymap' | 'ipcore' | 'dataInspector' | 'systemDiagram' | 'waveform';
export type ThemeVariant = 'dark' | 'light';

// Reuses the existing Playwright browser-test harness pages unmodified --
// they already load the real compiled dist/webview.* / dist/ipcore.* bundles
// and stub acquireVsCodeApi. See src/test/browser/index.html + ipcore.html.
const BROWSER_TEST_DIR = path.resolve(__dirname, '../../src/test/browser');
const THEME_DIR = path.resolve(__dirname, 'theme');

const HARNESS_FILE: Record<HarnessKind, string> = {
  memorymap: 'index.html',
  ipcore: 'ipcore.html',
  dataInspector: 'data-inspector.html',
  systemDiagram: 'system-diagram.html',
  waveform: 'waveform.html',
};

const ROOT_SELECTOR: Record<HarnessKind, string> = {
  memorymap: '#root',
  ipcore: '#ipcore-root',
  dataInspector: '#data-inspector-root',
  systemDiagram: '#system-diagram-root',
  waveform: '#waveform-root',
};

// The active dark-theme stylesheet -- Dracula rather than VS Code's bundled
// Dark Modern, per the maintainer's own installed theme. dark.css (Dark
// Modern) is kept in theme/ as a reference/fallback that needs no extension
// dependency; swap this back to 'dark' to use it instead.
const THEME_FILE: Record<ThemeVariant, string> = {
  dark: 'dracula',
  light: 'light',
};

// Kills transitions/animations/caret blink so two captures of the same
// state are pixel-identical.
const STABILIZE_CSS = `
  *, *::before, *::after {
    animation: none !important;
    transition: none !important;
    caret-color: transparent !important;
  }
`;

export interface OpenOptions {
  harness: HarnessKind;
  theme: ThemeVariant;
  yamlText: string;
  /** waveform: absolute path of the file, which is binary and read by the real reader. */
  sourcePath: string;
  fileName?: string;
  /** Parsed memoryMaps import list -- see useIpCoreState.ts's imports.memoryMaps
   *  (an array of {name, ...} objects, matched against busInterfaces[].memoryMapRef).
   *  Without this, an .ip.yml that imports a .mm.yml renders a false
   *  "references unknown memory map" validation error. */
  memoryMapImports?: unknown[];
  /** systemDiagram: the base revision's design text; the viewer opens comparing with it (as against HEAD). */
  compareBaseText?: string;
  viewport: { width: number; height: number };
}

export async function openHarness(page: Page, opts: OpenOptions): Promise<void> {
  const { harness, theme, yamlText, fileName, memoryMapImports, compareBaseText, viewport } = opts;

  await page.setViewportSize(viewport);

  const readyPromise = page.waitForEvent('console', {
    predicate: (msg) => msg.text().includes('VSCODE_MESSAGE:') && msg.text().includes('"ready"'),
    timeout: 15000,
  });

  const harnessFsPath = path.join(BROWSER_TEST_DIR, HARNESS_FILE[harness]);
  const harnessPath = `file://${harnessFsPath}`;

  // Inline the theme before the bundle runs so the first rendered frame uses
  // the intended VS Code token values and screenshot capture stays stable.
  const themeCss = fs.readFileSync(path.join(THEME_DIR, `${THEME_FILE[theme]}.css`), 'utf-8');
  await page.route(harnessPath, async (route) => {
    const html = fs.readFileSync(harnessFsPath, 'utf-8');
    const injected = html.replace(
      '</head>',
      `<style>${themeCss}</style><style>${STABILIZE_CSS}</style></head>`
    );
    await route.fulfill({ body: injected, contentType: 'text/html' });
  });

  if (harness === 'waveform') {
    await serveWaveform(page, opts.sourcePath);
  }
  await page.goto(harnessPath);
  await page.waitForSelector(ROOT_SELECTOR[harness]);
  await readyPromise;

  if (harness === 'memorymap') {
    // window.__RENDER__ (src/webview/index.tsx) is only wired up once the
    // app has mounted; integration.test.ts found that the very first call
    // can race that mount, so it resends on an interval until the
    // "Loading memory map..." placeholder is gone. Mirrored here so a
    // capture never lands on the loading state.
    await page.evaluate((text) => {
      const send = () =>
        (window as unknown as { __RENDER__: (t: string) => void }).__RENDER__(text);
      const interval = setInterval(() => {
        if (document.body.innerText.includes('Loading memory map...')) {
          send();
        } else {
          clearInterval(interval);
        }
      }, 500);
      send();
      setTimeout(() => clearInterval(interval), 10000);
    }, yamlText);

    await page.waitForSelector('#root main', { timeout: 15000 });
  } else if (harness === 'ipcore') {
    await page.evaluate(
      ({ text, name, memoryMaps }) => {
        window.postMessage(
          {
            type: 'update',
            text,
            fileName: name,
            // IpCoreApp.tsx renders toolbar buttons conditionally on these;
            // without them the toolbar is sparser than what a real user sees.
            // allToolchains must be RegisteredToolchain objects ({id,
            // displayName}) -- TargetVendorPicker calls .split() on
            // displayName, so plain id strings crash the whole React tree.
            hdlLanguage: 'vhdl',
            toolbarTargets: ['vivado', 'quartus'],
            allToolchains: [
              { id: 'vivado', displayName: 'Xilinx Vivado' },
              { id: 'quartus', displayName: 'Intel Quartus' },
            ],
            imports: memoryMaps ? { memoryMaps } : undefined,
          },
          '*'
        );
      },
      { text: yamlText, name: fileName ?? 'source.ip.yml', memoryMaps: memoryMapImports }
    );

    await page.waitForSelector('.ip-canvas-svg', { timeout: 15000 });
  } else if (harness === 'systemDiagram') {
    // The real pure reader runs in Node (no vscode imports); the webview gets
    // the same 'graph' message SystemDiagramProvider sends after 'ready'.
    const name = fileName ?? 'design.tcl';
    const graph = readSystemDesign(name, name, yamlText);
    if (!graph) {
      throw new Error(`${name} is not a recognized system design`);
    }
    const compare =
      compareBaseText === undefined ? undefined : buildCompare(name, compareBaseText, graph);
    await page.evaluate(
      ({ value, compareValue }) => {
        window.postMessage({ type: 'graph', graph: value, compare: compareValue }, '*');
      },
      { value: graph as unknown as object, compareValue: compare as unknown as object | undefined }
    );
    await page.waitForSelector('.react-flow__node', { state: 'visible', timeout: 15000 });
    // React Flow starts at translate(0px, 0px) scale(1); the first fit moves it.
    await page.waitForFunction(
      () => {
        const viewport = document.querySelector('.react-flow__viewport');
        return (
          viewport instanceof HTMLElement &&
          viewport.style.transform !== '' &&
          viewport.style.transform !== 'translate(0px, 0px) scale(1)'
        );
      },
      undefined,
      { timeout: 15000 }
    );
  } else if (harness === 'waveform') {
    await page.waitForSelector('.wave-workbench', { timeout: 15000 });
  } else {
    const recipe = YAML.parse(yamlText) as unknown;
    await page.evaluate((value) => {
      (window as unknown as { renderRecipe: (recipe: unknown) => void }).renderRecipe(value);
    }, recipe);
    await page.waitForSelector('.di-shell', { timeout: 15000 });
  }

  // Let webfonts finish and layout settle after the content swap above.
  await page.waitForTimeout(300);
}

/** The comparison SystemDiagramProvider sends for a design compared with HEAD. */
function buildCompare(
  name: string,
  baseText: string,
  graph: NonNullable<ReturnType<typeof readSystemDesign>>
): DiagramCompare {
  const base = readSystemDesign(name, name, baseText);
  if (!base) {
    throw new Error(`The base of ${name} is not a recognized system design`);
  }
  const diff = diffSystemGraphs(base, graph);
  return {
    baseLabel: 'HEAD',
    currentLabel: name,
    canSwap: false,
    diff,
    findings: diffFindings(base, graph, diff),
    baseDefinitions: 'workspace',
    union: unionAdditions(base, graph, diff),
  };
}
