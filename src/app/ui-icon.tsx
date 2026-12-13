const drawings = {
  palace: 'M2 10q7-1 10-6 3 5 10 6l-2 2H4zM12 2v2M5 12v8m4-8v8m6-8v8m4-8v8M3 20h18M1 22h22M3 8l1 2m17-2-1 2',
  scroll: 'M5 3h14a2 2 0 0 1 2 2v2h-4M7 17V5a2 2 0 1 0-4 0v2h4M19 3c-1 0-2 1-2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2h10v2q0 2 2 2M10 8h4m-4 4h4',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M9 4l3 3-3 3-3-3zM15 14l3 3-3 3-3-3z',
  info: 'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0M10 11h2v5m-2 0h4M12 7v.6',
  people: 'M10 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M1 19a6 6 0 0 1 12 0M15 5a3 3 0 1 1 0 6m1 3q6 0 6 5',
  brush: 'M9 14 19 3q2-1 2 1l-8 13M9 14q-4 0-4 4 0 2-3 3 10 1 11-4z',
};

export function Icon({ name }: { name: keyof typeof drawings }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={drawings[name]} />
    </svg>
  );
}
