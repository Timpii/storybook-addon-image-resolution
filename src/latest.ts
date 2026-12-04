// The settings that the next change should build on. A write with `updateGlobals` only
// reaches the manager's globals after a round trip through the preview, so a second
// change made before that would start from the old settings and undo the first. Until
// a write comes back, the last write is the newest state.

export interface Latest<T> {
  /** Writes that have not come back yet, oldest first, by their stored form. */
  pending: string[];
  /** The settings to build on. */
  value: T;
}

export function latestFrom<T>(value: T): Latest<T> {
  return { pending: [], value };
}

/** After writing `value`, whose stored form is `stored`. */
export function afterWrite<T>(latest: Latest<T>, stored: string, value: T): Latest<T> {
  return { pending: [...latest.pending, stored], value };
}

/**
 * After the global changed to `value`, whose stored form is `stored`. One of our own
 * writes coming back keeps any newer write; anything else (a link, another tab, a
 * reset elsewhere) replaces them.
 */
export function afterGlobal<T>(latest: Latest<T>, stored: string, value: T): Latest<T> {
  const index = latest.pending.indexOf(stored);
  if (index === -1) {
    return latestFrom(value);
  }
  const pending = latest.pending.slice(index + 1);
  return pending.length > 0 ? { pending, value: latest.value } : latestFrom(value);
}

/**
 * The stored form of a global's value, for comparing writes with what comes back. An
 * unset global and a reset (a write of undefined) read as `{}`: Storybook puts the
 * initial value back for undefined, and every addon's initial global is `{}`.
 */
export function storedForm(value: unknown): string {
  return JSON.stringify(value ?? {});
}
