import React from 'react';
import { Link } from 'react-router-dom';

export interface SectionTab {
  label: string;
  to: string;
  current: boolean;
  state?: unknown;
}

/** The second layer of navigation, under the header. */
function SectionTabs({ label, tabs }: { label: string; tabs: SectionTab[] }) {
  if (tabs.length === 0) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2 px-4 pt-4 sm:px-8">
      {tabs.map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          state={tab.state}
          aria-current={tab.current ? 'page' : undefined}
          className={`flex min-h-12 items-center rounded-lg px-4 text-sm font-semibold ${
            tab.current ? 'bg-primary text-primary-foreground' : 'bg-gray-800 text-gray-200 hover:bg-gray-700'
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export default SectionTabs;
