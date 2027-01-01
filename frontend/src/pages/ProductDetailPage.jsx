import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../services/api';
import Loader from '../components/common/Loader';
import Alert from '../components/common/Alert';
import ReviewsSection from '../components/ReviewsSection';
import WhatsAppOrderModal from '../components/WhatsAppOrderModal';
import { toMediaUrl } from '../services/media';
import { useShoppingLists } from '../hooks/useShoppingLists';
import { useSeo, SITE_URL } from '../hooks/useSeo';
import Breadcrumbs from '../components/common/Breadcrumbs';
import {
  BUSINESS,
  breadcrumbJsonLd,
  productDescription,
  productJsonLd,
  productLabel,
  productTrail,
} from '../seo/copy';
import { Link } from 'react-router-dom';

function ProductDetailPage() {
  const { id } = useParams();
  const [product, setProduct] = useState(null);
  const [qty, setQty] = useState(1);
  const { wishlistIds, toggleWishlist, addToCart } = useShoppingLists();
  const [selectedImage, setSelectedImage] = useState('');
  // Populated by ReviewsSection below, which already fetches this list — the
  // page used to fetch it a second time purely to show the average.
  const [reviewStats, setReviewStats] = useState({ count: 0, averageRating: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [orderModalOpen, setOrderModalOpen] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const response = await api.getProductById(id);
        setProduct(response.data);
      } catch (err) {
        setError(err.message || 'Failed to load product.');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, [id]);

  // Per-product head. The serverless /api/product function ships the same
  // tags and JSON-LD in the raw HTML for crawlers; this keeps client-side
  // navigation identical. A missing product is marked noindex.
  const trail = useMemo(() => (product ? productTrail(product) : []), [product]);
  const productSchema = useMemo(() => {
    if (!product) return undefined;
    return [
      productJsonLd(product, SITE_URL, product.image ? toMediaUrl(product.image) : null),
      breadcrumbJsonLd(trail, SITE_URL),
    ];
  }, [product, trail]);

  useSeo({
    title: product ? `${product.name} | ${BUSINESS.name}` : undefined,
    description: product ? productDescription(product) : undefined,
    path: product ? `/products/${product.id}` : undefined,
    noindex: !loading && !product,
    jsonLd: productSchema,
  });

  // Related products from the same category (internal linking). Best effort:
  // a failure just means no related list, never an error state.
  const [related, setRelated] = useState([]);
  useEffect(() => {
    if (!product?.categoryId) return undefined;
    let active = true;
    api
      .getProducts(`?category=${product.categoryId}&limit=7`)
      .then((res) => {
        if (active) setRelated((res.data || []).filter((item) => item.id !== product.id).slice(0, 6));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [product?.id, product?.categoryId]);

  const galleryImages = useMemo(() => {
    if (!product) return [];
    const images = [];

    if (product.image) images.push(product.image);

    const extra = product.gallery || product.images || product.imageGallery || [];
    if (Array.isArray(extra)) {
      images.push(...extra);
    } else if (typeof extra === 'string') {
      images.push(...extra.split(',').map((item) => item.trim()).filter(Boolean));
    }

    return Array.from(new Set(images));
  }, [product]);

  useEffect(() => {
    if (!galleryImages.length) {
      setSelectedImage('');
      return;
    }
    setSelectedImage((current) => current || galleryImages[0]);
  }, [galleryImages]);

  const isWishlisted = wishlistIds.includes(product?.id);

  if (loading) return <div className="container page-gap"><Loader text="Loading product..." /></div>;
  if (error) return <div className="container page-gap"><Alert type="error">{error}</Alert></div>;
  if (!product) return <div className="container page-gap"><Alert type="error">Product not found.</Alert></div>;

  return (
    <div className="container page-gap">
      <Breadcrumbs trail={trail} />
      <section className="panel detail-layout">
        <div className="detail-media">
          {selectedImage ? (
            <img
              src={toMediaUrl(selectedImage)}
              alt={product.name}
              className="detail-image"
              decoding="async"
              width="800"
              height="800"
            />
          ) : null}
          {galleryImages.length > 1 ? (
            <div className="thumb-row">
              {galleryImages.map((item) => (
                <button
                  type="button"
                  key={item}
                  className={`thumb ${item === selectedImage ? 'active' : ''}`}
                  onClick={() => setSelectedImage(item)}
                >
                  <img src={toMediaUrl(item)} alt="" loading="lazy" decoding="async" />
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div>
          <h1>
            {product.name}
            {product.nickname && <span className="nickname-badge" style={{ marginLeft: '0.5rem', verticalAlign: 'middle', fontSize: '1rem' }}>aka {product.nickname}</span>}
          </h1>
          <p className="meta">{product.brand || 'Generic'} • {product.category?.name}</p>

          <p className="description">{product.description || 'No description available.'}</p>
          <div className="rating-row">
            <span className="rating">★ {reviewStats.averageRating || 'New'}</span>
            <span className="muted">({reviewStats.count} reviews)</span>
          </div>

          <div className="qty-row large">
            <label htmlFor="detail-qty">Quantity</label>
            <input
              id="detail-qty"
              type="number"
              min="1"
              value={qty}
              onChange={(event) => setQty(Number(event.target.value || 1))}
            />
          </div>

          <div className="detail-actions">
            <button type="button" className="ghost" onClick={() => addToCart(product, qty)}>Add to Cart</button>
            <button
              type="button"
              className={`ghost ${isWishlisted ? 'active' : ''}`}
              onClick={() => toggleWishlist(product)}
            >
              {isWishlisted ? 'Wishlisted' : 'Add to Wishlist'}
            </button>
          </div>

          <button 
            className="wa-btn large" 
            type="button"
            onClick={() => setOrderModalOpen(true)}
          >
            Order on WhatsApp
          </button>
        </div>
      </section>

      {related.length ? (
        <section className="panel related-products">
          <h2>More {product.category?.name || 'products'}</h2>
          <ul>
            {related.map((item) => (
              <li key={item.id}>
                <Link to={`/products/${item.id}`}>{productLabel(item)}</Link>
              </li>
            ))}
          </ul>
          {product.category?.slug ? (
            <p>
              <Link to={`/category/${product.category.slug}`}>See all {product.category.name}</Link>
            </p>
          ) : null}
        </section>
      ) : null}

      <ReviewsSection
        targetId={product.id}
        title={`Reviews for ${product.name}`}
        onStatsChange={setReviewStats}
      />

      <WhatsAppOrderModal 
        isOpen={orderModalOpen} 
        onClose={() => setOrderModalOpen(false)} 
        items={[{ product, qty }]} 
      />
    </div>
  );
}

export default ProductDetailPage;
