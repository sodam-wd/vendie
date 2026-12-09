import { api, onDatabaseVersionChange, onExternalChange } from '../api';
import type { StorageEvents } from '../features/api/dbStatus';
import { VendieApp } from './VendieApp';

const events: StorageEvents = { onDatabaseVersionChange, onExternalChange };

/** All data lives in this browser, so the same api is used in dev and production. */
export function App() {
  return <VendieApp api={api} events={events} />;
}
