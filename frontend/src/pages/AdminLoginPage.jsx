import { useSeo } from '../hooks/useSeo';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { auth } from '../services/auth';
import Alert from '../components/common/Alert';

function AdminLoginPage() {
  useSeo({ title: 'Admin login | Soosai Hardwares', noindex: true });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/admin/dashboard';

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setLoading(true);

    // Clear any stale session before attempting login
    auth.clearSession();

    try {
      const response = await api.login({ username, password });
      if (response.success && response.data?.token) {
        auth.setSession(response.data.token, response.data.user);
        navigate(from, { replace: true });
      } else {
        setError('Login failed. Please check your credentials.');
      }
    } catch (err) {
      setError(err.message || 'Login failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="container page-gap narrow">
      <form className="panel" onSubmit={handleSubmit}>
        <h1>Admin Login</h1>
        <label htmlFor="username">Username</label>
        <input id="username" value={username} onChange={(e) => setUsername(e.target.value)} required />

        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />

        <button type="submit" disabled={loading}>
          {loading ? 'Signing in...' : 'Sign In'}
        </button>

        {error ? <Alert type="error">{error}</Alert> : null}
      </form>
    </div>
  );
}

export default AdminLoginPage;
