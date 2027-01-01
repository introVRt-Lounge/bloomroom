// A PR that changes what people see says so in the docs, or says why not.
// Usage (CI): node scripts/ci/docs-touched.mjs <base-sha> <head-sha>, with
// PR_BODY and PR_LABELS (JSON array of names) in the environment.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Returns why the PR fails, or null when it is fine. */
export function docsProblem(files, body = "", labels = []) {
    const client = files.filter((f) => f.startsWith("client/"));
    if (!client.length || files.some((f) => f.startsWith("docs/"))) return null;
    if (labels.includes("no-docs")) return null;
    // A reason is required: the bare marker, or one left inside a comment, does not count.
    if (/^No docs needed:[ \t]*\S.*$/im.test((body || "").replace(/<!--[\s\S]*?-->/g, ""))) return null;
    return [
        "This PR changes what people see but nothing under docs/:",
        ...client.slice(0, 20).map((f) => `  ${f}`),
        "Update the docs, or add a line to the PR description such as",
        "  No docs needed: internal refactor, nothing visible changes",
        "or add the no-docs label.",
    ].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [base, head] = process.argv.slice(2);
    // --no-renames: a file moved out of client/ still counts.
    const files = execFileSync("git", ["diff", "--name-only", "--no-renames", `${base}...${head}`], { encoding: "utf8" })
        .split("\n")
        .filter(Boolean);
    const problem = docsProblem(files, process.env.PR_BODY, JSON.parse(process.env.PR_LABELS || "[]"));
    if (problem) {
        console.error(problem);
        process.exit(1);
    }
    console.log("Docs rule satisfied.");
}
