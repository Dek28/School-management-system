import { useEffect, useId, useRef, useState } from 'react';
import { Table2, BarChart3 } from 'lucide-react';
import { formatCount } from '../ui/Panel.jsx';

/** Current pixel width of an element (0 until measured or where ResizeObserver is missing). */
function useElementWidth(ref) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/**
 * 0 and 3–4 round ticks covering `max`. Counts (the default) never get fractional ticks: the
 * step is a whole number and 2.5-style steps are skipped.
 */
export function niceTicks(max, target = 4, { integer = true } = {}) {
  if (!(max > 0)) return [0, 1];
  const raw = max / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const factors = integer ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  let step = factors.map((m) => m * mag).find((s) => s >= raw);
  if (integer) step = Math.max(1, Math.round(step));
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

/** Shared frame: chart ↔ table toggle (every value is reachable without hovering). */
function ChartFrame({ title, data, valueLabel, categoryLabel, children }) {
  const [table, setTable] = useState(false);
  return (
    <figure className="m-0">
      <div className="mb-2 flex justify-end print:hidden">
        <button
          type="button"
          onClick={() => setTable((v) => !v)}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted hover:bg-surface hover:text-ink"
          aria-pressed={table}
        >
          {table ? (
            <BarChart3 className="size-3.5" aria-hidden="true" />
          ) : (
            <Table2 className="size-3.5" aria-hidden="true" />
          )}
          {table ? 'Show chart' : 'Show table'}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th scope="col" className="py-1 text-start font-medium">
                {categoryLabel}
              </th>
              <th scope="col" className="py-1 text-end font-medium">
                {valueLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key ?? d.label} className="border-b border-line/60 last:border-0">
                <td className="py-1">{d.label}</td>
                <td className="py-1 text-end tabular-nums">{d.value.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        children
      )}
    </figure>
  );
}

/**
 * Single-series column chart (e.g. activity per day). One hue (primary), bars ≤ 24 px with a 4 px
 * rounded data end and a square base, hairline grid, value on hover/focus, highest value labelled.
 */
export function ColumnChart({
  data,
  title,
  valueLabel = 'Count',
  categoryLabel = 'Date',
  height = 160,
  tickEvery = 1,
}) {
  const id = useId();
  const [active, setActive] = useState(null);
  const ticks = niceTicks(Math.max(0, ...data.map((d) => d.value)));
  const top = ticks[ticks.length - 1] || 1;
  const maxIdx = data.reduce((best, d, i) => (d.value > (data[best]?.value ?? -1) ? i : best), 0);
  const axisRef = useRef(null);
  const axisWidth = useElementWidth(axisRef);
  // ~52 px per label ("Nov 25" at 11 px) keeps neighbours from touching.
  const fit = axisWidth ? Math.max(1, Math.floor(axisWidth / 52)) : data.length;
  const step = Math.max(tickEvery, Math.ceil(data.length / fit));

  return (
    <ChartFrame title={title} data={data} valueLabel={valueLabel} categoryLabel={categoryLabel}>
      <div className="flex gap-2">
        {/* y-axis */}
        <div
          className="relative w-8 shrink-0 text-end text-[11px] tabular-nums text-muted"
          style={{ height }}
          aria-hidden="true"
        >
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute end-0"
              style={{ bottom: `${(t / top) * 100}%`, transform: 'translateY(50%)' }}
            >
              {formatCount(t)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div
            className="relative"
            style={{ height }}
            role="img"
            aria-label={`${title}. Use "Show table" for the values.`}
          >
            {ticks.map((t) => (
              <div
                key={t}
                className="absolute inset-x-0 border-t border-slate-200"
                style={{ bottom: `${(t / top) * 100}%` }}
                aria-hidden="true"
              />
            ))}
            <div className="absolute inset-0 flex items-end gap-0.5">
              {data.map((d, i) => {
                const pct = (d.value / top) * 100;
                const show = active === i;
                return (
                  <div
                    key={d.key ?? d.label}
                    className="group relative flex h-full flex-1 cursor-default items-end justify-center outline-none"
                    tabIndex={0}
                    aria-describedby={show ? `${id}-tip` : undefined}
                    aria-label={`${d.label}: ${d.value.toLocaleString()} ${valueLabel.toLowerCase()}`}
                    onPointerEnter={() => setActive(i)}
                    onPointerLeave={() => setActive(null)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                  >
                    {i === maxIdx && d.value > 0 && !show && (
                      <span
                        className="absolute text-[11px] font-medium tabular-nums text-ink"
                        style={{ bottom: `calc(${pct}% + 2px)` }}
                        aria-hidden="true"
                      >
                        {d.value.toLocaleString()}
                      </span>
                    )}
                    <div
                      className={`w-full max-w-6 rounded-t bg-primary transition-opacity ${show ? 'opacity-80' : ''} group-focus-visible:ring-2 group-focus-visible:ring-primary/40`}
                      style={{ height: d.value > 0 ? `max(${pct}%, 2px)` : 0 }}
                    />
                    {show && (
                      <div
                        id={`${id}-tip`}
                        role="tooltip"
                        className="pointer-events-none absolute z-10 whitespace-nowrap rounded-md border border-line bg-card px-2 py-1 text-xs shadow-md"
                        style={{ bottom: `calc(${pct}% + 8px)` }}
                      >
                        <span className="block font-semibold tabular-nums text-ink">
                          {d.value.toLocaleString()}
                        </span>
                        <span className="text-muted">{d.label}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {/* x-axis labels: never truncated; on narrow charts fewer labels are shown, evenly
              spaced and anchored on the latest category so "today" is always labelled. */}
          <div
            ref={axisRef}
            className="relative mt-1 h-4 text-[11px] text-muted"
            aria-hidden="true"
          >
            {data.map((d, i) => {
              if ((data.length - 1 - i) % step !== 0) return null;
              const center = ((i + 0.5) / data.length) * 100;
              const edge =
                i === 0 && center < 8
                  ? 'start'
                  : i === data.length - 1 && center > 92
                    ? 'end'
                    : null;
              return (
                <span
                  key={d.key ?? d.label}
                  className="absolute top-0 whitespace-nowrap"
                  style={
                    edge === 'end'
                      ? { insetInlineEnd: 0 }
                      : edge === 'start'
                        ? { insetInlineStart: 0 }
                        : { insetInlineStart: `${center}%`, transform: 'translateX(-50%)' }
                  }
                >
                  {d.short ?? d.label}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </ChartFrame>
  );
}

/** Single-series horizontal bars for ranked categories (e.g. users per role); value at the tip. */
export function BarList({ data, title, valueLabel = 'Count', categoryLabel = 'Category' }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ChartFrame title={title} data={data} valueLabel={valueLabel} categoryLabel={categoryLabel}>
      <ul className="space-y-2.5" aria-label={title}>
        {data.map((d) => (
          <li
            key={d.key ?? d.label}
            className="grid grid-cols-[minmax(6rem,10rem)_1fr] items-center gap-3 text-sm"
          >
            <span className="truncate text-ink" title={d.label}>
              {d.label}
            </span>
            <span className="flex items-center gap-2">
              <span
                className="h-2.5 rounded-e bg-primary"
                style={{ width: `${(d.value / max) * 85}%`, minWidth: 2 }}
                aria-hidden="true"
              />
              <span className="text-xs tabular-nums text-muted">
                {d.value.toLocaleString()}
                <span className="sr-only"> {valueLabel.toLowerCase()}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </ChartFrame>
  );
}
