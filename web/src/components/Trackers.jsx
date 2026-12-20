import { useEffect, useState } from 'react';
import { usd, num, short } from '../lib/format.js';
import { useSaved } from '../lib/saved.js';
import { Avatar, Age, EXPLORER } from './bits.jsx';
import { Star } from './Star.jsx';

const RPC = 'https://rpc.monad.xyz';
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a.trim());

async function monBalance(address) {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [address, 'latest'] }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = await r.json();
  return j.result ? Number(BigInt(j.result) / 10n ** 14n) / 1e4 : null;
}

function WalletLink({ address }) {
  return (
    <a href={`${EXPLORER}/address/${address}`} target="_blank" rel="noreferrer noopener" className="mono">
      {short(address)}
    </a>
  );
}

function WatchButton({ address }) {
  const [, ws] = useSaved('wallets');
  const on = ws.has(address);
  return (
    <button type="button" className={`btn btn-ghost btn-xs ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => (on ? ws.remove(address) : ws.add({ address }))}>
      {on ? 'Watching' : 'Watch'}
    </button>
  );
}

/** Wallets the visitor watches: MON balance (Monad RPC) and their buys seen in the whale / big-buy lists. */
function Watched({ whales, bigBuys }) {
  const [list, ws] = useSaved('wallets');
  const [input, setInput] = useState('');
  const [bal, setBal] = useState({});
  const key = list.map((w) => w.address).join(',');
  useEffect(() => {
    if (!key) return;
    let stop = false;
    const run = async () => {
      const out = {};
      for (const a of key.split(',')) out[a] = await monBalance(a).catch(() => null);
      if (!stop) setBal(out);
    };
    run();
    const id = setInterval(run, 60_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [key]);
  const add = (e) => {
    e.preventDefault();
    if (!isAddr(input)) return;
    ws.add({ address: input.trim() });
    setInput('');
  };
  return (
    <div className="trk-card">
      <h3>Your watched wallets</h3>
      <form className="trk-add" onSubmit={add}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="0x wallet address" aria-label="Wallet address to watch" spellCheck="false" />
        <button type="submit" className="btn btn-primary btn-xs" disabled={!isAddr(input)}>Watch</button>
      </form>
      {list.length ? (
        <ul className="trk-rows">
          {list.map((w) => {
            const whale = whales.find((x) => x.wallet === w.address);
            const buys = bigBuys.filter((b) => b.buyer === w.address);
            return (
              <li key={w.address}>
                <WalletLink address={w.address} />
                <span>{bal[w.address] != null ? `${num(bal[w.address])} MON` : '…'}</span>
                <span className="trk-dim">{whale ? `bought ${usd(whale.usd)} today (${whale.tokens.map((t) => '$' + t.symbol).join(' ')})` : buys.length ? `big buy ${usd(buys[0].usd)}` : 'no big buys seen today'}</span>
                <button type="button" className="chip-x" aria-label="Stop watching" onClick={() => ws.remove(w.address)}>×</button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="trk-dim">Add a wallet (a dev, a whale, a friend) to see its MON balance and its big buys.</p>
      )}
    </div>
  );
}

const PERIODS = [
  { id: 'h1', label: 'Last hour', unit: 'trades' },
  { id: 'h24', label: '24 hours', unit: 'trades' },
  { id: 'd7', label: '7 days', unit: 'volume' },
  { id: 'd30', label: '30 days', unit: 'volume' },
];

function Social({ s }) {
  return (
    <span className="trk-soc">
      {s.twitter && <a href={s.twitter} target="_blank" rel="noreferrer noopener" title="X / Twitter">𝕏</a>}
      {s.telegram && <a href={s.telegram} target="_blank" rel="noreferrer noopener" title="Telegram">TG</a>}
      {s.website && <a href={s.website} target="_blank" rel="noreferrer noopener" title="Website">Web</a>}
    </span>
  );
}

/** Wallet trackers (whale buyers, watched wallets) and the meme buzz board (activity by period, 7-day trend). */
export function Trackers({ feed, buzz }) {
  const whales = feed?.whales ?? [];
  const bigBuys = feed?.top?.bigBuys ?? [];
  const tokens = (buzz?.tokens ?? []).filter((t) => t.meme);
  return (
    <section className="trk" aria-labelledby="trk-title">
      <div className="tm-head">
        <h2 id="trk-title">Trackers</h2>
        <p className="tm-note">Whale wallets and meme activity across Monad, measured on-chain. Refreshes every few minutes, even when the Zero2Hero server is off.</p>
      </div>
      <div className="trk-grid">
        <div className="trk-card">
          <h3>Whale wallets · 24h</h3>
          {whales.length ? (
            <table className="trk-table">
              <thead><tr><th>Wallet</th><th>Bought</th><th>Buys</th><th>Tokens</th><th>Last</th><th /></tr></thead>
              <tbody>
                {whales.slice(0, 10).map((w) => (
                  <tr key={w.wallet}>
                    <td><WalletLink address={w.wallet} /></td>
                    <td><b>{usd(w.usd)}</b></td>
                    <td>{w.trades}</td>
                    <td>{w.tokens.map((t) => '$' + t.symbol).join(' ')}</td>
                    <td><Age ms={w.lastTs} /></td>
                    <td><WatchButton address={w.wallet} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="trk-dim">{feed ? 'No buys of $250+ in the top memes today yet.' : 'Loading…'}</p>
          )}
          <p className="trk-foot">Biggest buyers of the top 5 memes today (single buys of $250+).</p>
        </div>
        <Watched whales={whales} bigBuys={bigBuys} />
        <div className="trk-card trk-wide">
          <h3>Meme buzz · most active</h3>
          <div className="trk-periods">
            {PERIODS.map((p) => {
              const lead = buzz?.periods?.[p.id] ?? [];
              return (
                <div key={p.id} className="trk-period">
                  <h4>{p.label}</h4>
                  {lead.length ? (
                    <ol>
                      {lead.slice(0, 3).map((x, i) => (
                        <li key={x.address} className={i === 0 ? 'king' : ''}>
                          {i === 0 && <span className="crown" aria-label="Most active">👑</span>}
                          <Avatar token={x} size={20} />
                          <span className="sym">${x.symbol}</span>
                          <span className="trk-dim">{p.unit === 'volume' ? usd(x.value) : `${num(x.value)} trades`}</span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="trk-dim">{buzz ? 'No data' : 'Loading…'}</p>
                  )}
                </div>
              );
            })}
          </div>
          {tokens.length > 0 && (
            <table className="trk-table">
              <thead><tr><th>Meme</th><th>Vol 24h</th><th>Vol 7d</th><th title="Direction of daily volume over the last 7 days (least-squares slope, % of the average per day). A past trend, not a forecast.">7-day trend</th><th>Socials</th><th /></tr></thead>
              <tbody>
                {tokens.map((t) => (
                  <tr key={t.address}>
                    <td><Avatar token={t} size={20} /> <span className="sym">${t.symbol}</span></td>
                    <td>{usd(t.vol24)}</td>
                    <td>{usd(t.vol7d)}</td>
                    <td>{t.trend7d == null ? '–' : <span className={t.trend7d >= 0 ? 'up' : 'down'}>{t.trend7d >= 0 ? '▲' : '▼'} {Math.abs(t.trend7d)}%/day</span>}</td>
                    <td><Social s={t.socials} /></td>
                    <td><Star token={t} size={14} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="trk-foot">Activity is on-chain trades and volume. X / Twitter mention counts aren't shown: X offers no free way to read them.</p>
        </div>
      </div>
    </section>
  );
}
