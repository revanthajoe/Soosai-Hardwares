import { Link } from 'react-router-dom';
import { useSeo } from '../hooks/useSeo';

function NotFoundPage() {
  useSeo({ title: 'Page not found | Soosai Hardwares', noindex: true });
  return (
    <div className="container page-gap">
      <section className="panel">
        <h1>Page Not Found</h1>
        <p>The page you requested does not exist.</p>
        <Link to="/" className="button-link">Go Home</Link>
      </section>
    </div>
  );
}

export default NotFoundPage;
