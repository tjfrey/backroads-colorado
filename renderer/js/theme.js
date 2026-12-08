// Light/dark appearance. The main process applies the choice app-wide via
// nativeTheme, which drives CSS prefers-color-scheme; this module keeps the
// toggle button, the Settings sheet and local state in step with it.

import { state, update } from './state.js';
import { $ } from './dom.js';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

const isDark = () => darkQuery.matches;

function syncButton() {
  const btn = $('#theme-toggle');
  const label = isDark() ? 'Switch to light mode' : 'Switch to dark mode';
  btn.setAttribute('aria-label', label);
  btn.title = `${label} (${window.backroads.platform === 'darwin' ? '⇧⌘T' : 'Ctrl+Shift+T'})`;
}

function remember(theme) {
  update({ user: { ...state.user, settings: { ...state.user.settings, theme } } });
  const radio = $(`#settings-form input[name="theme"][value="${theme}"]`);
  if (radio) radio.checked = true;
}

// theme: 'system' | 'light' | 'dark'
export async function setTheme(theme) {
  const result = await window.backroads.theme.set(theme);
  remember(result.theme);
  syncButton();
}

export function toggleTheme() {
  return setTheme(isDark() ? 'light' : 'dark');
}

export function initTheme() {
  $('#theme-toggle').addEventListener('click', toggleTheme);
  // Fires for our own changes and for macOS switching while on "Match system".
  darkQuery.addEventListener('change', syncButton);
  // Changes made from the View → Appearance menu.
  window.backroads.theme.onChanged(({ theme }) => { remember(theme); syncButton(); });
  syncButton();
}
