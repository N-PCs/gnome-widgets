#!/usr/bin/env bash
set -euo pipefail

UUID="gnome-widgets@local"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"

if [[ "${1:-}" == "--uninstall" ]]; then
    echo "Disabling and removing ${UUID}..."
    gnome-extensions disable "${UUID}" 2>/dev/null || true
    rm -rf "${EXT_DIR}"
    echo "Uninstalled ${UUID}."
    exit 0
fi

if ! command -v glib-compile-schemas >/dev/null 2>&1; then
    echo "Error: glib-compile-schemas is required (install libglib2.0-bin / glib2-devel)." >&2
    exit 1
fi

mkdir -p "${HOME}/.local/share/gnome-shell/extensions"

if [[ "${SRC_DIR}" != "${EXT_DIR}" ]]; then
    echo "Installing GNOME Widgets to ${EXT_DIR}..."
    rm -rf "${EXT_DIR}"
    mkdir -p "${EXT_DIR}"
    cp -r "${SRC_DIR}/"* "${EXT_DIR}/"
else
    echo "Already in ${EXT_DIR}, compiling schemas in place..."
fi

echo "Compiling GSettings schemas..."
glib-compile-schemas "${EXT_DIR}/schemas"

if command -v gnome-extensions >/dev/null 2>&1; then
    echo "Enabling ${UUID}..."
    if ! gnome-extensions enable "${UUID}" 2>/dev/null; then
        echo "Note: GNOME Shell has not discovered ${UUID} yet."
        echo "Log out and back in (Wayland) or press Alt+F2 -> r (X11), then run:"
        echo "  gnome-extensions enable ${UUID}"
    else
        echo "Enabled ${UUID}! Restart GNOME Shell (log out/in on Wayland) if widgets do not appear immediately."
    fi
fi

echo "Done! Open settings anytime with: gnome-extensions prefs ${UUID}"
