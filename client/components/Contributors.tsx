/** The people on a tape, as their profile pictures (#425). */

import React, { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@heroui/react';
import { creditLine, people, type Person, type TapeContributor } from '../../src/audio/tapeContributors';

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
