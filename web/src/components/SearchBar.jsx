import { useEffect, useMemo, useRef, useState } from 'react';
import { searchTokens } from '../lib/dexscreener.js';
import { usd } from '../lib/format.js';
import { Avatar, Price, EXPLORER } from './bits.jsx';
import { Star } from './Star.jsx';
import { Change } from './Change.jsx';

const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a.trim());

/** Search any Monad token by name, ticker or contract address: tracked tokens first, then DexScreener. */
export function SearchBar({ tokens }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState({ q: '', list: [], busy: false, error: false });
  const box = useRef(null);

  // Tokens this page already tracks, matched instantly.
  const local = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    const out = [];
    for (const t of Object.values(tokens)) {
      if (t.address === s || t.symbol?.toLowerCase().startsWith(s) || t.name?.toLowerCase().includes(s)) out.push(t);
      if (out.length >= 5) break;
    }
    return out;
  }, [q, tokens]);

  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) return setRemote({ q: s, list: [], busy: false, error: false });
    setRemote((r) => ({ ...r, busy: true }));
    const id = setTimeout(async () => {
      try {
        const list = await searchTokens(s);
        setRemote({ q: s, list: list.slice(0, 12), busy: false, error: false });
      } catch {
        setRemote({ q: s, list: [], busy: false, error: true });
      }
    }, isAddr(s) ? 0 : 300);
    return () => clearTimeout(id);
  }, [q]);

  useEffect(() => {
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const seen = new Set(local.map((t) => t.address));
  const results = [...local.map((t) => ({ ...t, vol24: t.vol?.h24, liqUsd: t.liquidityUsd, change24: t.priceChange?.h24, tracked: true })), ...remote.list.filter((t) => !seen.has(t.address))];
  const show = open && q.trim().length >= 2;

  return (
    <div className="search" ref={box} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <svg className="search-ico" viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">
        <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="m13 13 4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        value={q}
        placeholder="Search token, ticker or 0x address"
        aria-label="Search Monad tokens"
        spellCheck="false"
        autoComplete="off"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => e.key === 'Escape' && (setOpen(false), e.currentTarget.blur())}
      />
      {show && (
        <div className="search-pop" role="listbox" aria-label="Search results">
          {results.length ? (
            results.map((t) => (
              <div className="sr" role="option" aria-selected="false" key={t.address}>
                <Avatar token={t} size={30} />
                <div className="sr-id">
                  <a href={t.url || `https://dexscreener.com/monad/${t.address}`} target="_blank" rel="noreferrer noopener" className="sr-name">
                    {t.name || 'Unnamed'}
                  </a>
                  <span className="sr-sub">
                    <span className="sym">${t.symbol || '???'}</span>
                    {t.tracked && <span className="sr-tag">tracked</span>}
                    {t.dex && <span className="sr-dex">{t.dex}</span>}
                  </span>
                </div>
                <div className="sr-num">
                  <span className="sr-price"><Price value={t.priceUsd} /></span>
                  <Change value={t.change24} />
                </div>
                <dl className="sr-stats">
                  <div><dt>Vol 24h</dt><dd>{usd(t.vol24)}</dd></div>
                  <div><dt>Liq</dt><dd>{usd(t.liqUsd)}</dd></div>
                  <div><dt>MC</dt><dd>{usd(t.mcapUsd)}</dd></div>
                </dl>
                <a className="sr-scan" href={`${EXPLORER}/token/${t.address}`} target="_blank" rel="noreferrer noopener" title="Open in explorer">Scan</a>
                <Star token={t} />
              </div>
            ))
          ) : (
            <p className="sr-empty">{remote.busy ? 'Searching…' : remote.error ? 'Search is busy, try again in a moment.' : 'No Monad token found.'}</p>
          )}
        </div>
      )}
    </div>
  );
}
