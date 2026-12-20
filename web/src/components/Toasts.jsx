import { useEffect } from 'react';
import { Avatar, PadBadge, links } from './bits.jsx';
import { usd } from '../lib/format.js';

const TITLE = {
  graduated: 'Graduated from the bonding curve',
  migrated: 'Migrated to a DEX',
  dex_paid: 'DexScreener paid',
  hit: 'Cleared your filters',
  hit_upgrade: 'Levelled up a tier',
  smart: 'Zero2Hero pick',
  s_tier: 'S tier hit! Hero rank',
  big_buy: 'Big buy on a top meme',
  dev_buy: 'Dev is buying',
  dev_sell: 'Dev is selling',
  dev_transfer: 'Dev moved tokens',
};

// Sparks thrown out when a toast lands. A plain launch toast stays quiet; S tier gets the biggest burst.
const SPARKS = { launch: 0, s_tier: 14 };
const sparkCount = (variant) => SPARKS[variant] ?? 8;

// `onClose(id)` must be stable (useCallback): the close timer restarts whenever it changes.
function Toast({ toast, launchpads, onClose, onView }) {
  const { id, ttl } = toast;
  useEffect(() => {
    const timer = setTimeout(() => onClose(id), ttl);
    return () => clearTimeout(timer);
  }, [id, ttl, onClose]);
  const t = toast.token;
  const l = t ? links(t, launchpads) : null;
  const sparks = sparkCount(toast.variant);
  return (
    <li className={`toast toast-${toast.variant}`} role="status">
      {sparks > 0 && (
        <span className="toast-burst" aria-hidden="true">
          <span className="burst-ring" />
          {Array.from({ length: sparks }, (_, i) => (
            <i key={i} style={{ '--a': `${(360 / sparks) * i + (i % 2) * 9}deg`, '--d': `${(i % 3) * 60}ms` }} />
          ))}
        </span>
      )}
      <div className="toast-card">
        <span className="toast-disco" aria-hidden="true" />
        <div className="toast-inner">
          <span className="toast-glow" aria-hidden="true" />
          <span className="toast-shine" aria-hidden="true" />
          {t && <Avatar token={t} size={36} />}
          <div className="toast-body">
        <p className="toast-title">{TITLE[toast.variant] ?? toast.variant}</p>
        <p className="toast-token">
          <strong>{t?.name ?? toast.name ?? 'Token'}</strong> <span className="sym">${t?.symbol ?? toast.symbol}</span>
        </p>
        <p className="toast-meta">
          <PadBadge id={t?.launchpad ?? toast.launchpad} launchpads={launchpads} />
          {toast.detail && <span>{toast.detail}</span>}
          {t?.mcapUsd != null && <span>MC {usd(t.mcapUsd)}</span>}
          {t?.sim && <span className="tag tag-demo">Demo</span>}
        </p>
        <p className="toast-actions">
          {toast.pinned && (
            <button type="button" className="link" onClick={() => onView(toast.address)}>
              Show row
            </button>
          )}
          {l && (
            <a href={l.dex} target="_blank" rel="noreferrer">
              DexScreener
            </a>
          )}
          {l?.pad && (
            <a href={l.pad} target="_blank" rel="noreferrer">
              Launchpad
            </a>
          )}
        </p>
          </div>
        </div>
        <button type="button" className="toast-x" onClick={() => onClose(id)} aria-label="Close notification">
          ×
        </button>
      </div>
    </li>
  );
}

const showRow = (addr) => document.getElementById(`hit-${addr}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

export function Toasts({ toasts, launchpads, onClose }) {
  return (
    <ol className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} launchpads={launchpads} onClose={onClose} onView={showRow} />
      ))}
    </ol>
  );
}
