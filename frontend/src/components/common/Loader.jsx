import { useRetryStatus } from '../../hooks/useRetryStatus';

function Loader({ text = 'Loading...' }) {
  const retry = useRetryStatus();
  const message = retry
    ? `Server is waking up… retrying (${retry.attempt}/${retry.maxAttempts})`
    : text;

  return (
    <div className="panel" style={{ textAlign: 'center', padding: '2rem' }} role="status" aria-live="polite">
      <div className="loader-spinner"></div>
      <p className="muted" style={{ marginTop: '0.5rem' }}>{message}</p>
    </div>
  );
}

export default Loader;
