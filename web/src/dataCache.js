const freshFor = 30000;
const empty = Object.freeze({});

export const emptyQuery = {
  getSnapshot: () => empty,
  subscribe: () => () => {},
  retry: () => {},
};

export function createDataCache(read) {
  const entries = new Map();

  function query(path, allPages) {
    const key = JSON.stringify([path, allPages]);
    if (entries.has(key)) return entries.get(key);

    const listeners = new Set();
    let snapshot = empty;
    let expires = 0;
    let pending = null;

    function publish(next) {
      snapshot = next;
      for (const listener of listeners) listener();
    }

    async function load() {
      if (pending || Date.now() < expires) return;
      const controller = new AbortController();
      pending = controller;
      if (snapshot.error) publish(empty);
      try {
        const data = await read(path, allPages, controller.signal);
        if (pending !== controller) return;
        expires = Date.now() + freshFor;
        publish({ data });
      } catch (error) {
        if (pending === controller) publish({ error });
      } finally {
        if (pending === controller) pending = null;
      }
    }

    function clear() {
      pending?.abort();
      pending = null;
      expires = 0;
      snapshot = empty;
    }

    const entry = {
      resource: path.split('?', 1)[0],
      getSnapshot: () => snapshot,
      subscribe(listener) {
        listeners.add(listener);
        load();
        return () => listeners.delete(listener);
      },
      retry() {
        expires = 0;
        return load();
      },
      invalidate() {
        if (!listeners.size) {
          clear();
          return;
        }
        pending?.abort();
        pending = null;
        entry.retry();
      },
      clear,
    };
    entries.set(key, entry);
    return entry;
  }

  return {
    query,
    invalidate(...resources) {
      for (const entry of entries.values()) {
        if (resources.includes(entry.resource)) entry.invalidate();
      }
    },
    clear() {
      for (const entry of entries.values()) entry.clear();
    },
  };
}
