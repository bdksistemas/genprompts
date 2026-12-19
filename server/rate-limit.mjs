// Cubetas con nombre, en memoria (un solo proceso). ponytail: si hay varias instancias, mover a la base.
export function createRateLimiter(limits) {
  const buckets = new Map();
  let lastSweep = Date.now();

  return function hit(name, key) {
    const limit = limits[name];
    if (!limit) {
      return false;
    }
    const now = Date.now();
    if (now - lastSweep > 60_000) {
      lastSweep = now;
      for (const [id, bucket] of buckets) {
        if (bucket.resetAt <= now) {
          buckets.delete(id);
        }
      }
    }
    const id = `${name}:${key}`;
    const bucket = buckets.get(id);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(id, { count: 1, resetAt: now + 60_000 });
      return false;
    }
    bucket.count += 1;
    return bucket.count > limit;
  };
}
