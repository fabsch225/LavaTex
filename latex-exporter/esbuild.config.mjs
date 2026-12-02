import esbuild from "esbuild";
import { readFileSync } from "node:fs";
import process from "node:process";

const production = process.argv[2] === "production";

// Build-time feature flags (features.json), optionally overridden with
// LAVATEX_FEATURES="remoteCompilation=true,pdfExport=false".
const features = JSON.parse(readFileSync(new URL("./features.json", import.meta.url), "utf8"));
delete features["//"];
for (const entry of (process.env.LAVATEX_FEATURES ?? "").split(",").filter(Boolean)) {
	const [name, value = "true"] = entry.split("=").map((s) => s.trim());
	if (!(name in features)) throw new Error(`Unknown feature in LAVATEX_FEATURES: ${name}`);
	features[name] = value === "true";
}
const define = Object.fromEntries(Object.entries(features).map(([name, on]) => [`FEATURES.${name}`, String(Boolean(on))]));
console.log("features:", Object.entries(features).map(([n, on]) => `${n}=${on}`).join(" "));

const context = await esbuild.context({
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian", "electron", "child_process", "path", "os"],
	// pandoc/template.latex and pandoc/theorems.lua become strings inside main.js
	loader: { ".latex": "text", ".lua": "text" },
	define,
	format: "cjs",
	platform: "node",
	target: "es2020",
	logLevel: "info",
	sourcemap: production ? false : "inline",
	minify: production,
	outfile: "main.js",
});

if (production) {
	await context.rebuild();
	process.exit(0);
} else {
	await context.watch();
}
