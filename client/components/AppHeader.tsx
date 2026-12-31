import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button, Modal, ModalBody, ModalContent, ModalHeader } from '@heroui/react';
import { useSiteConfig } from '../SiteConfigContext';
import type { UiConfig } from '../uiConfig';
import DiscordChatEmbed from './DiscordChatEmbed';
// In the bundle, not fetched: signed-out guests can load the script but not image files.
import logoSvg from '../public/logo-dark.svg?raw';

const logo = `data:image/svg+xml,${encodeURIComponent(logoSvg)}`;

export interface Place {
  label: string;
  to: string;
  /** Paths that belong to this place. */
  owns: RegExp;
}

/** The top destinations this site offers. One or none means there is nothing to switch. */
export function places(site: UiConfig): Place[] {
  const list: Place[] = [
    { label: 'Watch', to: '/', owns: /^\/($|library\/|tvshow\/|season\/|item\/)/ },
  ];
  if (site.features.listen) list.push({ label: 'Listen', to: '/listen', owns: /^\/(listen|album)(\/|$)/ });
  if (site.features.mediaRequests && (site.movieRequestsEnabled || site.albumRequestsEnabled)) {
    list.push({ label: 'Requests', to: '/requests', owns: /^\/requests(\/|$)/ });
  }
  return list.length > 1 ? list : [];
}

function PlaceLinks({ items, className }: { items: Place[]; className: string }) {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Main" className={className}>
      {items.map((place) => {
        const current = place.owns.test(pathname);
        return (
          <Link
            key={place.to}
            to={place.to}
            aria-current={current ? 'page' : undefined}
            className={`flex min-h-14 flex-1 items-center justify-center px-5 text-base font-semibold sm:min-h-12 sm:flex-none sm:rounded-lg ${
              current ? 'bg-primary text-primary-foreground' : 'text-gray-200 hover:bg-gray-700'
            }`}
          >
            {place.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Logo, the places, and chat: the same header on every page. */
function AppHeader() {
  const site = useSiteConfig();
  const items = places(site);
  const [chatOpen, setChatOpen] = useState(false);

  return (
    <header className="border-b border-gray-700">
      <div className="mx-auto flex min-h-16 max-w-7xl items-center gap-4 px-4 sm:px-8">
        <Link to="/" className="flex min-h-12 shrink-0 items-center">
          <img src={logo} alt={site.productName} className="h-8 w-auto sm:h-9" />
        </Link>
        {items.length > 0 && <PlaceLinks items={items} className="hidden gap-2 sm:flex" />}
        <span className="ml-auto hidden text-right text-sm text-gray-400 md:block">
          {site.communityName}
        </span>
        {site.discord && (
          <Button variant="flat" className="ml-auto min-h-12 md:ml-0" onPress={() => setChatOpen(true)}>
            Chat
          </Button>
        )}
      </div>
      {/* Phones reach for the bottom of the screen. */}
      {items.length > 0 && (
        <PlaceLinks
          items={items}
          className="fixed inset-x-0 bottom-0 z-40 flex border-t border-gray-700 bg-gray-900 sm:hidden"
        />
      )}
      {site.discord && (
        <Modal isOpen={chatOpen} onClose={() => setChatOpen(false)} size="3xl" scrollBehavior="inside">
          <ModalContent>
            <ModalHeader>Chat</ModalHeader>
            <ModalBody className="pb-4">
              <DiscordChatEmbed />
            </ModalBody>
          </ModalContent>
        </Modal>
      )}
    </header>
  );
}

export default AppHeader;
