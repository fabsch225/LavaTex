/**
 * Build-time feature flags from `latex-exporter/features.json` (overridable
 * with LAVATEX_FEATURES, see esbuild.config.mjs). esbuild replaces every
 * `FEATURES.x` with a literal, so code behind a disabled flag is removed
 * from main.js.
 */
declare const FEATURES: {
	/** GitHub Actions / Cloud Run compilation (untested; off in releases). */
	readonly remoteCompilation: boolean;
	readonly pdfExport: boolean;
	readonly projectExport: boolean;
	readonly markdownExport: boolean;
	readonly cleanUp: boolean;
	/** Labels, references, end mark, raw LaTeX. */
	readonly editingCommands: boolean;
	/** Register a note's `macros:` with Obsidian's MathJax while it is open. */
	readonly mathMacros: boolean;
};
