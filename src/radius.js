// Turns a report into the "radius" picture: the account in the middle, and every
// key or spender placed on a ring by how much power it has. Closer means more
// power. This file is pure data and geometry; drawing is done by the web page.

import { short } from './amounts.js';

// Width of one label character in the drawing's monospace label font.
const LABEL_CHAR_WIDTH = 9;

export const RINGS = [
  { id: 'takeover', title: 'Can take over the account', note: 'Can change signers and thresholds, or merge the account away.' },
  { id: 'moves', title: 'Can move funds alone', note: 'One signature is enough to send payments.' },
  { id: 'joint', title: 'Needs other signers', note: 'Can only act together with other keys.' },
  { id: 'pull', title: 'Can pull tokens without signing', note: 'Holds an open token allowance.' },
];

function signerNode(c) {
  let ring;
  if (c.administersAlone) ring = 0;
  else if (c.movesFundsAlone) ring = 1;
  else ring = 2;

  let tone;
  if (c.role === 'master') tone = 'owner';
  else if (c.trusted) tone = 'trusted';
  else if (c.administersAlone) tone = 'critical';
  else if (c.movesFundsAlone) tone = 'high';
  else tone = 'quiet';

  const kind = c.role === 'master' ? 'master key' : 'signer';
  return { ring, tone, key: c.key, label: short(c.key), kind, weight: c.weight };
}

function spenderNode(a) {
  return {
    ring: 3,
    tone: a.severity === 'info' ? 'quiet' : a.severity,
    key: a.spender,
    label: short(a.spender),
    kind: 'spender',
    weight: null,
  };
}

/** Which keys and spenders belong on the picture, and on which ring. */
export function radiusModel(report) {
  const nodes = [];
  if (report.classic) {
    for (const c of report.classic.controllers) {
      if (c.weight > 0) nodes.push(signerNode(c));
    }
  }
  for (const a of report.allowances ?? []) {
    if (a.status !== 'none' && a.status !== 'unknown') nodes.push(spenderNode(a));
  }
  return { rings: RINGS, nodes };
}

/**
 * Puts nodes at coordinates. Rings are circles around the centre; nodes on one
 * ring are spread evenly, and each ring starts at a different angle so that
 * labels on neighbouring rings do not stack.
 */
export function layoutRadius(model, { width = 640, height = 500, labelLimit = 8 } = {}) {
  const cx = width / 2;
  const cy = height / 2;
  const outer = Math.min(cy - 14, 232);
  const radii = [0.26, 0.5, 0.74, 0.98].map((f) => outer * f);
  const startAngles = [-90, -30, 30, 90].map((deg) => (deg * Math.PI) / 180);

  const byRing = RINGS.map(() => []);
  for (const node of model.nodes) byRing[node.ring].push(node);

  const placed = [];
  byRing.forEach((ringNodes, ring) => {
    ringNodes.forEach((node, i) => {
      const angle = startAngles[ring] + (2 * Math.PI * i) / ringNodes.length;
      placed.push({
        ...node,
        x: cx + radii[ring] * Math.cos(angle),
        y: cy + radii[ring] * Math.sin(angle),
        labelled: ringNodes.length <= labelLimit,
      });
    });
  });

  placeLabels(placed, { width, height, cx, cy });
  return { width, height, cx, cy, radii, nodes: placed };
}

const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * Gives every labelled node a spot for its label that does not touch another
 * node, another label, the "This account" label or the edge of the drawing.
 * Tries right of the node, then left, then above and below those.
 */
function placeLabels(nodes, { width, height, cx, cy }) {
  const taken = [{ x0: cx - 45, y0: cy + 8, x1: cx + 45, y1: cy + 32 }];
  for (const n of nodes) taken.push({ x0: n.x - 10, y0: n.y - 10, x1: n.x + 10, y1: n.y + 10 });

  const options = [
    ['start', 11, 0], ['end', -11, 0], ['start', 11, -17], ['start', 11, 17],
    ['end', -11, -17], ['end', -11, 17], ['middle', 0, -20], ['middle', 0, 22],
  ];
  for (const n of nodes) {
    n.labelBox = null;
    if (!n.labelled) continue;
    const w = n.label.length * LABEL_CHAR_WIDTH;
    let fallback = null;
    let chosen = null;
    for (const [anchor, dx, dy] of options) {
      const x = n.x + dx;
      const baseline = n.y + 4 + dy;
      const x0 = anchor === 'start' ? x : (anchor === 'end' ? x - w : x - w / 2);
      const box = { x0, y0: baseline - 13, x1: x0 + w, y1: baseline + 4 };
      const spot = { labelX: x, labelY: baseline, labelAnchor: anchor, labelBox: box };
      const inside = box.x0 >= 4 && box.x1 <= width - 4 && box.y0 >= 2 && box.y1 <= height - 2;
      if (inside) fallback ??= spot;
      if (inside && !taken.some((t) => overlaps(box, t))) { chosen = spot; break; }
    }
    chosen ??= fallback ?? { labelX: n.x + 11, labelY: n.y + 4, labelAnchor: 'start', labelBox: { x0: n.x + 11, y0: n.y - 9, x1: n.x + 11 + w, y1: n.y + 8 } };
    Object.assign(n, chosen);
    taken.push(chosen.labelBox);
  }
}

/**
 * Where to write each ring's name. Tries a few angles on the lower left and takes
 * the first spot that does not run into a key, a key's label, the "This account"
 * label, another ring name or the edge of the drawing.
 */
export function layoutRingNames(layout, names, { charWidth = 7 } = {}) {
  const { cx, cy, radii } = layout;
  const taken = [{ x0: cx - 45, y0: cy + 8, x1: cx + 45, y1: cy + 32 }];
  for (const n of layout.nodes) {
    taken.push({ x0: n.x - 12, y0: n.y - 12, x1: n.x + 12, y1: n.y + 12 });
    if (n.labelBox) taken.push(n.labelBox);
  }
  const angles = [140, 155, 125, 170, 110, 185, 100];
  return radii.map((r, i) => {
    const w = names[i].length * charWidth;
    let first = null;
    for (const deg of angles) {
      const a = (deg * Math.PI) / 180;
      const x = cx + r * Math.cos(a) + 6;
      const y = cy + r * Math.sin(a) - 6;
      const box = { x0: x - w, y0: y - 14, x1: x, y1: y + 4 };
      const spot = { x, y, box };
      first ??= spot;
      if (box.x0 >= 2 && !taken.some((t) => overlaps(box, t))) {
        taken.push(box);
        return { x, y };
      }
    }
    taken.push(first.box);
    return { x: first.x, y: first.y };
  });
}
