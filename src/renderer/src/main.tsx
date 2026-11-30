import '@fontsource-variable/instrument-sans/wdth.css';
import '@fontsource-variable/jetbrains-mono';
import './styles/tokens.css';
import './styles/base.css';
import './styles/kit.css';
import './styles/app.css';
import './styles/shell.css';
import './styles/convo.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { connect, VIEWS, type View } from './lib/store';

async function boot() {
  // Plain browser (dev / screenshots): install the fake API. Electron always has the bridge,
  // so this chunk is never loaded there.
  if (!window.overclock) await import('./lib/mock');
  const root = createRoot(document.getElementById('root')!);
  root.render(<App />);
  const v = new URLSearchParams(location.search).get('view') as View | null;
  await connect(v && VIEWS.includes(v) ? v : undefined);
}

void boot();
