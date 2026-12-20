import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { readTimetable } from './localTimetable.js';

/** The downloaded timetable and calendar, updating whenever a synchronisation changes them. */
export function useTimetable() {
  const { db } = useOffline();
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(() => readTimetable(db)).subscribe({ next: setData, error: () => {} });
    return () => sub.unsubscribe();
  }, [db]);
  return data;
}
