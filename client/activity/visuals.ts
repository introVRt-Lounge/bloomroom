/**
 * MilkDrop visuals drawn on the viewer's own device (#423), with Butterchurn.
 *
 * The presets are the ones Butterchurn's author converted that are also in the
 * pack the baker paints with, screened for washout, darkness, stillness,
 * flashing and cost (visual-presets.json). Nothing is fetched until visuals are
 * on. Equations run as WebAssembly, so no eval is needed.
 */
import presets from "./visual-presets.json";

type Visualizer = {
    connectAudio(node: AudioNode): void;
    loadPreset(preset: object, blendSeconds: number): Promise<void>;
    setRendererSize(width: number, height: number): void;
    render(): void;
};

const FRAME_MS = 1000 / 30;
const BLEND_SECONDS = 2;
const STORED = "visuals";

/** Everyone in the room gets the same preset for the same track of the same tape. */
export function presetFor(key: string, count = presets.length): number {
    let hash = 2166136261;
    for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
    return (hash >>> 0) % count;
}

function canDraw(): boolean {
    return Boolean(document.createElement("canvas").getContext("webgl2")) && typeof WebAssembly === "object";
}

type Options = {
    media: HTMLMediaElement;
    canvas: HTMLCanvasElement;
    button: HTMLButtonElement;
    /** Which tape and track is sounding; null when there is nothing to draw for. */
    playing: () => string | null;
};

export function visuals({ media, canvas, button, playing }: Options) {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stored = () => {
        try {
            return localStorage.getItem(STORED);
        } catch {
            return null;
        }
    };
    // A choice made here wins. Otherwise on, except where the device asks for less
    // motion, and on phones: there the drawing costs battery, and sound routed
    // through an AudioContext can stop when the app goes to the background.
    const phone = window.matchMedia("(pointer: coarse)").matches;
    let wanted = stored() ? stored() === "on" : !calm.matches && !phone;
    let supported = canDraw() && presets.length > 0;
    let context: AudioContext | null = null;
    let visualizer: Visualizer | null = null;
    let starting = false;
    let shown = "";
    let drawnAt = 0;
    let looping = false;

    const label = () => {
        button.textContent = wanted ? "Turn visuals off" : "Show visuals";
        button.setAttribute("aria-pressed", String(wanted));
    };

    const running = () => wanted && visualizer && !media.paused && !document.hidden && canvas.offsetParent !== null;

    function frame(at: number) {
        if (!wanted) {
            looping = false;
            return;
        }
        requestAnimationFrame(frame);
        if (!running() || at - drawnAt < FRAME_MS - 2) return;
        drawnAt = at;
        const key = playing();
        if (key && key !== shown) void show(key);
        visualizer!.render();
    }

    async function show(key: string) {
        const blend = shown ? BLEND_SECONDS : 0;
        shown = key;
        try {
            const res = await fetch(`./presets/${presetFor(key)}.json`);
            if (res.ok && key === shown) await visualizer!.loadPreset(await res.json(), blend);
        } catch {
            // The preset before it carries on.
        }
    }

    /** One drawing loop, however often someone taps. */
    const loop = () => {
        if (looping) return;
        looping = true;
        requestAnimationFrame(frame);
    };

    /** Needs a tap the first time: browsers only hand out audio from one. */
    async function start() {
        if (!wanted || !supported || visualizer || starting) return;
        starting = true;
        try {
            context ??= new AudioContext();
            await context.resume();
            // Routing the tape through a sleeping context would silence it.
            if (context.state !== "running") return;
            const { default: butterchurn } = await import("butterchurn");
            const made: Visualizer = butterchurn.createVisualizer(context, canvas, {
                width: canvas.width,
                height: canvas.height,
                pixelRatio: 1,
                onlyUseWASM: true,
            });
            const source = context.createMediaElementSource(media);
            source.connect(context.destination);
            made.connectAudio(source);
            visualizer = made;
        } catch (error) {
            console.warn("Visuals could not start:", error);
            supported = false;
            refresh();
        } finally {
            starting = false;
        }
    }

    function refresh() {
        button.hidden = !supported || !playing();
        canvas.hidden = !wanted || !supported || !playing();
        label();
    }

    button.onclick = async () => {
        wanted = !wanted;
        try {
            localStorage.setItem(STORED, wanted ? "on" : "off");
        } catch {
            // Remembered for this visit only.
        }
        refresh();
        if (wanted) {
            await start();
            loop();
        }
    };
    calm.addEventListener("change", () => {
        if (stored()) return;
        wanted = !calm.matches && !phone;
        refresh();
        if (wanted) loop();
    });
    // Sound goes through the context once visuals have run, on or off.
    document.addEventListener("visibilitychange", () => void context?.resume());
    media.addEventListener("play", () => void context?.resume());

    return {
        refresh,
        /** Call from a tap. */
        async begin() {
            void context?.resume();
            refresh();
            if (!wanted) return;
            await start();
            loop();
        },
    };
}
