import test from 'node:test';
import assert from 'node:assert/strict';
import { toStroops, formatUnits, short } from '../src/amounts.js';

test('toStroops is exact', () => {
  assert.equal(toStroops('1'), 10_000_000n);
  assert.equal(toStroops('0.0000001'), 1n);
  assert.equal(toStroops('250.5000000'), 2_505_000_000n);
  assert.equal(toStroops('922337203685.4775807'), 9223372036854775807n);
});

test('toStroops rejects things that are not amounts', () => {
  assert.throws(() => toStroops('abc'), /Not a Stellar amount/);
  assert.throws(() => toStroops('1.00000001'), /Not a Stellar amount/);
});

test('formatUnits trims zeros and handles other decimals', () => {
  assert.equal(formatUnits(255_000_000n), '25.5');
  assert.equal(formatUnits(10_000_000n), '1');
  assert.equal(formatUnits(1n), '0.0000001');
  assert.equal(formatUnits(1_500_000n, 6), '1.5');
  assert.equal(formatUnits(0n), '0');
  assert.equal(formatUnits(-5_000_000n), '-0.5');
});

test('short keeps both ends', () => {
  assert.equal(short('GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI'), 'GBZXN7…MADI');
  assert.equal(short('abc'), 'abc');
});
