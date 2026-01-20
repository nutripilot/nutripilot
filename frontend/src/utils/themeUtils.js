/**
 * Theme utilities for Metrya
 * Supports: "light" | "dark" | "system"
 * Migration-safe: localStorage now, Supabase sync later
 */

const THEME_STORAGE_KEY = 'metrya_theme';
const VALID_THEMES = ['light', 'dark', 'system'];

/**
 * Get stored theme preference from localStorage
 * @returns {'light' | 'dark' | 'system'}
 */
export function getStoredTheme() {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored && VALID_THEMES.includes(stored)) {
      return stored;
    }
  } catch (e) {
    console.warn('Failed to read theme from localStorage:', e);
  }
  return 'system'; // Default
}

/**
 * Save theme preference to localStorage
 * @param {'light' | 'dark' | 'system'} theme
 */
export function setStoredTheme(theme) {
  try {
    if (VALID_THEMES.includes(theme)) {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch (e) {
    console.warn('Failed to save theme to localStorage:', e);
  }
}

/**
 * Resolve theme to actual light/dark value
 * @param {'light' | 'dark' | 'system'} theme
 * @returns {'light' | 'dark'}
 */
export function resolveTheme(theme) {
  if (theme === 'system') {
    // Check OS preference
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'light'; // Fallback
  }
  return theme;
}

/**
 * Apply theme to document
 * @param {'light' | 'dark'} resolvedTheme
 */
export function applyThemeToDocument(resolvedTheme) {
  if (typeof document === 'undefined') return;
  
  const root = document.documentElement;
  
  // Set data-theme attribute
  root.dataset.theme = resolvedTheme;
  
  // Toggle dark class for compatibility
  root.classList.toggle('dark', resolvedTheme === 'dark');
  
  // Update meta theme-color for mobile browsers
  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', resolvedTheme === 'dark' ? '#0F1419' : '#EAF4F2');
  }
}

/**
 * Initialize theme on app boot (call early to prevent FOUC)
 */
export function initializeTheme() {
  const stored = getStoredTheme();
  const resolved = resolveTheme(stored);
  applyThemeToDocument(resolved);
  return { stored, resolved };
}

/**
 * Handle theme change (single entry point for future Supabase sync)
 * @param {'light' | 'dark' | 'system'} theme
 * @param {Function} onApplied - Optional callback after theme is applied
 */
export function onThemeChange(theme, onApplied) {
  setStoredTheme(theme);
  const resolved = resolveTheme(theme);
  applyThemeToDocument(resolved);
  
  // Future: sync to Supabase here
  // await supabase.from('user_preferences').upsert({ theme })
  
  if (onApplied) {
    onApplied(resolved);
  }
  
  return resolved;
}

/**
 * Subscribe to OS theme changes (for "system" mode)
 * @param {Function} callback - Called with resolved theme when OS changes
 * @returns {Function} Unsubscribe function
 */
export function subscribeToSystemThemeChanges(callback) {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return () => {};
  }
  
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  
  const handler = (e) => {
    const storedTheme = getStoredTheme();
    if (storedTheme === 'system') {
      const resolved = e.matches ? 'dark' : 'light';
      applyThemeToDocument(resolved);
      if (callback) callback(resolved);
    }
  };
  
  // Modern browsers
  if (mediaQuery.addEventListener) {
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }
  
  // Legacy browsers
  mediaQuery.addListener(handler);
  return () => mediaQuery.removeListener(handler);
}
