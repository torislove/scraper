import { useCallback, useEffect, useState } from 'react';

/**
 * shared/ui/uiTheme.js
 * Pure Obsidian Black 3D UI — white theme removed permanently across Client, Master, Landing & Auth.
 */

export const UI_THEMES = ['obsidian'];
export const DEFAULT_UI_THEME = 'obsidian';
const STORAGE_KEY = 'lp_ui_theme_v3';
const EVENT = 'lp:ui-theme';

export function getUiTheme() {
  return DEFAULT_UI_THEME;
}

export function applyUiTheme() {
  if (typeof document === 'undefined') return DEFAULT_UI_THEME;
  document.documentElement.setAttribute('data-ui-theme', DEFAULT_UI_THEME);
  document.documentElement.style.colorScheme = 'dark';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', '#04070d');
  try {
    window.localStorage.setItem(STORAGE_KEY, DEFAULT_UI_THEME);
  } catch (_) { /* ignore */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: DEFAULT_UI_THEME }));
  return DEFAULT_UI_THEME;
}

export function useUiTheme() {
  const [theme] = useState(DEFAULT_UI_THEME);
  useEffect(() => {
    applyUiTheme(DEFAULT_UI_THEME);
  }, []);
  const setTheme = useCallback(() => applyUiTheme(DEFAULT_UI_THEME), []);
  const toggle = useCallback(() => applyUiTheme(DEFAULT_UI_THEME), []);
  return { theme, setTheme, toggle, isObsidian: true, isAurora: true };
}
