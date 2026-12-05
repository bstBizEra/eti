import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { registerServiceWorker } from './pwa';
import { loadLao } from './i18n';
registerServiceWorker();
const render = () =>
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
// A saved Lao choice loads the Lao dictionary first, so the first screen is not English.
let savedLao = false;
try {
  savedLao = localStorage.getItem('etravel.lang') === 'lo';
} catch {
  // Storage blocked: English, as App also assumes.
}
if (savedLao) void loadLao().then(render, render);
else render();
