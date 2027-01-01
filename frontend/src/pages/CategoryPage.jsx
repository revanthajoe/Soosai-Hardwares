import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../services/api';
import ProductList from '../components/catalog/ProductList';
import CategoryLinks from '../components/catalog/CategoryLinks';
import Breadcrumbs from '../components/common/Breadcrumbs';
import Loader from '../components/common/Loader';
import Alert from '../components/common/Alert';
import WhatsAppOrderModal from '../components/WhatsAppOrderModal';
import NotFoundPage from './NotFoundPage';
import { useShoppingLists } from '../hooks/useShoppingLists';
import { useSeo, SITE_URL } from '../hooks/useSeo';
import {
  breadcrumbJsonLd,
  categoryDescription,
  categoryH1,
  categoryTitle,
  isCategoryIndexable,
} from '../seo/copy';

function CategoryPage() {
  const { slug } = useParams();
  const [category, setCategory] = useState(null);
  const [products, setProducts] = useState([]);
  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'missing' | 'error'
  const [errorMessage, setErrorMessage] = useState('');
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [modalItems, setModalItems] = useState([]);
  const { wishlistIds, compareIds, toggleWishlist, toggleCompare, addToCart } = useShoppingLists();

  useEffect(() => {
    let active = true;
    setStatus('loading');
    setCategory(null);
    setProducts([]);

    const load = async () => {
      try {
        const categoriesRes = await api.getCategories();
        const found = (categoriesRes.data || []).find((item) => item.slug === slug);
        if (!found) {
          if (active) setStatus('missing');
          return;
        }
        const productsRes = await api.getProducts(`?category=${found.id}&limit=200`);
        if (!active) return;
        setCategory(found);
        setProducts(productsRes.data || []);
        setStatus('ready');
      } catch (err) {
        if (!active) return;
        setErrorMessage(err.message || 'Failed to load this category.');
        setStatus('error');
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [slug]);

  const ready = status === 'ready' && category;
  const trail = useMemo(
    () => (category ? [{ name: 'Home', href: '/' }, { name: 'Products', href: '/products' }, { name: category.name }] : []),
    [category]
  );

  useSeo({
    title: ready ? categoryTitle(category) : undefined,
    description: ready ? categoryDescription(category, products) : undefined,
    path: ready ? `/category/${category.slug}` : undefined,
    // Thin categories stay visible to visitors but out of the index.
    noindex: status === 'missing' || (ready && !isCategoryIndexable(products.length)),
    jsonLd: ready ? breadcrumbJsonLd(trail, SITE_URL) : undefined,
  });

  if (status === 'loading') return <div className="container page-gap"><Loader text="Loading products..." /></div>;
  // A failed request is an error, never an empty category.
  if (status === 'error') return <div className="container page-gap"><Alert type="error">{errorMessage}</Alert></div>;
  if (status === 'missing') return <NotFoundPage />;

  return (
    <div className="container page-gap">
      <Breadcrumbs trail={trail} />
      <section className="panel">
        <div className="toolbar">
          <h1>{categoryH1(category)}</h1>
        </div>
        <p>{categoryDescription(category, products)}</p>
        <ProductList
          products={products}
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
      </section>

      <CategoryLinks title="Other categories" exclude={category.slug} />

      <WhatsAppOrderModal isOpen={orderModalOpen} onClose={() => setOrderModalOpen(false)} items={modalItems} />
    </div>
  );
}

export default CategoryPage;
