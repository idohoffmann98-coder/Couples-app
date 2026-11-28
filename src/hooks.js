import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from './firebase.js';

// Live document by path. undefined = loading, null = missing or no access.
// The result is tied to its path, so a stale value is never returned for a new path.
export function useDocPath(path) {
  const [state, setState] = useState({ path: null, data: null });
  useEffect(() => {
    if (!path) return undefined;
    let unsub = () => {};
    let timer;
    let stopped = false;
    // A listener can be refused for a moment right after a change in access
    // (for example just after joining a couple), so a refusal is retried.
    const listen = (tries) => {
      unsub = onSnapshot(
        doc(db, path),
        (snap) =>
          setState({
            path,
            data: snap.exists() ? { id: snap.id, ...snap.data({ serverTimestamps: 'estimate' }) } : null,
          }),
        (err) => {
          if (import.meta.env.DEV) console.error('listen failed', path, err.code);
          if (!stopped && tries < 5) timer = setTimeout(() => listen(tries + 1), 800 * (tries + 1));
          else setState({ path, data: null });
        },
      );
    };
    listen(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
      unsub();
    };
  }, [path]);
  if (!path) return null;
  return state.path === path ? state.data : undefined;
}

// Current time, refreshed every `ms`.
export function useNow(ms = 30000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    const onVisible = () => document.visibilityState === 'visible' && setNow(new Date());
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ms]);
  return now;
}

export function useLocalState(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      return v == null ? initial : JSON.parse(v);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable */
    }
  }, [key, value]);
  return [value, setValue];
}
