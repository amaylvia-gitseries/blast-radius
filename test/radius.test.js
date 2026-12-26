import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutRadius, layoutRingNames, radiusModel } from '../src/radius.js';
import { runAudit } from '../src/audit.js';
import { AGENT, OWNER } from './fixtures.js';
import { accountData, accountKey, fakeCall, fakeLedgerServer } from './helpers.js';

const audit = (signers, thresholds, extra = {}) => runAudit({
  server: fakeLedgerServer([
    [accountKey(OWNER), accountData({ id: OWNER, balance: '1000000000', thresholds, signers })],
  ]),
  networkName: 'testnet',
  passphrase: 'Test SDF Network ; September 2015',
  account: OWNER,
  ...extra,
});

test('an agent that can take over is placed on the innermost ring', async () => {
  const report = await audit([{ key: AGENT, weight: 3 }], [1, 1, 2, 3]);
  const model = radiusModel(report);
  const agent = model.nodes.find((n) => n.key === AGENT);
  assert.equal(agent.ring, 0);
  assert.equal(agent.tone, 'critical');
  assert.equal(model.nodes.find((n) => n.kind === 'master key').tone, 'owner');
});

test('a co-signer that needs help sits on the outer signer ring and is quiet', async () => {
  const report = await audit([{ key: AGENT, weight: 1 }], [2, 2, 2, 2]);
  const agent = radiusModel(report).nodes.find((n) => n.key === AGENT);
  assert.equal(agent.ring, 2);
  assert.equal(agent.tone, 'quiet');
});

test('a trusted signer keeps its place but is not drawn as a threat', async () => {
  const report = await audit([{ key: AGENT, weight: 2 }], [1, 2, 2, 3], { trusted: [AGENT] });
  const agent = radiusModel(report).nodes.find((n) => n.key === AGENT);
  assert.equal(agent.ring, 1);
  assert.equal(agent.tone, 'trusted');
});

test('disabled signers and empty allowances are left off the picture', async () => {
  const report = await audit([{ key: AGENT, weight: 0 }], [1, 1, 1, 1]);
  assert.equal(radiusModel(report).nodes.some((n) => n.key === AGENT), false);
});

test('an open allowance puts the spender on the token ring', async () => {
  const report = await audit([], [1, 1, 1, 1], {
    tokens: ['native'],
    spenders: [AGENT],
    call: fakeCall({ allowance: 50_000_000n, balance: 1_000_000_000n, decimals: 7, symbol: 'XLM' }),
  });
  const spender = radiusModel(report).nodes.find((n) => n.kind === 'spender');
  assert.equal(spender.ring, 3);
  assert.notEqual(spender.tone, 'quiet');
});

test('layout keeps every node inside the drawing and apart from the others', () => {
  const nodes = [];
  for (let ring = 0; ring < 4; ring += 1) {
    for (let i = 0; i < 6; i += 1) {
      nodes.push({ ring, tone: 'high', key: `K${ring}${i}`, label: `K${ring}${i}`, kind: 'signer', weight: 1 });
    }
  }
  const layout = layoutRadius({ nodes });
  for (const n of layout.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
    assert.ok(n.x > 0 && n.x < layout.width && n.y > 0 && n.y < layout.height);
  }
  for (let a = 0; a < layout.nodes.length; a += 1) {
    for (let b = a + 1; b < layout.nodes.length; b += 1) {
      const d = Math.hypot(layout.nodes[a].x - layout.nodes[b].x, layout.nodes[a].y - layout.nodes[b].y);
      assert.ok(d > 12, `${layout.nodes[a].key} and ${layout.nodes[b].key} overlap`);
    }
  }
});

test('labels are dropped when a ring is crowded', () => {
  const nodes = Array.from({ length: 12 }, (_, i) => ({ ring: 1, tone: 'high', key: `K${i}`, label: `K${i}`, kind: 'signer', weight: 1 }));
  const layout = layoutRadius({ nodes });
  assert.equal(layout.nodes.every((n) => n.labelled === false), true);
});

test('labels stay inside the drawing wherever the node lands', () => {
  for (const count of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const nodes = Array.from({ length: count }, (_, i) => ({
      ring: 3, tone: 'high', key: `GA${i}`, label: 'GA5ZSE…KZVN', kind: 'spender', weight: null,
    }));
    const layout = layoutRadius({ nodes });
    for (const n of layout.nodes) {
      const textWidth = n.label.length * 9;
      const left = n.labelAnchor === 'start' ? n.labelX : n.labelX - textWidth;
      const right = n.labelAnchor === 'start' ? n.labelX + textWidth : n.labelX;
      assert.ok(left >= 0 && right <= layout.width, `${count} nodes: label of node at x=${Math.round(n.x)} runs outside`);
    }
  }
});

test('ring names stay inside the drawing and clear of the centre label', async () => {
  const report = await audit([{ key: AGENT, weight: 3 }], [1, 1, 2, 3]);
  const names = ['takes over', 'moves funds alone', 'needs others', 'pulls tokens'];
  for (const size of [{}, { width: 360, height: 400 }]) {
    const layout = layoutRadius(radiusModel(report), size);
    const spots = layoutRingNames(layout, names);
    assert.equal(spots.length, 4);
    spots.forEach((spot, i) => {
      assert.ok(spot.x - names[i].length * 7 >= 2, `ring ${i} name runs off the left edge`);
      assert.ok(spot.y > 0 && spot.y < layout.height);
      const clearOfCentre = spot.x < layout.cx - 45 || spot.y + 4 < layout.cy + 8 || spot.y - 14 > layout.cy + 32;
      assert.ok(clearOfCentre, `ring ${i} name touches the centre label`);
    });
  }
});

test('labels never touch another key, another label or the centre label', async () => {
  const cases = [
    await audit([{ key: AGENT, weight: 2 }], [3, 1, 2, 3]),
    await audit([{ key: AGENT, weight: 3 }], [1, 1, 2, 3]),
    await audit([{ key: AGENT, weight: 1 }], [2, 2, 2, 2]),
  ];
  const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  for (const report of cases) {
    for (const size of [{}, { width: 360, height: 400 }]) {
      const layout = layoutRadius(radiusModel(report), size);
      const labelled = layout.nodes.filter((n) => n.labelBox);
      labelled.forEach((n, i) => {
        assert.ok(n.labelBox.x0 >= 0 && n.labelBox.x1 <= layout.width, 'label runs off the drawing');
        assert.ok(!hit(n.labelBox, { x0: layout.cx - 45, y0: layout.cy + 8, x1: layout.cx + 45, y1: layout.cy + 32 }), 'label touches the centre label');
        for (const other of layout.nodes) {
          assert.ok(!hit(n.labelBox, { x0: other.x - 10, y0: other.y - 10, x1: other.x + 10, y1: other.y + 10 }), 'label touches a key');
        }
        for (const other of labelled.slice(i + 1)) assert.ok(!hit(n.labelBox, other.labelBox), 'two labels touch');
      });
    }
  }
});
