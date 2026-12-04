import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

// Minta browser agar tidak mudah menghapus data lokal (IndexedDB). Hasilnya diabaikan.
navigator.storage?.persist?.()?.catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
