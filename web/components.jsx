import { useMemo } from 'react';
import { Table } from '@stellar/design-system';

import { short } from '../src/amounts.js';
import { powerLevels, powerSummary } from '../src/power.js';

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

/**
 * Who has power over the account: four labelled boxes, strongest first, each
 * listing the keys and spenders in it. Plain text and colour, no drawing.
 */
export function PowerLevels({ report }) {
  const levels = powerLevels(report);
  return (
    <div className="power">
      <p className="power-summary">{powerSummary(levels)}</p>
      <div className="levels">
        {levels.map((level) => (
          <section key={level.id} className={`level level-${level.tone}`} aria-label={level.title}>
            <header className="level-head">
              <h3>{level.title}</h3>
              <span className="level-count" aria-label={`${level.members.length} listed`}>{level.members.length}</span>
            </header>
            <p className="muted">{level.note}</p>
            {level.members.length === 0
              ? <p className="level-empty">Nobody</p>
              : (
                <div className="chips">
                  {level.members.map((m) => (
                    <div key={`${m.key}-${m.who}-${m.detail}`} className={`chip chip-${m.tone}`}>
                      <span className="mono" title={m.key}>{m.label}</span>
                      <span className="chip-who">{m.who}</span>
                      <span className="muted chip-detail">{m.detail}</span>
                    </div>
                  ))}
                </div>
              )}
          </section>
        ))}
      </div>
    </div>
  );
}
