/**
 * What the station said while each picture was taken.
 *
 * `screens.spec.ts` runs the same clicks in two modes. With RECORD_URL set it
 * drives a real throwaway station and saves every answer to fixtures/; without
 * it, those answers are played back, so the check needs no Jellyfin.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page, Response, Route } from "@playwright/test";

const DIR = path.join(__dirname, "fixtures");
const FILE = path.join(DIR, "station.json");
const DIST = path.join(__dirname, "../../dist/client");

export const recording = Boolean(process.env.RECORD_URL);

type Answer = { status: number; type: string; json?: unknown; text?: string; blob?: string };
/** A phase ends in one picture, and keeps the last answer to each request. */
type Phase = { now: number; answers: Record<string, Answer> };

const key = (method: string, url: string) => {
    const u = new URL(url);
    return `${method} ${u.hostname === "bloomroom.example" ? "" : u.origin}${u.pathname}${u.search}`;
};

const isAppFile = (url: string) => {
    const u = new URL(url);
    const file = u.pathname.replace(/^\/assets\//, "/");
    return u.hostname === "bloomroom.example" && file !== "/" && existsSync(path.join(DIST, file));
};

/** A second of silence: the join player needs a source, the picture needs none. */
const SILENCE = (() => {
    const wav = Buffer.alloc(44 + 8000);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + 8000, 4);
    wav.write("WAVEfmt ", 8);
    [16, 0x00010001, 8000, 8000, 0x00080001].forEach((v, i) => wav.writeUInt32LE(v, 16 + i * 4));
    wav.write("data", 36);
    wav.writeUInt32LE(8000, 40);
    wav.fill(128, 44);
    return wav;
})();

export async function station(page: Page) {
    const phases: Record<string, Phase> = recording ? {} : JSON.parse(readFileSync(FILE, "utf8"));
    const order = Object.keys(phases);
    const missing: string[] = [];
    const pending: Promise<void>[] = [];
    let current = "";
    if (recording) {
        rmSync(DIR, { recursive: true, force: true });
        mkdirSync(DIR, { recursive: true });
    }

    const save = async (phase: string, response: Response) => {
        const request = response.request();
        const type = response.headers()["content-type"] ?? "";
        if (request.resourceType() === "document" || isAppFile(request.url())) return;
        if (/^(audio|video)\//.test(type)) return;
        const body = await response.body().catch(() => null);
        if (!body) return;
        const answer: Answer = { status: response.status(), type };
        // Line-delimited JSON stays text.
        if (/^application\/json\b/.test(type)) answer.json = JSON.parse(body.toString() || "null");
        else if (type.startsWith("image/")) {
            answer.blob = `${createHash("sha1").update(body).digest("hex").slice(0, 16)}.${type.split("/")[1].split(/[+;]/)[0]}`;
            writeFileSync(path.join(DIR, answer.blob), body);
        } else answer.text = body.toString();
        phases[phase].answers[key(request.method(), request.url())] = answer;
    };

    const replay = async (route: Route) => {
        const request = route.request();
        if (request.resourceType() === "document" || isAppFile(request.url())) return route.continue();
        const wanted = key(request.method(), request.url());
        if (wanted.startsWith("POST /listen/cart/join-preview")) {
            return route.fulfill({ contentType: "audio/wav", body: SILENCE });
        }
        // Adding a track asks whether its file can be read: on this station every one can.
        if (/^GET \/tracks\/[^/]+\/file$/.test(wanted)) {
            return route.fulfill({ contentType: "application/json", body: "{}" });
        }
        // This phase, else the latest earlier one that was asked the same thing.
        const name = order
            .slice(0, order.indexOf(current) + 1)
            .reverse()
            .find((p) => phases[p].answers[wanted]);
        if (!name) {
            if (request.resourceType() !== "media") missing.push(wanted);
            return route.fulfill({ status: 404, body: "" });
        }
        const answer = phases[name].answers[wanted];
        return route.fulfill({
            status: answer.status,
            contentType: answer.type,
            body: answer.blob
                ? readFileSync(path.join(DIR, answer.blob))
                : (answer.text ?? JSON.stringify(answer.json)),
        });
    };

    if (recording) {
        page.on("response", (response) => {
            if (current) pending.push(save(current, response));
        });
    } else await page.route("**/*", replay);

    return {
        missing,
        /** Start collecting, or playing back, the answers for the next picture. */
        async phase(name: string) {
            current = name;
            if (recording) phases[name] = { now: 0, answers: {} };
            else await page.clock.setFixedTime(phases[name].now);
        },
        /** The picture is taken: anything said after this belongs to no picture. */
        async taken() {
            if (!recording) return;
            const name = current;
            current = "";
            await Promise.all(pending);
            phases[name].now = Date.now();
            writeFileSync(FILE, `${JSON.stringify(phases, null, 1)}\n`);
        },
    };
}
