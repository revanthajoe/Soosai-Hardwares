import { Link } from 'react-router-dom';
import { BUSINESS, fullAddress } from '../../seo/copy';

function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div>
          <h4>{BUSINESS.name}</h4>
          <p>Your neighborhood materials and tools partner.</p>
          <p>
            <Link to="/">Home</Link> · <Link to="/products">All products</Link>
          </p>
        </div>
        <div>
          <h4>Contact</h4>
          <p>Phone: {BUSINESS.telephoneDisplay}</p>
          <p>Address: {fullAddress()}</p>
        </div>
      </div>
    </footer>
  );
}

export default Footer;
