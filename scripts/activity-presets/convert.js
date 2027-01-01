// .milk files to Butterchurn 3 preset JSON: equations stay as EEL (WebAssembly in the browser).
const fs = require("fs");
const path = require("path");
const u = require("milkdrop-preset-utils");
const { prepareShader } = require("prepare-shader");
const native = require("milkdrop-shader-converter");

function shader(hlsl) {
    if (!hlsl || !hlsl.trim()) return "";
    const source = prepareShader(hlsl).replace("float4 shader_body (", "float4 main (");
    const out = String(native.convertHLSLString(source, false) || "");
    const from = out.indexOf("out lowp vec4 _glesFragData[4];");
    const to = out.indexOf("in highp vec2 xlv_TEXCOORD0;");
    if (from < 0 || to < 0 || !out.includes("xlat_main")) throw new Error("shader did not convert");
    const body = out
        .slice(out.indexOf("\n", from) + 1, to)
        .split("\n")
        .filter((l) => !/^\s*(uniform |#line)/.test(l))
        .join("\n")
        .trim();
    // These live inside Butterchurn's main(), out of the function's sight: hand them over in globals.
    const types = { rad: "float", ang: "float", uv_orig: "vec2", hue_shader: "vec3" };
    const used = Object.keys(types).filter((v) => new RegExp(`(?<![.\\w])${v}\\b`).test(body));
    const inner = used.reduce((text, v) => text.replace(new RegExp(`(?<![.\\w])${v}\\b`, "g"), `g_${v}`), body);
    const globals = used.map((v) => `${types[v]} g_${v};\n`).join("");
    const handOver = used.map((v) => `  g_${v} = ${v};\n`).join("");
    return `${globals}${inner}\nshader_body {\n${handOver}  ret = xlat_main(uv).xyz;\n}`;
}

function convert(text) {
    const p = u.splitPreset(text);
    const eel = (s) => (s || "").trim();
    const part = (x) => ({
        baseVals: x.baseVals,
        init_eqs_eel: eel(x.init_eqs_str),
        frame_eqs_eel: eel(x.frame_eqs_str),
        ...(x.point_eqs_str !== undefined ? { point_eqs_eel: eel(x.point_eqs_str) } : {}),
    });
    return {
        version: p.presetVersion,
        baseVals: p.baseVals,
        shapes: p.shapes.map(part),
        waves: p.waves.map(part),
        init_eqs_eel: eel(p.presetInit),
        frame_eqs_eel: eel(p.perFrame),
        pixel_eqs_eel: eel(p.perVertex),
        warp: shader(p.warp),
        comp: shader(p.comp),
    };
}

const [pack, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const names = fs
    .readdirSync(pack, { recursive: true })
    .filter((f) => f.endsWith(".milk") && !f.startsWith("! Transition"))
    .sort();
let converted = 0;
names.forEach((name, i) => {
    try {
        fs.writeFileSync(path.join(out, `${i}.json`), JSON.stringify(convert(fs.readFileSync(path.join(pack, name), "utf8"))));
        converted += 1;
    } catch {
        // Left out: the screen only sees what converted.
    }
});
fs.writeFileSync(path.join(out, "names.json"), JSON.stringify(names));
console.log(`${converted} of ${names.length} converted`);
