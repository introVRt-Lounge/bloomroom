import React, { useEffect, useState } from 'react';

interface WantRow {
  id: string;
  title: string;
  artist?: string | null;
  year: number | null;
  eta: string;
}

/** What has been asked for and has not arrived yet. */
function WantShelf({ endpoint, heading }: { endpoint: string; heading: string }) {
  const [rows, setRows] = useState<WantRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(endpoint);
        if (!res.ok) return;
        const data = await res.json();
        const next = Array.isArray(data.requests) ? (data.requests as WantRow[]) : [];
        if (!cancelled) setRows(next);
      } catch {
        // The shelf is optional UI.
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [endpoint]);

  if (rows.length === 0) return null;

  return (
    <section className="mt-6" aria-label={heading}>
      <h3 className="mb-2 text-sm font-semibold text-gray-300">{heading}</h3>
      <ul className="divide-y divide-gray-700 rounded-lg bg-gray-800 px-4">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-4 py-3 text-sm">
            <span className="min-w-0 truncate">
              {[row.title, row.artist, row.year].filter(Boolean).join(' · ')}
            </span>
            <span className="shrink-0 text-xs text-gray-400">{row.eta}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default WantShelf;
