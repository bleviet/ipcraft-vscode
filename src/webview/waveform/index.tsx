import React from 'react';
import { createRoot } from 'react-dom/client';
import { WaveformApp } from './components/WaveformApp';
import '@vscode/codicons/dist/codicon.css';
import './waveform.css';
import './keysDialog.css';

// VS Code would open its own menu with Cut, Copy and Paste. Capturing on the window comes before
// every handler, so none can keep an event from being prevented.
window.addEventListener('contextmenu', (event) => event.preventDefault(), true);

const root = document.getElementById('waveform-root');
if (root) {
  createRoot(root).render(<WaveformApp />);
}
