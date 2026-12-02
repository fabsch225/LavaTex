import type { App } from "obsidian";

import type { LatexExporterSettings } from "../settings";
import { CloudRunToolchain } from "./cloudRun";
import { GitHubActionsToolchain } from "./githubActions";
import type { RemoteToolchain } from "./types";

/**
 * The remote toolchain the settings select. Only reachable when the
 * remoteCompilation build flag is on; otherwise esbuild drops this module.
 */
export function createRemoteToolchain(app: App, settings: () => LatexExporterSettings): RemoteToolchain {
	return settings().remoteBackend === "cloudrun" ? new CloudRunToolchain(app, settings) : new GitHubActionsToolchain(app, settings);
}
