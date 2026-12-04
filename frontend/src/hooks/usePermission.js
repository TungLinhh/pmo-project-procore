import { useCallback, useEffect, useState } from 'react';
import { getUser, permissions } from '../api/index.js';

// The server snapshot is authoritative even for admin. Never expose forms while
// it is loading or unavailable; project-specific API denials remain authoritative.
export function usePermissions() {
  const user = getUser();
  const [snapshot, setSnapshot] = useState(null);
  const [version, setVersion] = useState(0);
  const retry = useCallback(() => setVersion(n => n + 1), []);
  useEffect(() => {
    let live = true;
    permissions.me().then(result => {
      if (live) setSnapshot({ userId: user?.id, version, permissions: result.permissions, error: null });
    }).catch(error => {
      if (live) setSnapshot({ userId: user?.id, version, permissions: null, error });
    });
    return () => { live = false; };
  }, [user?.id, version]);
  const current = snapshot?.userId === user?.id && snapshot?.version === version ? snapshot : null;
  return { loading: !current, error: current?.error, retry,
    can: (module, action) => Boolean(current?.permissions?.[module]?.[action]) };
}
export function usePermission(module, action) {
  return usePermissions().can(module, action);
}
