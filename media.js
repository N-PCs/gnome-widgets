import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';

const ART_CACHE_DIR = GLib.build_filenamev([
    GLib.get_user_cache_dir(),
    'gnome-widgets',
    'art',
]);

const LYRICS_CACHE_DIR = GLib.build_filenamev([
    GLib.get_user_cache_dir(),
    'gnome-widgets',
    'lyrics',
]);

const PLATFORM_RULES = [
    {
        id: 'spotify',
        match: ['spotify'],
        urlMatch: ['open.spotify.com'],
        label: 'Spotify',
        color: '#1DB954',
        desktopIds: ['spotify.desktop', 'com.spotify.Client.desktop', 'spotify-launcher.desktop'],
        iconNames: ['spotify-client', 'spotify', 'audio-x-generic-symbolic'],
    },
    {
        id: 'ytmusic',
        match: ['youtube music', 'ytmdesktop', 'pear-desktop'],
        urlMatch: ['music.youtube.com'],
        label: 'YouTube Music',
        color: '#FF0033',
        desktopIds: ['youtube-music.desktop', 'com.github.th_ch.youtube_music.desktop'],
        iconNames: ['youtube-music', 'multimedia-player-symbolic', 'audio-x-generic-symbolic'],
    },
    {
        id: 'youtube',
        match: ['youtube'],
        urlMatch: ['youtube.com', 'youtu.be'],
        label: 'YouTube',
        color: '#FF0000',
        desktopIds: [],
        iconNames: ['video-x-generic-symbolic', 'multimedia-player-symbolic'],
    },
    {
        id: 'soundcloud',
        match: ['soundcloud'],
        urlMatch: ['soundcloud.com'],
        label: 'SoundCloud',
        color: '#FF5500',
        desktopIds: [],
        iconNames: ['audio-x-generic-symbolic'],
    },
    {
        id: 'applemusic',
        match: ['apple music', 'cider'],
        urlMatch: ['music.apple.com'],
        label: 'Apple Music',
        color: '#FA243C',
        desktopIds: ['sh.cider.Cider.desktop', 'cider.desktop'],
        iconNames: ['audio-x-generic-symbolic'],
    },
    {
        id: 'vlc',
        match: ['vlc'],
        urlMatch: [],
        label: 'VLC',
        color: '#FF8800',
        desktopIds: ['vlc.desktop', 'org.videolan.VLC.desktop'],
        iconNames: ['vlc', 'multimedia-player-symbolic'],
    },
    {
        id: 'mpv',
        match: ['mpv', 'haruna', 'celluloid'],
        urlMatch: [],
        label: 'mpv',
        color: '#9B6BFF',
        desktopIds: ['mpv.desktop', 'io.github.celluloid_player.Celluloid.desktop', 'org.kde.haruna.desktop'],
        iconNames: ['mpv', 'multimedia-video-player-symbolic'],
    },
    {
        id: 'firefox',
        match: ['firefox', 'librewolf', 'zen'],
        urlMatch: [],
        label: 'Firefox',
        color: '#FF7139',
        desktopIds: ['firefox.desktop', 'org.mozilla.firefox.desktop', 'io.gitlab.librewolf-community.desktop'],
        iconNames: ['firefox', 'web-browser-symbolic'],
    },
    {
        id: 'chrome',
        match: ['chromium', 'chrome', 'brave', 'edge', 'vivaldi'],
        urlMatch: [],
        label: 'Browser',
        color: '#4285F4',
        desktopIds: ['google-chrome.desktop', 'chromium-browser.desktop', 'brave-browser.desktop'],
        iconNames: ['google-chrome', 'chromium', 'web-browser-symbolic'],
    },
    {
        id: 'rhythmbox',
        match: ['rhythmbox', 'amberol', 'lollypop', 'elisa', 'gapless'],
        urlMatch: [],
        label: 'Music',
        color: '#E95420',
        desktopIds: ['org.gnome.Rhythmbox3.desktop', 'io.bassi.Amberol.desktop', 'org.gnome.Lollypop.desktop'],
        iconNames: ['org.gnome.Rhythmbox3', 'io.bassi.Amberol', 'audio-x-generic-symbolic'],
    },
];

export function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0)
        return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function parseLrcLyrics(lrcText) {
    if (!lrcText || typeof lrcText !== 'string')
        return [];
    const lines = [];
    const tagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    for (const rawLine of lrcText.split(/\r?\n/)) {
        const timestamps = [];
        let m;
        tagRe.lastIndex = 0;
        while ((m = tagRe.exec(rawLine)) !== null) {
            const min = Number(m[1]) || 0;
            const sec = Number(m[2]) || 0;
            const fracStr = m[3] || '0';
            const fracMs = fracStr.length === 3
                ? Number(fracStr)
                : fracStr.length === 2
                    ? Number(fracStr) * 10
                    : Number(fracStr) * 100;
            timestamps.push(min * 60000 + sec * 1000 + fracMs);
        }
        const text = rawLine.replace(tagRe, '').trim();
        if (timestamps.length > 0) {
            for (const timeMs of timestamps) {
                lines.push({
                    timeMs,
                    text: text || '♪',
                });
            }
        }
    }
    lines.sort((a, b) => a.timeMs - b.timeMs);
    return lines;
}

export function parsePlainLyrics(plainText) {
    if (!plainText || typeof plainText !== 'string')
        return [];
    return plainText
        .split(/\r?\n/)
        .map(line => ({timeMs: null, text: line.trim() || ' '}));
}

export function findActiveLyricIndex(lines, positionMs) {
    if (!Array.isArray(lines) || lines.length === 0)
        return -1;
    if (lines[0].timeMs === null)
        return -1;
    let active = -1;
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].timeMs !== null && lines[i].timeMs <= positionMs + 350)
            active = i;
        else if (lines[i].timeMs !== null && lines[i].timeMs > positionMs + 350)
            break;
    }
    return active;
}

let _gioUnixPromise = null;
let _gioUnixMod = null;
function loadGioUnixOnce() {
    if (_gioUnixPromise)
        return;
    _gioUnixPromise = import('gi://GioUnix')
        .then(m => {
            _gioUnixMod = m.default;
        })
        .catch(() => {
            _gioUnixMod = null;
        });
}
loadGioUnixOnce();

const _platformCache = new Map();

function resolveAppGIcon(desktopEntry, rule) {
    const appSys = Shell.AppSystem.get_default();
    const candidates = [];
    if (desktopEntry) {
        candidates.push(
            desktopEntry.endsWith('.desktop') ? desktopEntry : `${desktopEntry}.desktop`,
            desktopEntry
        );
    }
    if (rule?.desktopIds)
        candidates.push(...rule.desktopIds);

    for (const id of candidates) {
        try {
            const app = appSys?.lookup_app(id);
            const icon = app?.get_app_info()?.get_icon();
            if (icon)
                return icon;
        } catch (_e) {
            // Ignore
        }
        if (_gioUnixMod?.DesktopAppInfo) {
            try {
                const info = _gioUnixMod.DesktopAppInfo.new(id);
                const icon = info?.get_icon();
                if (icon)
                    return icon;
            } catch (_e) {
                // Ignore
            }
        }
    }

    const iconNames = rule?.iconNames?.length ? rule.iconNames : ['audio-x-generic-symbolic'];
    return Gio.ThemedIcon.new_from_names(iconNames);
}

export function detectPlatform(busName, identity, desktopEntry, trackUrl) {
    const cacheKey = `${busName || ''}|${identity || ''}|${desktopEntry || ''}|${(trackUrl || '').slice(0, 48)}`;
    const cached = _platformCache.get(cacheKey);
    if (cached)
        return cached;

    const haystack = `${busName || ''} ${identity || ''} ${desktopEntry || ''}`.toLowerCase();
    const urlLower = (trackUrl || '').toLowerCase();

    let matched = null;
    if (urlLower) {
        for (const rule of PLATFORM_RULES) {
            if (rule.urlMatch.some(u => urlLower.includes(u))) {
                matched = rule;
                break;
            }
        }
    }
    if (!matched) {
        for (const rule of PLATFORM_RULES) {
            if (rule.match.some(m => haystack.includes(m))) {
                matched = rule;
                break;
            }
        }
    }

    const label = matched?.label
        || (identity ? String(identity).trim() : null)
        || String(busName || '').replace('org.mpris.MediaPlayer2.', '').split('.')[0]
        || 'Media';

    const gicon = resolveAppGIcon(desktopEntry, matched);
    const result = {
        id: matched?.id || 'generic',
        label,
        color: matched?.color || '#d71921',
        gicon,
    };
    if (_platformCache.size > 64)
        _platformCache.clear();
    _platformCache.set(cacheKey, result);
    return result;
}

function unpack(variant, fallback = null) {
    try {
        return variant !== undefined && variant !== null ? variant.deep_unpack() : fallback;
    } catch (_e) {
        return fallback;
    }
}

export class MediaSyncManager {
    constructor(settings, soupSession, cancellable) {
        this._settings = settings;
        this._soup = soupSession;
        this._cancellable = cancellable;
        this._listeners = new Set();
        this._artCache = new Map();
        this._artInflight = new Set();
        this._lyricsCache = new Map();
        this._lyricsInflight = new Map();
        this._lastPrefetchKey = '';
        this._lyricsSoup = new Soup.Session({timeout: 5});
        this._dbusSignalIds = [];
        this._fastRefreshIds = [];
        this._seekLockUntil = 0;

        this._players = [];
        this._activeState = {
            active: false,
            hasPlayer: false,
            playing: false,
            busName: null,
            status: 'Stopped',
            title: 'Nothing Playing',
            artist: 'No active media player',
            album: '',
            artUrl: '',
            artFileUrl: '',
            trackId: '',
            trackUrl: '',
            lengthMs: 0,
            positionMs: 0,
            positionUpdatedAt: 0,
            canSeek: false,
            canControl: false,
            canRaise: false,
            shuffle: null,
            loopStatus: null,
            volume: null,
            embeddedLyrics: '',
            platform: {
                id: 'generic',
                label: 'Media',
                color: '#d71921',
                gicon: Gio.ThemedIcon.new('audio-x-generic-symbolic'),
            },
            players: [],
        };

        try {
            GLib.mkdir_with_parents(ART_CACHE_DIR, 0o755);
            GLib.mkdir_with_parents(LYRICS_CACHE_DIR, 0o755);
        } catch (_e) {
            // Ignore
        }

        this._subscribeDbusSignals();
    }

    _subscribeDbusSignals() {
        try {
            const propSig = Gio.DBus.session.signal_subscribe(
                null,
                'org.freedesktop.DBus.Properties',
                'PropertiesChanged',
                '/org/mpris/MediaPlayer2',
                'org.mpris.MediaPlayer2.Player',
                Gio.DBusSignalFlags.NONE,
                (_conn, _sender, _path, _iface, _signal, params) => {
                    if (!this._cancellable || this._cancellable.is_cancelled())
                        return;
                    try {
                        const [, changed] = params.deep_unpack();
                        if (changed && Object.keys(changed).length > 0)
                            this._scheduleFastRefresh(40);
                    } catch (_e) {
                        this._scheduleFastRefresh(40);
                    }
                }
            );
            const seekSig = Gio.DBus.session.signal_subscribe(
                null,
                'org.mpris.MediaPlayer2.Player',
                'Seeked',
                '/org/mpris/MediaPlayer2',
                null,
                Gio.DBusSignalFlags.NONE,
                (_conn, _sender, _path, _iface, _signal, params) => {
                    if (!this._cancellable || this._cancellable.is_cancelled())
                        return;
                    try {
                        const [posUs] = params.deep_unpack();
                        this._activeState = {
                            ...this._activeState,
                            positionMs: Math.max(0, Math.round(Number(posUs) / 1000)),
                            positionUpdatedAt: Date.now(),
                        };
                        this._notify();
                    } catch (_e) {
                        // Ignore
                    }
                }
            );
            const ownerSig = Gio.DBus.session.signal_subscribe(
                'org.freedesktop.DBus',
                'org.freedesktop.DBus',
                'NameOwnerChanged',
                '/org/freedesktop/DBus',
                null,
                Gio.DBusSignalFlags.NONE,
                (_conn, _sender, _path, _iface, _signal, params) => {
                    if (!this._cancellable || this._cancellable.is_cancelled())
                        return;
                    try {
                        const [name] = params.deep_unpack();
                        if (typeof name === 'string' && name.startsWith('org.mpris.MediaPlayer2.'))
                            this.poll();
                    } catch (_e) {
                        // Ignore
                    }
                }
            );
            this._dbusSignalIds.push(propSig, seekSig, ownerSig);
        } catch (_e) {
            // Fallback to polling if signal subscription fails
        }
    }

    _scheduleFastRefresh(delayMs = 100) {
        if (!this._cancellable || this._cancellable.is_cancelled())
            return;
        // Coalesce bursty PropertiesChanged signals into a single D-Bus fetch
        if (this._fastRefreshIds.length > 0)
            return;
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._fastRefreshIds = this._fastRefreshIds.filter(x => x !== id);
            if (!this._cancellable || this._cancellable.is_cancelled())
                return GLib.SOURCE_REMOVE;
            if (this._activeState.busName)
                this._refreshActiveBus(this._activeState.busName);
            else
                this.poll();
            return GLib.SOURCE_REMOVE;
        });
        this._fastRefreshIds.push(id);
    }

    _refreshActiveBus(busName) {
        if (!busName || !this._cancellable || this._cancellable.is_cancelled())
            return;
        this._fetchSinglePlayer(Gio.DBus.session, busName, info => {
            if (!this._cancellable || this._cancellable.is_cancelled())
                return;
            if (!info) {
                this.poll();
                return;
            }
            const idx = this._players.findIndex(p => p.busName === busName);
            if (idx >= 0)
                this._players[idx] = info;
            else
                this._players.push(info);
            this._applyPlayers(this._players);
        });
    }

    subscribe(fn) {
        this._listeners.add(fn);
        return () => this._listeners.delete(fn);
    }

    _notify() {
        const snapshot = this.getState();
        for (const fn of this._listeners) {
            try {
                fn(snapshot);
            } catch (_e) {
                // Ignore listener error
            }
        }
    }

    getState() {
        const s = this._activeState;
        let positionMs = s.positionMs || 0;
        if (s.status === 'Playing' && s.positionUpdatedAt > 0) {
            const elapsed = Date.now() - s.positionUpdatedAt;
            positionMs = s.lengthMs > 0
                ? Math.min(s.lengthMs, positionMs + elapsed)
                : positionMs + elapsed;
        }
        return {
            ...s,
            positionMs,
        };
    }

    getTrackKey(state = this._activeState) {
        if (!state || !state.active)
            return '';
        return `${state.artist || ''}::${state.title || ''}`.trim().toLowerCase();
    }

    poll() {
        if (!this._cancellable || this._cancellable.is_cancelled())
            return;

        Gio.DBus.session.call(
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'ListNames',
            null,
            new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            (conn, res) => {
                if (!this._cancellable || this._cancellable.is_cancelled())
                    return;
                try {
                    const [names] = conn.call_finish(res).deep_unpack();
                    const busNames = names.filter(n => n.startsWith('org.mpris.MediaPlayer2.'));
                    if (busNames.length === 0) {
                        this._setNoMedia();
                        return;
                    }
                    this._fetchAllPlayers(conn, busNames);
                } catch (_e) {
                    // Ignore transient DBus errors
                }
            }
        );
    }

    _setNoMedia() {
        this._players = [];
        this._activeState = {
            ...this._activeState,
            active: false,
            hasPlayer: false,
            playing: false,
            busName: null,
            status: 'Stopped',
            title: 'Nothing Playing',
            artist: 'No active media player',
            album: '',
            artUrl: '',
            artFileUrl: '',
            trackId: '',
            trackUrl: '',
            lengthMs: 0,
            positionMs: 0,
            positionUpdatedAt: 0,
            canSeek: false,
            canControl: false,
            canRaise: false,
            shuffle: null,
            loopStatus: null,
            volume: null,
            embeddedLyrics: '',
            players: [],
        };
        this._notify();
    }

    _fetchAllPlayers(conn, busNames) {
        const results = [];
        let remaining = busNames.length;

        const finishOne = info => {
            if (info)
                results.push(info);
            remaining -= 1;
            if (remaining === 0)
                this._applyPlayers(results);
        };

        for (const busName of busNames) {
            this._fetchSinglePlayer(conn, busName, finishOne);
        }
    }

    _fetchSinglePlayer(conn, busName, done) {
        let rootProps = null;
        let playerProps = null;
        let pending = 2;

        const maybeDone = () => {
            pending -= 1;
            if (pending > 0)
                return;
            if (!playerProps) {
                done(null);
                return;
            }
            const identity = unpack(rootProps?.Identity, '');
            const desktopEntry = unpack(rootProps?.DesktopEntry, '');
            const canRaise = Boolean(unpack(rootProps?.CanRaise, false));

            const status = String(unpack(playerProps.PlaybackStatus, 'Stopped'));
            const meta = unpack(playerProps.Metadata, {});
            const title = String(unpack(meta['xesam:title'], '') || identity || 'Media');
            const artistRaw = unpack(meta['xesam:artist'], []);
            const artist = Array.isArray(artistRaw) && artistRaw.length > 0
                ? artistRaw.filter(Boolean).join(', ')
                : String(unpack(meta['xesam:albumArtist'], '') || identity || '');
            const album = String(unpack(meta['xesam:album'], '') || '');
            const artUrl = String(unpack(meta['mpris:artUrl'], '') || '');
            const trackId = String(unpack(meta['mpris:trackid'], '') || '');
            const trackUrl = String(unpack(meta['xesam:url'], '') || '');
            const embeddedLyrics = String(unpack(meta['xesam:asText'], '') || '');
            const lengthUs = Number(unpack(meta['mpris:length'], 0)) || 0;
            const positionUs = Number(unpack(playerProps.Position, 0)) || 0;

            const canSeek = Boolean(unpack(playerProps.CanSeek, false));
            const canControl = Boolean(unpack(playerProps.CanControl, true));
            const shuffle = playerProps.Shuffle !== undefined ? Boolean(unpack(playerProps.Shuffle, false)) : null;
            const loopStatus = playerProps.LoopStatus !== undefined ? String(unpack(playerProps.LoopStatus, 'None')) : null;
            const volume = playerProps.Volume !== undefined ? Number(unpack(playerProps.Volume, 1.0)) : null;

            const platform = detectPlatform(busName, identity, desktopEntry, trackUrl);

            done({
                busName,
                identity: identity || platform.label,
                desktopEntry,
                canRaise,
                status,
                playing: status === 'Playing',
                title,
                artist: artist || platform.label,
                album,
                artUrl,
                trackId,
                trackUrl,
                embeddedLyrics,
                lengthMs: Math.max(0, Math.round(lengthUs / 1000)),
                positionMs: Math.max(0, Math.round(positionUs / 1000)),
                positionUpdatedAt: Date.now(),
                canSeek,
                canControl,
                shuffle,
                loopStatus,
                volume,
                platform,
            });
        };

        conn.call(
            busName,
            '/org/mpris/MediaPlayer2',
            'org.freedesktop.DBus.Properties',
            'GetAll',
            new GLib.Variant('(s)', ['org.mpris.MediaPlayer2']),
            new GLib.VariantType('(a{sv})'),
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            (c, r) => {
                try {
                    const [p] = c.call_finish(r).deep_unpack();
                    rootProps = p;
                } catch (_e) {
                    rootProps = {};
                }
                maybeDone();
            }
        );

        conn.call(
            busName,
            '/org/mpris/MediaPlayer2',
            'org.freedesktop.DBus.Properties',
            'GetAll',
            new GLib.Variant('(s)', ['org.mpris.MediaPlayer2.Player']),
            new GLib.VariantType('(a{sv})'),
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            (c, r) => {
                try {
                    const [p] = c.call_finish(r).deep_unpack();
                    playerProps = p;
                } catch (_e) {
                    playerProps = null;
                }
                maybeDone();
            }
        );
    }

    _applyPlayers(players) {
        if (players.length === 0) {
            this._setNoMedia();
            return;
        }

        const preferred = this._settings?.get_string('media-preferred-player') || '';
        const score = p => {
            let s = 0;
            if (p.status === 'Playing')
                s += 100;
            else if (p.status === 'Paused')
                s += 40;
            if (preferred && p.busName === preferred)
                s += 30;
            if (p.platform.id === 'spotify')
                s += 10;
            return s;
        };

        players.sort((a, b) => score(b) - score(a));
        this._players = players;
        const chosen = players[0];

        const prev = this._activeState;
        const sameTrack = chosen.busName === prev.busName
            && chosen.trackId === prev.trackId;
        const keepOptimisticPos = sameTrack && Date.now() < this._seekLockUntil;
        const artFileUrl = this._resolveCachedArt(chosen.artUrl);
        const nextPlayers = players.map(p => ({
            busName: p.busName,
            label: p.platform.label,
            title: p.title,
            status: p.status,
            platform: p.platform,
        }));
        const nextActive = chosen.status === 'Playing' || chosen.status === 'Paused';
        const posDiff = Math.abs((keepOptimisticPos ? prev.positionMs : chosen.positionMs) - (prev.positionMs || 0));
        const playersKey = nextPlayers.map(p => `${p.busName}:${p.status}`).join('|');
        const prevPlayersKey = (prev.players || []).map(p => `${p.busName}:${p.status}`).join('|');
        const changed = !sameTrack
            || prev.hasPlayer !== true
            || prev.active !== nextActive
            || prev.status !== chosen.status
            || prev.title !== chosen.title
            || prev.artist !== chosen.artist
            || prev.album !== chosen.album
            || prev.artFileUrl !== artFileUrl
            || prev.lengthMs !== chosen.lengthMs
            || prev.canSeek !== chosen.canSeek
            || prev.shuffle !== chosen.shuffle
            || prev.loopStatus !== chosen.loopStatus
            || prev.volume !== chosen.volume
            || playersKey !== prevPlayersKey
            || (!keepOptimisticPos && posDiff > 2500);

        this._activeState = {
            ...chosen,
            positionMs: keepOptimisticPos ? prev.positionMs : chosen.positionMs,
            positionUpdatedAt: keepOptimisticPos ? prev.positionUpdatedAt : chosen.positionUpdatedAt,
            active: nextActive,
            hasPlayer: true,
            artFileUrl,
            players: nextPlayers,
        };

        if (changed)
            this._notify();

        if (chosen.artUrl && !artFileUrl)
            this._downloadArt(chosen.artUrl);

        // Background-prefetch lyrics as soon as a track starts so tapping Lyrics is instant
        if (this._activeState.active && this._settings?.get_boolean('media-enable-lyrics')) {
            const key = this.getTrackKey(this._activeState);
            if (key && key !== this._lastPrefetchKey) {
                this._lastPrefetchKey = key;
                this.fetchLyrics(this._activeState, () => {});
            }
        }
    }

    _resolveCachedArt(artUrl) {
        if (!artUrl)
            return '';
        if (artUrl.startsWith('file://') || artUrl.startsWith('/'))
            return artUrl.startsWith('file://') ? artUrl : `file://${artUrl}`;
        if (this._artCache.has(artUrl))
            return this._artCache.get(artUrl);

        const hash = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, artUrl, -1);
        const path = GLib.build_filenamev([ART_CACHE_DIR, `${hash}.img`]);
        if (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            const fileUrl = `file://${path}`;
            this._artCache.set(artUrl, fileUrl);
            return fileUrl;
        }
        return '';
    }

    _downloadArt(artUrl) {
        if (!this._soup || !this._cancellable || this._cancellable.is_cancelled())
            return;
        if (!artUrl.startsWith('http://') && !artUrl.startsWith('https://'))
            return;
        if (this._artInflight.has(artUrl))
            return;
        this._artInflight.add(artUrl);

        const msg = Soup.Message.new('GET', artUrl);
        this._soup.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (session, res) => {
            this._artInflight.delete(artUrl);
            if (!this._cancellable || this._cancellable.is_cancelled())
                return;
            try {
                const bytes = session.send_and_read_finish(res);
                const data = bytes?.get_data();
                if (!data || data.length === 0)
                    return;
                const hash = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, artUrl, -1);
                const path = GLib.build_filenamev([ART_CACHE_DIR, `${hash}.img`]);
                GLib.file_set_contents(path, data);
                const fileUrl = `file://${path}`;
                this._artCache.set(artUrl, fileUrl);
                if (this._activeState.artUrl === artUrl) {
                    this._activeState = {...this._activeState, artFileUrl: fileUrl};
                    this._notify();
                }
            } catch (_e) {
                // Ignore art download errors
            }
        });
    }

    selectPlayer(busName) {
        if (!this._settings || !busName)
            return;
        this._settings.set_string('media-preferred-player', busName);
        this.poll();
    }

    callMethod(method, busName = this._activeState.busName) {
        if (!busName || !this._cancellable || this._cancellable.is_cancelled())
            return;

        // Instant optimistic UI state feedback
        if (method === 'PlayPause' && this._activeState.busName === busName) {
            const nextStatus = this._activeState.status === 'Playing' ? 'Paused' : 'Playing';
            this._activeState = {
                ...this._activeState,
                status: nextStatus,
                playing: nextStatus === 'Playing',
                positionMs: this.getState().positionMs,
                positionUpdatedAt: Date.now(),
            };
            this._notify();
        }

        Gio.DBus.session.call(
            busName,
            '/org/mpris/MediaPlayer2',
            'org.mpris.MediaPlayer2.Player',
            method,
            null,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            () => {
                if (this._cancellable?.is_cancelled())
                    return;
                this._refreshActiveBus(busName);
                if (method === 'Next' || method === 'Previous') {
                    this._scheduleFastRefresh(160);
                    this._scheduleFastRefresh(480);
                }
            }
        );
    }

    raisePlayer(busName = this._activeState.busName) {
        if (!busName || !this._cancellable || this._cancellable.is_cancelled())
            return;
        Gio.DBus.session.call(
            busName,
            '/org/mpris/MediaPlayer2',
            'org.mpris.MediaPlayer2',
            'Raise',
            null,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            () => {}
        );
    }

    setPlayerProperty(prop, variantValue, busName = this._activeState.busName) {
        if (!busName || !this._cancellable || this._cancellable.is_cancelled())
            return;
        Gio.DBus.session.call(
            busName,
            '/org/mpris/MediaPlayer2',
            'org.freedesktop.DBus.Properties',
            'Set',
            new GLib.Variant('(ssv)', ['org.mpris.MediaPlayer2.Player', prop, variantValue]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            () => {
                if (!this._cancellable?.is_cancelled())
                    this._refreshActiveBus(busName);
            }
        );
    }

    toggleShuffle() {
        const s = this._activeState;
        if (s.shuffle === null || !s.busName)
            return;
        const next = !s.shuffle;
        this._activeState = {...this._activeState, shuffle: next};
        this._notify();
        this.setPlayerProperty('Shuffle', new GLib.Variant('b', next), s.busName);
    }

    cycleLoopStatus() {
        const s = this._activeState;
        if (s.loopStatus === null || !s.busName)
            return;
        const order = ['None', 'Playlist', 'Track'];
        const next = order[(order.indexOf(s.loopStatus) + 1) % order.length];
        this._activeState = {...this._activeState, loopStatus: next};
        this._notify();
        this.setPlayerProperty('LoopStatus', new GLib.Variant('s', next), s.busName);
    }

    adjustVolume(delta) {
        const s = this._activeState;
        if (s.volume === null || !s.busName)
            return;
        const next = Math.max(0, Math.min(1, Math.round((s.volume + delta) * 20) / 20));
        this._activeState = {...this._activeState, volume: next};
        this._notify();
        this.setPlayerProperty('Volume', new GLib.Variant('d', next), s.busName);
    }

    seekByMs(deltaMs) {
        const cur = this.getState();
        if (!cur.active)
            return;
        const maxMs = cur.lengthMs > 0 ? cur.lengthMs : Number.MAX_SAFE_INTEGER;
        const target = Math.max(0, Math.min(maxMs, (cur.positionMs || 0) + deltaMs));
        this.seekToMs(target);
    }

    seekToMs(targetMs) {
        const s = this.getState();
        if (!s.busName || !s.canSeek || !Number.isFinite(targetMs))
            return;
        const clampedMs = s.lengthMs > 0
            ? Math.max(0, Math.min(s.lengthMs, Math.round(targetMs)))
            : Math.max(0, Math.round(targetMs));
        const targetUs = Math.round(clampedMs * 1000);
        const curUs = Math.round((Number.isFinite(s.positionMs) ? s.positionMs : 0) * 1000);
        const offsetUs = Math.round(targetUs - curUs);

        // Lock optimistic position briefly so stale polls don't snap the slider backward
        this._seekLockUntil = Date.now() + 650;
        this._activeState = {
            ...this._activeState,
            positionMs: clampedMs,
            positionUpdatedAt: Date.now(),
        };
        this._notify();

        const doRelativeSeek = () => {
            if (!this._cancellable || this._cancellable.is_cancelled())
                return;
            if (!Number.isSafeInteger(offsetUs))
                return;
            try {
                Gio.DBus.session.call(
                    s.busName,
                    '/org/mpris/MediaPlayer2',
                    'org.mpris.MediaPlayer2.Player',
                    'Seek',
                    new GLib.Variant('(x)', [offsetUs]),
                    null,
                    Gio.DBusCallFlags.NONE,
                    -1,
                    this._cancellable,
                    () => {
                        if (!this._cancellable?.is_cancelled())
                            this._scheduleFastRefresh(260);
                    }
                );
            } catch (_e) {
                // Ignore malformed seek variant
            }
        };

        let validTrackPath = false;
        try {
            validTrackPath = Boolean(s.trackId && GLib.Variant.is_object_path(s.trackId));
        } catch (_e) {
            validTrackPath = false;
        }

        if (validTrackPath && Number.isSafeInteger(targetUs)) {
            try {
                Gio.DBus.session.call(
                    s.busName,
                    '/org/mpris/MediaPlayer2',
                    'org.mpris.MediaPlayer2.Player',
                    'SetPosition',
                    new GLib.Variant('(ox)', [s.trackId, targetUs]),
                    null,
                    Gio.DBusCallFlags.NONE,
                    -1,
                    this._cancellable,
                    (conn, res) => {
                        try {
                            conn.call_finish(res);
                            if (!this._cancellable?.is_cancelled())
                                this._scheduleFastRefresh(260);
                        } catch (_e) {
                            doRelativeSeek();
                        }
                    }
                );
            } catch (_e) {
                doRelativeSeek();
            }
        } else {
            doRelativeSeek();
        }
    }

    _lyricsCachePath(key) {
        const hash = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, key, -1);
        return GLib.build_filenamev([LYRICS_CACHE_DIR, `${hash}.json`]);
    }

    _readLyricsDiskCache(key) {
        try {
            const path = this._lyricsCachePath(key);
            if (!GLib.file_test(path, GLib.FileTest.EXISTS))
                return null;
            const [ok, bytes] = GLib.file_get_contents(path);
            if (ok && bytes) {
                const parsed = JSON.parse(new TextDecoder().decode(bytes));
                if (parsed && parsed.status === 'ok' && Array.isArray(parsed.lines) && parsed.lines.length > 0)
                    return parsed;
            }
        } catch (_e) {
            // Ignore corrupt cache
        }
        return null;
    }

    _writeLyricsDiskCache(key, res) {
        if (!res || res.status !== 'ok')
            return;
        try {
            GLib.file_set_contents(this._lyricsCachePath(key), JSON.stringify(res));
        } catch (_e) {
            // Ignore write errors
        }
    }

    _resolveInflightLyrics(key, res) {
        const waiters = this._lyricsInflight.get(key);
        this._lyricsInflight.delete(key);
        this._lyricsCache.set(key, res);
        if (res.status === 'ok')
            this._writeLyricsDiskCache(key, res);
        if (waiters) {
            for (const fn of waiters) {
                try {
                    fn(res);
                } catch (_e) {
                    // Ignore callback error
                }
            }
        }
    }

    fetchLyrics(state, callback) {
        const key = this.getTrackKey(state);
        if (!key) {
            callback({status: 'empty', synced: false, lines: []});
            return;
        }

        if (state.embeddedLyrics) {
            const lrc = parseLrcLyrics(state.embeddedLyrics);
            if (lrc.length > 0) {
                const res = {status: 'ok', synced: true, lines: lrc, source: 'Embedded'};
                this._lyricsCache.set(key, res);
                callback(res);
                return;
            }
            const plain = parsePlainLyrics(state.embeddedLyrics);
            if (plain.length > 0) {
                const res = {status: 'ok', synced: false, lines: plain, source: 'Embedded'};
                this._lyricsCache.set(key, res);
                callback(res);
                return;
            }
        }

        if (this._lyricsCache.has(key)) {
            callback(this._lyricsCache.get(key));
            return;
        }

        const diskHit = this._readLyricsDiskCache(key);
        if (diskHit) {
            this._lyricsCache.set(key, diskHit);
            callback(diskHit);
            return;
        }

        if (!this._lyricsSoup || !this._cancellable || this._cancellable.is_cancelled()) {
            callback({status: 'error', synced: false, lines: []});
            return;
        }

        if (this._lyricsInflight.has(key)) {
            this._lyricsInflight.get(key).add(callback);
            callback({status: 'loading', synced: false, lines: []});
            return;
        }

        this._lyricsInflight.set(key, new Set([callback]));
        callback({status: 'loading', synced: false, lines: []});

        const cleanTitle = String(state.title || '')
            .replace(/\s*\([^)]*(remaster|live|feat\.|ft\.|with\s|version|edit|radio|official|video|audio)[^)]*\)/gi, '')
            .replace(/\s*\[[^\]]*\]/g, '')
            .replace(/\s+-\s+.*(remaster|live|version|edit|radio|acoustic|mono|stereo|deluxe).*$/gi, '')
            .trim();
        const cleanArtist = String(state.artist || '').split(',')[0].trim();

        const queryParts = [
            `track_name=${encodeURIComponent(cleanTitle || state.title || '')}`,
            `artist_name=${encodeURIComponent(cleanArtist || '')}`,
        ];
        if (state.album)
            queryParts.push(`album_name=${encodeURIComponent(state.album)}`);
        if (state.lengthMs > 0)
            queryParts.push(`duration=${encodeURIComponent(String(Math.round(state.lengthMs / 1000)))}`);

        const getUrl = `https://lrclib.net/api/get?${queryParts.join('&')}`;
        const searchQ = encodeURIComponent(`${cleanArtist} ${cleanTitle}`.trim());
        const searchUrl = `https://lrclib.net/api/search?q=${searchQ}`;

        let settled = false;
        let pendingCalls = 2;
        let searchStarted = false;
        let raceTimerId = 0;

        const finishWithPayload = data => {
            if (settled)
                return;
            settled = true;
            if (raceTimerId) {
                GLib.source_remove(raceTimerId);
                raceTimerId = 0;
            }
            this._finishLyricsFetch(key, data);
        };

        const maybeMiss = () => {
            pendingCalls -= 1;
            if (!settled && pendingCalls <= 0) {
                settled = true;
                if (raceTimerId) {
                    GLib.source_remove(raceTimerId);
                    raceTimerId = 0;
                }
                this._resolveInflightLyrics(key, {status: 'not-found', synced: false, lines: []});
            }
        };

        const runSearch = () => {
            if (searchStarted || settled)
                return;
            searchStarted = true;
            this._httpGetJson(searchUrl, arr => {
                if (settled)
                    return;
                if (Array.isArray(arr) && arr.length > 0) {
                    const best = arr.find(x => x.syncedLyrics) || arr.find(x => x.plainLyrics);
                    if (best) {
                        finishWithPayload(best);
                        return;
                    }
                }
                maybeMiss();
            });
        };

        // If /api/get doesn't reply within 700ms, fire /api/search in parallel so fastest valid match wins
        raceTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
            raceTimerId = 0;
            runSearch();
            return GLib.SOURCE_REMOVE;
        });

        this._httpGetJson(getUrl, data => {
            if (settled)
                return;
            if (data && (data.syncedLyrics || data.plainLyrics)) {
                finishWithPayload(data);
                return;
            }
            if (!searchStarted)
                runSearch();
            maybeMiss();
        });
    }

    _finishLyricsFetch(key, data) {
        if (data?.syncedLyrics) {
            const lines = parseLrcLyrics(data.syncedLyrics);
            if (lines.length > 0) {
                this._resolveInflightLyrics(key, {status: 'ok', synced: true, lines, source: 'LRCLIB Synced'});
                return;
            }
        }
        if (data?.plainLyrics) {
            const lines = parsePlainLyrics(data.plainLyrics);
            if (lines.length > 0) {
                this._resolveInflightLyrics(key, {status: 'ok', synced: false, lines, source: 'LRCLIB'});
                return;
            }
        }
        this._resolveInflightLyrics(key, {status: 'not-found', synced: false, lines: []});
    }

    _httpGetJson(url, cb) {
        if (!this._lyricsSoup || !this._cancellable || this._cancellable.is_cancelled()) {
            cb(null);
            return;
        }
        const msg = Soup.Message.new('GET', url);
        msg.request_headers.append('User-Agent', 'GNOME-Widgets/3.0');
        this._lyricsSoup.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (session, res) => {
            if (!this._cancellable || this._cancellable.is_cancelled()) {
                cb(null);
                return;
            }
            try {
                if (msg.status_code !== 200) {
                    cb(null);
                    return;
                }
                const bytes = session.send_and_read_finish(res);
                const raw = bytes?.get_data();
                if (!raw) {
                    cb(null);
                    return;
                }
                cb(JSON.parse(new TextDecoder().decode(raw)));
            } catch (_e) {
                cb(null);
            }
        });
    }

    destroy() {
        for (const id of this._dbusSignalIds) {
            try {
                Gio.DBus.session.signal_unsubscribe(id);
            } catch (_e) {
                // Ignore
            }
        }
        this._dbusSignalIds = [];
        for (const id of this._fastRefreshIds) {
            try {
                GLib.source_remove(id);
            } catch (_e) {
                // Ignore
            }
        }
        this._fastRefreshIds = [];
        this._listeners.clear();
        this._artCache.clear();
        this._artInflight.clear();
        this._lyricsCache.clear();
        this._lyricsInflight.clear();
        if (this._lyricsSoup) {
            this._lyricsSoup.abort();
            this._lyricsSoup = null;
        }
        this._settings = null;
        this._soup = null;
        this._cancellable = null;
    }
}
