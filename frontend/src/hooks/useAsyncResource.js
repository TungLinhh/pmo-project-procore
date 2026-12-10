import { useCallback, useEffect, useEffectEvent, useState } from 'react';

// Keep user state such as a page number within the filters/project that owns it.
// A new scope reads its default immediately; no effect-driven reset is needed.
export function useKeyedState(key, initialValue) {
  const [state, setState] = useState({ key, generation: 0, value: initialValue });
  if (state.key !== key) setState({ key, generation: state.generation + 1, value: initialValue });
  const generation = state.generation;
  const setValue = useCallback((update) => {
    setState((previous) => {
      if (previous.key !== key || previous.generation !== generation) return previous;
      return { ...previous, value: typeof update === 'function' ? update(previous.value) : update };
    });
  }, [key, generation]);
  return [state.key === key ? state.value : initialValue, setValue];
}

// A resource belongs to a primitive request key. Pending/error state is derived
// from that key, so switching projects never needs a reset render from an effect.
// load may change identity on render; only key/reload starts another request.
export function useAsyncResource(key, load, initialData = null) {
  const read = useEffectEvent(load);
  const empty = useEffectEvent(() => initialData);
  const [scope, setScope] = useState({ key, generation: 0 });
  if (scope.key !== key) setScope({ key, generation: scope.generation + 1 });
  const generation = scope.generation;
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({ key: null, revision: -1, data: initialData, error: null });

  useEffect(() => {
    if (key == null) return undefined;
    let active = true;
    const controller = new AbortController();
    const fallback = empty();
    // Async boundary: loi dong bo cua loader cung roi vao catch. Loader bat
    // dau ngay (than ham async chay dong bo toi await dau tien).
    (async () => {
      try {
        const data = await read(controller.signal);
        if (active) setResult({ key, generation, revision, data, error: null });
      } catch (error) {
        if (active) setResult((previous) => ({
          key, generation, revision, data: previous.key === key && previous.generation === generation ? previous.data : fallback, error,
        }));
      }
    })();
    return () => { active = false; controller.abort(); };
  }, [key, revision, generation]);

  const reload = useCallback(() => { setRevision((value) => value + 1); }, []);
  const setData = useCallback((update) => {
    setResult((previous) => {
      if (previous.key !== key || previous.generation !== generation) return previous;
      const data = typeof update === 'function' ? update(previous.data) : update;
      return { ...previous, data };
    });
  }, [key, generation]);
  const current = key != null && result.key === key && result.generation === generation;
  const settled = current && result.revision === revision;
  return {
    data: current ? result.data : initialData,
    loading: key != null && !settled,
    error: settled ? result.error : null,
    reload,
    setData,
  };
}
