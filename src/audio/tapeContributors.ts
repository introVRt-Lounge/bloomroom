/**
 * Who had a hand in a tape (#425). A list, oldest first, so that a tape can have
 * several people on it. Kept per person: display name, profile picture address
 * (the OIDC `picture` claim) and Discord user ID, which is what lets them be
 * deleted. Never an email address. No imports: the browser uses this too.
 */

export interface Person {
    name: string;
    picture?: string;
    discordUserId?: string;
}

export interface TapeContributor extends Person {
    role: "recorded" | "recorded-again";
    at: string;
}

/** Only Discord's own image host, so a tape can never make browsers call anywhere else. */
export function discordPicture(url: unknown): string | undefined {
    return typeof url === "string" && /^https:\/\/cdn\.discordapp\.com\/[\w\-./]+(\?size=\d+)?$/.test(url)
        ? url
        : undefined;
}

const samePerson = (a: Person, b: Person) =>
    a.discordUserId && b.discordUserId ? a.discordUserId === b.discordUserId : a.name === b.name;

/**
 * The list for a new recording. Recording a tape again keeps everyone who was
 * on the old one and adds the person doing it, so the maker is never replaced.
 */
export function addContributor(
    earlier: TapeContributor[] | undefined,
    person: Person | null,
    again: boolean,
    at: string = new Date().toISOString(),
): TapeContributor[] | undefined {
    const list = [...(earlier || [])];
    const last = list[list.length - 1];
    if (person && !(last && samePerson(last, person))) {
        list.push({ ...person, role: again ? "recorded-again" : "recorded", at });
    }
    return list.length ? list : undefined;
}

/** The list with one person taken off, for a deletion request. */
export function withoutContributor(
    list: TapeContributor[] | undefined,
    discordUserId: string,
): TapeContributor[] | undefined {
    const kept = (list || []).filter((c) => c.discordUserId !== discordUserId);
    return kept.length ? kept : undefined;
}

/** What a browser is given: the ID stays on the server. */
export function publicContributors(list: TapeContributor[] | undefined): TapeContributor[] | undefined {
    return list?.map((c) => ({ name: c.name, picture: c.picture, role: c.role, at: c.at }));
}

/** "by Sam", "by Sam, recorded again by Alex", or nothing for a tape with no names. */
export function creditLine(contributors: TapeContributor[] | undefined): string | null {
    const list = contributors || [];
    const makers = [...new Set(list.filter((c) => c.role === "recorded").map((c) => c.name))];
    const again = [...new Set(list.filter((c) => c.role === "recorded-again").map((c) => c.name))].filter(
        (name) => !makers.includes(name),
    );
    const parts = [
        makers.length ? `by ${makers.join(", ")}` : null,
        again.length ? `recorded again by ${again.join(", ")}` : null,
    ].filter(Boolean);
    return parts.length ? parts.join(", ") : null;
}

/** One entry for each person, in the order they arrived, with their newest picture. */
export function people(contributors: TapeContributor[] | undefined): Person[] {
    const found: Person[] = [];
    for (const c of contributors || []) {
        const at = found.findIndex((person) => person.name === c.name);
        if (at < 0) found.push({ name: c.name, picture: c.picture });
        else if (c.picture) found[at] = { name: c.name, picture: c.picture };
    }
    return found;
}
