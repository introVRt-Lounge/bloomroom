import React from 'react';
import { createRoot } from 'react-dom/client';
import { HeroUIProvider, ToastProvider } from '@heroui/react';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles.css';

const container = document.getElementById('root');
const root = createRoot(container!);

/* The theme from GET /config replaces this one (see App.tsx). */
document.documentElement.classList.add('dark', 'theme-bloomroom');

root.render(
  <React.StrictMode>
    <HeroUIProvider>
      <ToastProvider placement="top-center" toastOffset={16} />
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </HeroUIProvider>
  </React.StrictMode>
);
