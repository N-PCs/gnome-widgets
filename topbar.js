import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {THEMES, THEME_CATEGORIES} from './themes.js';
import {MediaPlayerCard} from './mediaCard.js';

const CLIPBOARD_FILE = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    'gnome-widgets-clipboard.json',
]);

const CLIPBOARD_CACHE_DIR = GLib.build_filenamev([
    GLib.get_user_cache_dir(),
    'gnome-widgets',
    'clipboard',
]);

const EMOJI_RECENT_FILE = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    'gnome-widgets-emojis.json',
]);

const CLIP_TEXT_MIMES = ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain', 'STRING'];
const CLIP_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/jxl', 'image/gif', 'image/svg+xml'];
const CLIP_FILE_MIMES = ['x-special/gnome-copied-files', 'text/uri-list'];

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
    {id: 'Recent', icon: 'document-open-recent-symbolic', title: 'Recent'},
    {id: 'Smileys', title: 'Smileys'},
    {id: 'People', title: 'People'},
    {id: 'Animals', title: 'Animals'},
    {id: 'Food', title: 'Food'},
    {id: 'Travel', title: 'Travel'},
    {id: 'Activities', title: 'Activity'},
    {id: 'Objects', title: 'Objects'},
    {id: 'Symbols', title: 'Symbols'},
    {id: 'Flags', title: 'Flags'},
];

const SKIN_TONES = [
    {id: '', label: '✋', name: 'Default'},
    {id: '1', label: '🏻', name: 'Light'},
    {id: '2', label: '🏼', name: 'Medium-Light'},
    {id: '3', label: '🏽', name: 'Medium'},
    {id: '4', label: '🏾', name: 'Medium-Dark'},
    {id: '5', label: '🏿', name: 'Dark'},
];

const DEFAULT_TOPBAR_ORDER = ['hub', 'shell', 'clipboard', 'emoji', 'sys', 'media', 'weather'];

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
        GLib.file_set_contents(path, JSON.stringify(data));
    } catch (_e) {
        // Ignore write error
    }
}

function classifyFilePath(rawUri) {
    const clean = decodeURIComponent(String(rawUri || '').replace(/^file:\/\//i, ''));
    const base = GLib.path_get_basename(clean) || clean;
    const ext = base.includes('.') ? base.split('.').pop().toLowerCase() : '';
    const isDir = GLib.file_test(clean, GLib.FileTest.IS_DIR);
    if (isDir)
        return {base, clean, badge: 'DIR', icon: 'folder-symbolic', fileType: 'folder'};
    if (ext === 'pdf')
        return {base, clean, badge: 'PDF', icon: 'x-office-document-symbolic', fileType: 'pdf'};
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'avif', 'jxl'].includes(ext))
        return {base, clean, badge: ext.toUpperCase(), icon: 'image-x-generic-symbolic', fileType: 'image'};
    if (['txt', 'md', 'log', 'json', 'yaml', 'yml', 'toml', 'ini', 'csv', 'py', 'js', 'ts', 'c', 'cpp', 'h', 'sh'].includes(ext))
        return {base, clean, badge: ext.toUpperCase() || 'TXT', icon: 'text-x-generic-symbolic', fileType: 'text'};
    if (['mp4', 'mkv', 'webm', 'mov', 'avi'].includes(ext))
        return {base, clean, badge: 'VID', icon: 'video-x-generic-symbolic', fileType: 'video'};
    if (['mp3', 'flac', 'wav', 'ogg', 'm4a', 'opus'].includes(ext))
        return {base, clean, badge: 'AUD', icon: 'audio-x-generic-symbolic', fileType: 'audio'};
    if (['zip', 'tar', 'gz', 'xz', '7z', 'rar', 'zst'].includes(ext))
        return {base, clean, badge: 'ZIP', icon: 'package-x-generic-symbolic', fileType: 'archive'};
    return {base, clean, badge: ext ? ext.toUpperCase().slice(0, 5) : 'FILE', icon: 'x-office-document-symbolic', fileType: 'file'};
}

function detectClipType(entryOrText) {
    if (entryOrText && typeof entryOrText === 'object') {
        if (entryOrText.kind === 'image')
            return {type: 'image', badge: 'IMAGE'};
        if (entryOrText.kind === 'file')
            return {type: 'file', badge: entryOrText.badge || 'FILE'};
        return detectClipType(entryOrText.text || '');
    }
    const t = String(entryOrText || '').trim();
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

        try {
            GLib.mkdir_with_parents(CLIPBOARD_CACHE_DIR, 0o755);
        } catch (_e) {
            // Ignore
        }

        this._clipboardHistory = readJsonFile(CLIPBOARD_FILE, []);
        if (!Array.isArray(this._clipboardHistory))
            this._clipboardHistory = [];
        this._prevClipChecksum = null;

        this._recentEmojis = readJsonFile(EMOJI_RECENT_FILE, ['👍', '🔥', '❤️', '😂', '✨', '🚀', '✅', '🎉', '🙏', '💯', '👀', '😎', '🥳', '💡']);
        if (!Array.isArray(this._recentEmojis))
            this._recentEmojis = ['👍', '🔥', '❤️', '😂', '✨', '🚀', '✅'];

        this._lastStats = {cpu: '--%', ram: '--%', bat: '--', disk: '--%'};
        this._lastWeather = {temp: '--°', cond: 'Loading...', city: 'Weather', icon: 'weather-few-clouds-symbolic', hl: '', details: '', days: []};
        this._lastMedia = this._media?.getState() || {active: false, hasPlayer: false, playing: false, status: 'Stopped', title: 'Nothing Playing', artist: ''};
        this._mediaPopupCard = null;
        this._rebuildIdleId = 0;
        this._focusIdleId = 0;
        this._editMode = false;
        this._editEntries = [];
        this._editControls = [];
        this._savedDelegates = [];
        this._editDropMarker = null;
        this._autoPasteTimerId = 0;
        this._virtualKeyboard = null;
        this._inputPurpose = null;
        this._inputMethodSigId = 0;
        try {
            if (Main.inputMethod) {
                this._inputPurpose = Main.inputMethod.content_purpose;
                this._inputMethodSigId = Main.inputMethod.connect('notify::content-purpose', method => {
                    this._inputPurpose = method?.content_purpose ?? null;
                });
            }
        } catch (_e) {
            // Ignore across GNOME versions
        }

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
            'topbar-show-weather',
            'topbar-position',
            'topbar-compact-mode',
        ];
        for (const key of rebuildKeys) {
            this._settingsSignals.push(
                this._settings.connect(`changed::${key}`, () => this._scheduleRebuild())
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
        watch('global-scale', () => this._syncHubState?.());
        watch('topbar-order', () => this._scheduleRebuild());
        watch('topbar-custom-placements', () => this._scheduleRebuild());
        watch('topbar-edit-mode-nonce', () => {
            if (!this._editMode)
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    if (this._settings && !this._editMode)
                        this._enterEditMode();
                    return GLib.SOURCE_REMOVE;
                });
        });
    }

    _scheduleRebuild() {
        if (this._editMode || this._rebuildIdleId || !this._settings)
            return;
        // Defer rebuild to idle so toggling a switch inside a menu never destroys itself mid-signal
        this._rebuildIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._rebuildIdleId = 0;
            if (this._settings)
                this._rebuildIndicators();
            return GLib.SOURCE_REMOVE;
        });
    }

    _scheduleFocus(menu, entry) {
        if (this._focusIdleId) {
            GLib.source_remove(this._focusIdleId);
            this._focusIdleId = 0;
        }
        this._focusIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._focusIdleId = 0;
            try {
                if (menu?.isOpen && entry)
                    entry.grab_key_focus();
            } catch (_e) {
                // Ignore disposed entry
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _initClipboardWatcher() {
        try {
            const selection = global.display.get_selection();
            if (selection) {
                this._selectionSignalId = selection.connect('owner-changed', (_sel, type, source) => {
                    if (type === Meta.SelectionType.SELECTION_CLIPBOARD)
                        this._captureClipboard(source);
                });
            }
        } catch (_e) {
            // Fallback to capture on menu open
        }
        this._captureClipboard(null);
    }

    _readSelectionBytes(selectionSource, mimeType, cb) {
        try {
            selectionSource.read_async(mimeType, null, (src, res) => {
                try {
                    const input = src.read_finish(res);
                    const out = Gio.MemoryOutputStream.new_resizable();
                    out.splice_async(
                        input,
                        Gio.OutputStreamSpliceFlags.CLOSE_SOURCE | Gio.OutputStreamSpliceFlags.CLOSE_TARGET,
                        GLib.PRIORITY_DEFAULT,
                        null,
                        (o, r) => {
                            try {
                                o.splice_finish(r);
                                cb(o.steal_as_bytes());
                            } catch (_e) {
                                cb(null);
                            }
                        }
                    );
                } catch (_e) {
                    cb(null);
                }
            });
        } catch (_e) {
            cb(null);
        }
    }

    _captureClipboard(selectionSource = null) {
        if (!this._settings)
            return;
        if (selectionSource) {
            try {
                const mimes = selectionSource.get_mimetypes() || [];
                if (mimes.includes('x-kde-passwordManagerHint'))
                    return;

                const imgMime = CLIP_IMAGE_MIMES.find(m => mimes.includes(m))
                    || mimes.find(m => m.startsWith('image/'));
                const fileMime = CLIP_FILE_MIMES.find(m => mimes.includes(m));
                const textMime = CLIP_TEXT_MIMES.find(m => mimes.includes(m));

                if (fileMime) {
                    this._readSelectionBytes(selectionSource, fileMime, gbytes => {
                        if (!this._settings || !gbytes)
                            return;
                        const raw = new TextDecoder().decode(gbytes.get_data() || new Uint8Array()).trim();
                        if (!raw)
                            return;
                        const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
                        let operation = 'copy';
                        let uris = lines;
                        if (lines[0] && (lines[0].toLowerCase() === 'copy' || lines[0].toLowerCase() === 'cut')) {
                            operation = lines[0].toLowerCase();
                            uris = lines.slice(1);
                        }
                        if (uris.length === 0)
                            return;
                        const normalized = uris.map(u => (u.startsWith('file://') ? u : `file://${u}`));
                        const metas = normalized.map(u => classifyFilePath(u));
                        const display = metas.length === 1
                            ? metas[0].base
                            : `${metas[0].base} (+${metas.length - 1} more)`;
                        const checksum = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, normalized.join('\n'), -1);
                        if (checksum && checksum === this._prevClipChecksum)
                            return;
                        this._prevClipChecksum = checksum;

                        let previewSnippet = '';
                        if (metas.length === 1 && metas[0].fileType === 'text' && GLib.file_test(metas[0].clean, GLib.FileTest.IS_REGULAR)) {
                            let stream = null;
                            try {
                                stream = Gio.File.new_for_path(metas[0].clean).read(null);
                                const chunk = stream.read_bytes(1024, null);
                                const rawBytes = chunk?.get_data();
                                if (rawBytes && rawBytes.length > 0)
                                    previewSnippet = new TextDecoder().decode(rawBytes).slice(0, 600).trim();
                            } catch (_e) {
                                // Ignore unreadable text preview
                            } finally {
                                try {
                                    stream?.close(null);
                                } catch (_e) {
                                    // Ignore
                                }
                            }
                        }

                        this._addClipboardItem({
                            kind: 'file',
                            paths: normalized,
                            operation,
                            badge: metas.length === 1 ? metas[0].badge : `${metas.length} FILES`,
                            icon: metas[0].icon,
                            subtitle: metas.length === 1 ? metas[0].clean : normalized.map(u => classifyFilePath(u).base).join(', '),
                            previewSnippet,
                            checksum,
                            text: display,
                        });
                    });
                    return;
                }

                if (imgMime) {
                    this._readSelectionBytes(selectionSource, imgMime, gbytes => {
                        if (!this._settings || !gbytes)
                            return;
                        const data = gbytes.get_data();
                        if (!data || data.length === 0)
                            return;
                        const checksum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.MD5, gbytes);
                        if (!checksum || checksum === this._prevClipChecksum)
                            return;
                        this._prevClipChecksum = checksum;
                        const ext = imgMime.split('/')[1]?.split(';')[0]?.replace('jpeg', 'jpg') || 'png';
                        const imgPath = GLib.build_filenamev([CLIPBOARD_CACHE_DIR, `${checksum}.${ext}`]);
                        try {
                            GLib.file_set_contents(imgPath, data);
                        } catch (_e) {
                            return;
                        }
                        const kb = Math.max(1, Math.round(data.length / 1024));
                        this._addClipboardItem({
                            kind: 'image',
                            mime: imgMime,
                            imagePath: imgPath,
                            sizeLabel: `${kb} KB`,
                            checksum,
                            text: `Copied Image (${ext.toUpperCase()} · ${kb} KB)`,
                        });
                    });
                    return;
                }

                if (textMime) {
                    this._readSelectionBytes(selectionSource, textMime, gbytes => {
                        if (!this._settings || !gbytes)
                            return;
                        const text = new TextDecoder().decode(gbytes.get_data() || new Uint8Array());
                        if (!text || !text.trim())
                            return;
                        this._addClipboardEntry(text);
                    });
                    return;
                }
            } catch (_e) {
                // Fall back to get_text
            }
        }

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
        if (!text || text.length > 32768)
            text = text.slice(0, 32768);
        const checksum = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, text, -1);
        this._prevClipChecksum = checksum;
        this._addClipboardItem({kind: 'text', text, checksum});
    }

    _addClipboardItem(newItem) {
        const limit = Math.max(5, Math.min(100, this._settings?.get_int('topbar-clipboard-limit') || 50));
        const matchFn = item => {
            if (newItem.checksum && item.checksum)
                return item.checksum === newItem.checksum && (item.kind || 'text') === (newItem.kind || 'text');
            return item.text === newItem.text;
        };
        const existingIdx = this._clipboardHistory.findIndex(matchFn);
        let pinned = false;
        if (existingIdx >= 0) {
            pinned = Boolean(this._clipboardHistory[existingIdx].pinned);
            this._clipboardHistory.splice(existingIdx, 1);
        }
        this._clipboardHistory.unshift({...newItem, pinned, ts: Date.now()});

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

    _copyClipboardEntry(entry) {
        const cb = St.Clipboard.get_default();
        if (entry?.kind === 'image' && entry.imagePath) {
            try {
                const [ok, raw] = GLib.file_get_contents(entry.imagePath);
                if (ok && raw) {
                    this._prevClipChecksum = entry.checksum || null;
                    cb.set_content(St.ClipboardType.CLIPBOARD, entry.mime || 'image/png', GLib.Bytes.new(raw));
                    return;
                }
            } catch (_e) {
                // Ignore
            }
        }
        if (entry?.kind === 'file' && Array.isArray(entry.paths) && entry.paths.length > 0) {
            try {
                this._prevClipChecksum = entry.checksum || null;
                const payload = `${entry.operation || 'copy'}\n${entry.paths.join('\n')}`;
                const bytes = GLib.Bytes.new(new TextEncoder().encode(payload));
                cb.set_content(St.ClipboardType.CLIPBOARD, 'x-special/gnome-copied-files', bytes);
                return;
            } catch (_e) {
                // Fallback to text path
            }
        }
        this._copyToClipboard(entry?.text || '');
    }

    _copyToClipboard(text) {
        const cb = St.Clipboard.get_default();
        cb.set_text(St.ClipboardType.CLIPBOARD, text);
        cb.set_text(St.ClipboardType.PRIMARY, text);
    }

    _ensureVirtualKeyboard() {
        if (this._virtualKeyboard)
            return this._virtualKeyboard;
        try {
            const backend = Clutter.get_default_backend?.()
                ?? global.stage.get_context().get_backend();
            const seat = backend?.get_default_seat?.();
            if (seat?.create_virtual_device) {
                this._virtualKeyboard = seat.create_virtual_device(
                    Clutter.InputDeviceType.KEYBOARD_DEVICE
                );
            }
        } catch (_e) {
            this._virtualKeyboard = null;
        }
        return this._virtualKeyboard;
    }

    _isTerminalFocused() {
        try {
            const purpose = this._inputPurpose ?? Main.inputMethod?.content_purpose;
            if (purpose === Clutter.InputContentPurpose.TERMINAL)
                return true;
        } catch (_e) {
            // Ignore across GNOME versions
        }
        try {
            const win = global.display.get_focus_window?.();
            const wm = `${win?.get_wm_class?.() || ''} ${win?.get_wm_class_instance?.() || ''} ${win?.get_title?.() || ''}`.toLowerCase();
            return /terminal|ptyxis|kitty|alacritty|konsole|wezterm|ghostty|foot|tilix|terminator|urxvt|xterm|gnome-widgets shell/.test(wm);
        } catch (_e) {
            return false;
        }
    }

    _triggerAutoPaste() {
        if (!this._settings?.get_boolean('topbar-clipboard-auto-paste'))
            return;
        if (this._autoPasteTimerId) {
            GLib.source_remove(this._autoPasteTimerId);
            this._autoPasteTimerId = 0;
        }
        this._autoPasteTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 240, () => {
            this._autoPasteTimerId = 0;
            const kb = this._ensureVirtualKeyboard();
            if (!kb)
                return GLib.SOURCE_REMOVE;
            const useShift = this._isTerminalFocused();
            let t = GLib.get_monotonic_time();
            const step = () => {
                t += 1500;
                return t;
            };
            try {
                kb.notify_keyval(step(), Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
                if (useShift)
                    kb.notify_keyval(step(), Clutter.KEY_Shift_L, Clutter.KeyState.PRESSED);
                kb.notify_keyval(step(), Clutter.KEY_v, Clutter.KeyState.PRESSED);
                kb.notify_keyval(step(), Clutter.KEY_v, Clutter.KeyState.RELEASED);
                if (useShift)
                    kb.notify_keyval(step(), Clutter.KEY_Shift_L, Clutter.KeyState.RELEASED);
                kb.notify_keyval(step(), Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
            } catch (_e) {
                // Ignore virtual keyboard failure
            }
            return GLib.SOURCE_REMOVE;
        });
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
        this._weatherPillIcon = null;
        this._weatherPillLabel = null;
        this._weatherPopupIcon = null;
        this._weatherPopupTemp = null;
        this._weatherPopupCity = null;
        this._weatherPopupCond = null;
        this._weatherPopupDetails = null;
        this._weatherPopupHL = null;
        this._weatherPopupForecast = null;
        if (this._mediaPopupCard) {
            this._mediaPopupCard.destroy();
            this._mediaPopupCard = null;
        }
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
        this._settings.set_string('topbar-order', JSON.stringify(DEFAULT_TOPBAR_ORDER));
        this._settings.set_string('topbar-custom-placements', '{}');
        this._scheduleRebuild();
    }

    _getPanelBoxActor(boxName) {
        if (boxName === 'left')
            return Main.panel._leftBox;
        if (boxName === 'center')
            return Main.panel._centerBox;
        return Main.panel._rightBox;
    }

    _showEditDropMarker(x, y, height) {
        if (!this._editDropMarker) {
            this._editDropMarker = new St.Widget({
                style_class: 'nothing-topbar-drop-marker',
                reactive: false,
                width: 3,
            });
            Main.uiGroup.add_child(this._editDropMarker);
        }
        this._editDropMarker.set_position(Math.round(x - 1), Math.round(y + 3));
        this._editDropMarker.set_size(3, Math.max(12, Math.round(height - 6)));
        Main.uiGroup.set_child_above_sibling(this._editDropMarker, null);
    }

    _hideEditDropMarker() {
        if (this._editDropMarker) {
            try {
                this._editDropMarker.destroy();
            } catch (_e) {
                // Ignore
            }
            this._editDropMarker = null;
        }
    }

    _computeEditInsertSlot(boxActor, localX, excludeActor) {
        const [bx, by] = boxActor.get_transformed_position();
        const [bw, bh] = boxActor.get_transformed_size();
        const allChildren = boxActor.get_children().filter(c => c !== excludeActor && !this._editControls.includes(c));
        const visibleChildren = allChildren.filter(c => c.visible);
        const absX = bx + localX;

        if (visibleChildren.length === 0)
            return {index: 0, markerX: bx + bw / 2, markerY: by, markerH: bh};

        for (const child of visibleChildren) {
            const [cx] = child.get_transformed_position();
            const [cw] = child.get_transformed_size();
            if (absX < cx + cw / 2) {
                return {
                    index: allChildren.indexOf(child),
                    markerX: cx - 2,
                    markerY: by,
                    markerH: bh,
                };
            }
        }
        const last = visibleChildren[visibleChildren.length - 1];
        const [lx] = last.get_transformed_position();
        const [lw] = last.get_transformed_size();
        return {
            index: allChildren.indexOf(last) + 1,
            markerX: lx + lw + 2,
            markerY: by,
            markerH: bh,
        };
    }

    _persistEditPlacements() {
        if (!this._settings)
            return;
        const actorToId = new Map();
        for (const e of this._editEntries)
            actorToId.set(e.actor, e.id);

        const newOrder = [];
        const newPlacements = {};
        const seen = new Set();

        for (const boxName of ['left', 'center', 'right']) {
            const boxActor = this._getPanelBoxActor(boxName);
            const children = boxActor.get_children().filter(c => !this._editControls.includes(c));
            children.forEach((child, idx) => {
                const id = actorToId.get(child);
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
        this._settings.set_string('topbar-order', JSON.stringify(newOrder));
        this._settings.set_string('topbar-custom-placements', JSON.stringify(newPlacements));
    }

    _enterEditMode() {
        if (this._editMode || !this._settings)
            return;
        this._editMode = true;
        try {
            Main.panel.menuManager?.activeMenu?.close?.(false);
        } catch (_e) {
            // Ignore
        }
        this._destroyIndicators();

        const metaMap = {
            hub: ['topbar-show-hub', 'view-grid-symbolic', 'Hub'],
            shell: ['topbar-show-shell', 'utilities-terminal-symbolic', 'Shell'],
            clipboard: ['topbar-show-clipboard', 'edit-paste-symbolic', 'Clip'],
            emoji: ['topbar-show-emoji', 'face-smile-symbolic', 'Emoji'],
            sys: ['topbar-show-sys', 'utilities-system-monitor-symbolic', 'Sys'],
            media: ['topbar-show-media', 'audio-x-generic-symbolic', 'Media'],
            weather: ['topbar-show-weather', 'weather-few-clouds-symbolic', 'Weather'],
        };

        // Attach temporary DND drop delegates to left/center/right panel boxes
        this._savedDelegates = [];
        for (const boxName of ['left', 'center', 'right']) {
            const boxActor = this._getPanelBoxActor(boxName);
            const prevDelegate = boxActor._delegate;
            this._savedDelegates.push({boxActor, prevDelegate});
            boxActor.add_style_class_name('nothing-topbar-edit-zone');

            boxActor._delegate = {
                handleDragOver: (source, _actor, x, _y, _time) => {
                    if (!source || !source._isGnomeWidgetsEditPill)
                        return DND.DragMotionResult.NO_DROP;
                    const slot = this._computeEditInsertSlot(boxActor, x, source.actor);
                    this._showEditDropMarker(slot.markerX, slot.markerY, slot.markerH);
                    return DND.DragMotionResult.MOVE_DROP;
                },
                acceptDrop: (source, _actor, x, _y, _time) => {
                    this._hideEditDropMarker();
                    if (!source || !source._isGnomeWidgetsEditPill || !source.actor)
                        return false;
                    const slot = this._computeEditInsertSlot(boxActor, x, source.actor);
                    const oldParent = source.actor.get_parent();
                    if (oldParent)
                        oldParent.remove_child(source.actor);
                    const clamped = Math.max(0, Math.min(boxActor.get_n_children(), slot.index));
                    boxActor.insert_child_at_index(source.actor, clamped);
                    source.actor.opacity = 255;
                    this._persistEditPlacements();
                    return true;
                },
            };
        }

        // Build clean, menu-free draggable edit pills at each module's current position
        const defaultBox = this._settings.get_string('topbar-position') || 'right';
        const validDefaultBox = ['left', 'center', 'right'].includes(defaultBox) ? defaultBox : 'right';
        const order = this._getTopBarOrder();
        const customPlacements = this._getCustomPlacements();
        this._editEntries = [];

        const makePill = (id, iconName, label) => {
            const pill = new St.BoxLayout({
                style_class: 'nothing-topbar-edit-pill',
                vertical: false,
                reactive: true,
                can_focus: true,
                track_hover: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            pill.add_child(new St.Icon({icon_name: 'open-menu-symbolic', icon_size: 11, y_align: Clutter.ActorAlign.CENTER}));
            pill.add_child(new St.Icon({icon_name: iconName, icon_size: 13, y_align: Clutter.ActorAlign.CENTER}));
            pill.add_child(new St.Label({text: label, y_align: Clutter.ActorAlign.CENTER}));

            pill._delegate = {
                _isGnomeWidgetsEditPill: true,
                moduleId: id,
                actor: pill,
                getDragActor: () => {
                    const clone = new St.BoxLayout({
                        style_class: 'nothing-topbar-edit-pill-drag',
                        vertical: false,
                    });
                    clone.add_child(new St.Icon({icon_name: iconName, icon_size: 13, y_align: Clutter.ActorAlign.CENTER}));
                    clone.add_child(new St.Label({text: label, y_align: Clutter.ActorAlign.CENTER}));
                    return clone;
                },
                getDragActorSource: () => pill,
            };

            const draggable = DND.makeDraggable(pill, {
                restoreOnSuccess: false,
                dragActorOpacity: 220,
            });
            draggable.connect('drag-begin', () => {
                pill.opacity = 110;
            });
            draggable.connect('drag-end', () => {
                pill.opacity = 255;
                this._hideEditDropMarker();
            });
            draggable.connect('drag-cancelled', () => {
                pill.opacity = 255;
                this._hideEditDropMarker();
            });

            this._editEntries.push({id, actor: pill});
            return pill;
        };

        const defaultItems = [];
        const customItems = [];
        for (const id of order) {
            const m = metaMap[id];
            if (!m || !this._settings.get_boolean(m[0]))
                continue;
            const custom = customPlacements[id];
            if (custom && ['left', 'center', 'right'].includes(custom.box))
                customItems.push({id, icon: m[1], label: m[2], box: custom.box, index: Number(custom.index) || 0});
            else
                defaultItems.push({id, icon: m[1], label: m[2]});
        }

        let pos = 0;
        const defaultActor = this._getPanelBoxActor(validDefaultBox);
        for (const item of defaultItems) {
            const pill = makePill(item.id, item.icon, item.label);
            if (item.id === 'weather') {
                Main.panel._centerBox.insert_child_at_index(pill, Math.min(Main.panel._centerBox.get_n_children(), 1));
            } else {
                defaultActor.insert_child_at_index(pill, Math.min(defaultActor.get_n_children(), pos));
                pos += 1;
            }
        }
        customItems.sort((a, b) => a.index - b.index);
        for (const item of customItems) {
            const pill = makePill(item.id, item.icon, item.label);
            const targetBox = this._getPanelBoxActor(item.box);
            targetBox.insert_child_at_index(pill, Math.min(targetBox.get_n_children(), item.index));
        }

        // Add compact Reset + Done controls in the center box
        const resetBtn = new St.Button({
            label: 'Reset',
            style_class: 'nothing-topbar-edit-reset',
            y_align: Clutter.ActorAlign.CENTER,
        });
        resetBtn.connect('clicked', () => {
            this._exitEditMode(true);
            this._settings?.set_string('topbar-order', JSON.stringify(DEFAULT_TOPBAR_ORDER));
            this._settings?.set_string('topbar-custom-placements', '{}');
            this._enterEditMode();
        });
        const doneBtn = new St.Button({
            label: 'Done',
            style_class: 'nothing-topbar-edit-done',
            y_align: Clutter.ActorAlign.CENTER,
        });
        doneBtn.connect('clicked', () => this._exitEditMode(false));

        this._editControls = [resetBtn, doneBtn];
        Main.panel._centerBox.add_child(resetBtn);
        Main.panel._centerBox.add_child(doneBtn);
    }

    _exitEditMode(skipRebuild = false) {
        if (!this._editMode)
            return;
        this._editMode = false;
        this._hideEditDropMarker();

        for (const {boxActor, prevDelegate} of this._savedDelegates) {
            try {
                boxActor.remove_style_class_name('nothing-topbar-edit-zone');
                if (prevDelegate !== undefined)
                    boxActor._delegate = prevDelegate;
                else
                    delete boxActor._delegate;
            } catch (_e) {
                // Ignore
            }
        }
        this._savedDelegates = [];

        for (const ctrl of this._editControls) {
            try {
                ctrl.destroy();
            } catch (_e) {
                // Ignore
            }
        }
        this._editControls = [];

        for (const entry of this._editEntries) {
            try {
                entry.actor.destroy();
            } catch (_e) {
                // Ignore
            }
        }
        this._editEntries = [];

        if (!skipRebuild && this._settings)
            this._scheduleRebuild();
    }

    _getJavaTerminalSocketPath() {
        const rt = GLib.get_user_runtime_dir();
        if (rt && GLib.file_test(rt, GLib.FileTest.IS_DIR))
            return GLib.build_filenamev([rt, 'gnome-widgets-java-term.sock']);
        return `/tmp/gnome-widgets-java-term-${GLib.get_user_name() || 'user'}.sock`;
    }

    _findHeadfulJavaBinary() {
        try {
            const jvmDir = Gio.File.new_for_path('/usr/lib/jvm');
            if (jvmDir.query_exists(null)) {
                const iter = jvmDir.enumerate_children(
                    'standard::name,standard::type',
                    Gio.FileQueryInfoFlags.NONE,
                    null
                );
                let info;
                while ((info = iter.next_file(null)) !== null) {
                    const name = info.get_name();
                    const xawt = `/usr/lib/jvm/${name}/lib/libawt_xawt.so`;
                    const javaBin = `/usr/lib/jvm/${name}/bin/java`;
                    if (
                        GLib.file_test(xawt, GLib.FileTest.EXISTS)
                        && GLib.file_test(javaBin, GLib.FileTest.IS_EXECUTABLE)
                    ) {
                        iter.close(null);
                        return javaBin;
                    }
                }
                iter.close(null);
            }
        } catch (_e) {
            // Fallback to PATH java
        }
        return GLib.find_program_in_path('java') || 'java';
    }

    _toggleDropDownTerminal() {
        const launchJavaTerminal = () => {
            try {
                const jarPath = this._ext?.dir?.get_child('java')?.get_child('dropdown-terminal.jar')?.get_path();
                if (jarPath && GLib.file_test(jarPath, GLib.FileTest.EXISTS)) {
                    const javaBin = this._findHeadfulJavaBinary();
                    Gio.Subprocess.new(
                        [javaBin, '-Dawt.useSystemAAFontSettings=on', '-Dswing.aatext=true', '-jar', jarPath, '--show'],
                        Gio.SubprocessFlags.NONE
                    );
                    return;
                }
            } catch (e) {
                console.error('[gnome-widgets] Failed to launch Java drop-down terminal:', e);
            }
            try {
                GLib.spawn_command_line_async(
                    'sh -c "gnome-terminal || ptyxis || kgx || kitty || alacritty || konsole"'
                );
            } catch (_e) {
                // Ignore
            }
        };

        // Fast-path: send TOGGLE directly to running Java daemon over Unix domain socket
        try {
            const sockPath = this._getJavaTerminalSocketPath();
            if (!GLib.file_test(sockPath, GLib.FileTest.EXISTS)) {
                launchJavaTerminal();
                return;
            }
            const client = new Gio.SocketClient();
            const addr = Gio.UnixSocketAddress.new(sockPath);
            client.connect_async(addr, null, (c, res) => {
                try {
                    const conn = c.connect_finish(res);
                    const out = conn.get_output_stream();
                    out.write_all(new TextEncoder().encode('TOGGLE\n'), null);
                    out.flush(null);
                    conn.close(null);
                } catch (_e) {
                    launchJavaTerminal();
                }
            });
        } catch (_e) {
            launchJavaTerminal();
        }
    }

    _rebuildIndicators() {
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
            weather: ['topbar-show-weather', 'gnome-widgets-weather', () => this._createWeatherIndicator()],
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
        // (Weather defaults to center box right beside GNOME's date & time clock)
        let defaultPos = 0;
        for (const item of defaultEntries) {
            try {
                const indicator = item.builder();
                this._moduleIndicators[item.id] = indicator;
                if (item.id === 'weather') {
                    const centerCount = Main.panel._centerBox.get_n_children();
                    this._addIndicator(item.role, indicator, 'center', Math.min(centerCount, 1));
                } else {
                    this._addIndicator(item.role, indicator, validDefaultBox, defaultPos);
                    defaultPos += 1;
                }
            } catch (e) {
                console.error(`[gnome-widgets] Failed to create topbar indicator ${item.role}:`, e);
            }
        }

        // Add custom-placed indicators sorted by index ascending per box
        customEntries.sort((a, b) => a.index - b.index);
        for (const item of customEntries) {
            try {
                const indicator = item.builder();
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
        this.updateWeather(this._lastWeather);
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

        const editTopLayoutItem = new PopupMenu.PopupMenuItem('Rearrange Top Bar...');
        editTopLayoutItem.connect('activate', () => {
            btn.menu.close();
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                if (this._settings && !this._editMode)
                    this._enterEditMode();
                return GLib.SOURCE_REMOVE;
            });
        });
        btn.menu.addMenuItem(editTopLayoutItem);

        const resetTopLayoutItem = new PopupMenu.PopupMenuItem('Reset Top Bar Order');
        resetTopLayoutItem.connect('activate', () => {
            btn.menu.close();
            this._resetTopBarLayout();
        });
        btn.menu.addMenuItem(resetTopLayoutItem);

        btn.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const flavourItems = {};
        for (const cat of THEME_CATEGORIES) {
            if (cat.id === 'all')
                continue;
            const catThemes = THEMES.filter(t => t.category === cat.id);
            if (catThemes.length === 0)
                continue;
            const catSub = new PopupMenu.PopupSubMenuMenuItem(`Theme: ${cat.label}`);
            for (const t of catThemes) {
                const item = new PopupMenu.PopupMenuItem(t.name);
                item.connect('activate', () => {
                    this._settings.set_string('flavour', t.id);
                    if (t.style)
                        this._settings.set_string('widget-style', t.style);
                });
                catSub.menu.addMenuItem(item);
                flavourItems[t.id] = item;
            }
            btn.menu.addMenuItem(catSub);
        }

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
            ['topbar-show-weather', 'Weather Pill (Center)'],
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
            ['file', 'Files'],
            ['image', 'Images'],
            ['url', 'Links'],
            ['text', 'Text'],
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
            if (!btn.menu?.isOpen)
                return;
            listBox.destroy_all_children();
            for (const [id, fb] of Object.entries(filterBtns)) {
                fb.style_class = id === activeFilter ? 'nothing-topbar-accent-btn' : 'nothing-topbar-mini-btn';
            }

            const q = searchEntry.get_text().trim().toLowerCase();
            const showMeta = this._settings?.get_boolean('topbar-clipboard-show-meta') ?? true;
            const autoClose = this._settings?.get_boolean('topbar-clipboard-auto-close') ?? true;
            const autoPaste = this._settings?.get_boolean('topbar-clipboard-auto-paste') ?? true;

            const items = this._clipboardHistory.filter(item => {
                const meta = detectClipType(item);
                const hay = `${item.text || ''} ${item.subtitle || ''} ${item.previewSnippet || ''} ${meta.badge}`.toLowerCase();
                if (q && !hay.includes(q))
                    return false;
                if (activeFilter === 'pinned')
                    return Boolean(item.pinned);
                if (activeFilter === 'text')
                    return ['text', 'code', 'color'].includes(meta.type);
                if (activeFilter !== 'all')
                    return meta.type === activeFilter;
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
                const meta = detectClipType(entry);
                const expandKey = entry.checksum || entry.text;
                const isExpanded = expandedSet.has(expandKey);
                const rowWrap = new St.BoxLayout({
                    style_class: 'nothing-topbar-list-row',
                    vertical: true,
                    style: 'spacing: 4px;',
                });

                const mainRow = new St.BoxLayout({vertical: false, style: 'spacing: 6px;'});

                const copyBtn = new St.Button({
                    x_expand: true,
                    x_align: Clutter.ActorAlign.FILL,
                    style_class: 'nothing-topbar-item-btn',
                });
                const copyContent = new St.BoxLayout({
                    vertical: false,
                    style: 'spacing: 6px;',
                    x_expand: true,
                    y_align: Clutter.ActorAlign.CENTER,
                });

                if (entry.kind === 'image' && entry.imagePath && GLib.file_test(entry.imagePath, GLib.FileTest.EXISTS)) {
                    copyContent.add_child(new St.Widget({
                        style_class: 'nothing-clip-thumb',
                        style: `background-image: url("file://${entry.imagePath}"); background-size: cover; background-position: center;`,
                        y_align: Clutter.ActorAlign.CENTER,
                    }));
                } else if (entry.kind === 'file') {
                    copyContent.add_child(new St.Icon({
                        icon_name: entry.icon || 'x-office-document-symbolic',
                        icon_size: 18,
                        y_align: Clutter.ActorAlign.CENTER,
                    }));
                } else if (meta.type === 'color') {
                    copyContent.add_child(new St.Widget({
                        style_class: 'nothing-clip-swatch',
                        style: `background-color: ${meta.color};`,
                        y_align: Clutter.ActorAlign.CENTER,
                    }));
                }

                const rawPreviewSource = entry.kind === 'file'
                    ? (isExpanded ? (entry.previewSnippet || entry.subtitle || entry.text) : entry.text)
                    : (entry.text || '');
                const preview = isExpanded
                    ? rawPreviewSource.trim().slice(0, 420)
                    : rawPreviewSource.replace(/\s+/g, ' ').trim().slice(0, 62);
                const lbl = new St.Label({
                    text: preview || '(whitespace)',
                    y_align: Clutter.ActorAlign.CENTER,
                    x_expand: true,
                });
                if (isExpanded) {
                    lbl.clutter_text.set_line_wrap(true);
                    lbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
                } else {
                    lbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
                }
                copyContent.add_child(lbl);
                copyBtn.set_child(copyContent);
                copyBtn.connect('clicked', () => {
                    this._copyClipboardEntry(entry);
                    countLbl.set_text(autoPaste ? 'Pasting...' : 'Copied!');
                    if (autoPaste) {
                        btn.menu.close();
                        this._triggerAutoPaste();
                    } else if (autoClose) {
                        btn.menu.close();
                    }
                });
                mainRow.add_child(copyBtn);

                if (meta.type === 'url' || entry.kind === 'file' || (entry.kind === 'image' && entry.imagePath)) {
                    const openBtn = new St.Button({
                        style_class: 'nothing-topbar-icon-btn',
                        child: new St.Icon({icon_name: 'send-to-symbolic', icon_size: 13}),
                    });
                    openBtn.connect('clicked', () => {
                        try {
                            const uri = entry.kind === 'file'
                                ? entry.paths?.[0]
                                : entry.kind === 'image'
                                    ? `file://${entry.imagePath}`
                                    : entry.text.trim();
                            if (uri)
                                Gio.AppInfo.launch_default_for_uri(uri, null);
                            btn.menu.close();
                        } catch (_e) {
                            // Ignore
                        }
                    });
                    mainRow.add_child(openBtn);
                }

                if (entry.kind === 'file' && entry.subtitle) {
                    const pathCopyBtn = new St.Button({
                        style_class: 'nothing-topbar-icon-btn',
                        child: new St.Icon({icon_name: 'edit-copy-symbolic', icon_size: 13}),
                    });
                    pathCopyBtn.connect('clicked', () => {
                        this._copyToClipboard(entry.subtitle);
                        countLbl.set_text(autoPaste ? 'Pasting path...' : 'Copied path!');
                        if (autoPaste) {
                            btn.menu.close();
                            this._triggerAutoPaste();
                        } else if (autoClose) {
                            btn.menu.close();
                        }
                    });
                    mainRow.add_child(pathCopyBtn);
                } else if (!entry.kind || entry.kind === 'text') {
                    const trimBtn = new St.Button({
                        style_class: 'nothing-topbar-icon-btn',
                        child: new St.Icon({icon_name: 'edit-cut-symbolic', icon_size: 13}),
                    });
                    trimBtn.connect('clicked', () => {
                        this._copyToClipboard(entry.text.trim());
                        countLbl.set_text(autoPaste ? 'Pasting trimmed...' : 'Copied trimmed!');
                        if (autoPaste) {
                            btn.menu.close();
                            this._triggerAutoPaste();
                        } else if (autoClose) {
                            btn.menu.close();
                        }
                    });
                    mainRow.add_child(trimBtn);
                }

                const canExpand = (entry.kind === 'file' && (entry.previewSnippet || (entry.subtitle && entry.subtitle.length > 36)))
                    || ((entry.text || '').length > 62 || (entry.text || '').includes('\n'));
                if (canExpand) {
                    const expBtn = new St.Button({
                        style_class: 'nothing-topbar-icon-btn',
                        child: new St.Icon({
                            icon_name: isExpanded ? 'pan-up-symbolic' : 'pan-down-symbolic',
                            icon_size: 13,
                        }),
                    });
                    expBtn.connect('clicked', () => {
                        if (isExpanded)
                            expandedSet.delete(expandKey);
                        else
                            expandedSet.add(expandKey);
                        this._renderClipboardList();
                    });
                    mainRow.add_child(expBtn);
                }

                const pinBtn = new St.Button({
                    style_class: entry.pinned ? 'nothing-topbar-pin-active' : 'nothing-topbar-icon-btn',
                    child: new St.Icon({
                        icon_name: entry.pinned ? 'starred-symbolic' : 'non-starred-symbolic',
                        icon_size: 13,
                    }),
                });
                pinBtn.connect('clicked', () => {
                    entry.pinned = !entry.pinned;
                    writeJsonFile(CLIPBOARD_FILE, this._clipboardHistory);
                    this._renderClipboardList();
                });
                mainRow.add_child(pinBtn);

                const delBtn = new St.Button({
                    style_class: 'nothing-topbar-icon-btn',
                    child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 13}),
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
                    const metaInfo = entry.kind === 'image'
                        ? (entry.sizeLabel || entry.mime || 'Image')
                        : entry.kind === 'file'
                            ? (entry.subtitle || '').slice(0, 44)
                            : `${(entry.text || '').length} chars${(entry.text || '').includes('\n') ? ` · ${(entry.text || '').split('\n').length} lines` : ''}`;
                    const metaRow = new St.BoxLayout({vertical: false, style: 'spacing: 6px; padding-left: 4px;'});
                    metaRow.add_child(new St.Label({
                        text: meta.badge,
                        style_class: 'nothing-clip-badge',
                    }));
                    const infoLbl = new St.Label({
                        text: metaInfo,
                        style_class: 'nothing-topbar-muted',
                        x_expand: true,
                    });
                    infoLbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.MIDDLE);
                    metaRow.add_child(infoLbl);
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
                this._scheduleFocus(btn.menu, searchEntry);
            }
        });

        return btn;
    }

    _createShellIndicator() {
        const btn = new PanelMenu.Button(0.0, 'GNOME Widgets Quick Shell', false);
        btn.add_child(new St.Icon({
            icon_name: 'utilities-terminal-symbolic',
            style_class: 'system-status-icon',
        }));
        btn.connect('button-press-event', (_actor, event) => {
            if (event.get_button() === 1) {
                btn.menu?.close(false);
                this._toggleDropDownTerminal();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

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
                        let combined = [stdout, stderr].filter(s => s && s.trim()).join('\n').trim();
                        if (combined.length > 16000)
                            combined = `${combined.slice(0, 16000)}\n... (output truncated)`;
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
            if (open)
                this._scheduleFocus(btn.menu, cmdEntry);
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
                    style_class: 'nothing-topbar-mini-btn',
                    x_expand: true,
                });
                if (cat.icon) {
                    const rowInner = new St.BoxLayout({vertical: false, style: 'spacing: 4px;', x_align: Clutter.ActorAlign.CENTER});
                    rowInner.add_child(new St.Icon({icon_name: cat.icon, icon_size: 12}));
                    rowInner.add_child(new St.Label({text: cat.title, y_align: Clutter.ActorAlign.CENTER}));
                    b.set_child(rowInner);
                } else {
                    b.set_label(cat.title);
                }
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
                        const keepOpen = this._settings?.get_boolean('topbar-emoji-keep-open') ?? false;
                        const autoPaste = this._settings?.get_boolean('topbar-clipboard-auto-paste') ?? true;
                        statusLbl.set_text(autoPaste && !keepOpen ? `Pasting ${ch}...` : `Copied ${ch}`);
                        if (!keepOpen) {
                            btn.menu.close();
                            if (autoPaste)
                                this._triggerAutoPaste();
                        }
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
                this._scheduleFocus(btn.menu, searchEntry);
            }
        });

        containerItem.add_child(root);
        btn.menu.addMenuItem(containerItem);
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

        const makeInlineMediaBtn = (child, onTrigger) => {
            const b = new St.Button({
                style_class: 'nothing-panel-media-btn',
                reactive: true,
                can_focus: true,
                track_hover: true,
                y_align: Clutter.ActorAlign.CENTER,
                child,
            });
            b.connect('button-press-event', (_a, ev) => {
                if (ev.get_button() !== 1)
                    return Clutter.EVENT_PROPAGATE;
                onTrigger();
                return Clutter.EVENT_STOP;
            });
            b.connect('button-release-event', (_a, ev) => {
                return ev.get_button() === 1 ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
            });
            b.connect('touch-event', (_a, ev) => {
                if (ev.type() === Clutter.EventType.TOUCH_BEGIN) {
                    onTrigger();
                    return Clutter.EVENT_STOP;
                }
                if (ev.type() === Clutter.EventType.TOUCH_END)
                    return Clutter.EVENT_STOP;
                return Clutter.EVENT_PROPAGATE;
            });
            return b;
        };

        const prevBtn = makeInlineMediaBtn(
            new St.Icon({icon_name: 'media-skip-backward-symbolic', icon_size: 14}),
            () => this._media?.callMethod('Previous')
        );

        this._mediaPlayIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 15});
        const playBtn = makeInlineMediaBtn(
            this._mediaPlayIcon,
            () => this._media?.callMethod('PlayPause')
        );

        const nextBtn = makeInlineMediaBtn(
            new St.Icon({icon_name: 'media-skip-forward-symbolic', icon_size: 14}),
            () => this._media?.callMethod('Next')
        );

        box.add_child(this._mediaPillIcon);
        box.add_child(this._mediaPillLabel);
        box.add_child(prevBtn);
        box.add_child(playBtn);
        box.add_child(nextBtn);
        btn.add_child(box);

        // Image-2 full-bleed album art card with seek slider, transport, and dynamic lyrics
        const containerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        this._mediaPopupCard = new MediaPlayerCard({
            settings: this._settings,
            mediaManager: this._media,
            embeddedInDesktop: false,
            onRaise: () => btn.menu.close(),
        });
        containerItem.add_child(this._mediaPopupCard.actor);
        btn.menu.addMenuItem(containerItem);
        btn.menu.connect('open-state-changed', (_m, open) => {
            if (open && this._lastMedia)
                this._mediaPopupCard?.update(this._lastMedia);
        });

        return btn;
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

    _createWeatherIndicator() {
        const btn = new PanelMenu.Button(0.5, 'GNOME Widgets Weather Pill', false);
        const box = new St.BoxLayout({style_class: 'nothing-panel-box', style: 'spacing: 5px;'});
        this._weatherPillIcon = new St.Icon({
            icon_name: this._lastWeather?.icon || 'weather-few-clouds-symbolic',
            icon_size: 15,
            style_class: 'system-status-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._weatherPillLabel = new St.Label({
            text: this._lastWeather?.temp || '--°',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'nothing-panel-label',
        });
        box.add_child(this._weatherPillIcon);
        box.add_child(this._weatherPillLabel);
        btn.add_child(box);

        const containerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const card = new St.BoxLayout({
            vertical: true,
            style_class: 'nothing-topbar-popup',
            style: 'spacing: 8px;',
            width: 280,
        });

        const topRow = new St.BoxLayout({vertical: false, style: 'spacing: 10px;'});
        this._weatherPopupIcon = new St.Icon({
            icon_name: this._lastWeather?.icon || 'weather-few-clouds-symbolic',
            icon_size: 36,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const mainCol = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._weatherPopupTemp = new St.Label({
            text: this._lastWeather?.temp || '--°',
            style: 'font-size: 24px; font-weight: 700;',
        });
        this._weatherPopupCond = new St.Label({
            text: this._lastWeather?.cond || 'Loading...',
            style_class: 'nothing-topbar-muted',
        });
        mainCol.add_child(this._weatherPopupTemp);
        mainCol.add_child(this._weatherPopupCond);

        const sideCol = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER});
        this._weatherPopupCity = new St.Label({
            text: this._lastWeather?.city || 'Weather',
            x_align: Clutter.ActorAlign.END,
            style: 'font-weight: 700; font-size: 12px;',
        });
        this._weatherPopupHL = new St.Label({
            text: this._lastWeather?.hl || '',
            x_align: Clutter.ActorAlign.END,
            style_class: 'nothing-topbar-muted',
        });
        sideCol.add_child(this._weatherPopupCity);
        sideCol.add_child(this._weatherPopupHL);

        topRow.add_child(this._weatherPopupIcon);
        topRow.add_child(mainCol);
        topRow.add_child(sideCol);
        card.add_child(topRow);

        this._weatherPopupDetails = new St.Label({
            text: this._lastWeather?.details || '',
            style_class: 'nothing-topbar-muted',
        });
        card.add_child(this._weatherPopupDetails);

        this._weatherPopupForecast = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 8px; margin-top: 2px;',
        });
        card.add_child(this._weatherPopupForecast);

        const refreshBtn = new St.Button({
            label: 'Refresh Weather',
            style_class: 'nothing-topbar-mini-btn',
            x_expand: true,
        });
        refreshBtn.connect('clicked', () => {
            if (this._settings) {
                this._settings.set_int(
                    'weather-refresh-nonce',
                    this._settings.get_int('weather-refresh-nonce') + 1
                );
            }
        });
        card.add_child(refreshBtn);

        containerItem.add_child(card);
        btn.menu.addMenuItem(containerItem);
        btn.menu.connect('open-state-changed', (_m, open) => {
            if (open && this._lastWeather)
                this._syncWeatherPopup(this._lastWeather);
        });

        return btn;
    }

    _syncWeatherPopup(w) {
        if (!w)
            return;
        if (this._weatherPopupIcon && w.icon)
            this._weatherPopupIcon.set_icon_name(w.icon);
        if (this._weatherPopupTemp)
            this._weatherPopupTemp.set_text(w.temp || '--°');
        if (this._weatherPopupCond)
            this._weatherPopupCond.set_text(w.cond || '');
        if (this._weatherPopupCity)
            this._weatherPopupCity.set_text(w.city || 'Weather');
        if (this._weatherPopupHL)
            this._weatherPopupHL.set_text(w.hl || '');
        if (this._weatherPopupDetails)
            this._weatherPopupDetails.set_text(w.details || '');
        if (this._weatherPopupForecast) {
            this._weatherPopupForecast.destroy_all_children();
            const labels = ['Today', 'Tomorrow', 'Day 3'];
            const days = Array.isArray(w.days) ? w.days : [];
            for (let i = 0; i < Math.min(3, days.length); i++) {
                const col = new St.BoxLayout({
                    vertical: true,
                    x_expand: true,
                    style_class: 'nothing-topbar-list-row',
                    style: 'padding: 5px 6px;',
                });
                col.add_child(new St.Label({
                    text: labels[i] || `D${i + 1}`,
                    style_class: 'nothing-topbar-muted',
                    x_align: Clutter.ActorAlign.CENTER,
                }));
                col.add_child(new St.Label({
                    text: `${days[i].max}° / ${days[i].min}°`,
                    x_align: Clutter.ActorAlign.CENTER,
                    style: 'font-size: 11px; font-weight: 600;',
                }));
                this._weatherPopupForecast.add_child(col);
            }
        }
    }

    updateWeather(weather) {
        if (!weather)
            return;
        this._lastWeather = weather;
        const compact = this._settings?.get_boolean('topbar-compact-mode') ?? false;
        if (this._weatherPillIcon && weather.icon)
            this._weatherPillIcon.set_icon_name(weather.icon);
        if (this._weatherPillLabel) {
            const condShort = weather.cond && weather.cond !== 'Weather unavailable'
                ? String(weather.cond).split(',')[0].slice(0, 14)
                : '';
            this._weatherPillLabel.set_text(
                compact || !condShort ? (weather.temp || '--°') : `${weather.temp || '--°'} · ${condShort}`
            );
        }
        if (this._weatherPopupIcon?.get_stage?.())
            this._syncWeatherPopup(weather);
    }

    updateMediaProgress(media) {
        if (!media)
            return;
        this._lastMedia = media;
        if (this._mediaIndicator?.menu?.isOpen)
            this._mediaPopupCard?.updateProgressOnly(media);
    }

    updateMedia(media) {
        if (!media)
            return;
        this._lastMedia = media;

        if (this._mediaIndicator && this._settings) {
            const mode = this._settings.get_string('topbar-media-visibility-mode') || 'active';
            const hasPlayer = Boolean(
                media.hasPlayer
                || media.active
                || media.busName
                || (Array.isArray(media.players) && media.players.length > 0)
            );
            if (mode === 'playing')
                this._mediaIndicator.visible = media.status === 'Playing';
            else if (mode === 'active')
                this._mediaIndicator.visible = hasPlayer;
            else
                this._mediaIndicator.visible = true;
        }

        if (this._mediaPillIcon && media.platform?.gicon)
            this._mediaPillIcon.gicon = media.platform.gicon;

        if (this._mediaPillLabel) {
            const hasPlayer = Boolean(media.hasPlayer || media.active || media.busName);
            const fallbackLabel = hasPlayer && media.platform?.label ? media.platform.label : 'No Media';
            this._mediaPillLabel.set_text(
                media.active ? String(media.title).slice(0, 22) : fallbackLabel
            );
        }
        const playIconName = media.status === 'Playing'
            ? 'media-playback-pause-symbolic'
            : 'media-playback-start-symbolic';
        if (this._mediaPlayIcon)
            this._mediaPlayIcon.set_icon_name(playIconName);

        if (this._mediaIndicator?.menu?.isOpen)
            this._mediaPopupCard?.update(media);
    }

    destroy() {
        this._exitEditMode(true);
        if (this._rebuildIdleId) {
            GLib.source_remove(this._rebuildIdleId);
            this._rebuildIdleId = 0;
        }
        if (this._focusIdleId) {
            GLib.source_remove(this._focusIdleId);
            this._focusIdleId = 0;
        }
        if (this._inputMethodSigId) {
            try {
                Main.inputMethod?.disconnect(this._inputMethodSigId);
            } catch (_e) {
                // Ignore
            }
            this._inputMethodSigId = 0;
        }
        if (this._autoPasteTimerId) {
            GLib.source_remove(this._autoPasteTimerId);
            this._autoPasteTimerId = 0;
        }
        this._virtualKeyboard = null;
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
