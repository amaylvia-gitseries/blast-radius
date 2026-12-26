// The radius picture: the account in the middle, keys and spenders placed by power.
// Draws SVG with DOM calls and textContent only, because labels come from a ledger.

import { layoutRadius, layoutRingNames, radiusModel } from '../src/radius.js';
import { s } from './dom.js';

const RING_SHORT_NAMES = ['takes over', 'moves funds alone', 'needs others', 'pulls tokens'];

function describeTone(node) {
  if (node.tone === 'owner') return 'your own key';
  if (node.tone === 'trusted') return 'a key you marked as trusted';
  if (node.tone === 'quiet') return 'no risk on its own';
  return `${node.tone} risk`;
}

/** The radius picture: the account in the middle, keys placed by power. */
// On a phone the 640-wide picture is shrunk to half size and its text becomes
// unreadable, so narrow screens get a smaller drawing that is shown at full size.
const COMPACT_SIZE = { width: 360, height: 400 };
const narrowScreen = () => typeof window !== 'undefined' && window.innerWidth < 560;

export function drawRadius(report, { size = narrowScreen() ? COMPACT_SIZE : {} } = {}) {
  const model = radiusModel(report);
  const layout = layoutRadius(model, size);
  const { width, height, cx, cy, radii } = layout;

  const svg = s('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `Radius diagram. ${model.nodes.length} key or spender placed around the account by how much power it has. The table next to the diagram lists the same information.`,
    focusable: 'false',
  });

  // Rings from the outside in, so inner bands paint over outer ones.
  for (let i = radii.length - 1; i >= 0; i -= 1) {
    svg.append(s('circle', { cx, cy, r: radii[i], class: `ring-band ring-${i}` }));
  }

  // Ring names go on the lower left where no key or label is in the way.
  layoutRingNames(layout, RING_SHORT_NAMES).forEach((spot, i) => {
    svg.append(s('text', { x: spot.x, y: spot.y, class: 'ring-name', 'text-anchor': 'end' }, RING_SHORT_NAMES[i]));
  });

  svg.append(s('circle', { cx, cy, r: 7, class: 'node-owner' }));
  svg.append(s('text', { x: cx, y: cy + 24, class: 'centre-label', 'text-anchor': 'middle' }, 'This account'));

  for (const n of layout.nodes) {
    const title = s('title', null, `${n.kind} ${n.key}: ${describeTone(n)}`);
    let mark;
    if (n.tone === 'critical') {
      mark = s('rect', { x: n.x - 7, y: n.y - 7, width: 14, height: 14, class: 'node-critical' }, title);
    } else if (n.tone === 'high') {
      mark = s('path', { d: `M ${n.x} ${n.y - 9} L ${n.x + 9} ${n.y} L ${n.x} ${n.y + 9} L ${n.x - 9} ${n.y} Z`, class: 'node-high' }, title);
    } else if (n.tone === 'medium') {
      mark = s('path', { d: `M ${n.x} ${n.y - 8} L ${n.x + 8} ${n.y + 6} L ${n.x - 8} ${n.y + 6} Z`, class: 'node-medium' }, title);
    } else {
      mark = s('circle', { cx: n.x, cy: n.y, r: n.tone === 'quiet' ? 5.5 : 6.5, class: `node-${n.tone}` }, title);
    }
    svg.append(mark);
    if (n.labelled) {
      svg.append(s('text', { x: n.labelX, y: n.labelY, class: 'node-label', 'text-anchor': n.labelAnchor }, n.label));
    }
  }
  return svg;
}

export function radiusCaption() {
  return 'Closer to the middle means more power over the account. Red squares can take it over, amber diamonds can move funds or a whole token balance, and gold triangles hold a partial allowance. The table lists each key.';
}
