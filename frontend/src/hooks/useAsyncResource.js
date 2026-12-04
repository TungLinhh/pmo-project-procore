import { useCallback, useEffect, useEffectEvent, useState } from 'react';

// Keep user state such as a page number within the filters/project that owns it.
// A new scope reads its default immediately; no effect-driven reset is needed.
export function useKeyedState(key, initialValue) {
  const [state, setState] = useState({ key, value: initialValue });
  const setValue = useCallback((update) => {
    setState((previous) => {
      const current = previous.key === key ? previous.value : initialValue;
      return { key, value: typeof update === 'function' ? update(current) : update };
    });
  }, [key, initialValue]);
  return [state.key === key ? state.value : initialValue, setValue];
}

// A resource belongs to a primitive request key. Pending/error state is derived
// from that key, so switching projects never needs a reset render from an effect.
// load may change identity on render; only key/reload starts another request.
export function useAsyncResource(key, load, initialData = null) {
  const read = useEffectEvent(load);
  const empty = useEffectEvent(() => initialData);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({ key: null, revision: -1, data: initialData, error: null });

  useEffect(() => {
    if (key == null) return undefined;
    let active = true;
    const controller = new AbortController();
    const fallback = empty();
    // The async boundary also turns a synchronous loader exception into a
    // rejected promise. The loader itself starts immediately.
    const request = async () => read(controller.signal);
    request().then((data) => {
      if (active) setResult({ key, revision, data, error: null });
    }, (error) => {
      if (active) setResult((previous) => ({
        key, revision, data: previous.key === key ? previous.data : fallback, error,
      }));
    });
    return () => { active = false; controller.abort(); };
  }, [key, revision]);

  const reload = useCallback(() => { setRevision((value) => value + 1); }, []);
  const setData = useCallback((update) => {
    setResult((previous) => {
      if (previous.key !== key) return previous;
      const data = typeof update === 'function' ? update(previous.data) : update;
      return { ...previous, data };
    });
  }, [key]);
  const current = key != null && result.key === key;
  const settled = current && result.revision === revision;
  return {
    data: current ? result.data : initialData,
    loading: key != null && !settled,
    error: settled ? result.error : null,
    reload,
    setData,
  };
}
