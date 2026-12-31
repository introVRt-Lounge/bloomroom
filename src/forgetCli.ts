/**
 * Delete what the service holds about one member:
 *   node dist/forgetCli.js <Discord user ID>
 * Run it where the server's data folder is (in its container).
 */
import "dotenv/config";
import fs from "fs";
import path from "path";
import { DISCORD_ID, forgetDir } from "./request/retention";

async function main(): Promise<void> {
    const id = (process.argv[2] || "").trim();
    if (!DISCORD_ID.test(id)) {
        console.error("Usage: node dist/forgetCli.js <Discord user ID>");
        process.exit(2);
    }
    const note = path.join(forgetDir(), id);
    fs.mkdirSync(forgetDir(), { recursive: true });
    fs.writeFileSync(note, "");
    console.log("Asked the server to delete. It works within a minute...");
    for (let waited = 0; waited < 150; waited += 2) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (!fs.existsSync(note)) {
            console.log(
                "Done: request records, their channel messages, Watch Together records and their name and picture on tapes are deleted.\n" +
                    "By hand: messages posted before message ids were recorded, names typed for tapes, and the sign-in user list.",
            );
            return;
        }
    }
    console.error("Not finished. Check that the server is running and read its log; it keeps trying.");
    process.exit(1);
}

void main();
