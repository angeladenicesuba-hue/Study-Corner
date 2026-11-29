import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { api } from './api';
import { applyUiPreferences, loadUiPreferences } from './uiPrefs';
import '@fontsource-variable/playfair-display';
import './index.css';

// One-time move of the old browser data into the Rust database.
// The localStorage keys are kept until the owner confirms the import.
async function importOldBrowserData() {
  try {
    const state = window.localStorage.getItem('sc_pos_state_v1');
    if (!state) return;
    if ((await api.importStatus()).done) return;
    await api.importLocalStorage(state, window.localStorage.getItem('sc_pos_outbox_v1'));
  } catch (e) {
    console.error('Old data import failed', e);
  }
}

applyUiPreferences(loadUiPreferences());

importOldBrowserData().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
});
