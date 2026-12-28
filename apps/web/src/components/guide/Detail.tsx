/** What the selected box in a chart stands for. Keeps some height, so the page doesn't jump. */
export function Detail({ empty, children }: { empty: string; children: React.ReactNode }) {
  return (
    <div aria-live="polite" className="min-h-[104px] py-4">
      {children || <p className="text-sm text-faint">{empty}</p>}
    </div>
  );
}

/** Links to neighbouring boxes. */
export function Jump({
  title,
  items,
  onSelect,
}: {
  title: string;
  items: Array<{ id: string; label: string; note?: string }>;
  onSelect: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <p className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
      <span className="text-faint">{title}</span>
      {items.map((i) => (
        <span key={i.id}>
          <button
            type="button"
            onClick={() => onSelect(i.id)}
            className="break-all rounded text-left text-muted underline decoration-line-strong underline-offset-4 hover:text-fg"
          >
            {i.label}
          </button>
          {i.note && <span className="text-xs text-faint"> {i.note}</span>}
        </span>
      ))}
    </p>
  );
}
