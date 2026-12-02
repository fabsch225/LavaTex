import { type App, Notice, Platform, PluginSettingTab, SecretComponent, Setting } from "obsidian";

import type { LatexEngine } from "lavatex-core";

import type LatexExporterPlugin from "./main";

/** Feature switches. Disabled features drop their commands from the palette. */
export interface FeatureToggles {
	/** Compile on your own GitHub Actions / Cloud Run backend (sends notes there). */
	remoteCompilation: boolean;
	pdfExport: boolean;
	projectExport: boolean;
	markdownExport: boolean;
	cleanUp: boolean;
	/** Labels, references, end mark, raw LaTeX. */
	editingCommands: boolean;
	/** Register a note's `macros:` with Obsidian's MathJax while it is open. */
	mathMacros: boolean;
}

export const DEFAULT_FEATURES: FeatureToggles = {
	remoteCompilation: false,
	pdfExport: true,
	projectExport: true,
	markdownExport: true,
	cleanUp: true,
	editingCommands: true,
	mathMacros: true,
};

export interface LatexExporterSettings {
	features: FeatureToggles;
	/** Vault path of the note whose frontmatter fills in what an exported note doesn't set; "" for none. */
	defaultFrontmatterNote: string;
	/** Desktop only — mobile always compiles remotely. */
	compileMode: "local" | "remote";
	/** Used both locally and remotely. */
	latexEngine: LatexEngine;
	remoteBackend: "github" | "cloudrun";
	/** `owner/name` of the user's private compile repo. */
	githubRepo: string;
	/** Secret-storage id of the fine-grained GitHub token (never the token itself). */
	githubTokenSecret: string;
	githubWorkflow: string;
	cloudRunUrl: string;
	/** Secret-storage id of the service account key JSON (never the key itself). */
	cloudRunKeySecret: string;
}

export const DEFAULT_SETTINGS: LatexExporterSettings = {
	features: DEFAULT_FEATURES,
	defaultFrontmatterNote: "",
	compileMode: "local",
	latexEngine: "latexmk",
	remoteBackend: "github",
	githubRepo: "",
	githubTokenSecret: "",
	githubWorkflow: "lavatex.yml",
	cloudRunUrl: "",
	cloudRunKeySecret: "",
};

export class LatexExporterSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: LatexExporterPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const settings = this.plugin.settings;
		containerEl.empty();

		new Setting(containerEl).setName("Features").setHeading();
		const feature = (key: keyof FeatureToggles, name: string, desc: string) =>
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addToggle((toggle) =>
					toggle.setValue(settings.features[key]).onChange(async (value) => {
						settings.features[key] = value;
						await this.plugin.saveSettings();
						this.display();
					}),
				);
		feature("pdfExport", "PDF export", "Commands that compile notes and projects to PDF (needs a LaTeX engine).");
		feature("projectExport", "Project export", "Commands for notes whose frontmatter lists chapters.");
		feature("markdownExport", "Plain Markdown export", "Export a note as portable Markdown; needs no pandoc and works on mobile.");
		feature("cleanUp", "Clean up command", "Moves a note's generated export files to the trash.");
		feature("editingCommands", "Editing commands", "Insert labels, references, the environment end mark and raw LaTeX.");
		feature(
			"mathMacros",
			"Macros in notes",
			"Render a note's macros: frontmatter and inline \\newcommand definitions in Obsidian's math preview. Turning this off takes effect after a restart.",
		);
		feature(
			"remoteCompilation",
			"Remote compilation",
			"Compile on a GitHub Actions or Google Cloud Run backend in your own account. Notes and their images are sent there. Required for LaTeX/PDF export on mobile.",
		);

		new Setting(containerEl).setName("Export").setHeading();

		new Setting(containerEl)
			.setName("Default frontmatter")
			.setDesc(
				"A note whose frontmatter (preamble, theorems, author, ...) every export uses for the fields the exported note doesn't set itself. The title always defaults to the note's file name. Leave empty for none.",
			)
			.addText((text) =>
				text
					.setPlaceholder("Util/Default frontmatter.md")
					.setValue(settings.defaultFrontmatterNote)
					.onChange(async (value) => {
						settings.defaultFrontmatterNote = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		if (Platform.isDesktopApp && settings.features.remoteCompilation) {
			new Setting(containerEl)
				.setName("Compile with")
				.setDesc("Local uses pandoc, pandoc-crossref and latexmk installed on this computer. Mobile always compiles remotely.")
				.addDropdown((dropdown) =>
					dropdown
						.addOption("local", "Local toolchain")
						.addOption("remote", "Remote backend")
						.setValue(settings.compileMode)
						.onChange(async (value) => {
							settings.compileMode = value as LatexExporterSettings["compileMode"];
							await this.plugin.saveSettings();
						}),
				);
		}

		if (settings.features.pdfExport) {
			new Setting(containerEl)
				.setName("LaTeX engine")
				.setDesc(
					"latexmk runs pdfLaTeX from a full TeX distribution. Tectonic is a small XeTeX-based engine that downloads only the packages a document needs, so no TeX install is required (locally: brew install tectonic). Applies to local and remote compilation.",
				)
				.addDropdown((dropdown) =>
					dropdown
						.addOption("latexmk", "latexmk (pdfLaTeX)")
						.addOption("tectonic", "Tectonic (XeTeX, on-demand packages)")
						.setValue(settings.latexEngine)
						.onChange(async (value) => {
							settings.latexEngine = value as LatexEngine;
							await this.plugin.saveSettings();
						}),
				);
		}

		if (!settings.features.remoteCompilation) return;

		new Setting(containerEl).setName("Remote compilation").setHeading();

		new Setting(containerEl)
			.setName("Remote backend")
			.setDesc("Where exports run when compiling remotely. Both run in your own account; see the setup guide.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("github", "GitHub Actions")
					.addOption("cloudrun", "Google Cloud Run")
					.setValue(settings.remoteBackend)
					.onChange(async (value) => {
						settings.remoteBackend = value as LatexExporterSettings["remoteBackend"];
						await this.plugin.saveSettings();
						this.display();
					}),
			);

		if (settings.remoteBackend === "github") {
			new Setting(containerEl)
				.setName("Repository")
				.setDesc("Your private repository holding .github/workflows/lavatex.yml, as owner/name.")
				.addText((text) =>
					text
						.setPlaceholder("you/lavatex-compile")
						.setValue(settings.githubRepo)
						.onChange(async (value) => {
							settings.githubRepo = value.trim();
							await this.plugin.saveSettings();
						}),
				);
			new Setting(containerEl)
				.setName("GitHub token")
				.setDesc("A fine-grained token for that one repository only, with Contents and Actions set to read and write.")
				.addComponent((el) =>
					new SecretComponent(this.app, el).setValue(settings.githubTokenSecret).onChange(async (value) => {
						settings.githubTokenSecret = value;
						await this.plugin.saveSettings();
					}),
				);
			new Setting(containerEl)
				.setName("Workflow file")
				.addText((text) =>
					text
						.setPlaceholder("lavatex.yml")
						.setValue(settings.githubWorkflow)
						.onChange(async (value) => {
							settings.githubWorkflow = value.trim();
							await this.plugin.saveSettings();
						}),
				);
		} else {
			new Setting(containerEl)
				.setName("Service URL")
				.setDesc("Printed by deploy.sh, e.g. https://lavatex-compiler-xxxx.europe-west1.run.app")
				.addText((text) =>
					text
						.setPlaceholder("https://…run.app")
						.setValue(settings.cloudRunUrl)
						.onChange(async (value) => {
							settings.cloudRunUrl = value.trim();
							await this.plugin.saveSettings();
						}),
				);
			new Setting(containerEl)
				.setName("Service account key")
				.setDesc("The whole JSON key file of the lavatex-client service account.")
				.addComponent((el) =>
					new SecretComponent(this.app, el).setValue(settings.cloudRunKeySecret).onChange(async (value) => {
						settings.cloudRunKeySecret = value;
						await this.plugin.saveSettings();
					}),
				);
		}

		new Setting(containerEl)
			.setName("Test connection")
			.setDesc("Checks the remote backend's configuration and credentials. Nothing is compiled.")
			.addButton((button) =>
				button.setButtonText("Test").onClick(async () => {
					button.setDisabled(true);
					try {
						new Notice(await this.plugin.remoteToolchain().check());
					} catch (err) {
						new Notice(`Connection failed: ${err instanceof Error ? err.message : String(err)}`, 10_000);
					} finally {
						button.setDisabled(false);
					}
				}),
			);
	}
}
