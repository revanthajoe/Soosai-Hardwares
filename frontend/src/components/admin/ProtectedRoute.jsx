import { Navigate, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { auth } from '../../services/auth';
import { api } from '../../services/api';
import { useSeo } from '../../hooks/useSeo';

function ProtectedRoute({ children }) {
  const location = useLocation();
  const [status, setStatus] = useState('checking'); // 'checking' | 'ok' | 'denied'
  useSeo({ noindex: true });

  useEffect(() => {
    if (!auth.isLoggedIn()) {
      setStatus('denied');
      return;
    }

    // Verify the stored token with the server (an authenticated endpoint) -
    // /health is public and would accept any garbage token.
    api.verifySession()
      .then(() => setStatus('ok'))
      .catch((error) => {
        // A cold-start/network failure doesn't prove the token is bad; keep
        // the session and let the admin retry rather than logging them out.
        if (error?.isColdStart) {
          setStatus('ok');
          return;
        }
        auth.clearSession();
        setStatus('denied');
      });
  }, []);

  if (status === 'checking') {
    return <div className="container page-gap" style={{ textAlign: 'center', padding: '4rem' }}>Verifying session...</div>;
  }

  if (status === 'denied') {
    return <Navigate to="/admin/login" replace state={{ from: location }} />;
  }

  return children;
}

export default ProtectedRoute;
