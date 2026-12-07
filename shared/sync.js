// Pure rules for a player who plays on several devices: whose stats win, and how two copies of a day combine.

/** Stats `b` are further along than `a`: more safes opened, or as many and a later last game. */
export function ahead(b, a) {
  if (!b || typeof b !== 'object') return false;
  const [wb, wa] = [b.won ?? 0, a?.won ?? 0];
  return wb > wa || (wb === wa && String(b.last ?? '') > String(a?.last ?? ''));
}

/**
 * Today's game on this device combined with the server's record of it. The server saw every scored guess,
 * so its order leads; a guess only this device knows (one the server failed to record) follows.
 * Returns null when the server adds nothing.
 */
export function mergeDay(local, remote) {
  if (!remote?.guesses?.length) return null;
  const missing = remote.guesses.filter(g => !(g in local.hits));
  if (!missing.length && !(remote.pad && !local.pad)) return null;
  return {
    guesses: [...remote.guesses, ...local.guesses.filter(g => !remote.guesses.includes(g))],
    hits: { ...local.hits, ...remote.hits },
    pad: Boolean(local.pad || remote.pad),
    start: local.start ?? remote.start ?? null,
    end: local.end ?? remote.end ?? null,
  };
}
