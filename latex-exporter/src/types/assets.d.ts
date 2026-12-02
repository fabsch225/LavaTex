// pandoc/template.latex and pandoc/theorems.lua are bundled into main.js as
// strings (esbuild "text" loader), because a plugin installed from the
// community directory only receives main.js, manifest.json and styles.css.
declare module "*.latex" {
	const content: string;
	export default content;
}
declare module "*.lua" {
	const content: string;
	export default content;
}
