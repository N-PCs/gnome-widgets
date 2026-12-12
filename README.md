# GNOME Widgets

**An all-in-one desktop widgets & top bar productivity suite for GNOME Shell (45–50).**

Choose between **Nothing OS**, **macOS Sonoma/Sequoia**, and **Stock Android Material You** aesthetics, snap and resize widgets in real time on your desktop, and replace half a dozen separate top-bar extensions with one unified suite.

---

## Theme Gallery

Pick any theme visually from the **Theme Gallery** inside Preferences:

### Nothing OS
| Nothing Dark | Nothing Light | OLED Pure Black | Nothing Glass | Monochrome |
| :---: | :---: | :---: | :---: | :---: |
| ![Nothing Dark](assets/previews/nothing-dark.svg) | ![Nothing Light](assets/previews/nothing-light.svg) | ![OLED Pure Black](assets/previews/oled-black.svg) | ![Nothing Glass](assets/previews/nothing-glass.svg) | ![Monochrome](assets/previews/monochrome.svg) |

### macOS & Stock Android Material You
| macOS Dark (Frosted) | macOS Light (Frosted) | Material You Dark | Material You Light | Material You Sage |
| :---: | :---: | :---: | :---: | :---: |
| ![macOS Dark](assets/previews/macos-dark.svg) | ![macOS Light](assets/previews/macos-light.svg) | ![Material You Dark](assets/previews/material-dark.svg) | ![Material You Light](assets/previews/material-light.svg) | ![Material You Sage](assets/previews/material-sage.svg) |

---

## Features

### Desktop Widgets
- **Analog Clock** — Cairo-drawn dial that adapts to Nothing OS, macOS, and Material You styles, with configurable size (`156px` / `186px` / `220px`), dial style, and second hand.
- **Digital Clock** — Tight pill with 12h/24h mode and optional seconds.
- **Date Card** — Day, date number, and optional month header.
- **System Monitor** — Live Battery, CPU, and RAM percentages with configurable polling interval (`1–10s`).
- **Weather** — Auto-detects location by IP or uses your custom city via `wttr.in`, supports `°C`/`°F` and 3-day mini forecast.
- **Media Player (MPRIS)** — Controls Spotify, Firefox, Chrome, VLC, etc., with auto-hide when idle and an on/off switch.
- **Daily Tasks (Todo)** — Add, check off, and delete tasks directly on your desktop or in Preferences.

### Alignment, Proportion & Real-Time Resizing
- **Smart Alignment & Snap Guides** — While dragging any widget, red/accent guide lines appear to snap edges, centers, monitor midlines, and proportional spacing (`4–48px` configurable gap).
- **Layout Presets** — One-click *Default Split*, *Left Stack*, *Right Stack*, and *Centered Grid* arrangements.
- **Real-Time Corner Resizing** — Hover over any unlocked widget's bottom-right corner and drag the resize grip (`0.65x`–`1.80x`) to scale it smoothly in real time.
- **Global Scale Slider** — Adjust all widgets proportionally from Preferences or the Top Bar Hub.

### All-in-One Top Bar Suite
Every module can be enabled/disabled independently under **Top Bar Suite** in Preferences:
- **GNOME Widgets Hub** — Quick control center to toggle desktop widgets, lock positions, toggle snap guides, switch themes, apply layout presets, and scale widgets.
- **Clipboard Manager** — Automatic clipboard history with search filter, pin (`★`), delete, and 1-click copy.
- **Quick Shell Access** — Asynchronous bash command runner in the top bar with inline scrollable output, Copy Output, and customizable 1-click preset commands.
- **Emoji & Symbol Picker** — Searchable emoji & symbol grid with `Recent`, `Smileys`, `Hands`, `Hearts`, `Objects`, and `Symbols`.
- **Compact System Pill** — Live `CPU · RAM` indicator with Battery & Uptime popup.
- **Compact Media Pill** — Track title with inline Previous / Play-Pause / Next controls.

---

## Quick Installation

### Option 1: One-Line Installer (Recommended)

```bash
git clone https://github.com/N-PCs/gnome-widgets.git /tmp/gnome-widgets && bash /tmp/gnome-widgets/install.sh
```

### Option 2: Manual Installation

```bash
git clone https://github.com/N-PCs/gnome-widgets.git ~/.local/share/gnome-shell/extensions/gnome-widgets@local
glib-compile-schemas ~/.local/share/gnome-shell/extensions/gnome-widgets@local/schemas
```

Then restart GNOME Shell:
- **Wayland:** Log out and log back in.
- **X11:** Press `Alt+F2`, type `r`, and press `Enter`.

Enable the extension and open settings:

```bash
gnome-extensions enable gnome-widgets@local
gnome-extensions prefs gnome-widgets@local
```

### Uninstall

```bash
bash ~/.local/share/gnome-shell/extensions/gnome-widgets@local/install.sh --uninstall
```

---

## Requirements
- **GNOME Shell:** 45, 46, 47, 48, 49, or 50
- **Tools:** `glib-compile-schemas` (usually preinstalled via `glib2`)
- **Optional Font:** [Doto](https://fonts.google.com/specimen/Doto) for Nothing OS dot-matrix typography

## License
MIT
