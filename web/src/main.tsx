import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { applyUiPreferences, loadUiPreferences } from './uiPrefs';
import {
  BACKUP_HISTORY_KEY,
  BACKUP_META_KEY,
  SAFETY_SNAPSHOTS_KEY,
} from './backupSync';
import './index.css';

async function clearBrowserCachesAndReload() {
  try {
    window.localStorage.clear();
  } catch {
    // ignore storage errors
  }
  try {
    window.sessionStorage.clear();
  } catch {
    // ignore storage errors
  }
  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // ignore cache errors
  }
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {
    // ignore service worker errors
  }
  window.location.replace(window.location.pathname || '/');
}

const params = new URLSearchParams(window.location.search);
if (params.get('clearCache') === '1') {
  clearBrowserCachesAndReload();
} else if (params.get('resetBackupHistory') === '1') {
  try {
    window.localStorage.removeItem(BACKUP_META_KEY);
    window.localStorage.removeItem(BACKUP_HISTORY_KEY);
    window.localStorage.removeItem(SAFETY_SNAPSHOTS_KEY);
  } catch {
    // ignore storage errors
  }
  window.location.replace('/?section=settings');
} else {
  applyUiPreferences(loadUiPreferences());

  // Register Service Worker for offline asset caching
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Service worker registration optional in non-HTTPS LAN dev
      });
    });
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
}
