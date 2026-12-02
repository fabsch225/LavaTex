#!/bin/sh
# Installs or updates the LavaTex Obsidian plugin to the newest GitHub
# release, for vaults that don't install it from Obsidian's community
# plugin directory. Put this file in your vault's root folder and run
#
#   sh update-lavatex.sh
#
# then reload the plugin in Obsidian (or restart Obsidian). Your plugin
# settings (data.json) are kept. Pass a vault path to update a different
# vault: sh update-lavatex.sh ~/Notes
set -eu

REPO="fabsch225/LavaTex"
VAULT="${1:-$(cd "$(dirname "$0")" && pwd)}"
PLUGIN="$VAULT/.obsidian/plugins/lavatex"
OLD_PLUGIN="$VAULT/.obsidian/plugins/latex-exporter" # id before 0.3.0

if [ ! -d "$VAULT/.obsidian" ]; then
	echo "Not an Obsidian vault (no .obsidian folder): $VAULT" >&2
	exit 1
fi

version_of() {
	sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$1" 2>/dev/null | head -n 1
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "Downloading the newest LavaTex release…"
for asset in main.js manifest.json; do
	curl -fsSL -o "$tmp/$asset" "https://github.com/$REPO/releases/latest/download/$asset"
done

new=$(version_of "$tmp/manifest.json")
old=$(version_of "$PLUGIN/manifest.json")
if [ -n "$old" ] && [ "$old" = "$new" ]; then
	echo "Already up to date ($new)."
	exit 0
fi

mkdir -p "$PLUGIN"
cp "$tmp/main.js" "$tmp/manifest.json" "$PLUGIN/"
echo "Installed LavaTex ${new}${old:+ (was $old)} into $PLUGIN"

# Settings of the plugin's former id "latex-exporter" carry over once.
if [ -f "$OLD_PLUGIN/data.json" ] && [ ! -f "$PLUGIN/data.json" ]; then
	cp "$OLD_PLUGIN/data.json" "$PLUGIN/data.json"
	echo "Copied your settings from $OLD_PLUGIN. Disable \"LaTeX Exporter\" and delete that folder."
fi

if ! grep -q '"lavatex"' "$VAULT/.obsidian/community-plugins.json" 2>/dev/null; then
	echo "Enable it under Settings → Community plugins."
else
	echo "Reload it in Obsidian (or restart Obsidian) to use the new version."
fi
