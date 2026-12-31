import React from 'react';
import { Link } from 'react-router-dom';
import { useSiteConfig } from '../SiteConfigContext';

/** Logo and hosting community, on every page. */
function BrandBar() {
  const site = useSiteConfig();
  return (
    <div className="border-b border-gray-700">
      <div className="max-w-6xl mx-auto px-4 sm:px-8 flex items-center justify-between gap-3">
        <Link to="/" className="flex items-center min-h-12 shrink-0">
          <img src="/assets/logo-dark.svg" alt={site.productName} className="h-8 sm:h-9 w-auto" />
        </Link>
        {site.communityName && (
          <span className="text-sm text-gray-400 text-right">{site.communityName}</span>
        )}
      </div>
    </div>
  );
}

export default BrandBar;
