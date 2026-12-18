import { useEffect } from 'react';
import { applyUiTheme, getUiTheme } from './uiTheme';
import '../design/themeTokens.css';
import '../design/obsidianTokens.css';
import '../design/layoutSystem.css';
import '../design/cockpitObsidian.css';

/**
 * Applies the active theme (Obsidian 3D Dark by default, Porcelain Light when toggled)
 * across Client, Master, routes, and PWA window chrome.
 */
export default function UiThemeRuntime() {
  useEffect(() => {
    applyUiTheme(getUiTheme());
  }, []);

  return null;
}
