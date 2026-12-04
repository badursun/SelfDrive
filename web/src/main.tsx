import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { AuthGate } from './AuthGate.tsx';
import { initTheme } from './theme.ts';

initTheme();
import { ConfirmProvider, TooltipProvider } from './components/ui.tsx';

createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <ConfirmProvider>
      <AuthGate />
    </ConfirmProvider>
  </TooltipProvider>,
);
