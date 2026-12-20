// Simple per-endpoint rate limiter (requests per minute) with a FIFO queue.
export class Limiter {
  constructor(perMinute) {
    this.interval = 60_000 / perMinute;
    this.next = 0;
  }
  async take() {
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + this.interval;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }
}

export async function getJson(url, { timeout = 10_000, headers = {} } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { accept: 'application/json', 'user-agent': 'Zero2Hero/0.1', ...headers } });
    if (r.status === 429) throw Object.assign(new Error('rate limited'), { status: 429 });
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
