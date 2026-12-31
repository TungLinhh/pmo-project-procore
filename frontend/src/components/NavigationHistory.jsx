import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { NavigationHistoryContext, routeLabelKey } from './navigation-history-context.js';

const STORAGE_KEY = 'pmo_nav_history_v1';
const MAX_ENTRIES = 50;

function readStoredHistory() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.pathname === 'string').slice(-MAX_ENTRIES);
  } catch {
    return [];
  }
}

function writeStoredHistory(entries) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch { /* ignore storage quota failures */ }
}

function sameTarget(a, b) {
  return Boolean(a && b && a.pathname === b.pathname && (a.search || '') === (b.search || ''));
}

/**
 * In-app navigation stack that supports both route history (persisted in
 * sessionStorage so deep links and soft reloads behave safely) and transient
 * panel/drawer/section stacks (e.g. ObjectDrawer entity chains).
 */
export function NavigationHistoryProvider({ children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [entries, setEntries] = useState(() => readStoredHistory());
  const [panelStack, setPanelStack] = useState([]);
  const skippingRef = useRef(false);
  const panelSeqRef = useRef(0);

  // Track route changes without duplicating consecutive identical URLs.
  useEffect(() => {
    const current = {
      pathname: location.pathname,
      search: location.search || '',
      hash: location.hash || '',
      labelKey: routeLabelKey(location.pathname),
      label: null,
      ts: Date.now(),
    };
    if (skippingRef.current) {
      skippingRef.current = false;
      return;
    }
    setEntries((prev) => {
      if (prev.length > 0 && sameTarget(prev[prev.length - 1], current)) {
        return prev;
      }
      const next = [...prev, current].slice(-MAX_ENTRIES);
      writeStoredHistory(next);
      return next;
    });
    // Route change clears stale panel stack registered by the unmounted screen.
    setPanelStack([]);
  }, [location.pathname, location.search, location.hash]);

  const setEntryLabel = useCallback((label) => {
    if (!label) return;
    setEntries((prev) => {
      if (!prev.length) return prev;
      const last = prev[prev.length - 1];
      if (last.label === label) return prev;
      const next = [...prev.slice(0, -1), { ...last, label }];
      writeStoredHistory(next);
      return next;
    });
  }, []);

  const pushPanel = useCallback((label, onRestore) => {
    const id = ++panelSeqRef.current;
    setPanelStack((prev) => [...prev, { id, label: label || '', onRestore }]);
    return () => {
      setPanelStack((prev) => prev.filter((item) => item.id !== id));
    };
  }, []);

  const popPanel = useCallback(() => {
    let popped = null;
    setPanelStack((prev) => {
      if (!prev.length) return prev;
      popped = prev[prev.length - 1];
      return prev.slice(0, -1);
    });
    if (popped?.onRestore) {
      popped.onRestore();
      return true;
    }
    return Boolean(popped);
  }, []);

  const previousEntry = entries.length >= 2 ? entries[entries.length - 2] : null;
  const activePanel = panelStack.length > 0 ? panelStack[panelStack.length - 1] : null;
  const canGoBack = Boolean(activePanel || previousEntry);

  const goBack = useCallback((fallbackTo) => {
    if (panelStack.length > 0) {
      const top = panelStack[panelStack.length - 1];
      setPanelStack((prev) => prev.slice(0, -1));
      if (typeof top.onRestore === 'function') {
        top.onRestore();
      }
      return;
    }
    if (entries.length >= 2) {
      const nextEntries = entries.slice(0, -1);
      const target = nextEntries[nextEntries.length - 1];
      skippingRef.current = true;
      setEntries(nextEntries);
      writeStoredHistory(nextEntries);
      navigate(`${target.pathname}${target.search || ''}${target.hash || ''}`);
      return;
    }
    if (fallbackTo) {
      navigate(fallbackTo);
    }
  }, [entries, navigate, panelStack]);

  const value = useMemo(() => ({
    canGoBack,
    previousEntry,
    activePanel,
    panelDepth: panelStack.length,
    pushPanel,
    popPanel,
    goBack,
    setEntryLabel,
  }), [canGoBack, previousEntry, activePanel, panelStack.length, pushPanel, popPanel, goBack, setEntryLabel]);

  return (
    <NavigationHistoryContext.Provider value={value}>
      {children}
    </NavigationHistoryContext.Provider>
  );
}
