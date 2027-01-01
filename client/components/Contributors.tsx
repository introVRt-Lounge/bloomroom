/** The people on a tape, as their profile pictures (#425): in a row, or stuck on a cassette. */

import React, { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@heroui/react';
import { creditLine, people, type Person, type TapeContributor } from '../../src/audio/tapeContributors';
import { SHELL } from './cassetteGeometry';
import { stickers, type Sticker } from './cassetteStickers';

const SHOWN = 3;

/** The initial stands in when there is no picture, or Discord no longer serves it. */
function Picture({ person }: { person: Person }) {
  const [broken, setBroken] = useState<string | undefined>(undefined);
  return (
    <span className="contributor" title={person.name}>
      {person.picture && broken !== person.picture ? (
        <img src={person.picture} alt="" referrerPolicy="no-referrer" onError={() => setBroken(person.picture)} />
      ) : (
        <span aria-hidden="true">{[...person.name][0]?.toUpperCase()}</span>
      )}
    </span>
  );
}

function StickerButton({ at, names, children }: { at: Sticker; names: string; children: React.ReactNode }) {
  return (
    <Popover placement="bottom">
      <PopoverTrigger>
        <button
          type="button"
          className="sticker"
          aria-label={`Recorded ${names}`}
          title={names}
          style={{
            left: `${(at.x / SHELL.w) * 100}%`,
            top: `${(at.y / SHELL.h) * 100}%`,
            rotate: `${at.tilt.toFixed(1)}deg`,
          }}
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent>
        <p className="max-w-xs break-words py-1 text-sm">Recorded {names}</p>
      </PopoverContent>
    </Popover>
  );
}

/** Each person as a sticker somewhere on the cassette. */
export function ContributorStickers({ tapeId, contributors }: { tapeId: string; contributors?: TapeContributor[] }) {
  const { shown, more } = stickers(tapeId, people(contributors));
  const namesFor = (who: string[]) => creditLine(contributors?.filter((c) => who.includes(c.name)))!;
  return (
    <>
      {shown.map(({ person, ...at }) => (
        <StickerButton key={person.name} at={at} names={namesFor([person.name])}>
          <Picture person={person} />
        </StickerButton>
      ))}
      {more && (
        <StickerButton at={more} names={creditLine(contributors)!}>
          <span className="contributor">+{more.count}</span>
        </StickerButton>
      )}
    </>
  );
}

/** One button: hover or a screen reader gives the names, and pressing it shows them. */
function Contributors({ contributors }: { contributors: TapeContributor[] | undefined }) {
  const credit = creditLine(contributors);
  if (!credit) return null;
  const everyone = people(contributors);
  return (
    <Popover placement="bottom">
      <PopoverTrigger>
        <button type="button" className="contributors" aria-label={`Recorded ${credit}`} title={credit}>
          {everyone.slice(0, SHOWN).map((person) => (
            <Picture key={person.name} person={person} />
          ))}
          {everyone.length > SHOWN && <span className="contributor">+{everyone.length - SHOWN}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent>
        <p className="max-w-xs break-words py-1 text-sm">Recorded {credit}</p>
      </PopoverContent>
    </Popover>
  );
}

export default Contributors;
