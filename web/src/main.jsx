import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// Decorative animations pause while the tab is hidden (styles.css: .tab-hidden). A class on <html>, so no
// React state changes and nothing re-renders.
const syncHidden = () => document.documentElement.classList.toggle('tab-hidden', document.hidden);
document.addEventListener('visibilitychange', syncHidden);
syncHidden();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
