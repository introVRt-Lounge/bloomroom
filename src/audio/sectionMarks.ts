/**
 * Places worth jumping to while auditioning, from the structure analysis.
 * Shared with the client, so it stays free of server imports.
 */

export type SectionMark = { start: number; label: string };

/** Nothing to hear there. */
const UNHEARD = new Set(["silence", "end"]);

/** One mark where each section begins; a repeat of the same label is one section. */
export function sectionMarks(sections: Array<{ start: number; label: string }>): SectionMark[] {
    const marks: SectionMark[] = [];
    let previous = "";
    for (const { start, label } of sections) {
        if (label !== previous && !UNHEARD.has(label)) marks.push({ start, label });
        previous = label;
    }
    return marks;
}
