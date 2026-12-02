import { Link } from 'react-router-dom';

function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div>
          <h4>Soosai Hardwares</h4>
          <p>Your neighborhood materials and tools partner.</p>
          <p>
            <Link to="/">Home</Link> · <Link to="/products">All products</Link>
          </p>
        </div>
        <div>
          <h4>Contact</h4>
          <p>Phone: +91 98421 23380</p>
          <p>Address: 15, Bypass Rd, opposite KR Fuels, Gomathy Nagar, Manimoortheeswaram, Tirunelveli, Tamil Nadu 627001</p>
        </div>
      </div>
    </footer>
  );
}

export default Footer;
