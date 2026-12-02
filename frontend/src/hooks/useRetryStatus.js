import { useEffect, useState } from 'react';
import { subscribeRetry } from '../services/api';

/**
 * Reports when the API layer is retrying a GET (e.g. Render waking up), so the
 * UI can explain the wait instead of looking frozen.
 * Returns null normally, or { attempt, maxAttempts } while retrying.
 */
export function useRetryStatus() {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    return subscribeRetry((event) => {
      if (event.type === 'retry') {
        setStatus({ attempt: event.attempt, maxAttempts: event.maxAttempts });
      } else if (event.type === 'settled') {
        setStatus(null);
      }
    });
  }, []);

  return status;
}
