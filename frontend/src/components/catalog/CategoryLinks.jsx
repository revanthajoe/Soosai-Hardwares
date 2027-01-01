import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';

// Crawlable links to every category page. `exclude` hides one slug (the page
// the visitor is already on). Renders nothing until categories load, and
// nothing at all if they fail: it is navigation, not content, so it must never
// show an error state.
function CategoryLinks({ title = 'Shop by category', exclude = '', headingLevel = 2 }) {
  const [categories, setCategories] = useState([]);

  useEffect(() => {
    let active = true;
    api
      .getCategories()
      .then((res) => {
        if (active) setCategories(res.data || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const visible = categories.filter((category) => category.slug && category.slug !== exclude);
  if (!visible.length) return null;

  const Heading = `h${headingLevel}`;
  return (
    <nav aria-label="Product categories" className="category-links">
      <Heading>{title}</Heading>
      <ul>
        {visible.map((category) => (
          <li key={category.id}>
            <Link to={`/category/${category.slug}`}>{category.name}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default CategoryLinks;
