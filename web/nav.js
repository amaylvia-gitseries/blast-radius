export const REPO = 'https://github.com/amaylvia-gitseries/blast-radius';

/** Moves to another screen. The address bar keeps the state, so every result has a link. */
export function go(path, params) {
  window.location.hash = `#${path}${params ? `?${params}` : ''}`;
}
