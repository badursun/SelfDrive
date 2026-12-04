import './i18n.tsx';
import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { AuthGate } from './AuthGate.tsx';
import { Splash } from './components/Splash.tsx';
import { ConfirmProvider, TooltipProvider } from './components/ui.tsx';
import { initTheme } from './theme.ts';

initTheme();

createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <ConfirmProvider>
      <AuthGate />
      <Splash />
    </ConfirmProvider>
  </TooltipProvider>,
);
