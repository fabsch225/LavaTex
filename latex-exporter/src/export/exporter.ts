/**
 * Obsidian-side adapter over lavatex-core: reads the note straight off the
 * vault, hands it to the shared export logic via an `ObsidianNoteReader`,
 * and writes the result next to the note. All the actual note-syntax and
 * pandoc-orchestration logic lives in `lavatex-core` (`../../../src` in
 * this repo), not here.
 *
 * pandoc (and latexmk, for PDFs) run locally (desktop), or — only in builds
 * with the remoteCompilation flag (features.json) — on the user's remote
 * toolchain (`../remote/`).
 */
import { normalizePath, Platform, type App, type TFile } from "obsidian";

import {
	applyDefaultFrontmatter,
	compileToPdf,
	exportNoteToLatex as coreExportNoteToLatex,
	exportNoteToMarkdown as coreExportNoteToMarkdown,
	type LatexAssets,
	type LatexEngine,
	nativePandocBackend,
	openInDefaultApp,
	type PandocBackend,
} from "lavatex-core";

import type { RemoteResult, RemoteToolchain } from "../remote/types";
import luaFilter from "../../pandoc/theorems.lua";
import template from "../../pandoc/template.latex";
import { obsidianNoteReader } from "./obsidianNoteReader";
import { absolutePath, siblingPath } from "./paths";

export interface ExportEnv {
	app: App;
	/** Set to compile remotely; undefined means the local toolchain. */
	remote?: RemoteToolchain;
	engine: LatexEngine;
	/** Vault path of the default-frontmatter note (settings); "" for none. */
	defaultFrontmatterNote: string;
	onProgress: (message: string) => void;
}

/** `file`'s raw text with the default-frontmatter note's fields (and a file-name title) filled in. */
export async function readWithDefaults(app: App, file: TFile, defaultFrontmatterNote: string): Promise<string> {
	let template: TFile | undefined;
	if (defaultFrontmatterNote) {
		const path = normalizePath(defaultFrontmatterNote.endsWith(".md") ? defaultFrontmatterNote : `${defaultFrontmatterNote}.md`);
		template = app.vault.getFileByPath(path) ?? undefined;
		if (!template) throw new Error(`Default frontmatter note not found: ${path}`);
	}
	return applyDefaultFrontmatter(obsidianNoteReader(app), file, await app.vault.read(file), template);
}

/** The LaTeX template and Lua filter, bundled into main.js at build time (see pandoc/). */
export function latexAssets(): LatexAssets {
	return { template, luaFilter };
}

async function writeText(app: App, path: string, content: string): Promise<void> {
	const existing = app.vault.getFileByPath(path);
	if (existing) await app.vault.modify(existing, content);
	else await app.vault.create(path, content);
}

async function writeBinary(app: App, path: string, data: ArrayBuffer): Promise<TFile> {
	const existing = app.vault.getFileByPath(path);
	if (existing) {
		await app.vault.modifyBinary(existing, data);
		return existing;
	}
	return app.vault.createBinary(path, data);
}

async function openPdf(app: App, pdf: TFile): Promise<void> {
	if (Platform.isDesktopApp) {
		await openInDefaultApp(absolutePath(app, pdf.path));
	} else {
		await app.workspace.getLeaf("tab").openFile(pdf);
	}
}

// `![alt](<path with spaces.png>)` or `![alt](path.png)`; `\includegraphics[...]{path}`.
const IMAGE_REFS = [/!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^)\s]+))/g, /\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g];
const GRAPHICS_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg"];

/** Resolves `ref` against vault folder `folder`; undefined if it climbs out of the vault. */
function resolveInVault(folder: string, ref: string): string | undefined {
	const parts: string[] = folder === "/" ? [] : folder.split("/").filter(Boolean);
	for (const part of ref.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") {
			if (parts.length === 0) return undefined;
			parts.pop();
		} else {
			parts.push(part);
		}
	}
	return normalizePath(parts.join("/"));
}

/** Where an image outside the compile folder (an `../attachments/x.png` embed) is uploaded instead. */
const OUTSIDE_FOLDER_PREFIX = "_vault/";

/**
 * The images a remote compile needs uploaded alongside the .tex: every
 * relative path referenced from the markdown, resolved against `folder`
 * (the same directory the local toolchain would run latexmk in). The
 * remote work directory only holds paths below it, so a `../`-path (an
 * image elsewhere in the vault, e.g. an Obsidian attachments folder) is
 * uploaded under `_vault/<vault path>` and rewritten to that in the
 * returned markdown.
 */
async function collectResources(
	app: App,
	folder: string,
	markdown: string,
): Promise<{ files: Record<string, ArrayBuffer>; markdown: string }> {
	const refs = new Set<string>();
	for (const pattern of IMAGE_REFS) {
		for (const match of markdown.matchAll(pattern)) refs.add((match[1] ?? match[2]).trim());
	}

	const files: Record<string, ArrayBuffer> = {};
	const renames = new Map<string, string>();
	for (const ref of refs) {
		if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith("/")) continue;
		let decoded = ref;
		try {
			decoded = decodeURI(ref);
		} catch {
			// keep as-is
		}
		const base = resolveInVault(folder, decoded);
		if (base === undefined) continue;
		const outside = decoded.split("/").includes("..");
		const hasExtension = /\.[a-z0-9]+$/i.test(decoded);
		const candidates = hasExtension ? [base] : GRAPHICS_EXTENSIONS.map((ext) => base + ext);
		for (const candidate of candidates) {
			if (await app.vault.adapter.exists(candidate)) {
				const extension = hasExtension ? "" : candidate.slice(base.length);
				const key = outside ? OUTSIDE_FOLDER_PREFIX + candidate : ref + extension;
				if (outside) renames.set(ref, OUTSIDE_FOLDER_PREFIX + base);
				files[key] = await app.vault.adapter.readBinary(candidate);
				break;
			}
		}
	}

	let rewritten = markdown;
	for (const [from, to] of renames) {
		rewritten = rewritten.split(`<${from}>`).join(`<${to}>`).split(`(${from})`).join(`(${to})`).split(`{${from}}`).join(`{${to}}`);
	}
	return { files, markdown: rewritten };
}

/**
 * Runs `convert` (a lavatex-core export, given a pandoc backend) for
 * `file`, writes `<note>.tex` next to it and, when `wantPdf`, compiles and
 * opens `<note>.pdf`. Returns the vault path of the last file written.
 */
export async function buildDocument(
	env: ExportEnv,
	file: TFile,
	wantPdf: boolean,
	convert: (backend: PandocBackend, cwd?: string) => Promise<string>,
): Promise<string> {
	const { app } = env;
	const folder = file.parent?.path ?? "/";
	const texPath = siblingPath(file, "tex");

	if (FEATURES.remoteCompilation && env.remote) {
		return buildDocumentRemotely(env, env.remote, file, folder, texPath, wantPdf, convert);
	}

	const cwd = absolutePath(app, folder);
	await writeText(app, texPath, await convert(nativePandocBackend(), cwd));
	if (!wantPdf) return texPath;
	env.onProgress("Compiling PDF…");
	const pdfAbsolute = await compileToPdf({ texPath: absolutePath(app, texPath), cwd, engine: env.engine });
	await openInDefaultApp(pdfAbsolute);
	return siblingPath(file, "pdf");
}

/**
 * `buildDocument` on the user's remote toolchain. Only referenced behind the
 * remoteCompilation build flag, so a build without it does not contain it.
 */
async function buildDocumentRemotely(
	env: ExportEnv,
	remote: RemoteToolchain,
	file: TFile,
	folder: string,
	texPath: string,
	wantPdf: boolean,
	convert: (backend: PandocBackend, cwd?: string) => Promise<string>,
): Promise<string> {
	const { app } = env;
	let result: RemoteResult | undefined;
	const remoteBackend: PandocBackend = {
		async convert(input) {
			const { cwd: _cwd, ...pandoc } = input;
			let files: Record<string, ArrayBuffer> = {};
			if (wantPdf) {
				const resources = await collectResources(app, folder, pandoc.markdown);
				const headerResources = await collectResources(app, folder, pandoc.headerIncludes ?? "");
				files = { ...resources.files, ...headerResources.files };
				pandoc.markdown = resources.markdown;
				if (pandoc.headerIncludes) pandoc.headerIncludes = headerResources.markdown;
			}
			result = await remote.run({ pandoc, compile: wantPdf, engine: env.engine, files }, env.onProgress);
			return result.tex;
		},
	};
	await writeText(app, texPath, await convert(remoteBackend));
	if (!wantPdf) return texPath;
	if (!result?.pdf) throw new Error("The remote toolchain returned no PDF.");
	const pdf = await writeBinary(app, siblingPath(file, "pdf"), result.pdf);
	await openPdf(app, pdf);
	return pdf.path;
}

export async function exportNote(env: ExportEnv, file: TFile, wantPdf: boolean): Promise<string> {
	const reader = obsidianNoteReader(env.app);
	const rawText = await readWithDefaults(env.app, file, env.defaultFrontmatterNote);
	const assets = latexAssets();
	return buildDocument(env, file, wantPdf, (backend, cwd) =>
		coreExportNoteToLatex(reader, file, rawText, backend, assets, cwd),
	);
}

/** Exports the note to plain markdown — no pandoc involved (see `lavatex-core`'s `exportNoteToMarkdown`). */
export async function exportNoteToMarkdown(app: App, file: TFile, defaultFrontmatterNote: string): Promise<string> {
	const reader = obsidianNoteReader(app);
	const rawText = await readWithDefaults(app, file, defaultFrontmatterNote);
	const markdown = await coreExportNoteToMarkdown(reader, file, rawText);

	const outputPath = normalizePath(
		`${file.parent && file.parent.path !== "/" ? file.parent.path + "/" : ""}${file.basename}.exported.md`,
	);
	await writeText(app, outputPath, markdown);
	return outputPath;
}
