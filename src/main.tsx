import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { keepOffline } from './offline';
import { BandStatus } from './ui/headband';
import { Journal } from './ui/journal';
import { Lab } from './ui/lab';
import { Practice } from './ui/practice';
import { Report } from './ui/report';
import { FitCheck, Session } from './ui/session';
import { Settings } from './ui/settings';
import { engine, fitting, records, route, type Page } from './ui/state';
import './styles.css';

const LINKS: { page: Page; name: string }[] = [
  { page: 'practice', name: 'Practice' },
  { page: 'journal', name: 'Journal' },
  { page: 'lab', name: 'Lab' },
  { page: 'settings', name: 'Settings' },
];

function App() {
  const { page, id } = route.value;
  const session = engine.value;
  const busy = session !== null;
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [busy]);

  if (session) return <Session session={session} />;
  if (fitting.value) return <FitCheck />;
  const record = page === 'journal' && id ? records.value.find((r) => r.id === id) : undefined;
  return (
    <>
      <div class="top">
        <a class="brand" href="#practice">Dipper</a>
        <nav aria-label="Pages">
          {LINKS.map((l) => <a key={l.page} href={`#${l.page}`} aria-current={l.page === page ? 'page' : undefined}>{l.name}</a>)}
        </nav>
        <BandStatus />
      </div>
      {page === 'practice' && <Practice />}
      {page === 'journal' && (record ? <Report record={record} /> : <Journal />)}
      {page === 'lab' && <Lab />}
      {page === 'settings' && <Settings />}
    </>
  );
}

render(<App />, document.getElementById('app')!);
keepOffline();
