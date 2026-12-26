// Exact amount handling. Stellar amounts have 7 decimals; floats would drift,
// so everything is kept as BigInt in the smallest unit (stroops) and only
// turned into text at the very end.

const STROOPS = 10_000_000n;

/** "123.4567890" -> 1234567890n */
export function toStroops(value) {
  const text = String(value).trim();
  if (!/^-?\d+(\.\d{1,7})?$/.test(text)) {
    throw new Error(`Not a Stellar amount: ${value}`);
  }
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = text.replace('-', '').split('.');
  const stroops = BigInt(whole) * STROOPS + BigInt(fraction.padEnd(7, '0'));
  return negative ? -stroops : stroops;
}

/** 255000000n, 7 -> "25.5" (trailing zeros removed) */
export function formatUnits(value, decimals = 7) {
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = magnitude / base;
  const fraction = (magnitude % base)
    .toString()
    .padStart(decimals, '0')
    .replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** G123456...WXYZ -> G12345…WXYZ, for human-readable output only */
export function short(key) {
  if (typeof key !== 'string' || key.length <= 12) return key;
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}
