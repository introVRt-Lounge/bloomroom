/**
 * One genre, one spelling.
 *
 * Tags arrive as "House", "house", "Hip-Hop", "hip hop". Genres that differ only
 * in case, spacing or punctuation are the same genre.
 */

/** Identity of a genre. "&" is kept: it carries meaning ("R&B"). */
export function genreKey(name: string): string {
    const lower = (name || "").normalize("NFC").toLowerCase();
    return lower.replace(/[^\p{L}\p{M}\p{N}&]/gu, "") || lower.trim();
}

const SMALL_WORDS = new Set(["and", "n", "of", "the"]);

function tidy(name: string): string {
    const clean = name
        .trim()
        .replace(/\s+/g, " ")
        .replace(/['’]S\b/g, "'s");
    // Mixed case is somebody's deliberate spelling ("Synth-pop"). Leave it.
    if (/\p{Lu}/u.test(clean)) return clean;
    return clean.replace(/(^|[\s\-/(+])(\p{Ll}[\p{L}\p{M}'’]*)/gu, (_, lead: string, word: string) =>
        lead && SMALL_WORDS.has(word) ? lead + word : lead + word[0].toUpperCase() + word.slice(1),
    );
}

/**
 * The spelling to show for a group of variants.
 *
 * Mixed case was typed by someone who cared, so it wins over shouting and over
 * all-lowercase; short all-caps names are acronyms (IDM, EDM).
 */
export function displayGenre(variants: Array<{ name: string; count: number }>): string {
    const rank = (name: string) => {
        const upper = /\p{Lu}/u.test(name);
        const lower = /\p{Ll}/u.test(name);
        if (upper && lower) return 3;
        if (upper && genreKey(name).length <= 3) return 2;
        return lower ? 1 : 0;
    };
    const best = [...variants].sort(
        (a, b) => rank(b.name) - rank(a.name) || b.count - a.count || a.name.localeCompare(b.name),
    )[0];
    if (!best) return "";
    return tidy(rank(best.name) === 0 ? best.name.toLowerCase() : best.name);
}

/** Collapse a plain list of names, one display spelling per genre. */
export function mergeGenreNames(names: string[]): string[] {
    const groups = new Map<string, Array<{ name: string; count: number }>>();
    for (const name of names) {
        const key = genreKey(name);
        if (!key) continue;
        groups.set(key, [...(groups.get(key) ?? []), { name, count: 1 }]);
    }
    return [...groups.values()].map(displayGenre).sort((a, b) => a.localeCompare(b));
}
