import { Component, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// Decorative animations pause while the tab is hidden (styles.css: .tab-hidden). A class on <html>, so no
// React state changes and nothing re-renders.
const syncHidden = () => document.documentElement.classList.toggle('tab-hidden', document.hidden);
document.addEventListener('visibilitychange', syncHidden);
syncHidden();

// Last line of defence: an error while rendering (bad data from a source, corrupt saved filters) would
// otherwise leave a blank page on every load. Show what happened and a way out instead.
class Crashed extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    console.error('[zero2hero] page crashed', error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    const resetSaved = () => {
      try {
        for (const k of ['monking.settings.v1', 'monking.hits.v1']) localStorage.removeItem(k);
      } catch {}
      location.reload();
    };
    return (
      <div className="boot" role="alert">
        <p className="boot-name">Zero2Hero</p>
        <p className="boot-msg">Something went wrong showing the radar.</p>
        <p className="boot-msg">
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
            Reload
          </button>{' '}
          <button type="button" className="btn btn-ghost" onClick={resetSaved}>
            Reset my saved filters and pins
          </button>
        </p>
      </div>
    );
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Crashed>
      <App />
    </Crashed>
  </StrictMode>,
);
