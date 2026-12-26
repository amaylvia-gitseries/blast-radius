import { createRoot } from 'react-dom/client';
import '@stellar/design-system/build/styles.min.css';
import './styles.css';
import App from './App.jsx';

// Dark is the default. The theme switch in the top bar remembers a change.
try {
  if (!localStorage.getItem('stellarTheme:blastRadius')) localStorage.setItem('stellarTheme:blastRadius', 'sds-theme-dark');
} catch {
  // Storage can be blocked; the page still renders in the dark theme set on <body>.
}

createRoot(document.getElementById('root')).render(<App />);
