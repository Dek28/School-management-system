import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import App from './App.jsx';
import { registerServiceWorker } from './pwa/serviceWorker.js';
import './index.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

// Production only: development keeps no service worker, so code changes are never stale.
if (import.meta.env.PROD) registerServiceWorker();
