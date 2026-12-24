/** Shown at once while a screen's data is on its way: the shape of a page, not a blank one. */
export default function Loading() {
  const bar = "animate-pulse rounded-xl bg-slate-100";
  return (
    <div role="status" aria-busy="true" aria-label="…" data-loading>
      <div className={`${bar} mb-2 h-8 w-56`} />
      <div className={`${bar} mb-6 h-4 w-80 max-w-full`} />
      <div className="card mb-4 space-y-3 p-4"><div className={`${bar} h-10`} /><div className={`${bar} h-7 w-2/3`} /></div>
      <div className="card space-y-3 p-4">{Array.from({ length: 7 }, (_, i) => <div key={i} className={`${bar} h-9`} />)}</div>
    </div>
  );
}
