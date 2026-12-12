import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const CLIPBOARD_FILE = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    'gnome-widgets-clipboard.json',
]);

const EMOJI_RECENT_FILE = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    'gnome-widgets-emojis.json',
]);

const EMOJI_DATA = [
    {c: '😀', k: 'grin smile happy face', g: 'Smileys'},
    {c: '😃', k: 'smile happy joy', g: 'Smileys'},
    {c: '😄', k: 'laugh happy smile', g: 'Smileys'},
    {c: '😁', k: 'grin beam teeth', g: 'Smileys'},
    {c: '😅', k: 'sweat laugh relief', g: 'Smileys'},
    {c: '😂', k: 'joy tears laugh lol', g: 'Smileys'},
    {c: '🤣', k: 'rofl laugh floor', g: 'Smileys'},
    {c: '😊', k: 'blush smile warm', g: 'Smileys'},
    {c: '😇', k: 'angel halo innocent', g: 'Smileys'},
    {c: '🙂', k: 'slight smile ok', g: 'Smileys'},
    {c: '😉', k: 'wink flirt', g: 'Smileys'},
    {c: '😍', k: 'heart eyes love', g: 'Smileys'},
    {c: '🤩', k: 'star struck excited', g: 'Smileys'},
    {c: '😘', k: 'kiss love', g: 'Smileys'},
    {c: '😋', k: 'yum tongue food', g: 'Smileys'},
    {c: '😜', k: 'wink tongue playful', g: 'Smileys'},
    {c: '🤪', k: 'zany crazy silly', g: 'Smileys'},
    {c: '🤨', k: 'eyebrow skeptical', g: 'Smileys'},
    {c: '🧐', k: 'monocle inspect curious', g: 'Smileys'},
    {c: '🤓', k: 'nerd glasses geek', g: 'Smileys'},
    {c: '😎', k: 'cool sunglasses chill', g: 'Smileys'},
    {c: '🥳', k: 'party celebrate birthday', g: 'Smileys'},
    {c: '😏', k: 'smirk sly', g: 'Smileys'},
    {c: '😒', k: 'unamused meh', g: 'Smileys'},
    {c: '😔', k: 'pensive sad', g: 'Smileys'},
    {c: '😴', k: 'sleep tired zzz', g: 'Smileys'},
    {c: '🤯', k: 'mind blown shocked', g: 'Smileys'},
    {c: '😳', k: 'flushed embarrassed', g: 'Smileys'},
    {c: '🥺', k: 'pleading puppy eyes', g: 'Smileys'},
    {c: '😭', k: 'cry sob sad', g: 'Smileys'},
    {c: '😤', k: 'triumph huff', g: 'Smileys'},
    {c: '😡', k: 'angry mad', g: 'Smileys'},
    {c: '🤔', k: 'think hmm', g: 'Smileys'},
    {c: '🤫', k: 'shh quiet secret', g: 'Smileys'},
    {c: '🫡', k: 'salute respect', g: 'Smileys'},

    {c: '👍', k: 'thumbs up yes good ok', g: 'Gestures'},
    {c: '👎', k: 'thumbs down no bad', g: 'Gestures'},
    {c: '👌', k: 'ok perfect nice', g: 'Gestures'},
    {c: '✌️', k: 'peace victory two', g: 'Gestures'},
    {c: '🤞', k: 'crossed fingers luck', g: 'Gestures'},
    {c: '🤟', k: 'love you hand', g: 'Gestures'},
    {c: '🤘', k: 'rock metal', g: 'Gestures'},
    {c: '👏', k: 'clap applause bravo', g: 'Gestures'},
    {c: '🙌', k: 'raise hands hooray', g: 'Gestures'},
    {c: '🙏', k: 'pray please thanks namaste', g: 'Gestures'},
    {c: '🤝', k: 'handshake deal agree', g: 'Gestures'},
    {c: '💪', k: 'muscle strong flex', g: 'Gestures'},
    {c: '👋', k: 'wave hello bye', g: 'Gestures'},
    {c: '🤙', k: 'call me shaka', g: 'Gestures'},
    {c: '👆', k: 'point up', g: 'Gestures'},
    {c: '👇', k: 'point down', g: 'Gestures'},
    {c: '👈', k: 'point left', g: 'Gestures'},
    {c: '👉', k: 'point right', g: 'Gestures'},
    {c: '🫶', k: 'heart hands love', g: 'Gestures'},
    {c: '👀', k: 'eyes look watch', g: 'Gestures'},
    {c: '🧠', k: 'brain smart think', g: 'Gestures'},

    {c: '❤️', k: 'red heart love', g: 'Hearts'},
    {c: '🧡', k: 'orange heart', g: 'Hearts'},
    {c: '💛', k: 'yellow heart', g: 'Hearts'},
    {c: '💚', k: 'green heart', g: 'Hearts'},
    {c: '💙', k: 'blue heart', g: 'Hearts'},
    {c: '💜', k: 'purple heart', g: 'Hearts'},
    {c: '🖤', k: 'black heart', g: 'Hearts'},
    {c: '🤍', k: 'white heart', g: 'Hearts'},
    {c: '💔', k: 'broken heart', g: 'Hearts'},
    {c: '💖', k: 'sparkle heart', g: 'Hearts'},
    {c: '🔥', k: 'fire hot lit flame', g: 'Hearts'},
    {c: '✨', k: 'sparkles magic stars', g: 'Hearts'},
    {c: '⭐', k: 'star favorite', g: 'Hearts'},
    {c: '🌟', k: 'glowing star', g: 'Hearts'},
    {c: '⚡', k: 'lightning bolt fast zap', g: 'Hearts'},
    {c: '💥', k: 'boom explosion', g: 'Hearts'},
    {c: '💯', k: '100 hundred perfect', g: 'Hearts'},
    {c: '🎉', k: 'party popper tada', g: 'Hearts'},
    {c: '🏆', k: 'trophy win award', g: 'Hearts'},
    {c: '🎯', k: 'target bullseye goal', g: 'Hearts'},

    {c: '💻', k: 'laptop computer code', g: 'Objects'},
    {c: '🖥️', k: 'desktop monitor', g: 'Objects'},
    {c: '⌨️', k: 'keyboard type', g: 'Objects'},
    {c: '🖱️', k: 'mouse click', g: 'Objects'},
    {c: '📱', k: 'phone mobile', g: 'Objects'},
    {c: '🎧', k: 'headphones music audio', g: 'Objects'},
    {c: '🎵', k: 'music note', g: 'Objects'},
    {c: '🚀', k: 'rocket launch ship', g: 'Objects'},
    {c: '⚙️', k: 'gear settings config', g: 'Objects'},
    {c: '🔧', k: 'wrench tool fix', g: 'Objects'},
    {c: '🔨', k: 'hammer build', g: 'Objects'},
    {c: '🐛', k: 'bug insect debug', g: 'Objects'},
    {c: '🔒', k: 'lock secure', g: 'Objects'},
    {c: '🔓', k: 'unlock open', g: 'Objects'},
    {c: '🔑', k: 'key password', g: 'Objects'},
    {c: '📌', k: 'pin pushpin', g: 'Objects'},
    {c: '📝', k: 'memo note write', g: 'Objects'},
    {c: '📁', k: 'folder directory', g: 'Objects'},
    {c: '📅', k: 'calendar date', g: 'Objects'},
    {c: '⏰', k: 'alarm clock time', g: 'Objects'},
    {c: '☕', k: 'coffee tea cup', g: 'Objects'},
    {c: '🍕', k: 'pizza food', g: 'Objects'},
    {c: '☀️', k: 'sun weather', g: 'Objects'},
    {c: '🌙', k: 'moon night dark', g: 'Objects'},

    {c: '✅', k: 'check done yes green', g: 'Symbols'},
    {c: '❌', k: 'cross wrong no x', g: 'Symbols'},
    {c: '⚠️', k: 'warning alert caution', g: 'Symbols'},
    {c: '❗', k: 'exclamation important', g: 'Symbols'},
    {c: '❓', k: 'question help', g: 'Symbols'},
    {c: 'ℹ️', k: 'info information', g: 'Symbols'},
    {c: '➕', k: 'plus add', g: 'Symbols'},
    {c: '➖', k: 'minus subtract', g: 'Symbols'},
    {c: '→', k: 'arrow right', g: 'Symbols'},
    {c: '←', k: 'arrow left', g: 'Symbols'},
    {c: '↑', k: 'arrow up', g: 'Symbols'},
    {c: '↓', k: 'arrow down', g: 'Symbols'},
    {c: '↔', k: 'arrow left right', g: 'Symbols'},
    {c: '↗', k: 'arrow up right', g: 'Symbols'},
    {c: '•', k: 'bullet dot', g: 'Symbols'},
    {c: '°', k: 'degree temperature', g: 'Symbols'},
    {c: '±', k: 'plus minus', g: 'Symbols'},
    {c: '×', k: 'multiply times', g: 'Symbols'},
    {c: '÷', k: 'divide', g: 'Symbols'},
    {c: '≈', k: 'approx', g: 'Symbols'},
    {c: '≠', k: 'not equal', g: 'Symbols'},
    {c: '≤', k: 'less equal', g: 'Symbols'},
    {c: '≥', k: 'greater equal', g: 'Symbols'},
    {c: '∞', k: 'infinity', g: 'Symbols'},
    {c: '⌘', k: 'command cmd', g: 'Symbols'},
    {c: '⌥', k: 'option alt', g: 'Symbols'},
    {c: '⇧', k: 'shift', g: 'Symbols'},
    {c: '⏎', k: 'enter return', g: 'Symbols'},
];

function readJsonFile(path, fallback) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        if (ok) {
            const parsed = JSON.parse(new TextDecoder().decode(bytes));
            return parsed ?? fallback;
        }
    } catch (_e) {
        // Ignore missing/corrupt file
    }
    return fallback;
}

function writeJsonFile(path, data) {
    try {
        GLib.file_set_contents(path, JSON.stringify(data, null, 2));
    } catch (_e) {
        // Ignore write error
    }
}

export class GnomeWidgetsTopBarManager {
    constructor(extension, settings, callbacks) {
        this._ext = extension;
        this._settings = settings;
        this._callbacks = callbacks;
        this._indicators = {};
        this._settingsSignals = [];
        this._selectionSignalId = 0;
        this._activeSubprocess = null;
        this._shellTimeoutId = 0;

        this._clipboardHistory = readJsonFile(CLIPBOARD_FILE, []);
        if (!Array.isArray(this._clipboardHistory))
            this._clipboardHistory = [];

        this._recentEmojis = readJsonFile(EMOJI_RECENT_FILE, ['👍', '🔥', '❤️', '😂', '✨', '🚀', '✅']);
        if (!Array.isArray(this._recentEmojis))
            this._recentEmojis = ['👍', '🔥', '❤️', '😂', '✨', '🚀', '✅'];

        this._lastStats = {cpu: '--%', ram: '--%', bat: '--'};
        this._lastMedia = {active: false, status: 'Stopped', title: 'No Media', artist: ''};

        this._bindSettings();
        this._initClipboardWatcher();
        this._rebuildIndicators();
    }

    _bindSettings() {
        const keys = [
            'topbar-show-hub',
            'topbar-show-clipboard',
            'topbar-show-shell',
            'topbar-show-emoji',
            'topbar-show-sys',
            'topbar-show-media',
            'topbar-position',
        ];
        for (const key of keys) {
            this._settingsSignals.push(
                this._settings.connect(`changed::${key}`, () => this._rebuildIndicators())
            );
        }

        this._settingsSignals.push(
            this._settings.connect('changed::topbar-shell-commands', () => this._renderShellPresets?.())
        );
        this._settingsSignals.push(
            this._settings.connect('changed::flavour', () => this._syncHubState?.())
        );
        this._settingsSignals.push(
            this._settings.connect('changed::widgets-enabled', () => this._syncHubState?.())
        );
        this._settingsSignals.push(
            this._settings.connect('changed::lock-positions', () => this._syncHubState?.())
        );
        this._settingsSignals.push(
            this._settings.connect('changed::snap-to-align', () => this._syncHubState?.())
        );
    }

    _initClipboardWatcher() {
        try {
            const selection = global.display.get_selection();
            if (selection) {
                this._selectionSignalId = selection.connect('owner-changed', (_sel, type) => {
                    if (type === Meta.SelectionType.SELECTION_CLIPBOARD)
                        this._captureClipboard();
                });
            }
        } catch (_e) {
            // Fallback to capture on menu open
        }
        this._captureClipboard();
    }

    _captureClipboard() {
        try {
            const clipboard = St.Clipboard.get_default();
            clipboard.get_text(St.ClipboardType.CLIPBOARD, (_cb, text) => {
                if (!this._settings || !text)
                    return;
                const trimmed = text.trim();
                if (!trimmed)
                    return;
                this._addClipboardEntry(text);
            });
        } catch (_e) {
            // Ignore
        }
    }

    _addClipboardEntry(text) {
        const limit = Math.max(5, Math.min(100, this._settings?.get_int('topbar-clipboard-limit') || 25));
        const existingIdx = this._clipboardHistory.findIndex(item => item.text === text);
        let pinned = false;
        if (existingIdx >= 0) {
            pinned = Boolean(this._clipboardHistory[existingIdx].pinned);
            this._clipboardHistory.splice(existingIdx, 1);
        }
        this._clipboardHistory.unshift({text, pinned, ts: Date.now()});

        const pinnedItems = this._clipboardHistory.filter(i => i.pinned);
        const unpinnedItems = this._clipboardHistory.filter(i => !i.pinned);
        const maxUnpinned = Math.max(1, limit - pinnedItems.length);
        this._clipboardHistory = [
            ...pinnedItems,
            ...unpinnedItems.slice(0, maxUnpinned),
        ];
        writeJsonFile(CLIPBOARD_FILE, this._clipboardHistory);
        this._renderClipboardList?.();
    }

    _copyToClipboard(text) {
        const cb = St.Clipboard.get_default();
        cb.set_text(St.ClipboardType.CLIPBOARD, text);
        cb.set_text(St.ClipboardType.PRIMARY, text);
    }

    _destroyIndicators() {
        for (const ind of Object.values(this._indicators)) {
            try {
                ind.destroy();
            } catch (_e) {
                // Ignore
            }
        }
        this._indicators = {};
        this._sysPillLabel = null;
        this._sysPopupCpu = null;
        this._sysPopupRam = null;
        this._sysPopupBat = null;
        this._sysPopupUp = null;
        this._mediaPillLabel = null;
        this._mediaPlayIcon = null;
        this._mediaPopupTitle = null;
        this._mediaPopupArtist = null;
        this._syncHubState = null;
        this._renderClipboardList = null;
        this._renderShellPresets = null;
    }

    _rebuildIndicators() {
        this._destroyIndicators();
        if (!this._settings)
            return;

        const box = this._settings.get_string('topbar-position') || 'right';
        const validBox = ['left', 'center', 'right'].includes(box) ? box : 'right';

        if (this._settings.get_boolean('topbar-show-media'))
            this._addIndicator('gnome-widgets-media', this._createMediaIndicator(), validBox);
        if (this._settings.get_boolean('topbar-show-sys'))
            this._addIndicator('gnome-widgets-sys', this._createSystemIndicator(), validBox);
        if (this._settings.get_boolean('topbar-show-emoji'))
            this._addIndicator('gnome-widgets-emoji', this._createEmojiIndicator(), validBox);
        if (this._settings.get_boolean('topbar-show-clipboard'))
            this._addIndicator('gnome-widgets-clipboard', this._createClipboardIndicator(), validBox);
        if (this._settings.get_boolean('topbar-show-shell'))
            this._addIndicator('gnome-widgets-shell', this._createShellIndicator(), validBox);
        if (this._settings.get_boolean('topbar-show-hub'))
            this._addIndicator('gnome-widgets-hub', this._createHubIndicator(), validBox);

        this.updateStats(this._lastStats);
        this.updateMedia(this._lastMedia);
    }

    _addIndicator(role, indicator, box) {
        this._indicators[role] = indicator;
        Main.panel.addToStatusArea(role, indicator, 0, box);
    }

    _createHubIndicator() {
        const btn = new PanelMenu.Button(0.0, 'GNOME Widgets Hub', false);
        const box = new St.BoxLayout({style_class: 'nothing-panel-box'});
        const dot = new St.Widget({
            style_class: 'nothing-panel-dot',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = new St.Icon({
            icon_name: 'view-grid-symbolic',
            style_class: 'system-status-icon',
        });
        box.add_child(dot);
        box.add_child(icon);
        btn.add_child(box);

        const widgetsSwitch = new PopupMenu.PopupSwitchMenuItem(
            'Desktop Widgets',
            this._settings.get_boolean('widgets-enabled')
        );
        widgetsSwitch.connect('toggled', (_item, state) => {
            this._settings.set_boolean('widgets-enabled', state);
        });
        btn.menu.addMenuItem(widgetsSwitch);

        const lockSwitch = new PopupMenu.PopupSwitchMenuItem(
            'Lock Widget Positions',
            this._settings.get_boolean('lock-positions')
        );
        lockSwitch.connect('toggled', (_item, state) => {
            this._settings.set_boolean('lock-positions', state);
        });
        btn.menu.addMenuItem(lockSwitch);

        const snapSwitch = new PopupMenu.PopupSwitchMenuItem(
            'Snap & Alignment Guides',
            this._settings.get_boolean('snap-to-align')
        );
        snapSwitch.connect('toggled', (_item, state) => {
            this._settings.set_boolean('snap-to-align', state);
        });
        btn.menu.addMenuItem(snapSwitch);

        btn.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const flavourSub = new PopupMenu.PopupSubMenuMenuItem('Theme & Flavour');
        const flavours = [
            ['nothing-dark', 'Nothing Dark'],
            ['nothing-light', 'Nothing Light'],
            ['oled-black', 'OLED Pure Black'],
            ['nothing-glass', 'Nothing Glass'],
            ['monochrome', 'Nothing Monochrome'],
            ['macos-dark', 'macOS Dark (Frosted)'],
            ['macos-light', 'macOS Light (Frosted)'],
            ['material-dark', 'Android Material You Dark'],
            ['material-light', 'Android Material You Light'],
            ['material-sage', 'Android Material You Sage'],
        ];
        const flavourItems = {};
        for (const [id, label] of flavours) {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () => this._settings.set_string('flavour', id));
            flavourSub.menu.addMenuItem(item);
            flavourItems[id] = item;
        }
        btn.menu.addMenuItem(flavourSub);

        const layoutSub = new PopupMenu.PopupSubMenuMenuItem('Apply Layout Preset');
        const presets = [
            ['default', 'Default Split'],
            ['left-stack', 'Left Stack'],
            ['right-stack', 'Right Stack'],
            ['centered', 'Centered Grid'],
        ];
        for (const [id, label] of presets) {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () => {
                this._settings.set_string('layout-preset', id);
                this._settings.set_int(
                    'apply-preset-nonce',
                    this._settings.get_int('apply-preset-nonce') + 1
                );
            });
            layoutSub.menu.addMenuItem(item);
        }
        btn.menu.addMenuItem(layoutSub);

        const modulesSub = new PopupMenu.PopupSubMenuMenuItem('Top Bar Modules');
        const moduleDefs = [
            ['topbar-show-clipboard', 'Clipboard Manager'],
            ['topbar-show-shell', 'Quick Shell'],
            ['topbar-show-emoji', 'Emoji & Symbols'],
            ['topbar-show-sys', 'System Pill'],
            ['topbar-show-media', 'Media Pill'],
        ];
        for (const [key, label] of moduleDefs) {
            const sw = new PopupMenu.PopupSwitchMenuItem(label, this._settings.get_boolean(key));
            sw.connect('toggled', (_item, state) => {
                this._settings.set_boolean(key, state);
            });
            modulesSub.menu.addMenuItem(sw);
        }
        btn.menu.addMenuItem(modulesSub);

        const scaleMenuItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const scaleBox = new St.BoxLayout({x_expand: true, style: 'spacing: 8px;'});
        scaleBox.add_child(new St.Label({
            text: 'Widget Scale',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const scaleValLbl = new St.Label({
            text: `${this._settings.get_double('global-scale').toFixed(2)}x`,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-topbar-muted',
        });
        const adjustScale = delta => {
            const cur = this._settings.get_double('global-scale') || 1.0;
            const next = delta === 0
                ? 1.0
                : Math.round(Math.max(0.65, Math.min(1.6, cur + delta)) * 100) / 100;
            this._settings.set_double('global-scale', next);
            scaleValLbl.set_text(`${next.toFixed(2)}x`);
        };
        const minusBtn = new St.Button({label: '−', style_class: 'nothing-topbar-mini-btn'});
        minusBtn.connect('clicked', () => adjustScale(-0.1));
        const resetBtn = new St.Button({label: '1x', style_class: 'nothing-topbar-mini-btn'});
        resetBtn.connect('clicked', () => adjustScale(0));
        const plusBtn = new St.Button({label: '+', style_class: 'nothing-topbar-mini-btn'});
        plusBtn.connect('clicked', () => adjustScale(0.1));

        scaleBox.add_child(scaleValLbl);
        scaleBox.add_child(minusBtn);
        scaleBox.add_child(resetBtn);
        scaleBox.add_child(plusBtn);
        scaleMenuItem.add_child(scaleBox);
        btn.menu.addMenuItem(scaleMenuItem);

        btn.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const settingsItem = new PopupMenu.PopupMenuItem('Extension Settings...');
        settingsItem.connect('activate', () => {
            btn.menu.close();
            this._ext.openPreferences();
        });
        btn.menu.addMenuItem(settingsItem);

        this._syncHubState = () => {
            if (!this._settings)
                return;
            widgetsSwitch.setToggleState(this._settings.get_boolean('widgets-enabled'));
            lockSwitch.setToggleState(this._settings.get_boolean('lock-positions'));
            snapSwitch.setToggleState(this._settings.get_boolean('snap-to-align'));
            scaleValLbl.set_text(`${this._settings.get_double('global-scale').toFixed(2)}x`);
            const activeFlavour = this._settings.get_string('flavour');
            for (const [id, item] of Object.entries(flavourItems))
                item.setOrnament(id === activeFlavour ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE);
        };
        this._syncHubState();

        return btn;
    }

    _createClipboardIndicator() {
        const btn = new PanelMenu.Button(0.0, 'GNOME Widgets Clipboard', false);
        btn.add_child(new St.Icon({
            icon_name: 'edit-paste-symbolic',
            style_class: 'system-status-icon',
        }));

        const containerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const root = new St.BoxLayout({
            vertical: true,
            style_class: 'nothing-topbar-popup',
            width: 340,
        });

        const searchEntry = new St.Entry({
            style_class: 'nothing-topbar-entry',
            hint_text: 'Search clipboard history...',
            can_focus: true,
            x_expand: true,
        });
        root.add_child(searchEntry);

        const scroll = new St.ScrollView({
            style_class: 'nothing-topbar-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 300px; margin-top: 8px; margin-bottom: 8px;',
        });
        const listBox = new St.BoxLayout({vertical: true, style: 'spacing: 4px;'});
        scroll.set_child(listBox);
        root.add_child(scroll);

        const footer = new St.BoxLayout({vertical: false, style: 'spacing: 8px;'});
        const countLbl = new St.Label({
            text: '0 items',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-topbar-muted',
        });
        const clearBtn = new St.Button({
            label: 'Clear Unpinned',
            style_class: 'nothing-topbar-mini-btn',
        });
        clearBtn.connect('clicked', () => {
            this._clipboardHistory = this._clipboardHistory.filter(i => i.pinned);
            writeJsonFile(CLIPBOARD_FILE, this._clipboardHistory);
            this._renderClipboardList();
        });
        footer.add_child(countLbl);
        footer.add_child(clearBtn);
        root.add_child(footer);

        containerItem.add_child(root);
        btn.menu.addMenuItem(containerItem);

        this._renderClipboardList = () => {
            listBox.destroy_all_children();
            const q = searchEntry.get_text().trim().toLowerCase();
            const items = this._clipboardHistory.filter(
                item => !q || item.text.toLowerCase().includes(q)
            );
            countLbl.set_text(`${this._clipboardHistory.length} saved`);

            if (items.length === 0) {
                listBox.add_child(new St.Label({
                    text: q ? 'No matching clipboard entries' : 'Clipboard history is empty',
                    style_class: 'nothing-topbar-muted',
                    style: 'padding: 12px 4px;',
                }));
                return;
            }

            for (const entry of items) {
                const row = new St.BoxLayout({
                    style_class: 'nothing-topbar-list-row',
                    vertical: false,
                });

                const copyBtn = new St.Button({
                    x_expand: true,
                    x_align: Clutter.ActorAlign.START,
                    style_class: 'nothing-topbar-item-btn',
                });
                const preview = entry.text.replace(/\s+/g, ' ').trim().slice(0, 56);
                const lbl = new St.Label({
                    text: preview || '(whitespace)',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                lbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
                copyBtn.set_child(lbl);
                copyBtn.connect('clicked', () => {
                    this._copyToClipboard(entry.text);
                    btn.menu.close();
                });

                const pinBtn = new St.Button({
                    label: entry.pinned ? '★' : '☆',
                    style_class: entry.pinned ? 'nothing-topbar-pin-active' : 'nothing-topbar-icon-btn',
                });
                pinBtn.connect('clicked', () => {
                    entry.pinned = !entry.pinned;
                    writeJsonFile(CLIPBOARD_FILE, this._clipboardHistory);
                    this._renderClipboardList();
                });

                const delBtn = new St.Button({
                    label: '×',
                    style_class: 'nothing-topbar-icon-btn',
                });
                delBtn.connect('clicked', () => {
                    const idx = this._clipboardHistory.indexOf(entry);
                    if (idx >= 0) {
                        this._clipboardHistory.splice(idx, 1);
                        writeJsonFile(CLIPBOARD_FILE, this._clipboardHistory);
                        this._renderClipboardList();
                    }
                });

                row.add_child(copyBtn);
                row.add_child(pinBtn);
                row.add_child(delBtn);
                listBox.add_child(row);
            }
        };

        searchEntry.clutter_text.connect('text-changed', () => this._renderClipboardList());
        btn.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this._captureClipboard();
                this._renderClipboardList();
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    searchEntry.grab_key_focus();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });

        this._renderClipboardList();
        return btn;
    }

    _createShellIndicator() {
        const btn = new PanelMenu.Button(0.0, 'GNOME Widgets Quick Shell', false);
        btn.add_child(new St.Icon({
            icon_name: 'utilities-terminal-symbolic',
            style_class: 'system-status-icon',
        }));

        const containerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const root = new St.BoxLayout({
            vertical: true,
            style_class: 'nothing-topbar-popup',
            width: 390,
        });

        const inputRow = new St.BoxLayout({vertical: false, style: 'spacing: 6px;'});
        const cmdEntry = new St.Entry({
            style_class: 'nothing-topbar-entry',
            hint_text: 'Run shell command (bash)...',
            can_focus: true,
            x_expand: true,
        });
        const runBtn = new St.Button({
            label: 'Run',
            style_class: 'nothing-topbar-accent-btn',
        });
        inputRow.add_child(cmdEntry);
        inputRow.add_child(runBtn);
        root.add_child(inputRow);

        const presetsBox = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 6px; margin-top: 8px;',
        });
        root.add_child(presetsBox);

        const outScroll = new St.ScrollView({
            style_class: 'nothing-topbar-shell-out-wrap',
            hscrollbar_policy: St.PolicyType.AUTOMATIC,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 220px; margin-top: 8px;',
        });
        const outLabel = new St.Label({
            style_class: 'nothing-topbar-shell-out',
            text: 'Ready. Enter a command or pick a quick action above.',
        });
        outLabel.clutter_text.set_line_wrap(true);
        outLabel.clutter_text.set_selectable(true);
        outScroll.set_child(outLabel);
        root.add_child(outScroll);

        const footer = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 6px; margin-top: 8px;',
        });
        const statusLbl = new St.Label({
            text: '',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-topbar-muted',
        });
        const copyOutBtn = new St.Button({
            label: 'Copy Output',
            style_class: 'nothing-topbar-mini-btn',
        });
        copyOutBtn.connect('clicked', () => {
            this._copyToClipboard(outLabel.get_text());
            statusLbl.set_text('Copied output');
        });
        const clearOutBtn = new St.Button({
            label: 'Clear',
            style_class: 'nothing-topbar-mini-btn',
        });
        clearOutBtn.connect('clicked', () => {
            outLabel.set_text('');
            statusLbl.set_text('');
        });
        footer.add_child(statusLbl);
        footer.add_child(copyOutBtn);
        footer.add_child(clearOutBtn);
        root.add_child(footer);

        containerItem.add_child(root);
        btn.menu.addMenuItem(containerItem);

        const cancelRunning = () => {
            if (this._shellTimeoutId) {
                GLib.source_remove(this._shellTimeoutId);
                this._shellTimeoutId = 0;
            }
            if (this._activeSubprocess) {
                try {
                    this._activeSubprocess.force_exit();
                } catch (_e) {
                    // Ignore
                }
                this._activeSubprocess = null;
            }
        };

        const runCommand = rawCmd => {
            const cmd = rawCmd.trim();
            if (!cmd)
                return;
            cancelRunning();
            cmdEntry.set_text(cmd);
            statusLbl.set_text('Running...');
            outLabel.set_text(`$ ${cmd}\n`);

            try {
                const proc = Gio.Subprocess.new(
                    ['/bin/bash', '-c', cmd],
                    Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
                );
                this._activeSubprocess = proc;

                this._shellTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
                    this._shellTimeoutId = 0;
                    if (this._activeSubprocess === proc) {
                        proc.force_exit();
                        statusLbl.set_text('Timed out (15s)');
                    }
                    return GLib.SOURCE_REMOVE;
                });

                proc.communicate_utf8_async(null, null, (p, res) => {
                    if (this._shellTimeoutId) {
                        GLib.source_remove(this._shellTimeoutId);
                        this._shellTimeoutId = 0;
                    }
                    if (this._activeSubprocess === p)
                        this._activeSubprocess = null;
                    if (!this._settings)
                        return;
                    try {
                        const [, stdout, stderr] = p.communicate_utf8_finish(res);
                        const exitCode = p.get_exit_status();
                        const combined = [stdout, stderr].filter(s => s && s.trim()).join('\n').trim();
                        outLabel.set_text(combined || '(no output)');
                        statusLbl.set_text(`Exit ${exitCode}`);
                    } catch (e) {
                        outLabel.set_text(String(e));
                        statusLbl.set_text('Error');
                    }
                });
            } catch (e) {
                statusLbl.set_text('Failed to spawn');
                outLabel.set_text(String(e));
            }
        };

        runBtn.connect('clicked', () => runCommand(cmdEntry.get_text()));
        cmdEntry.clutter_text.connect('activate', () => runCommand(cmdEntry.get_text()));

        this._renderShellPresets = () => {
            presetsBox.destroy_all_children();
            let cmds = [];
            try {
                cmds = JSON.parse(this._settings.get_string('topbar-shell-commands'));
            } catch (_e) {
                cmds = [];
            }
            if (!Array.isArray(cmds))
                return;
            for (const entry of cmds.slice(0, 4)) {
                if (!entry || !entry.label || !entry.cmd)
                    continue;
                const chip = new St.Button({
                    label: String(entry.label).slice(0, 14),
                    style_class: 'nothing-topbar-mini-btn',
                });
                chip.connect('clicked', () => runCommand(entry.cmd));
                presetsBox.add_child(chip);
            }
        };
        this._renderShellPresets();

        btn.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    cmdEntry.grab_key_focus();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });

        return btn;
    }

    _createEmojiIndicator() {
        const btn = new PanelMenu.Button(0.0, 'GNOME Widgets Emoji Picker', false);
        btn.add_child(new St.Icon({
            icon_name: 'face-smile-symbolic',
            style_class: 'system-status-icon',
        }));

        const containerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const root = new St.BoxLayout({
            vertical: true,
            style_class: 'nothing-topbar-popup',
            width: 320,
        });

        const searchEntry = new St.Entry({
            style_class: 'nothing-topbar-entry',
            hint_text: 'Search emoji or symbol...',
            can_focus: true,
            x_expand: true,
        });
        root.add_child(searchEntry);

        const cats = ['Recent', 'Smileys', 'Gestures', 'Hearts', 'Objects', 'Symbols'];
        let activeCat = 'Recent';
        const catRow = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 4px; margin-top: 8px; margin-bottom: 8px;',
        });
        const catBtns = {};

        const gridScroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 240px;',
        });
        const gridBox = new St.BoxLayout({vertical: true, style: 'spacing: 4px;'});
        gridScroll.set_child(gridBox);
        root.add_child(gridScroll);

        const statusLbl = new St.Label({
            text: 'Click any emoji or symbol to copy',
            style_class: 'nothing-topbar-muted',
            style: 'margin-top: 6px;',
        });
        root.add_child(statusLbl);

        const renderEmojis = () => {
            for (const [name, b] of Object.entries(catBtns)) {
                b.style_class = name === activeCat && !searchEntry.get_text().trim()
                    ? 'nothing-topbar-accent-btn'
                    : 'nothing-topbar-mini-btn';
            }

            gridBox.destroy_all_children();
            const q = searchEntry.get_text().trim().toLowerCase();
            let list;
            if (q) {
                list = EMOJI_DATA.filter(e => e.k.includes(q) || e.g.toLowerCase().includes(q)).map(e => e.c);
            } else if (activeCat === 'Recent') {
                list = this._recentEmojis;
            } else {
                list = EMOJI_DATA.filter(e => e.g === activeCat).map(e => e.c);
            }

            const cols = 7;
            for (let i = 0; i < list.length; i += cols) {
                const row = new St.BoxLayout({vertical: false, style: 'spacing: 4px;'});
                for (let j = i; j < Math.min(i + cols, list.length); j++) {
                    const ch = list[j];
                    const eBtn = new St.Button({
                        label: ch,
                        style_class: 'nothing-topbar-emoji-btn',
                    });
                    eBtn.connect('clicked', () => {
                        this._copyToClipboard(ch);
                        this._recentEmojis = [ch, ...this._recentEmojis.filter(x => x !== ch)].slice(0, 21);
                        writeJsonFile(EMOJI_RECENT_FILE, this._recentEmojis);
                        statusLbl.set_text(`Copied ${ch}`);
                        btn.menu.close();
                    });
                    row.add_child(eBtn);
                }
                gridBox.add_child(row);
            }
        };

        for (const cat of cats) {
            const b = new St.Button({
                label: cat === 'Gestures' ? 'Hands' : cat,
                style_class: 'nothing-topbar-mini-btn',
            });
            b.connect('clicked', () => {
                activeCat = cat;
                searchEntry.set_text('');
                renderEmojis();
            });
            catRow.add_child(b);
            catBtns[cat] = b;
        }
        root.insert_child_at_index(catRow, 1);

        searchEntry.clutter_text.connect('text-changed', () => renderEmojis());
        btn.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                renderEmojis();
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    searchEntry.grab_key_focus();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });

        containerItem.add_child(root);
        btn.menu.addMenuItem(containerItem);
        renderEmojis();
        return btn;
    }

    _createSystemIndicator() {
        const btn = new PanelMenu.Button(0.0, 'GNOME Widgets System Pill', false);
        const box = new St.BoxLayout({style_class: 'nothing-panel-box', style: 'spacing: 6px;'});
        box.add_child(new St.Icon({
            icon_name: 'utilities-system-monitor-symbolic',
            style_class: 'system-status-icon',
        }));
        this._sysPillLabel = new St.Label({
            text: 'CPU --% · RAM --%',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-panel-label',
        });
        box.add_child(this._sysPillLabel);
        btn.add_child(box);

        this._sysPopupCpu = new PopupMenu.PopupMenuItem('CPU: --%', {reactive: false});
        this._sysPopupRam = new PopupMenu.PopupMenuItem('RAM: --%', {reactive: false});
        this._sysPopupBat = new PopupMenu.PopupMenuItem('Battery: --', {reactive: false});
        this._sysPopupUp = new PopupMenu.PopupMenuItem('Uptime: --', {reactive: false});

        btn.menu.addMenuItem(this._sysPopupCpu);
        btn.menu.addMenuItem(this._sysPopupRam);
        btn.menu.addMenuItem(this._sysPopupBat);
        btn.menu.addMenuItem(this._sysPopupUp);

        btn.menu.connect('open-state-changed', (_m, open) => {
            if (open && this._sysPopupUp) {
                try {
                    const [ok, bytes] = GLib.file_get_contents('/proc/uptime');
                    if (ok) {
                        const secs = Math.floor(Number(new TextDecoder().decode(bytes).trim().split(/\s+/)[0]) || 0);
                        const hrs = Math.floor(secs / 3600);
                        const mins = Math.floor((secs % 3600) / 60);
                        this._sysPopupUp.label.set_text(`Uptime: ${hrs}h ${mins}m`);
                    }
                } catch (_e) {
                    // Ignore
                }
            }
        });

        return btn;
    }

    _createMediaIndicator() {
        const btn = new PanelMenu.Button(0.0, 'GNOME Widgets Media Pill', false);
        const box = new St.BoxLayout({style_class: 'nothing-panel-box', style: 'spacing: 6px;'});

        const musicIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            style_class: 'system-status-icon',
        });
        this._mediaPillLabel = new St.Label({
            text: 'No Media',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-panel-label',
        });

        const prevBtn = new St.Button({
            style_class: 'nothing-panel-media-btn',
            child: new St.Icon({icon_name: 'media-skip-backward-symbolic', icon_size: 13}),
        });
        prevBtn.connect_after('button-press-event', () => Clutter.EVENT_STOP);
        prevBtn.connect('clicked', () => {
            this._callbacks.mprisCall('Previous');
        });

        this._mediaPlayIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 14});
        const playBtn = new St.Button({
            style_class: 'nothing-panel-media-btn',
            child: this._mediaPlayIcon,
        });
        playBtn.connect_after('button-press-event', () => Clutter.EVENT_STOP);
        playBtn.connect('clicked', () => {
            this._callbacks.mprisCall('PlayPause');
        });

        const nextBtn = new St.Button({
            style_class: 'nothing-panel-media-btn',
            child: new St.Icon({icon_name: 'media-skip-forward-symbolic', icon_size: 13}),
        });
        nextBtn.connect_after('button-press-event', () => Clutter.EVENT_STOP);
        nextBtn.connect('clicked', () => {
            this._callbacks.mprisCall('Next');
        });

        box.add_child(musicIcon);
        box.add_child(this._mediaPillLabel);
        box.add_child(prevBtn);
        box.add_child(playBtn);
        box.add_child(nextBtn);
        btn.add_child(box);

        this._mediaPopupTitle = new PopupMenu.PopupMenuItem('Nothing Playing', {reactive: false});
        this._mediaPopupArtist = new PopupMenu.PopupMenuItem('No active media player', {reactive: false});
        btn.menu.addMenuItem(this._mediaPopupTitle);
        btn.menu.addMenuItem(this._mediaPopupArtist);
        btn.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const ppItem = new PopupMenu.PopupMenuItem('Play / Pause');
        ppItem.connect('activate', () => this._callbacks.mprisCall('PlayPause'));
        const nextItem = new PopupMenu.PopupMenuItem('Next Track');
        nextItem.connect('activate', () => this._callbacks.mprisCall('Next'));
        const prevItem = new PopupMenu.PopupMenuItem('Previous Track');
        prevItem.connect('activate', () => this._callbacks.mprisCall('Previous'));
        btn.menu.addMenuItem(ppItem);
        btn.menu.addMenuItem(nextItem);
        btn.menu.addMenuItem(prevItem);

        return btn;
    }

    updateStats(stats) {
        if (!stats)
            return;
        this._lastStats = stats;
        if (this._sysPillLabel)
            this._sysPillLabel.set_text(`CPU ${stats.cpu} · RAM ${stats.ram}`);
        if (this._sysPopupCpu)
            this._sysPopupCpu.label.set_text(`CPU: ${stats.cpu}`);
        if (this._sysPopupRam)
            this._sysPopupRam.label.set_text(`RAM: ${stats.ram}`);
        if (this._sysPopupBat)
            this._sysPopupBat.label.set_text(`Battery: ${stats.bat}`);
    }

    updateMedia(media) {
        if (!media)
            return;
        this._lastMedia = media;
        if (this._mediaPillLabel) {
            this._mediaPillLabel.set_text(
                media.active ? String(media.title).slice(0, 20) : 'No Media'
            );
        }
        if (this._mediaPlayIcon) {
            this._mediaPlayIcon.set_icon_name(
                media.status === 'Playing'
                    ? 'media-playback-pause-symbolic'
                    : 'media-playback-start-symbolic'
            );
        }
        if (this._mediaPopupTitle)
            this._mediaPopupTitle.label.set_text(media.title || 'Nothing Playing');
        if (this._mediaPopupArtist)
            this._mediaPopupArtist.label.set_text(media.artist || 'No active media player');
    }

    destroy() {
        if (this._shellTimeoutId) {
            GLib.source_remove(this._shellTimeoutId);
            this._shellTimeoutId = 0;
        }
        if (this._activeSubprocess) {
            try {
                this._activeSubprocess.force_exit();
            } catch (_e) {
                // Ignore
            }
            this._activeSubprocess = null;
        }
        if (this._selectionSignalId) {
            try {
                global.display.get_selection()?.disconnect(this._selectionSignalId);
            } catch (_e) {
                // Ignore
            }
            this._selectionSignalId = 0;
        }
        for (const id of this._settingsSignals) {
            try {
                this._settings?.disconnect(id);
            } catch (_e) {
                // Ignore
            }
        }
        this._settingsSignals = [];
        this._destroyIndicators();
        this._settings = null;
        this._ext = null;
    }
}
