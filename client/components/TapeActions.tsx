/** A tape's buttons: the one most wanted in view, the others behind "More". */

import React from 'react';
import { Button, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger } from '@heroui/react';

export type TapeAction = { key: string; label: string; run: () => void };

type Props = {
  /** Which tape this is, for those who hear the page. */
  title: string;
  main?: TapeAction;
  menu: TapeAction[];
  /** Listed last, apart, in red. */
  destructive: TapeAction[];
  onMenuOpen: () => void;
};

/**
 * A closing menu takes focus back to its button. Whatever was chosen waits for
 * that, or the name box it opens would lose focus as soon as it appeared.
 */
function onceClosed(run: () => void) {
  if (document.querySelector('[role="menu"]')) requestAnimationFrame(() => onceClosed(run));
  else requestAnimationFrame(run);
}

function TapeActions({ title, main, menu, destructive, onMenuOpen }: Props) {
  return (
    <span className="flex flex-none items-center gap-1">
      {main && (
        <Button size="sm" variant="flat" onPress={main.run}>
          {main.label}
        </Button>
      )}
      <Dropdown onOpenChange={(open) => open && onMenuOpen()}>
        <DropdownTrigger>
          <Button size="sm" variant="light" aria-label={`More for ${title}`}>
            More ▾
          </Button>
        </DropdownTrigger>
        <DropdownMenu
          aria-label={`More for ${title}`}
          onAction={(key) => {
            const chosen = [...menu, ...destructive].find((item) => item.key === key);
            if (chosen) onceClosed(chosen.run);
          }}
        >
          <DropdownSection aria-label="Tape" showDivider={destructive.length > 0}>
            {menu.map((item) => (
              <DropdownItem key={item.key}>{item.label}</DropdownItem>
            ))}
          </DropdownSection>
          <DropdownSection aria-label="Remove">
            {destructive.map((item) => (
              <DropdownItem key={item.key} color="danger" className="text-danger">
                {item.label}
              </DropdownItem>
            ))}
          </DropdownSection>
        </DropdownMenu>
      </Dropdown>
    </span>
  );
}

export default TapeActions;
