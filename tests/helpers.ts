export function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export async function turn() {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

export function fakeTimers() {
  const callbacks = new Map<number, () => void>();
  let id = 0;
  return {
    setTimer(callback: () => void) {
      const key = ++id;
      callbacks.set(key, callback);
      return () => {
        callbacks.delete(key);
      };
    },
    fire() {
      const current = [...callbacks.values()];
      callbacks.clear();
      for (const callback of current) callback();
    },
    get size() {
      return callbacks.size;
    },
  };
}
