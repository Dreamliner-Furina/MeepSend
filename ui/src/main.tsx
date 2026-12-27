// SPDX-License-Identifier: GPL-2.0-only
import '@fontsource-variable/noto-sans-sc';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/app.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
