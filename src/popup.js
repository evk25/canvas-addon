'use strict';

const DEFAULT_SETTINGS = {
  triggerKey: 'q',
  requireAlt: false,
  hoverPreview: false
};

const triggerKeyInput = document.getElementById('triggerKey');
const requireAltInput = document.getElementById('requireAlt');
const hoverPreviewInput = document.getElementById('hoverPreview');
const clearCacheBtn = document.getElementById('clearCache');
const statusEl = document.getElementById('status');

function showStatus(msg) {
  statusEl.textContent = msg;
  setTimeout(() => {
    statusEl.textContent = '';
  }, 1400);
}

browser.storage.local.get(DEFAULT_SETTINGS).then((stored) => {
  triggerKeyInput.value = stored.triggerKey || 'q';
  requireAltInput.checked = Boolean(stored.requireAlt);
  hoverPreviewInput.checked = Boolean(stored.hoverPreview);
});

triggerKeyInput.addEventListener('input', () => {
  const val = triggerKeyInput.value.trim().toLowerCase();
  if (!val) return;
  triggerKeyInput.value = val[0];
  browser.storage.local.set({ triggerKey: val[0] }).then(() => showStatus('Saved'));
});

requireAltInput.addEventListener('change', () => {
  browser.storage.local.set({ requireAlt: requireAltInput.checked }).then(() => showStatus('Saved'));
});

hoverPreviewInput.addEventListener('change', () => {
  browser.storage.local.set({ hoverPreview: hoverPreviewInput.checked }).then(() => showStatus('Saved'));
});

clearCacheBtn.addEventListener('click', async () => {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  if (tabs[0]) {
    browser.tabs.sendMessage(tabs[0].id, { type: 'CLEAR_CACHE' }).catch(() => {});
  }
  showStatus('Cache cleared');
});
