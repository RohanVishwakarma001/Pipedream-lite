import { useState } from 'react';
import type { KeyedMutator } from 'swr';

/**
 * Hides rows as soon as they are deleted, and brings one back if the server refuses. Each row is
 * tracked by itself, so several deletes can overlap. `data` keeps a row until its delete succeeds.
 */
export function useDeletes<T extends { id: string }>(
  data: T[] | undefined,
  mutate: KeyedMutator<T[]>,
  request: (id: string) => Promise<unknown>
) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  const remove = async (id: string) => {
    setHidden((prev) => new Set(prev).add(id));
    try {
      await request(id);
    } catch (err) {
      setHidden((prev) => new Set(Array.from(prev).filter((other) => other !== id)));
      void mutate(); // After a timeout it may have been deleted after all.
      throw err;
    }
    // It stays hidden, so a list fetched before the delete can't show it again.
    void mutate((list) => list?.filter((item) => item.id !== id));
  };

  return { visible: data?.filter((item) => !hidden.has(item.id)), remove };
}
