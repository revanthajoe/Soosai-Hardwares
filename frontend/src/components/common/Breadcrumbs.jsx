import { Link } from 'react-router-dom';

// Visible breadcrumb trail. The last item is the current page (no link).
// Items: [{ name, href? }]
function Breadcrumbs({ trail }) {
  return (
    <nav aria-label="Breadcrumb" className="breadcrumbs">
      <ol>
        {trail.map((item, index) => {
          const isLast = index === trail.length - 1;
          return (
            <li key={`${item.name}-${index}`} aria-current={isLast ? 'page' : undefined}>
              {isLast || !item.href ? item.name : <Link to={item.href}>{item.name}</Link>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export default Breadcrumbs;
