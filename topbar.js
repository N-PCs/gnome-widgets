import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {findActiveLyricIndex, formatDuration} from './media.js';

const CLIPBOARD_FILE = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    'gnome-widgets-clipboard.json',
]);

const EMOJI_RECENT_FILE = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    'gnome-widgets-emojis.json',
]);

const FALLBACK_EMOJIS = [
    {c: '😀', k: 'grinning face smile happy', g: 'Smileys'},
    {c: '😂', k: 'face with tears of joy laugh lol', g: 'Smileys'},
    {c: '😍', k: 'smiling face with heart-eyes love', g: 'Smileys'},
    {c: '😎', k: 'smiling face with sunglasses cool', g: 'Smileys'},
    {c: '🤔', k: 'thinking face hmm', g: 'Smileys'},
    {c: '😭', k: 'loudly crying face sad', g: 'Smileys'},
    {c: '👍', k: 'thumbs up yes good ok', g: 'People', t: {'1': '👍🏻', '2': '👍🏼', '3': '👍🏽', '4': '👍🏾', '5': '👍🏿'}},
    {c: '🔥', k: 'fire hot lit flame', g: 'Travel'},
    {c: '❤️', k: 'red heart love', g: 'Smileys'},
    {c: '✨', k: 'sparkles magic stars', g: 'Activities'},
    {c: '🚀', k: 'rocket launch ship', g: 'Travel'},
    {c: '✅', k: 'check mark button done yes', g: 'Symbols'},
];

const EMOJI_CATEGORIES = [
    {id: 'Recent', label: '🕒', title: 'Recent'},
    {id: 'Smileys', label: '😀', title: 'Smileys'},
    {id: 'People', label: '👋', title: 'People'},
    {id: 'Animals', label: '🐾', title: 'Animals'},
    {id: 'Food', label: '🍕', title: 'Food'},
    {id: 'Travel', label: '🚀', title: 'Travel'},
    {id: 'Activities', label: '⚽', title: 'Activity'},
    {id: 'Objects', label: '💡', title: 'Objects'},
    {id: 'Symbols', label: '✨', title: 'Symbols'},
    {id: 'Flags', label: '🏳️', title: 'Flags'},
];

const SKIN_TONES = [
    {id: '', label: '✋', name: 'Default'},
    {id: '1', label: '🏻', name: 'Light'},
    {id: '2', label: '🏼', name: 'Medium-Light'},
    {id: '3', label: '🏽', name: 'Medium'},
    {id: '4', label: '🏾', name: 'Medium-Dark'},
    {id: '5', label: '🏿', name: 'Dark'},
];

const DEFAULT_TOPBAR_ORDER = ['hub', 'shell', 'clipboard', 'emoji', 'sys', 'media'];

let _cachedEmojiLibrary = null;

function loadEmojiLibrary(extension) {
    if (_cachedEmojiLibrary)
        return _cachedEmojiLibrary;
    try {
        const file = extension?.dir?.get_child('assets')?.get_child('emojis.json');
        if (file && file.query_exists(null)) {
            const [ok, bytes] = file.load_contents(null);
            if (ok) {
                const parsed = JSON.parse(new TextDecoder().decode(bytes));
                if (Array.isArray(parsed) && parsed.length > 0) {
                    _cachedEmojiLibrary = parsed;
                    return _cachedEmojiLibrary;
                }
            }
        }
    } catch (_e) {
        // Fallback below
    }
    _cachedEmojiLibrary = FALLBACK_EMOJIS;
    return _cachedEmojiLibrary;
}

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

function detectClipType(text) {
    const t = text.trim();
    if (/^https?:\/\/\S+$/i.test(t))
        return {type: 'url', badge: 'URL'};
    if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t) || /^rgba?\(\s*\d+/i.test(t))
        return {type: 'color', badge: 'COLOR', color: t};
    if (t.includes('\n') || /[{}();=>]|^\s*(git|sudo|npm|python|docker|cd|ls|cat|curl)\b/.test(t))
        return {type: 'code', badge: 'CODE'};
    return {type: 'text', badge: 'TEXT'};
}

function formatRelTime(ts) {
    if (!ts)
        return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60)
        return 'now';
    const min = Math.floor(diffSec / 60);
    if (min < 60)
        return `${min}m`;
    const hr = Math.floor(min / 60);
    if (hr < 24)
        return `${hr}h`;
    return `${Math.floor(hr / 24)}d`;
}

function getEmojiGlyph(entry, skinTone) {
    if (skinTone && entry.t && entry.t[skinTone])
        return entry.t[skinTone];
    return entry.c;
}

export class GnomeWidgetsTopBarManager {
    constructor(extension, settings, mediaManager) {
        this._ext = extension;
        this._settings = settings;
        this._media = mediaManager;
        this._indicators = {};
        this._moduleIndicators = {};
        this._settingsSignals = [];
        this._selectionSignalId = 0;
        this._activeSubprocess = null;
        this._shellTimeoutId = 0;
        this._shellHistory = [];
        this._shellHistoryIdx = -1;
        this._emojiLibrary = loadEmojiLibrary(extension);

        this._clipboardHistory = readJsonFile(CLIPBOARD_FILE, []);
        if (!Array.isArray(this._clipboardHistory))
            this._clipboardHistory = [];

        this._recentEmojis = readJsonFile(EMOJI_RECENT_FILE, ['👍', '🔥', '❤️', '😂', '✨', '🚀', '✅', '🎉', '🙏', '💯', '👀', '😎', '🥳', '💡']);
        if (!Array.isArray(this._recentEmojis))
            this._recentEmojis = ['👍', '🔥', '❤️', '😂', '✨', '🚀', '✅'];

        this._lastStats = {cpu: '--%', ram: '--%', bat: '--', disk: '--%'};
        this._lastMedia = this._media?.getState() || {active: false, playing: false, status: 'Stopped', title: 'Nothing Playing', artist: ''};
        this._topbarLyricsOpen = false;
        this._topbarLyricsData = null;
        this._topbarLyricsTrackKey = '';
        this._topbarLyricRows = [];
        this._dragStageSignalId = 0;
        this._dropMarker = null;
        this._isInternalPlacementUpdate = false;

        this._bindSettings();
        this._initClipboardWatcher();
        this._rebuildIndicators();
    }

    _bindSettings() {
        const rebuildKeys = [
            'topbar-show-hub',
            'topbar-show-clipboard',
            'topbar-show-shell',
            'topbar-show-emoji',
            'topbar-show-sys',
            'topbar-show-media',
            'topbar-position',
            'topbar-compact-mode',
        ];
        for (const key of rebuildKeys) {
            this._settingsSignals.push(
                this._settings.connect(`changed::${key}`, () => this._rebuildIndicators())
            );
        }

        const watch = (key, fn) => {
            this._settingsSignals.push(this._settings.connect(`changed::${key}`, fn));
        };

        watch('topbar-shell-commands', () => this._renderShellPresets?.());
        watch('topbar-clipboard-show-meta', () => this._renderClipboardList?.());
        watch('topbar-media-visibility-mode', () => this.updateMedia(this._lastMedia));
        watch('media-enable-lyrics', () => this.updateMedia(this._lastMedia));
        watch('flavour', () => this._syncHubState?.());
        watch('widgets-enabled', () => this._syncHubState?.());
        watch('lock-positions', () => this._syncHubState?.());
        watch('snap-to-align', () => this._syncHubState?.());
        watch('media-visibility-mode', () => this._syncHubState?.());
        watch('topbar-compact-mode', () => this._syncHubState?.());
        watch('topbar-lock-drag', () => this._syncHubState?.());
        watch('global-scale', () => this._syncHubState?.());
        watch('topbar-order', () => {
            if (!this._isInternalPlacementUpdate)
                this._rebuildIndicators();
        });
        watch('topbar-custom-placements', () => {
            if (!this._isInternalPlacementUpdate)
                this._rebuildIndicators();
        });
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
                if (!text.trim())
                    return;
                this._addClipboardEntry(text);
            });
        } catch (_e) {
            // Ignore
        }
    }

    _addClipboardEntry(text) {
        const limit = Math.max(5, Math.min(100, this._settings?.get_int('topbar-clipboard-limit') || 50));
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
        this._moduleIndicators = {};
        this._sysPillLabel = null;
        this._sysPopupCpu = null;
        this._sysPopupRam = null;
        this._sysPopupBat = null;
        this._sysPopupDisk = null;
        this._sysPopupUp = null;
        this._mediaIndicator = null;
        this._mediaPillIcon = null;
        this._mediaPillLabel = null;
        this._mediaPlayIcon = null;
        this._mediaPopupArt = null;
        this._mediaPopupTitle = null;
        this._mediaPopupArtist = null;
        this._mediaPopupPlatform = null;
        this._mediaPopupPlatformIcon = null;
        this._mediaPopupProgressFill = null;
        this._mediaPopupProgressTrack = null;
        this._mediaPopupTime = null;
        this._mediaPopupPlayIcon = null;
        this._mediaPopupShuffleBtn = null;
        this._mediaPopupLoopBtn = null;
        this._mediaPopupVolLabel = null;
        this._mediaPopupPlayersRow = null;
        this._mediaPopupLyricsWrap = null;
        this._mediaPopupLyricsScroll = null;
        this._mediaPopupLyricsBox = null;
        this._mediaPopupLyricsBtn = null;
        this._topbarLyricRows = [];
        this._syncHubState = null;
        this._renderClipboardList = null;
        this._renderShellPresets = null;
    }

    _getTopBarOrder() {
        let raw = [];
        try {
            const parsed = JSON.parse(this._settings?.get_string('topbar-order') || '[]');
            if (Array.isArray(parsed))
                raw = parsed;
        } catch (_e) {
            raw = [];
        }
        const seen = new Set();
        const result = [];
        for (const id of raw) {
            if (DEFAULT_TOPBAR_ORDER.includes(id) && !seen.has(id)) {
                seen.add(id);
                result.push(id);
            }
        }
        for (const id of DEFAULT_TOPBAR_ORDER) {
            if (!seen.has(id))
                result.push(id);
        }
        return result;
    }

    _getCustomPlacements() {
        try {
            const parsed = JSON.parse(this._settings?.get_string('topbar-custom-placements') || '{}');
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (_e) {
            return {};
        }
    }

    _resetTopBarLayout() {
        if (!this._settings)
            return;
        this._isInternalPlacementUpdate = true;
        this._settings.set_string('topbar-order', JSON.stringify(DEFAULT_TOPBAR_ORDER));
        this._settings.set_string('topbar-custom-placements', '{}');
        this._isInternalPlacementUpdate = false;
        this._rebuildIndicators();
    }

    _getPanelBoxActor(boxName) {
        if (boxName === 'left')
            return Main.panel._leftBox;
        if (boxName === 'center')
            return Main.panel._centerBox;
        return Main.panel._rightBox;
    }

    _clearTopBarDrag() {
        if (this._dragStageSignalId) {
            try {
                global.stage.disconnect(this._dragStageSignalId);
            } catch (_e) {
                // Ignore
            }
            this._dragStageSignalId = 0;
        }
        if (this._dropMarker) {
            try {
                this._dropMarker.destroy();
            } catch (_e) {
                // Ignore
            }
            this._dropMarker = null;
        }
    }

    _showDropMarker(x, y, height) {
        if (!this._dropMarker) {
            this._dropMarker = new St.Widget({
                style_class: 'nothing-topbar-drop-marker',
                reactive: false,
                width: 3,
            });
            Main.uiGroup.add_child(this._dropMarker);
        }
        this._dropMarker.set_position(Math.round(x - 1), Math.round(y + 3));
        this._dropMarker.set_size(3, Math.max(12, Math.round(height - 6)));
        Main.uiGroup.set_child_above_sibling(this._dropMarker, null);
    }

    _computePanelDropTarget(curX, draggedContainer) {
        const [panelX, panelY] = Main.panel.get_transformed_position();
        const [panelW, panelH] = Main.panel.get_transformed_size();

        const leftBox = Main.panel._leftBox;
        const centerBox = Main.panel._centerBox;
        const rightBox = Main.panel._rightBox;

        const [lx] = leftBox.get_transformed_position();
        const [lw] = leftBox.get_transformed_size();
        const [cx] = centerBox.get_transformed_position();
        const [cw] = centerBox.get_transformed_size();
        const [rx] = rightBox.get_transformed_position();

        const leftEnd = lw > 2 ? lx + lw : panelX + panelW * 0.22;
        const rightStart = rx > 0 ? rx : panelX + panelW * 0.78;
        const centerMidLeft = cw > 4 ? (leftEnd + cx) / 2 : panelX + panelW * 0.36;
        const centerMidRight = cw > 4 ? (cx + cw + rightStart) / 2 : panelX + panelW * 0.64;

        let boxName = 'right';
        let boxActor = rightBox;
        if (curX < centerMidLeft) {
            boxName = 'left';
            boxActor = leftBox;
        } else if (curX <= centerMidRight) {
            boxName = 'center';
            boxActor = centerBox;
        }

        const allFiltered = boxActor.get_children().filter(c => c !== draggedContainer);
        const visibleChildren = allFiltered.filter(c => c.visible);

        let targetIndex = allFiltered.length;
        let markerX;

        if (visibleChildren.length === 0) {
            targetIndex = 0;
            markerX = boxName === 'left'
                ? panelX + 10
                : boxName === 'center'
                    ? panelX + panelW / 2
                    : panelX + panelW - 10;
        } else {
            let chosenVisible = null;
            for (const child of visibleChildren) {
                const [chX] = child.get_transformed_position();
                const [chW] = child.get_transformed_size();
                if (curX < chX + chW / 2) {
                    chosenVisible = child;
                    markerX = chX - 2;
                    break;
                }
            }
            if (chosenVisible) {
                targetIndex = allFiltered.indexOf(chosenVisible);
            } else {
                const last = visibleChildren[visibleChildren.length - 1];
                const [lastX] = last.get_transformed_position();
                const [lastW] = last.get_transformed_size();
                markerX = lastX + lastW + 2;
                targetIndex = allFiltered.indexOf(last) + 1;
            }
        }

        return {boxName, boxActor, targetIndex, markerX, panelY, panelH};
    }

    _persistPanelPlacements() {
        if (!this._settings)
            return;

        const containerToId = new Map();
        for (const [id, ind] of Object.entries(this._moduleIndicators || {})) {
            if (ind?.container)
                containerToId.set(ind.container, id);
        }

        const newOrder = [];
        const newPlacements = {};
        const seen = new Set();

        for (const boxName of ['left', 'center', 'right']) {
            const boxActor = this._getPanelBoxActor(boxName);
            const children = boxActor.get_children();
            children.forEach((child, idx) => {
                const id = containerToId.get(child);
                if (id) {
                    seen.add(id);
                    newOrder.push(id);
                    newPlacements[id] = {box: boxName, index: idx};
                }
            });
        }

        for (const id of this._getTopBarOrder()) {
            if (!seen.has(id))
                newOrder.push(id);
        }

        this._isInternalPlacementUpdate = true;
        this._settings.set_string('topbar-order', JSON.stringify(newOrder));
        this._settings.set_string('topbar-custom-placements', JSON.stringify(newPlacements));
        this._isInternalPlacementUpdate = false;
    }

    _makeTopBarDraggable(moduleId, btn) {
        btn.connect('button-press-event', (_actor, event) => {
            if (event.get_button() !== 1 || !this._settings)
                return Clutter.EVENT_PROPAGATE;
            if (this._settings.get_boolean('topbar-lock-drag'))
                return Clutter.EVENT_PROPAGATE;

            // Let nested action buttons (e.g. Play/Pause/Prev/Next in media pill) click normally
            let src = event.get_source();
            while (src && src !== btn) {
                if (src instanceof St.Button)
                    return Clutter.EVENT_PROPAGATE;
                src = src.get_parent();
            }

            this._clearTopBarDrag();
            const [startX, startY] = event.get_coords();
            let dragging = false;
            let lastTarget = null;

            const finishDrag = applyDrop => {
                this._clearTopBarDrag();
                btn.opacity = 255;
                if (applyDrop && lastTarget && btn.container) {
                    const oldParent = btn.container.get_parent();
                    if (oldParent)
                        oldParent.remove_child(btn.container);
                    const clamped = Math.max(0, Math.min(lastTarget.boxActor.get_n_children(), lastTarget.targetIndex));
                    lastTarget.boxActor.insert_child_at_index(btn.container, clamped);
                    this._persistPanelPlacements();
                }
            };

            this._dragStageSignalId = global.stage.connect('captured-event', (_stage, ev) => {
                const type = ev.type();
                if (type === Clutter.EventType.BUTTON_RELEASE && ev.get_button() === 1) {
                    const wasDragging = dragging;
                    finishDrag(wasDragging);
                    return wasDragging ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
                }
                if (type === Clutter.EventType.TOUCH_END) {
                    const wasDragging = dragging;
                    finishDrag(wasDragging);
                    return wasDragging ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
                }
                if (type === Clutter.EventType.MOTION) {
                    if ((ev.get_state() & Clutter.ModifierType.BUTTON1_MASK) === 0) {
                        finishDrag(false);
                        return Clutter.EVENT_PROPAGATE;
                    }
                    const [curX, curY] = ev.get_coords();
                    if (!dragging && Math.abs(curX - startX) < 7 && Math.abs(curY - startY) < 7)
                        return Clutter.EVENT_PROPAGATE;
                    if (!dragging) {
                        dragging = true;
                        btn.menu?.close(false);
                        btn.opacity = 145;
                    }
                    lastTarget = this._computePanelDropTarget(curX, btn.container);
                    this._showDropMarker(lastTarget.markerX, lastTarget.panelY, lastTarget.panelH);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });

            return Clutter.EVENT_PROPAGATE;
        });
    }

    _rebuildIndicators() {
        this._clearTopBarDrag();
        this._destroyIndicators();
        this._moduleIndicators = {};
        if (!this._settings)
            return;

        const defaultBox = this._settings.get_string('topbar-position') || 'right';
        const validDefaultBox = ['left', 'center', 'right'].includes(defaultBox) ? defaultBox : 'right';
        const order = this._getTopBarOrder();
        const customPlacements = this._getCustomPlacements();

        const moduleDefs = {
            media: ['topbar-show-media', 'gnome-widgets-media', () => this._createMediaIndicator()],
            sys: ['topbar-show-sys', 'gnome-widgets-sys', () => this._createSystemIndicator()],
            emoji: ['topbar-show-emoji', 'gnome-widgets-emoji', () => this._createEmojiIndicator()],
            clipboard: ['topbar-show-clipboard', 'gnome-widgets-clipboard', () => this._createClipboardIndicator()],
            shell: ['topbar-show-shell', 'gnome-widgets-shell', () => this._createShellIndicator()],
            hub: ['topbar-show-hub', 'gnome-widgets-hub', () => this._createHubIndicator()],
        };

        const defaultEntries = [];
        const customEntries = [];

        for (const id of order) {
            const def = moduleDefs[id];
            if (!def)
                continue;
            const [settingKey, role, builder] = def;
            if (Main.panel.statusArea[role]) {
                try {
                    Main.panel.statusArea[role].destroy();
                } catch (_e) {
                    // Ignore
                }
            }
            if (!this._settings.get_boolean(settingKey))
                continue;

            const custom = customPlacements[id];
            if (custom && ['left', 'center', 'right'].includes(custom.box)) {
                customEntries.push({id, role, builder, box: custom.box, index: Number(custom.index) || 0});
            } else {
                defaultEntries.push({id, role, builder});
            }
        }

        // Add default-placed indicators sequentially in visual order
        let defaultPos = 0;
        for (const item of defaultEntries) {
            try {
                const indicator = item.builder();
                this._makeTopBarDraggable(item.id, indicator);
                this._moduleIndicators[item.id] = indicator;
                this._addIndicator(item.role, indicator, validDefaultBox, defaultPos);
                defaultPos += 1;
            } catch (e) {
                console.error(`[gnome-widgets] Failed to create topbar indicator ${item.role}:`, e);
            }
        }

        // Add custom-dragged indicators sorted by index ascending per box
        customEntries.sort((a, b) => a.index - b.index);
        for (const item of customEntries) {
            try {
                const indicator = item.builder();
                this._makeTopBarDraggable(item.id, indicator);
                this._moduleIndicators[item.id] = indicator;
                const boxActor = this._getPanelBoxActor(item.box);
                const clamped = Math.max(0, Math.min(boxActor.get_n_children(), item.index));
                this._addIndicator(item.role, indicator, item.box, clamped);
            } catch (e) {
                console.error(`[gnome-widgets] Failed to create topbar indicator ${item.role}:`, e);
            }
        }

        this.updateStats(this._lastStats);
        this.updateMedia(this._lastMedia);
    }

    _addIndicator(role, indicator, box, position = 0) {
        this._indicators[role] = indicator;
        Main.panel.addToStatusArea(role, indicator, position, box);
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

        const mediaOnlySwitch = new PopupMenu.PopupSwitchMenuItem(
            'Media Only When Playing',
            this._settings.get_string('media-visibility-mode') === 'playing'
        );
        mediaOnlySwitch.connect('toggled', (_item, state) => {
            const mode = state ? 'playing' : 'active';
            this._settings.set_string('media-visibility-mode', mode);
            this._settings.set_string('topbar-media-visibility-mode', mode);
        });
        btn.menu.addMenuItem(mediaOnlySwitch);

        const compactBarSwitch = new PopupMenu.PopupSwitchMenuItem(
            'Compact Top Bar Pills',
            this._settings.get_boolean('topbar-compact-mode')
        );
        compactBarSwitch.connect('toggled', (_item, state) => {
            this._settings.set_boolean('topbar-compact-mode', state);
        });
        btn.menu.addMenuItem(compactBarSwitch);

        const lockTopDragSwitch = new PopupMenu.PopupSwitchMenuItem(
            'Lock Top Bar Dragging',
            this._settings.get_boolean('topbar-lock-drag')
        );
        lockTopDragSwitch.connect('toggled', (_item, state) => {
            this._settings.set_boolean('topbar-lock-drag', state);
        });
        btn.menu.addMenuItem(lockTopDragSwitch);

        const resetTopLayoutItem = new PopupMenu.PopupMenuItem('Reset Top Bar Positions & Order');
        resetTopLayoutItem.connect('activate', () => {
            btn.menu.close();
            this._resetTopBarLayout();
        });
        btn.menu.addMenuItem(resetTopLayoutItem);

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
            mediaOnlySwitch.setToggleState(this._settings.get_string('media-visibility-mode') === 'playing');
            compactBarSwitch.setToggleState(this._settings.get_boolean('topbar-compact-mode'));
            lockTopDragSwitch.setToggleState(this._settings.get_boolean('topbar-lock-drag'));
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
            width: 390,
        });

        const topRow = new St.BoxLayout({vertical: false, style: 'spacing: 6px;'});
        const searchEntry = new St.Entry({
            style_class: 'nothing-topbar-entry',
            hint_text: 'Search clipboard history...',
            can_focus: true,
            x_expand: true,
        });
        const addToggleBtn = new St.Button({
            label: '+ Note',
            style_class: 'nothing-topbar-mini-btn',
        });
        topRow.add_child(searchEntry);
        topRow.add_child(addToggleBtn);
        root.add_child(topRow);

        const addRow = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 6px; margin-top: 6px;',
            visible: false,
        });
        const noteEntry = new St.Entry({
            style_class: 'nothing-topbar-entry',
            hint_text: 'Add snippet or note...',
            can_focus: true,
            x_expand: true,
        });
        const noteSaveBtn = new St.Button({
            label: 'Save',
            style_class: 'nothing-topbar-accent-btn',
        });
        addRow.add_child(noteEntry);
        addRow.add_child(noteSaveBtn);
        root.add_child(addRow);

        const saveNote = () => {
            const txt = noteEntry.get_text();
            if (!txt.trim())
                return;
            this._addClipboardEntry(txt);
            noteEntry.set_text('');
            addRow.visible = false;
        };
        addToggleBtn.connect('clicked', () => {
            addRow.visible = !addRow.visible;
            if (addRow.visible)
                noteEntry.grab_key_focus();
        });
        noteSaveBtn.connect('clicked', saveNote);
        noteEntry.clutter_text.connect('activate', saveNote);

        let activeFilter = 'all';
        const filterDefs = [
            ['all', 'All'],
            ['pinned', 'Pinned'],
            ['url', 'Links'],
            ['color', 'Colors'],
            ['code', 'Code'],
        ];
        const filterRow = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 4px; margin-top: 8px;',
        });
        const filterBtns = {};
        for (const [id, label] of filterDefs) {
            const fb = new St.Button({
                label,
                style_class: id === 'all' ? 'nothing-topbar-accent-btn' : 'nothing-topbar-mini-btn',
                x_expand: true,
            });
            fb.connect('clicked', () => {
                activeFilter = id;
                this._renderClipboardList();
            });
            filterRow.add_child(fb);
            filterBtns[id] = fb;
        }
        root.add_child(filterRow);

        const scroll = new St.ScrollView({
            style_class: 'nothing-topbar-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 330px; margin-top: 8px; margin-bottom: 8px;',
        });
        const listBox = new St.BoxLayout({vertical: true, style: 'spacing: 5px;'});
        scroll.set_child(listBox);
        root.add_child(scroll);

        const footer = new St.BoxLayout({vertical: false, style: 'spacing: 6px;'});
        const countLbl = new St.Label({
            text: '0 saved',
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
        const clearAllBtn = new St.Button({
            label: 'Clear All',
            style_class: 'nothing-topbar-mini-btn',
        });
        clearAllBtn.connect('clicked', () => {
            this._clipboardHistory = [];
            writeJsonFile(CLIPBOARD_FILE, this._clipboardHistory);
            this._renderClipboardList();
        });
        footer.add_child(countLbl);
        footer.add_child(clearBtn);
        footer.add_child(clearAllBtn);
        root.add_child(footer);

        containerItem.add_child(root);
        btn.menu.addMenuItem(containerItem);

        const expandedSet = new Set();

        this._renderClipboardList = () => {
            listBox.destroy_all_children();
            for (const [id, fb] of Object.entries(filterBtns)) {
                fb.style_class = id === activeFilter ? 'nothing-topbar-accent-btn' : 'nothing-topbar-mini-btn';
            }

            const q = searchEntry.get_text().trim().toLowerCase();
            const showMeta = this._settings?.get_boolean('topbar-clipboard-show-meta') ?? true;
            const autoClose = this._settings?.get_boolean('topbar-clipboard-auto-close') ?? true;

            const items = this._clipboardHistory.filter(item => {
                if (q && !item.text.toLowerCase().includes(q))
                    return false;
                if (activeFilter === 'pinned')
                    return Boolean(item.pinned);
                if (activeFilter !== 'all')
                    return detectClipType(item.text).type === activeFilter;
                return true;
            });

            const pinnedCount = this._clipboardHistory.filter(i => i.pinned).length;
            countLbl.set_text(`${this._clipboardHistory.length} saved · ${pinnedCount} pinned`);

            if (items.length === 0) {
                listBox.add_child(new St.Label({
                    text: q ? 'No matching clipboard entries' : 'No items in this view',
                    style_class: 'nothing-topbar-muted',
                    style: 'padding: 14px 4px;',
                }));
                return;
            }

            for (const entry of items) {
                const meta = detectClipType(entry.text);
                const isExpanded = expandedSet.has(entry.text);
                const rowWrap = new St.BoxLayout({
                    style_class: 'nothing-topbar-list-row',
                    vertical: true,
                    style: 'spacing: 4px;',
                });

                const mainRow = new St.BoxLayout({vertical: false, style: 'spacing: 4px;'});

                if (meta.type === 'color') {
                    mainRow.add_child(new St.Widget({
                        style_class: 'nothing-clip-swatch',
                        style: `background-color: ${meta.color};`,
                        y_align: Clutter.ActorAlign.CENTER,
                    }));
                }

                const copyBtn = new St.Button({
                    x_expand: true,
                    x_align: Clutter.ActorAlign.START,
                    style_class: 'nothing-topbar-item-btn',
                });
                const preview = isExpanded
                    ? entry.text.trim().slice(0, 420)
                    : entry.text.replace(/\s+/g, ' ').trim().slice(0, 62);
                const lbl = new St.Label({
                    text: preview || '(whitespace)',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                if (isExpanded) {
                    lbl.clutter_text.set_line_wrap(true);
                    lbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
                } else {
                    lbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
                }
                copyBtn.set_child(lbl);
                copyBtn.connect('clicked', () => {
                    this._copyToClipboard(entry.text);
                    countLbl.set_text('Copied!');
                    if (autoClose)
                        btn.menu.close();
                });
                mainRow.add_child(copyBtn);

                if (meta.type === 'url') {
                    const openBtn = new St.Button({
                        label: '↗',
                        style_class: 'nothing-topbar-icon-btn',
                    });
                    openBtn.connect('clicked', () => {
                        try {
                            Gio.AppInfo.launch_default_for_uri(entry.text.trim(), null);
                            btn.menu.close();
                        } catch (_e) {
                            // Ignore
                        }
                    });
                    mainRow.add_child(openBtn);
                }

                const trimBtn = new St.Button({
                    label: '✂',
                    style_class: 'nothing-topbar-icon-btn',
                });
                trimBtn.connect('clicked', () => {
                    this._copyToClipboard(entry.text.trim());
                    countLbl.set_text('Copied trimmed!');
                    if (autoClose)
                        btn.menu.close();
                });
                mainRow.add_child(trimBtn);

                if (entry.text.length > 62 || entry.text.includes('\n')) {
                    const expBtn = new St.Button({
                        label: isExpanded ? '▴' : '▾',
                        style_class: 'nothing-topbar-icon-btn',
                    });
                    expBtn.connect('clicked', () => {
                        if (isExpanded)
                            expandedSet.delete(entry.text);
                        else
                            expandedSet.add(entry.text);
                        this._renderClipboardList();
                    });
                    mainRow.add_child(expBtn);
                }

                const pinBtn = new St.Button({
                    label: entry.pinned ? '★' : '☆',
                    style_class: entry.pinned ? 'nothing-topbar-pin-active' : 'nothing-topbar-icon-btn',
                });
                pinBtn.connect('clicked', () => {
                    entry.pinned = !entry.pinned;
                    writeJsonFile(CLIPBOARD_FILE, this._clipboardHistory);
                    this._renderClipboardList();
                });
                mainRow.add_child(pinBtn);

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
                mainRow.add_child(delBtn);

                rowWrap.add_child(mainRow);

                if (showMeta) {
                    const lineCount = entry.text.split('\n').length;
                    const metaRow = new St.BoxLayout({vertical: false, style: 'spacing: 6px; padding-left: 4px;'});
                    metaRow.add_child(new St.Label({
                        text: meta.badge,
                        style_class: 'nothing-clip-badge',
                    }));
                    metaRow.add_child(new St.Label({
                        text: `${entry.text.length} chars${lineCount > 1 ? ` · ${lineCount} lines` : ''}`,
                        style_class: 'nothing-topbar-muted',
                        x_expand: true,
                    }));
                    const rel = formatRelTime(entry.ts);
                    if (rel) {
                        metaRow.add_child(new St.Label({
                            text: rel,
                            style_class: 'nothing-topbar-muted',
                        }));
                    }
                    rowWrap.add_child(metaRow);
                }

                listBox.add_child(rowWrap);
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
            width: 420,
        });

        const inputRow = new St.BoxLayout({vertical: false, style: 'spacing: 6px;'});
        const cmdEntry = new St.Entry({
            style_class: 'nothing-topbar-entry',
            hint_text: 'Run bash command (↑/↓ history)...',
            can_focus: true,
            x_expand: true,
        });
        const runBtn = new St.Button({
            label: 'Run',
            style_class: 'nothing-topbar-accent-btn',
        });
        const stopBtn = new St.Button({
            label: 'Stop',
            style_class: 'nothing-topbar-mini-btn',
            visible: false,
        });
        inputRow.add_child(cmdEntry);
        inputRow.add_child(runBtn);
        inputRow.add_child(stopBtn);
        root.add_child(inputRow);

        const presetsBox = new St.BoxLayout({
            vertical: true,
            style: 'spacing: 4px; margin-top: 8px;',
        });
        root.add_child(presetsBox);

        const outScroll = new St.ScrollView({
            style_class: 'nothing-topbar-shell-out-wrap',
            hscrollbar_policy: St.PolicyType.AUTOMATIC,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 230px; margin-top: 8px;',
        });
        // St.ScrollView requires an StScrollable child (St.BoxLayout), never St.Label directly
        const outBox = new St.BoxLayout({vertical: true, x_expand: true});
        const outLabel = new St.Label({
            style_class: 'nothing-topbar-shell-out',
            text: 'Ready. Enter a command or pick a quick action above.',
            x_expand: true,
        });
        outLabel.clutter_text.set_line_wrap(true);
        outLabel.clutter_text.set_selectable(true);
        outBox.add_child(outLabel);
        outScroll.set_child(outBox);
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
        const termBtn = new St.Button({
            label: 'Terminal',
            style_class: 'nothing-topbar-mini-btn',
        });
        termBtn.connect('clicked', () => {
            try {
                GLib.spawn_command_line_async(
                    'sh -c "gnome-terminal || ptyxis || kgx || kitty || alacritty || konsole"'
                );
                btn.menu.close();
            } catch (_e) {
                statusLbl.set_text('No terminal found');
            }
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
        footer.add_child(termBtn);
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
            stopBtn.visible = false;
        };

        stopBtn.connect('clicked', () => {
            cancelRunning();
            statusLbl.set_text('Stopped');
        });

        const runCommand = rawCmd => {
            const cmd = rawCmd.trim();
            if (!cmd)
                return;
            cancelRunning();
            if (this._shellHistory[0] !== cmd)
                this._shellHistory.unshift(cmd);
            this._shellHistory = this._shellHistory.slice(0, 50);
            this._shellHistoryIdx = -1;

            const timeoutSecs = Math.max(5, Math.min(120, this._settings?.get_int('topbar-shell-timeout') || 15));
            cmdEntry.set_text(cmd);
            statusLbl.set_text('Running...');
            outLabel.set_text(`$ ${cmd}\n`);
            stopBtn.visible = true;

            try {
                const proc = Gio.Subprocess.new(
                    ['/bin/bash', '-c', cmd],
                    Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
                );
                this._activeSubprocess = proc;

                this._shellTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutSecs, () => {
                    this._shellTimeoutId = 0;
                    if (this._activeSubprocess === proc) {
                        proc.force_exit();
                        stopBtn.visible = false;
                        statusLbl.set_text(`Timed out (${timeoutSecs}s)`);
                    }
                    return GLib.SOURCE_REMOVE;
                });

                proc.communicate_utf8_async(null, null, (p, res) => {
                    if (this._shellTimeoutId) {
                        GLib.source_remove(this._shellTimeoutId);
                        this._shellTimeoutId = 0;
                    }
                    if (this._activeSubprocess === p) {
                        this._activeSubprocess = null;
                        stopBtn.visible = false;
                    }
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
                stopBtn.visible = false;
                statusLbl.set_text('Failed to spawn');
                outLabel.set_text(String(e));
            }
        };

        runBtn.connect('clicked', () => runCommand(cmdEntry.get_text()));
        cmdEntry.clutter_text.connect('activate', () => runCommand(cmdEntry.get_text()));
        cmdEntry.clutter_text.connect('key-press-event', (_actor, event) => {
            const sym = event.get_key_symbol();
            if (sym === Clutter.KEY_Up && this._shellHistory.length > 0) {
                this._shellHistoryIdx = Math.min(this._shellHistory.length - 1, this._shellHistoryIdx + 1);
                cmdEntry.set_text(this._shellHistory[this._shellHistoryIdx]);
                return Clutter.EVENT_STOP;
            }
            if (sym === Clutter.KEY_Down) {
                if (this._shellHistoryIdx > 0) {
                    this._shellHistoryIdx -= 1;
                    cmdEntry.set_text(this._shellHistory[this._shellHistoryIdx]);
                } else {
                    this._shellHistoryIdx = -1;
                    cmdEntry.set_text('');
                }
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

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
            const valid = cmds.filter(e => e && e.label && e.cmd);
            for (let i = 0; i < valid.length; i += 4) {
                const row = new St.BoxLayout({vertical: false, style: 'spacing: 6px;'});
                for (const entry of valid.slice(i, i + 4)) {
                    const chip = new St.Button({
                        label: String(entry.label).slice(0, 14),
                        style_class: 'nothing-topbar-mini-btn',
                    });
                    chip.connect('clicked', () => runCommand(entry.cmd));
                    row.add_child(chip);
                }
                presetsBox.add_child(row);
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
            width: 396,
        });

        const topRow = new St.BoxLayout({vertical: false, style: 'spacing: 6px;'});
        const searchEntry = new St.Entry({
            style_class: 'nothing-topbar-entry',
            hint_text: `Search ${this._emojiLibrary.length} emojis...`,
            can_focus: true,
            x_expand: true,
        });
        const keepOpenBtn = new St.Button({
            label: 'Multi',
            style_class: this._settings.get_boolean('topbar-emoji-keep-open')
                ? 'nothing-topbar-accent-btn'
                : 'nothing-topbar-mini-btn',
        });
        keepOpenBtn.connect('clicked', () => {
            const next = !this._settings.get_boolean('topbar-emoji-keep-open');
            this._settings.set_boolean('topbar-emoji-keep-open', next);
            keepOpenBtn.style_class = next ? 'nothing-topbar-accent-btn' : 'nothing-topbar-mini-btn';
        });
        topRow.add_child(searchEntry);
        topRow.add_child(keepOpenBtn);
        root.add_child(topRow);

        let activeCat = 'Recent';
        const catBtns = {};
        const catWrap = new St.BoxLayout({
            vertical: true,
            style: 'spacing: 4px; margin-top: 8px;',
        });
        for (let rowIdx = 0; rowIdx < EMOJI_CATEGORIES.length; rowIdx += 5) {
            const catRow = new St.BoxLayout({vertical: false, style: 'spacing: 4px;'});
            for (const cat of EMOJI_CATEGORIES.slice(rowIdx, rowIdx + 5)) {
                const b = new St.Button({
                    label: `${cat.label} ${cat.title}`,
                    style_class: 'nothing-topbar-mini-btn',
                    x_expand: true,
                });
                b.connect('clicked', () => {
                    activeCat = cat.id;
                    searchEntry.set_text('');
                    renderEmojis();
                });
                catRow.add_child(b);
                catBtns[cat.id] = b;
            }
            catWrap.add_child(catRow);
        }
        root.add_child(catWrap);

        const toneRow = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 4px; margin-top: 6px; margin-bottom: 6px;',
        });
        toneRow.add_child(new St.Label({
            text: 'Tone:',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-topbar-muted',
            style: 'margin-right: 4px;',
        }));
        const toneBtns = {};
        for (const tone of SKIN_TONES) {
            const tb = new St.Button({
                label: tone.label,
                style_class: 'nothing-topbar-mini-btn',
            });
            tb.connect('clicked', () => {
                this._settings.set_string('topbar-emoji-skin-tone', tone.id);
                renderEmojis();
            });
            toneRow.add_child(tb);
            toneBtns[tone.id] = tb;
        }
        root.add_child(toneRow);

        const gridScroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 265px;',
        });
        const gridBox = new St.BoxLayout({vertical: true, style: 'spacing: 4px;'});
        gridScroll.set_child(gridBox);
        root.add_child(gridScroll);

        const statusLbl = new St.Label({
            text: `${this._emojiLibrary.length} emojis ready · Click to copy`,
            style_class: 'nothing-topbar-muted',
            style: 'margin-top: 6px;',
        });
        statusLbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        root.add_child(statusLbl);

        let showLimit = 128;

        const renderEmojis = () => {
            const q = searchEntry.get_text().trim().toLowerCase();
            const skinTone = this._settings?.get_string('topbar-emoji-skin-tone') || '';
            const keepOpen = this._settings?.get_boolean('topbar-emoji-keep-open') ?? false;
            keepOpenBtn.style_class = keepOpen ? 'nothing-topbar-accent-btn' : 'nothing-topbar-mini-btn';

            for (const [id, b] of Object.entries(catBtns)) {
                b.style_class = id === activeCat && !q
                    ? 'nothing-topbar-accent-btn'
                    : 'nothing-topbar-mini-btn';
            }
            for (const [id, tb] of Object.entries(toneBtns)) {
                tb.style_class = id === skinTone
                    ? 'nothing-topbar-accent-btn'
                    : 'nothing-topbar-mini-btn';
            }

            gridBox.destroy_all_children();

            let entries;
            if (q) {
                const terms = q.split(/\s+/).filter(Boolean);
                entries = this._emojiLibrary.filter(e => {
                    const hay = `${e.k} ${e.g}`.toLowerCase();
                    return terms.every(t => hay.includes(t));
                });
            } else if (activeCat === 'Recent') {
                entries = this._recentEmojis.map(ch => {
                    const found = this._emojiLibrary.find(e => e.c === ch);
                    return found || {c: ch, k: ch, g: 'Recent'};
                });
            } else {
                entries = this._emojiLibrary.filter(e => e.g === activeCat);
            }

            if (entries.length === 0) {
                gridBox.add_child(new St.Label({
                    text: 'No matching emojis found',
                    style_class: 'nothing-topbar-muted',
                    style: 'padding: 16px 4px;',
                }));
                return;
            }

            const total = entries.length;
            const visible = entries.slice(0, showLimit);
            const cols = 8;

            for (let i = 0; i < visible.length; i += cols) {
                const row = new St.BoxLayout({vertical: false, style: 'spacing: 4px;'});
                for (let j = i; j < Math.min(i + cols, visible.length); j++) {
                    const item = visible[j];
                    const ch = getEmojiGlyph(item, skinTone);
                    const eBtn = new St.Button({
                        label: ch,
                        style_class: 'nothing-topbar-emoji-btn',
                    });
                    eBtn.connect('enter-event', () => {
                        const shortDesc = String(item.k || '').split('  ')[0].slice(0, 46);
                        statusLbl.set_text(`${ch}  ${shortDesc}`);
                        return Clutter.EVENT_PROPAGATE;
                    });
                    eBtn.connect('clicked', () => {
                        this._copyToClipboard(ch);
                        this._recentEmojis = [ch, ...this._recentEmojis.filter(x => x !== ch)].slice(0, 40);
                        writeJsonFile(EMOJI_RECENT_FILE, this._recentEmojis);
                        statusLbl.set_text(`Copied ${ch}`);
                        if (!this._settings?.get_boolean('topbar-emoji-keep-open'))
                            btn.menu.close();
                    });
                    row.add_child(eBtn);
                }
                gridBox.add_child(row);
            }

            if (total > visible.length) {
                const moreBtn = new St.Button({
                    label: `Show more (${visible.length} / ${total})`,
                    style_class: 'nothing-topbar-mini-btn',
                    style: 'margin-top: 6px;',
                });
                moreBtn.connect('clicked', () => {
                    showLimit += 160;
                    renderEmojis();
                });
                gridBox.add_child(moreBtn);
            }
        };

        searchEntry.clutter_text.connect('text-changed', () => {
            showLimit = 128;
            renderEmojis();
        });
        btn.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                showLimit = 128;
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
        const compact = this._settings?.get_boolean('topbar-compact-mode') ?? false;
        const btn = new PanelMenu.Button(0.0, 'GNOME Widgets System Pill', false);
        const box = new St.BoxLayout({style_class: 'nothing-panel-box', style: 'spacing: 6px;'});
        box.add_child(new St.Icon({
            icon_name: 'utilities-system-monitor-symbolic',
            style_class: 'system-status-icon',
        }));
        this._sysPillLabel = new St.Label({
            text: compact ? '--%' : 'CPU --% · RAM --%',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-panel-label',
        });
        box.add_child(this._sysPillLabel);
        btn.add_child(box);

        this._sysPopupCpu = new PopupMenu.PopupMenuItem('CPU: --%', {reactive: false});
        this._sysPopupRam = new PopupMenu.PopupMenuItem('RAM: --%', {reactive: false});
        this._sysPopupBat = new PopupMenu.PopupMenuItem('Battery: --', {reactive: false});
        this._sysPopupDisk = new PopupMenu.PopupMenuItem('Disk (/): --%', {reactive: false});
        this._sysPopupUp = new PopupMenu.PopupMenuItem('Uptime: --', {reactive: false});

        btn.menu.addMenuItem(this._sysPopupCpu);
        btn.menu.addMenuItem(this._sysPopupRam);
        btn.menu.addMenuItem(this._sysPopupBat);
        btn.menu.addMenuItem(this._sysPopupDisk);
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
        this._mediaIndicator = btn;

        const compact = this._settings?.get_boolean('topbar-compact-mode') ?? false;
        const box = new St.BoxLayout({style_class: 'nothing-panel-box', style: 'spacing: 6px;'});

        this._mediaPillIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 15,
            style_class: 'system-status-icon',
        });
        this._mediaPillLabel = new St.Label({
            text: 'No Media',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-panel-label',
            visible: !compact,
        });

        const prevBtn = new St.Button({
            style_class: 'nothing-panel-media-btn',
            child: new St.Icon({icon_name: 'media-skip-backward-symbolic', icon_size: 13}),
        });
        prevBtn.connect_after('button-press-event', () => Clutter.EVENT_STOP);
        prevBtn.connect('clicked', () => this._media?.callMethod('Previous'));

        this._mediaPlayIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 14});
        const playBtn = new St.Button({
            style_class: 'nothing-panel-media-btn',
            child: this._mediaPlayIcon,
        });
        playBtn.connect_after('button-press-event', () => Clutter.EVENT_STOP);
        playBtn.connect('clicked', () => this._media?.callMethod('PlayPause'));

        const nextBtn = new St.Button({
            style_class: 'nothing-panel-media-btn',
            child: new St.Icon({icon_name: 'media-skip-forward-symbolic', icon_size: 13}),
        });
        nextBtn.connect_after('button-press-event', () => Clutter.EVENT_STOP);
        nextBtn.connect('clicked', () => this._media?.callMethod('Next'));

        box.add_child(this._mediaPillIcon);
        box.add_child(this._mediaPillLabel);
        if (!compact) {
            box.add_child(prevBtn);
            box.add_child(playBtn);
            box.add_child(nextBtn);
        }
        btn.add_child(box);

        // Rich popup card with album art, platform sync, options, and lyrics
        const containerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const root = new St.BoxLayout({
            vertical: true,
            style_class: 'nothing-topbar-popup',
            width: 360,
            style: 'spacing: 10px;',
        });

        // Header: art + metadata + platform badge (tapping opens lyrics)
        const headerBtn = new St.Button({
            x_expand: true,
            style_class: 'nothing-media-header-btn',
        });
        const headerRow = new St.BoxLayout({vertical: false, style: 'spacing: 10px;', x_expand: true});

        this._mediaPopupArt = new St.Bin({
            style_class: 'nothing-media-art-md',
            width: 56,
            height: 56,
            child: new St.Icon({icon_name: 'audio-x-generic-symbolic', icon_size: 24}),
        });

        const metaCol = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 2px;',
        });
        const platRow = new St.BoxLayout({vertical: false, style: 'spacing: 5px;'});
        this._mediaPopupPlatformIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 14,
        });
        this._mediaPopupPlatform = new St.Label({
            text: 'MEDIA',
            style_class: 'nothing-media-platform-lbl',
            y_align: Clutter.ActorAlign.CENTER,
        });
        platRow.add_child(this._mediaPopupPlatformIcon);
        platRow.add_child(this._mediaPopupPlatform);

        this._mediaPopupTitle = new St.Label({
            text: 'Nothing Playing',
            style_class: 'nothing-media-title',
        });
        this._mediaPopupTitle.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        this._mediaPopupArtist = new St.Label({
            text: 'No active media player',
            style_class: 'nothing-media-artist',
        });
        this._mediaPopupArtist.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);

        metaCol.add_child(platRow);
        metaCol.add_child(this._mediaPopupTitle);
        metaCol.add_child(this._mediaPopupArtist);

        headerRow.add_child(this._mediaPopupArt);
        headerRow.add_child(metaCol);
        headerBtn.set_child(headerRow);
        headerBtn.connect('clicked', () => {
            if (!this._settings?.get_boolean('media-enable-lyrics'))
                return;
            this._topbarLyricsOpen = !this._topbarLyricsOpen;
            this._syncTopbarLyricsVisibility();
        });
        root.add_child(headerBtn);

        // Progress bar + timestamps
        const progTrack = new St.Button({
            style_class: 'nothing-media-progress-track',
            x_expand: true,
        });
        const progTrackInner = new St.Widget({
            style_class: 'nothing-media-progress-bg',
            height: 5,
            x_expand: true,
        });
        this._mediaPopupProgressFill = new St.Widget({
            style_class: 'nothing-media-progress-fill',
            height: 5,
            width: 0,
        });
        progTrackInner.add_child(this._mediaPopupProgressFill);
        progTrack.set_child(progTrackInner);
        this._mediaPopupProgressTrack = progTrackInner;
        progTrack.connect('clicked', () => {
            // Seek forward 15s on click if clickable without coordinate lookup, or toggle lyrics
            if (this._lastMedia?.canSeek && this._lastMedia.lengthMs > 0) {
                const [, px] = global.get_pointer();
                const [ax] = progTrackInner.get_transformed_position();
                const w = progTrackInner.width || 1;
                const frac = Math.max(0, Math.min(1, (px - ax) / w));
                this._media?.seekToMs(frac * this._lastMedia.lengthMs);
            }
        });

        this._mediaPopupTime = new St.Label({
            text: '0:00 / 0:00',
            style_class: 'nothing-topbar-muted',
            x_align: Clutter.ActorAlign.END,
        });
        root.add_child(progTrack);
        root.add_child(this._mediaPopupTime);

        // Controls row: Shuffle, Prev, Play, Next, Loop
        const ctrlRow = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 8px;',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._mediaPopupShuffleBtn = new St.Button({
            style_class: 'nothing-topbar-mini-btn',
            child: new St.Icon({icon_name: 'media-playlist-shuffle-symbolic', icon_size: 14}),
        });
        this._mediaPopupShuffleBtn.connect('clicked', () => this._media?.toggleShuffle());

        const popPrev = new St.Button({
            style_class: 'nothing-media-btn',
            child: new St.Icon({icon_name: 'media-skip-backward-symbolic', icon_size: 15}),
        });
        popPrev.connect('clicked', () => this._media?.callMethod('Previous'));

        this._mediaPopupPlayIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 17});
        const popPlay = new St.Button({
            style_class: 'nothing-media-btn-play',
            child: this._mediaPopupPlayIcon,
        });
        popPlay.connect('clicked', () => this._media?.callMethod('PlayPause'));

        const popNext = new St.Button({
            style_class: 'nothing-media-btn',
            child: new St.Icon({icon_name: 'media-skip-forward-symbolic', icon_size: 15}),
        });
        popNext.connect('clicked', () => this._media?.callMethod('Next'));

        this._mediaPopupLoopBtn = new St.Button({
            style_class: 'nothing-topbar-mini-btn',
            child: new St.Icon({icon_name: 'media-playlist-repeat-symbolic', icon_size: 14}),
        });
        this._mediaPopupLoopBtn.connect('clicked', () => this._media?.cycleLoopStatus());

        ctrlRow.add_child(this._mediaPopupShuffleBtn);
        ctrlRow.add_child(popPrev);
        ctrlRow.add_child(popPlay);
        ctrlRow.add_child(popNext);
        ctrlRow.add_child(this._mediaPopupLoopBtn);
        root.add_child(ctrlRow);

        // Extra actions row: Volume, Open App, Lyrics toggle
        const extraRow = new St.BoxLayout({vertical: false, style: 'spacing: 6px;'});
        const volDownBtn = new St.Button({label: '🔉−', style_class: 'nothing-topbar-mini-btn'});
        volDownBtn.connect('clicked', () => this._media?.adjustVolume(-0.1));
        this._mediaPopupVolLabel = new St.Label({
            text: '--%',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-topbar-muted',
        });
        const volUpBtn = new St.Button({label: '🔊+', style_class: 'nothing-topbar-mini-btn'});
        volUpBtn.connect('clicked', () => this._media?.adjustVolume(0.1));

        const raiseBtn = new St.Button({
            label: 'Open App',
            style_class: 'nothing-topbar-mini-btn',
            x_expand: true,
        });
        raiseBtn.connect('clicked', () => {
            this._media?.raisePlayer();
            btn.menu.close();
        });

        this._mediaPopupLyricsBtn = new St.Button({
            label: 'Lyrics',
            style_class: 'nothing-topbar-mini-btn',
        });
        this._mediaPopupLyricsBtn.connect('clicked', () => {
            this._topbarLyricsOpen = !this._topbarLyricsOpen;
            this._syncTopbarLyricsVisibility();
        });

        extraRow.add_child(volDownBtn);
        extraRow.add_child(this._mediaPopupVolLabel);
        extraRow.add_child(volUpBtn);
        extraRow.add_child(raiseBtn);
        extraRow.add_child(this._mediaPopupLyricsBtn);
        root.add_child(extraRow);

        // Multi-player switcher row
        this._mediaPopupPlayersRow = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 4px;',
            visible: false,
        });
        root.add_child(this._mediaPopupPlayersRow);

        // Expandable Synced Lyrics container
        this._mediaPopupLyricsWrap = new St.BoxLayout({
            vertical: true,
            style_class: 'nothing-lyrics-panel',
            visible: false,
        });
        this._mediaPopupLyricsScroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 190px;',
        });
        this._mediaPopupLyricsBox = new St.BoxLayout({
            vertical: true,
            style: 'spacing: 4px;',
            x_expand: true,
        });
        this._mediaPopupLyricsScroll.set_child(this._mediaPopupLyricsBox);
        this._mediaPopupLyricsWrap.add_child(this._mediaPopupLyricsScroll);
        root.add_child(this._mediaPopupLyricsWrap);

        containerItem.add_child(root);
        btn.menu.addMenuItem(containerItem);

        return btn;
    }

    _syncTopbarLyricsVisibility() {
        if (!this._mediaPopupLyricsWrap)
            return;
        const enabled = this._settings?.get_boolean('media-enable-lyrics') ?? true;
        const show = enabled && this._topbarLyricsOpen && Boolean(this._lastMedia?.active);
        this._mediaPopupLyricsWrap.visible = show;
        if (this._mediaPopupLyricsBtn) {
            this._mediaPopupLyricsBtn.style_class = show
                ? 'nothing-topbar-accent-btn'
                : 'nothing-topbar-mini-btn';
        }
        if (show)
            this._loadTopbarLyrics();
    }

    _loadTopbarLyrics() {
        if (!this._media || !this._mediaPopupLyricsBox)
            return;
        const state = this._lastMedia;
        const key = this._media.getTrackKey(state);
        if (!key)
            return;
        if (this._topbarLyricsTrackKey === key && this._topbarLyricsData?.status === 'ok') {
            this._highlightTopbarLyrics(state.positionMs || 0);
            return;
        }
        this._topbarLyricsTrackKey = key;
        this._media.fetchLyrics(state, res => {
            if (!this._mediaPopupLyricsBox || this._topbarLyricsTrackKey !== key)
                return;
            this._topbarLyricsData = res;
            this._renderTopbarLyrics(res);
        });
    }

    _renderTopbarLyrics(res) {
        if (!this._mediaPopupLyricsBox)
            return;
        this._mediaPopupLyricsBox.destroy_all_children();
        this._topbarLyricRows = [];

        if (!res || res.status === 'loading') {
            this._mediaPopupLyricsBox.add_child(new St.Label({
                text: 'Fetching lyrics...',
                style_class: 'nothing-topbar-muted',
            }));
            return;
        }
        if (res.status !== 'ok' || !res.lines?.length) {
            this._mediaPopupLyricsBox.add_child(new St.Label({
                text: 'Lyrics not available for this track',
                style_class: 'nothing-topbar-muted',
            }));
            return;
        }

        for (const line of res.lines) {
            const lineBtn = new St.Button({
                style_class: 'nothing-lyric-line-btn',
                x_expand: true,
                x_align: Clutter.ActorAlign.START,
            });
            const lbl = new St.Label({
                text: line.text,
                style_class: 'nothing-lyric-line',
            });
            lbl.clutter_text.set_line_wrap(true);
            lineBtn.set_child(lbl);
            if (line.timeMs !== null) {
                lineBtn.connect('clicked', () => {
                    this._media?.seekToMs(line.timeMs);
                });
            }
            this._mediaPopupLyricsBox.add_child(lineBtn);
            this._topbarLyricRows.push({btn: lineBtn, lbl, timeMs: line.timeMs});
        }
        this._highlightTopbarLyrics(this._lastMedia?.positionMs || 0);
    }

    _highlightTopbarLyrics(positionMs) {
        if (!this._topbarLyricsData?.synced || this._topbarLyricRows.length === 0)
            return;
        const activeIdx = findActiveLyricIndex(this._topbarLyricsData.lines, positionMs);
        this._topbarLyricRows.forEach((row, idx) => {
            row.lbl.style_class = idx === activeIdx
                ? 'nothing-lyric-line-active'
                : idx < activeIdx
                    ? 'nothing-lyric-line-past'
                    : 'nothing-lyric-line';
        });
        if (activeIdx >= 0 && this._mediaPopupLyricsScroll) {
            try {
                const adj = this._mediaPopupLyricsScroll.get_vadjustment?.()
                    ?? this._mediaPopupLyricsScroll.vadjustment;
                if (adj) {
                    const row = this._topbarLyricRows[activeIdx].btn;
                    const target = Math.max(0, row.y - adj.page_size * 0.35);
                    adj.set_value(Math.min(adj.upper - adj.page_size, target));
                }
            } catch (_e) {
                // Ignore scroll adjustment errors
            }
        }
    }

    updateStats(stats) {
        if (!stats)
            return;
        this._lastStats = stats;
        const compact = this._settings?.get_boolean('topbar-compact-mode') ?? false;
        if (this._sysPillLabel) {
            this._sysPillLabel.set_text(
                compact ? stats.cpu : `CPU ${stats.cpu} · RAM ${stats.ram}`
            );
        }
        if (this._sysPopupCpu)
            this._sysPopupCpu.label.set_text(`CPU: ${stats.cpu}`);
        if (this._sysPopupRam)
            this._sysPopupRam.label.set_text(`RAM: ${stats.ram}`);
        if (this._sysPopupBat)
            this._sysPopupBat.label.set_text(`Battery: ${stats.bat}`);
        if (this._sysPopupDisk && stats.disk)
            this._sysPopupDisk.label.set_text(`Disk (/): ${stats.disk}`);
    }

    updateMedia(media) {
        if (!media)
            return;
        this._lastMedia = media;

        if (this._mediaIndicator && this._settings) {
            const mode = this._settings.get_string('topbar-media-visibility-mode') || 'playing';
            if (mode === 'playing')
                this._mediaIndicator.visible = media.status === 'Playing';
            else if (mode === 'active')
                this._mediaIndicator.visible = Boolean(media.active);
            else
                this._mediaIndicator.visible = true;
        }

        if (this._mediaPillIcon && media.platform?.gicon)
            this._mediaPillIcon.gicon = media.platform.gicon;

        if (this._mediaPillLabel) {
            this._mediaPillLabel.set_text(
                media.active ? String(media.title).slice(0, 22) : 'No Media'
            );
        }
        const playIconName = media.status === 'Playing'
            ? 'media-playback-pause-symbolic'
            : 'media-playback-start-symbolic';
        if (this._mediaPlayIcon)
            this._mediaPlayIcon.set_icon_name(playIconName);
        if (this._mediaPopupPlayIcon)
            this._mediaPopupPlayIcon.set_icon_name(playIconName);

        if (this._mediaPopupTitle)
            this._mediaPopupTitle.label?.set_text?.(media.title) ?? this._mediaPopupTitle.set_text(media.title || 'Nothing Playing');
        if (this._mediaPopupArtist) {
            const subtitle = media.album ? `${media.artist} · ${media.album}` : (media.artist || 'No active media player');
            this._mediaPopupArtist.set_text(subtitle);
        }

        if (this._mediaPopupPlatform && media.platform) {
            this._mediaPopupPlatform.set_text(`${media.platform.label.toUpperCase()} · TAP FOR LYRICS`);
            this._mediaPopupPlatform.style = `color: ${media.platform.color};`;
        }
        if (this._mediaPopupPlatformIcon && media.platform?.gicon)
            this._mediaPopupPlatformIcon.gicon = media.platform.gicon;

        if (this._mediaPopupArt) {
            if (media.artFileUrl) {
                this._mediaPopupArt.set_child(null);
                this._mediaPopupArt.style = `background-image: url("${media.artFileUrl}"); background-size: cover; background-position: center;`;
            } else {
                this._mediaPopupArt.style = '';
                this._mediaPopupArt.set_child(new St.Icon({
                    gicon: media.platform?.gicon || Gio.ThemedIcon.new('audio-x-generic-symbolic'),
                    icon_size: 26,
                }));
            }
        }

        if (this._mediaPopupProgressFill && this._mediaPopupProgressTrack) {
            const trackW = this._mediaPopupProgressTrack.width || 320;
            const frac = media.lengthMs > 0 ? Math.max(0, Math.min(1, media.positionMs / media.lengthMs)) : 0;
            this._mediaPopupProgressFill.width = Math.round(trackW * frac);
            if (media.platform?.color)
                this._mediaPopupProgressFill.style = `background-color: ${media.platform.color};`;
        }
        if (this._mediaPopupTime) {
            this._mediaPopupTime.set_text(
                media.lengthMs > 0
                    ? `${formatDuration(media.positionMs)} / ${formatDuration(media.lengthMs)}`
                    : formatDuration(media.positionMs)
            );
        }

        if (this._mediaPopupShuffleBtn) {
            this._mediaPopupShuffleBtn.visible = media.shuffle !== null;
            this._mediaPopupShuffleBtn.style_class = media.shuffle
                ? 'nothing-topbar-accent-btn'
                : 'nothing-topbar-mini-btn';
        }
        if (this._mediaPopupLoopBtn) {
            this._mediaPopupLoopBtn.visible = media.loopStatus !== null;
            this._mediaPopupLoopBtn.style_class = media.loopStatus && media.loopStatus !== 'None'
                ? 'nothing-topbar-accent-btn'
                : 'nothing-topbar-mini-btn';
        }
        if (this._mediaPopupVolLabel) {
            this._mediaPopupVolLabel.set_text(
                media.volume !== null ? `${Math.round(media.volume * 100)}%` : '--%'
            );
        }

        if (this._mediaPopupPlayersRow) {
            this._mediaPopupPlayersRow.destroy_all_children();
            const players = media.players || [];
            if (players.length > 1) {
                this._mediaPopupPlayersRow.visible = true;
                for (const p of players.slice(0, 4)) {
                    const isCur = p.busName === media.busName;
                    const pBtn = new St.Button({
                        label: p.label,
                        style_class: isCur ? 'nothing-topbar-accent-btn' : 'nothing-topbar-mini-btn',
                    });
                    pBtn.connect('clicked', () => this._media?.selectPlayer(p.busName));
                    this._mediaPopupPlayersRow.add_child(pBtn);
                }
            } else {
                this._mediaPopupPlayersRow.visible = false;
            }
        }

        if (this._topbarLyricsOpen) {
            const key = this._media?.getTrackKey(media) || '';
            if (key !== this._topbarLyricsTrackKey)
                this._loadTopbarLyrics();
            else
                this._highlightTopbarLyrics(media.positionMs || 0);
        }
    }

    destroy() {
        this._clearTopBarDrag();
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
        this._media = null;
        this._settings = null;
        this._ext = null;
    }
}
