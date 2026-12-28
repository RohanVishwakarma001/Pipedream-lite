import { useEffect, useState } from 'react';

/** The section being read: the last one whose top has passed the upper part of the window. */
export function useCurrentSection(ids: string) {
  const [current, setCurrent] = useState('');
  useEffect(() => {
    const update = () => {
      const passed = ids.split(' ').filter((id) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < 160);
      setCurrent(passed[passed.length - 1] ?? ids.split(' ')[0]);
    };
    update();
    // Inside the app the shell scrolls, not the window, so listen on the way down.
    document.addEventListener('scroll', update, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', update, { capture: true });
  }, [ids]);
  return current;
}
