import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import ProductList from '../components/catalog/ProductList';
import Loader from '../components/common/Loader';
import Alert from '../components/common/Alert';
import ReviewsSection from '../components/ReviewsSection';
import AdsSection from '../components/AdsSection';
import WhatsAppOrderModal from '../components/WhatsAppOrderModal';
import { useShoppingLists } from '../hooks/useShoppingLists';
import CategoryLinks from '../components/catalog/CategoryLinks';
import { useSeo, SITE_URL } from '../hooks/useSeo';
import {
  BUSINESS,
  HOME_DESCRIPTION,
  HOME_H1,
  HOME_TITLE,
  businessJsonLd,
  fullAddress,
  websiteJsonLd,
} from '../seo/copy';

const HOME_JSON_LD = [businessJsonLd(SITE_URL), websiteJsonLd(SITE_URL)];

function HomePage() {
  useSeo({
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    path: '/',
    jsonLd: HOME_JSON_LD,
  });
  const [featuredProducts, setFeaturedProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [modalItems, setModalItems] = useState([]);
  const { wishlistIds, compareIds, toggleWishlist, toggleCompare, addToCart } = useShoppingLists();

  useEffect(() => {
    const load = async () => {
      try {
        const response = await api.getProducts('?featured=true');
        setFeaturedProducts((response.data || []).slice(0, 6));
      } catch (err) {
        setError(err.message || 'Failed to load featured products.');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, []);

  return (
    <div className="container page-gap">
      <section className="hero-banner">
        <p className="kicker">Hardware made easy</p>
        <h1>{HOME_H1}</h1>
        <p>
          {BUSINESS.name}, on Bypass Road in Manimoortheeswaram, {BUSINESS.locality}, stocks hardware,
          paints and building materials. Browse by category and enquire or order directly over WhatsApp.
        </p>
        <div className="hero-actions">
          <Link to="/products" className="button-link">
            Browse Products
          </Link>
          <Link to="/admin/login" className="button-link ghost-link">
            Admin Access
          </Link>
        </div>
      </section>

      <AdsSection />

      <section className="panel">
        <CategoryLinks />
      </section>

      <section className="panel">
        <div className="toolbar">
          <h2>Featured Products</h2>
        </div>

        {loading ? <Loader text="Loading featured products..." /> : null}
        {error ? <Alert type="error">{error}</Alert> : null}
        {!loading && !error ? (
          <ProductList
            products={featuredProducts}
            wishlistIds={wishlistIds}
            compareIds={compareIds}
            canCompare={compareIds.length < 3}
            onToggleWishlist={toggleWishlist}
            onToggleCompare={toggleCompare}
            onAddToCart={addToCart}
            onOrderWhatsApp={(product, qty = 1) => {
              setModalItems([{ id: product.id, qty, product }]);
              setOrderModalOpen(true);
            }}
          />
        ) : null}
      </section>

      <section className="panel store-panel">
        <div className="toolbar store-panel-header">
          <h2>Visit Our Store</h2>
        </div>
        <div className="store-panel-body">
          <p style={{ marginBottom: '1rem' }}>
            {fullAddress()}
          </p>
          <iframe
            src="https://maps.google.com/maps?q=Soosai+Hardwares,+15,+Bypass+Rd,+Tirunelveli,+Tamil+Nadu&t=&z=15&ie=UTF8&iwloc=&output=embed"
            width="100%"
            height="400"
            style={{ border: 0, borderRadius: '8px' }}
            allowFullScreen=""
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            title="Store Location"
          ></iframe>
        </div>
      </section>

      <ReviewsSection targetId="shop" title="What our customers say about Soosai Hardwares" />

      <WhatsAppOrderModal
        isOpen={orderModalOpen}
        onClose={() => setOrderModalOpen(false)}
        items={modalItems}
      />
    </div>
  );
}

export default HomePage;
