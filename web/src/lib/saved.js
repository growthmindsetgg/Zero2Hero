import { useCallback, useSyncExternalStore } from 'react';

// Lists kept in this browser (localStorage), shared by every component and synced across tabs:
//   wishlist  tokens the visitor starred   [{ address, symbol, name, image }]
//   wallets   wallets the visitor watches  [{ address, label }]
const isAddr = (a) => typeof a === 'string' && /^0x[0-9a-f]{40}$/.test(a);
function store(key, max) {
  let cache = null;
  const subs = new Set();
  const read = () => {
    if (cache) return cache;
    try {
      const v = JSON.parse(localStorage.getItem(key) || '[]');
      cache = Array.isArray(v) ? v.filter((x) => isAddr(x?.address)).slice(0, max) : [];
    } catch {
      cache = [];
    }
    return cache;
  };
  const write = (list) => {
    cache = list.slice(0, max);
    try {
      localStorage.setItem(key, JSON.stringify(cache));
    } catch {
      /* storage full or blocked: keep it for this visit */
    }
    subs.forEach((f) => f());
  };
  addEventListener('storage', (e) => {
    if (e.key === key) {
      cache = null;
      subs.forEach((f) => f());
    }
  });
  const subscribe = (f) => {
    subs.add(f);
    return () => subs.delete(f);
  };
  return { read, write, subscribe };
}

const stores = { wishlist: store('monking.wishlist', 60), wallets: store('monking.wallets', 30) };

/** [list, { has, toggle, add, remove }] for one saved list. */
export function useSaved(name) {
  const s = stores[name];
  const list = useSyncExternalStore(s.subscribe, s.read);
  const has = useCallback((a) => s.read().some((x) => x.address === String(a).toLowerCase()), [s]);
  const add = useCallback((item) => {
    const address = String(item.address || '').toLowerCase();
    if (!isAddr(address) || s.read().some((x) => x.address === address)) return;
    const clean = { address };
    for (const k of ['symbol', 'name', 'label']) if (typeof item[k] === 'string') clean[k] = item[k].slice(0, 48);
    if (typeof item.image === 'string' && /^https:\/\//.test(item.image)) clean.image = item.image.slice(0, 512);
    s.write([clean, ...s.read()]);
  }, [s]);
  const remove = useCallback((a) => s.write(s.read().filter((x) => x.address !== String(a).toLowerCase())), [s]);
  const toggle = useCallback((item) => (has(item.address) ? remove(item.address) : add(item)), [has, add, remove]);
  return [list, { has, add, remove, toggle }];
}
