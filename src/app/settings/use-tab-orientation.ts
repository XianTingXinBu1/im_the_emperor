import { useSyncExternalStore } from 'react';

const desktopQuery = '(min-width: 681px)';

type TabOrientation = 'horizontal' | 'vertical';

function subscribe(onChange: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function getSnapshot(): TabOrientation {
  return window.matchMedia(desktopQuery).matches ? 'vertical' : 'horizontal';
}

function getServerSnapshot() {
  return undefined;
}

export function useTabOrientation() {
  return useSyncExternalStore<TabOrientation | undefined>(subscribe, getSnapshot, getServerSnapshot);
}
