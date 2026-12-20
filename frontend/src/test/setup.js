import { configure } from '@testing-library/react';
// IndexedDB for Dexie in jsdom.
import 'fake-indexeddb/auto';

// The first render of a page can take over a second when many test files run at once.
configure({ asyncUtilTimeout: 4000 });
