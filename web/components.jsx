import { useEffect, useMemo, useRef } from 'react';
import { Table } from '@stellar/design-system';

import { short } from '../src/amounts.js';
import { drawRadius, radiusCaption } from './radius-draw.js';

const ADDRESS = /G[A-Z2-7]{55}/g;

/** Text with full G... addresses shortened; the full address shows on hover. */
export function withAddresses(text) {
  const parts = [];
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(ADDRESS)) {
    parts.push(text.slice(last, match.index));
    parts.push(<span key={n++} className="mono" title={match[0]}>{short(match[0])}</span>);
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return parts;
}

/**
 * A table built on the design system's Table. `rows` are arrays of cells; a cell
 * is a string or { text, mono, title, tone, num }.
 */
export function DataTable({ id, columns, rows, emptyMessage }) {
  const data = useMemo(() => rows.map((cells) => ({ cells })), [rows]);
  const columnLabels = useMemo(() => columns.map((label, i) => ({ id: `${id}-${i}`, label })), [columns, id]);
  return (
    <div className="data-table">
      <Table
        id={id}
        data={data}
        columnLabels={columnLabels}
        breakpoint={400}
        hideNumberColumn
        emptyMessage={emptyMessage}
        renderItemRow={(item) => (
          <>
            {item.cells.map((cell, i) => {
              const c = typeof cell === 'object' && cell !== null && 'text' in cell ? cell : { text: cell };
              const cls = [c.num ? 'num' : '', c.mono ? 'mono' : '', c.tone ? `tone tone-${c.tone}` : ''].filter(Boolean).join(' ');
              return <td key={i} className={cls || undefined} title={c.title}>{c.text}</td>;
            })}
          </>
        )}
      />
    </div>
  );
}

/** The radius picture. The drawing is built with DOM calls, so it is mounted by ref. */
export function Radius({ report }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.replaceChildren(drawRadius(report));
  }, [report]);
  return (
    <figure className="radius">
      <div ref={ref} />
      <figcaption>{radiusCaption()}</figcaption>
    </figure>
  );
}
