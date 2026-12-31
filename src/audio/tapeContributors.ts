/**
 * Who had a hand in a tape (#425). A list, oldest first, so that a tape can have
 * several people on it. A display name is all that is kept: never an address.
 * No imports: the browser uses this too.
 */

export interface TapeContributor {
    name: string;
    role: "recorded" | "recorded-again";
    at: string;
}

/**
 * The list for a new recording. Recording a tape again keeps everyone who was
 * on the old one and adds the person doing it, so the maker is never replaced.
 */
export function addContributor(
    earlier: TapeContributor[] | undefined,
    name: string | null,
    again: boolean,
    at: string = new Date().toISOString(),
): TapeContributor[] | undefined {
    const list = [...(earlier || [])];
    const last = list[list.length - 1];
    if (name && last?.name !== name) list.push({ name, role: again ? "recorded-again" : "recorded", at });
    return list.length ? list : undefined;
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
