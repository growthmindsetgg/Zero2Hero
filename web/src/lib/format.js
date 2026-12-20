export function usd(n, { compact = true } = {}) {
  if (n == null || !Number.isFinite(n)) return '–';
  if (!compact) return '$' + Math.round(n).toLocaleString('en-US');
  const a = Math.abs(n);
  if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e7 ? 1 : 2) + 'M';
  if (a >= 1e3) return '$' + (n / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'k';
  if (a >= 1) return '$' + n.toFixed(0);
  if (a === 0) return '$0';
  return '$' + n.toPrecision(2);
}

export function num(n) {
  if (n == null || !Number.isFinite(n)) return '–';
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (a >= 1e4) return (n / 1e3).toFixed(0) + 'k';
  if (a >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(Math.round(n));
}

export function price(n) {
  if (n == null || !Number.isFinite(n) || n === 0) return '–';
  if (n >= 1) return '$' + n.toFixed(2);
  const s = n.toFixed(20);
  const m = s.match(/^0\.(0*)(\d{1,4})/);
  if (!m) return '$' + n.toPrecision(3);
  const zeros = m[1].length;
  if (zeros >= 4) return { zeros, digits: m[2] }; // rendered as 0.0₄1234
  return '$' + n.toPrecision(3);
}

export function age(ms, now = Date.now()) {
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  if (h < 48) return h + 'h ' + (m % 60) + 'm';
  return Math.floor(h / 24) + 'd';
}

export function short(addr) {
  return addr ? addr.slice(0, 6) + '…' + addr.slice(-4) : '';
}

export function multiple(x) {
  if (!Number.isFinite(x) || x <= 0) return '';
  if (x >= 100) return Math.round(x) + '×';
  if (x >= 10) return x.toFixed(0) + '×';
  return x.toFixed(1) + '×';
}

/** Deterministic hue from an address, for identicon avatars. */
export function hueOf(addr = '') {
  let h = 0;
  for (let i = 2; i < Math.min(addr.length, 14); i++) h = (h * 31 + addr.charCodeAt(i)) % 360;
  return h;
}
