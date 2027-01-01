/**
 * Fighter Workout System v2.0 - Main Application
 * Vanilla ES6 Modules, no dependencies, offline-capable PWA
 */

// ========================================
// STORAGE VERSION & SCHEMA
// ========================================
const STORAGE_VERSION = 4;
const STORAGE_PREFIX = 'fighter_';

// ========================================
// STATE MANAGEMENT
// ========================================
const State = {
    program: null,
    currentDayIndex: 0,
    currentWeek: 1,
    startDate: null, // User-set start date (ISO string)

    // Progress tracking
    completedExercises: new Set(), // "week_day_exerciseId"
    completedDays: new Set(),      // "week_day"
    exerciseLogs: new Map(),       // "week_day_exerciseId" -> [{reps, weight, rpe, timestamp, setNum}]
    sessionHistory: [],            // [{week, day, date, duration, exercises: [...], sessionRPE, jointFlags, notes}]

    // Bodyweight tracking
    bodyweightLogs: new Map(),     // date (ISO) -> {weight, timestamp, unit}
    // Pain/Injury tracking
    painLogs: new Map(),           // date (ISO) -> [{joint, severity, notes, timestamp}]
    // Daily Readiness Check-in
    readinessLogs: new Map(),      // date (ISO) -> {sleepHours, sleepQuality, soreness, energy, mood, timestamp}

    // Periodization (NEW v3)
    periodization: {
        currentBlock: 1,           // 1=Base, 2=Power, 3=Peak, 4=Deload
        currentWeekInBlock: 1,     // 1-4
        blockHistory: [],          // [{block, week, startDate, endDate, completed, notes}]
        autoDeloadEnabled: true,
        progressionMode: 'auto'    // 'auto' | 'manual'
    },

    // Adherence & Habit (NEW v3)
    adherence: {
        weeklyTargetSessions: 4,   // 4/6 training days
        minEffectiveDose: true,
        streakType: 'weekly',      // 'daily' | 'weekly' | 'flexible'
        currentWeekSessions: 0,
        weekStartDate: null,
        rescueWorkoutsCompleted: 0
    },

    // Workout mode state
    workoutMode: {
        active: false,
        exerciseQueue: [],
        currentIndex: 0,
        currentSet: 1,
        targetSets: 0,
        restTimer: null,
        wakeLock: null
    },

    // Timer state (timestamp-based, no double-speed bug)
    timer: {
        interval: null,
        startTime: 0,
        targetDuration: 0,
        elapsedMs: 0,
        remaining: 0,
        isRunning: false,
        type: 'rest',
        config: {},
        roundState: { current: 0, total: 0, phase: 'work' },
        onTick: null,
        onPhaseChange: null,
        onComplete: null
    },

    // Settings
    settings: {
        reducedMotion: false,
        soundEnabled: true,
        vibrationEnabled: true,
        wakeLockEnabled: true,
        startDate: '2027-01-01',
        theme: 'dark',
        dailyReminderEnabled: false,
        dailyReminderTime: '07:00',
        showReadinessCheckin: true,
        bodyweightUnit: 'kg',
        // NEW v3
        autoDeloadEnabled: true,
        weeklyTargetSessions: 4,
        showBlockProgress: true
    },

    // UI State
    currentView: 'today',
    lastViewBeforeWorkout: 'today',

    // Error boundary
    initError: null
};

// ========================================
// STORAGE MANAGER (IndexedDB + localStorage)
// ========================================
const StorageManager = {
    dbName: 'FighterWorkoutDB',
    dbVersion: STORAGE_VERSION,
    db: null,

    async init() {
        if (typeof indexedDB === 'undefined') {
            console.warn('[Storage] IndexedDB not available, using localStorage fallback');
            return false;
        }
        return new Promise((resolve) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);
            request.onerror = () => {
                console.warn('[Storage] IndexedDB open failed:', request.error);
                resolve(false);
            };
            request.onsuccess = () => {
                this.db = request.result;
                console.log('[Storage] IndexedDB ready');
                resolve(true);
            };
            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains('state')) {
                    db.createObjectStore('state', { keyPath: 'key' });
                }
                if (!db.objectStoreNames.contains('backups')) {
                    const backupStore = db.createObjectStore('backups', { keyPath: 'timestamp' });
                    backupStore.createIndex('version', 'version', { unique: false });
                }
            };
        });
    },

    async save(key, value) {
        const prefixedKey = STORAGE_PREFIX + key;
        const data = { key: prefixedKey, value, timestamp: Date.now(), version: STORAGE_VERSION };

        // Try IndexedDB first
        if (this.db) {
            try {
                await this._idbPut('state', data);
                return;
            } catch (e) {
                console.warn('[Storage] IndexedDB save failed, switching to localStorage:', e);
                try { this.db.close(); } catch {}
                this.db = null;
            }
        }

        // Fallback to localStorage
        try {
            localStorage.setItem(prefixedKey, JSON.stringify(value));
        } catch (e) {
            console.error('[Storage] localStorage save failed:', e);
        }
    },

    async load(key, defaultValue = null) {
        const prefixedKey = STORAGE_PREFIX + key;

        // Try IndexedDB first
        if (this.db) {
            try {
                const result = await this._idbGet('state', prefixedKey);
                if (result) return result.value;
            } catch (e) {
                console.warn('[Storage] IndexedDB load failed, switching to localStorage:', e);
                try { this.db.close(); } catch {}
                this.db = null;
            }
        }

        // Fallback to localStorage
        try {
            const item = localStorage.getItem(prefixedKey);
            return item ? JSON.parse(item) : defaultValue;
        } catch (e) {
            console.warn('[Storage] localStorage load failed:', e);
            return defaultValue;
        }
    },

    async _idbPut(storeName, data) {
        return new Promise((resolve, reject) => {
            let result;
            let settled = false;
            const tx = this.db.transaction(storeName, 'readwrite');
            const request = tx.objectStore(storeName).put(data);
            request.onsuccess = () => { result = request.result; };
            request.onerror = () => {
                if (!settled) { settled = true; reject(request.error || tx.error); }
            };
            tx.oncomplete = () => {
                if (!settled) { settled = true; resolve(result); }
            };
            tx.onerror = () => {
                if (!settled) { settled = true; reject(tx.error || request.error); }
            };
            tx.onabort = () => {
                if (!settled) { settled = true; reject(tx.error || new Error('IndexedDB write aborted')); }
            };
        });
    },

    async _idbGet(storeName, key) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const request = store.get(key);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    },

    async getAllKeys() {
        // Backups live in their own store/keyspace and are not ordinary app state.
        const localKeys = Object.keys(localStorage)
            .filter(key => key.startsWith(STORAGE_PREFIX) && !key.startsWith(STORAGE_PREFIX + 'backup_'))
            .map(key => key.slice(STORAGE_PREFIX.length));
        if (!this.db) return [...new Set(localKeys)];

        try {
            const idbKeys = await new Promise((resolve, reject) => {
                const tx = this.db.transaction('state', 'readonly');
                const request = tx.objectStore('state').getAllKeys();
                request.onsuccess = () => resolve(request.result.map(key => String(key).slice(STORAGE_PREFIX.length)));
                request.onerror = () => reject(request.error);
            });
            return [...new Set([...idbKeys, ...localKeys])];
        } catch (error) {
            console.warn('[Storage] Could not read IndexedDB keys; using localStorage:', error);
            try { this.db.close(); } catch {}
            this.db = null;
            return [...new Set(localKeys)];
        }
    },

    async createBackup() {
        const state = await this.exportFullState();
        const backup = {
            timestamp: Date.now(),
            version: STORAGE_VERSION,
            state
        };
        if (this.db) {
            await this._idbPut('backups', backup);
        } else {
            localStorage.setItem(STORAGE_PREFIX + 'backup_' + backup.timestamp, JSON.stringify(backup));
        }
        // Clean old backups (keep last 4)
        await this._cleanOldBackups();
        return backup;
    },

    async _cleanOldBackups() {
        if (!this.db) return;
        const tx = this.db.transaction('backups', 'readonly');
        const store = tx.objectStore('backups');
        const request = store.getAll();
        request.onsuccess = () => {
            const backups = request.result.sort((a, b) => b.timestamp - a.timestamp);
            if (backups.length > 4) {
                const deleteTx = this.db.transaction('backups', 'readwrite');
                const deleteStore = deleteTx.objectStore('backups');
                backups.slice(4).forEach(b => deleteStore.delete(b.timestamp));
            }
        };
    },

    async listBackups() {
        if (!this.db) {
            const backups = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key?.startsWith(STORAGE_PREFIX + 'backup_')) {
                    try {
                        backups.push(JSON.parse(localStorage.getItem(key)));
                    } catch {}
                }
            }
            return backups.sort((a, b) => b.timestamp - a.timestamp);
        }
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction('backups', 'readonly');
            const store = tx.objectStore('backups');
            const request = store.getAll();
            request.onsuccess = () => resolve(request.result.sort((a, b) => b.timestamp - a.timestamp));
            request.onerror = () => reject(request.error);
        });
    },

    async exportFullState() {
        const keys = await this.getAllKeys();
        const state = {};
        for (const key of keys) {
            state[key] = await this.load(key);
        }
        return state;
    },

    async importFullState(state) {
        const entries = Object.entries(state || {});
        if (this.db) {
            await new Promise((resolve, reject) => {
                let settled = false;
                const tx = this.db.transaction('state', 'readwrite');
                const store = tx.objectStore('state');
                store.clear();
                entries.forEach(([key, value]) => {
                    store.put({
                        key: STORAGE_PREFIX + key,
                        value,
                        timestamp: Date.now(),
                        version: STORAGE_VERSION
                    });
                });
                tx.oncomplete = () => {
                    if (!settled) { settled = true; resolve(); }
                };
                tx.onerror = () => {
                    if (!settled) { settled = true; reject(tx.error || new Error('Could not import workout data')); }
                };
                tx.onabort = () => {
                    if (!settled) { settled = true; reject(tx.error || new Error('Workout data import was aborted')); }
                };
            });

            // Remove legacy state copies only after the IDB transaction commits.
            const legacyKeys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key?.startsWith(STORAGE_PREFIX) && !key.startsWith(STORAGE_PREFIX + 'backup_')) legacyKeys.push(key);
            }
            legacyKeys.forEach(key => localStorage.removeItem(key));
            return;
        }

        // localStorage fallback: replace app state and roll back if quota or serialization fails.
        const snapshot = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key?.startsWith(STORAGE_PREFIX) && !key.startsWith(STORAGE_PREFIX + 'backup_')) {
                snapshot.push([key, localStorage.getItem(key)]);
            }
        }
        try {
            snapshot.forEach(([key]) => localStorage.removeItem(key));
            entries.forEach(([key, value]) => {
                localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
            });
        } catch (error) {
            Object.keys(localStorage)
                .filter(key => key.startsWith(STORAGE_PREFIX) && !key.startsWith(STORAGE_PREFIX + 'backup_'))
                .forEach(key => localStorage.removeItem(key));
            snapshot.forEach(([key, value]) => localStorage.setItem(key, value));
            throw error;
        }
    },

    async clearAll() {
        if (this.db) {
            await new Promise((resolve, reject) => {
                const tx = this.db.transaction(['state', 'backups'], 'readwrite');
                tx.objectStore('state').clear();
                tx.objectStore('backups').clear();
                tx.oncomplete = resolve;
                tx.onerror = () => reject(tx.error || new Error('Could not clear workout data'));
                tx.onabort = () => reject(tx.error || new Error('Workout data reset was aborted'));
            });
        }

        const localKeys = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.startsWith(STORAGE_PREFIX)) localKeys.push(key);
        }
        localKeys.forEach(key => localStorage.removeItem(key));
    }
};

// Migration functions (v1 -> v2 -> v3)
const migrations = {
    2: (state) => {
        // v2: Add periodization and adherence
        if (!state.periodization) {
            state.periodization = {
                currentBlock: 1,
                currentWeekInBlock: 1,
                blockHistory: [],
                autoDeloadEnabled: true,
                progressionMode: 'auto'
            };
        }
        if (!state.adherence) {
            state.adherence = {
                weeklyTargetSessions: 4,
                minEffectiveDose: true,
                streakType: 'weekly',
                currentWeekSessions: 0,
                weekStartDate: null,
                rescueWorkoutsCompleted: 0
            };
        }
        // Enrich sessionHistory with new fields if missing
        if (state.sessionHistory) {
            state.sessionHistory = state.sessionHistory.map(s => ({
                ...s,
                sessionRPE: s.sessionRPE ?? null,
                jointFlags: s.jointFlags ?? [],
                notes: s.notes ?? ''
            }));
        }
        // Add new settings
        if (state.settings) {
            state.settings.autoDeloadEnabled = state.settings.autoDeloadEnabled ?? true;
            state.settings.weeklyTargetSessions = state.settings.weeklyTargetSessions ?? 4;
            state.settings.showBlockProgress = state.settings.showBlockProgress ?? true;
        }
        return state;
    },
    3: (state) => {
        // v3: Ensure blockHistory structure, add deviceId for sync
        if (!state.deviceId) {
            state.deviceId = 'device_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        }
        // Normalize start date: program starts from 2027-01-01
        if (state.settings && state.settings.startDate && state.settings.startDate < '2027-01-01') {
            state.settings.startDate = '2027-01-01';
        }
        // Ensure blockHistory has proper structure
        if (state.periodization?.blockHistory) {
            state.periodization.blockHistory = state.periodization.blockHistory.map(b => ({
                block: b.block ?? 1,
                week: b.week ?? 1,
                startDate: b.startDate ?? null,
                endDate: b.endDate ?? null,
                completed: b.completed ?? false,
                notes: b.notes ?? ''
            }));
        }
        return state;
    },
    4: (state) => {
        // v4: Normalize program start date to 2027-01-01
        if (state.settings && state.settings.startDate && state.settings.startDate < '2027-01-01') {
            state.settings.startDate = '2027-01-01';
        }
        return state;
    }
};

async function migrateState(state) {
    let currentVersion = state.schemaVersion || 1;
    while (currentVersion < STORAGE_VERSION) {
        const nextVersion = currentVersion + 1;
        if (migrations[nextVersion]) {
            console.log(`[Migration] Running v${currentVersion} -> v${nextVersion}`);
            state = migrations[nextVersion](state);
            currentVersion = nextVersion;
        } else {
            break;
        }
    }
    state.schemaVersion = STORAGE_VERSION;
    return state;
}

// ========================================
// DOM CACHING (populated in init)
// ========================================
const DOM = {};

// ========================================
// UTILITY FUNCTIONS
// ========================================
const $ = (selector, context = document) => context.querySelector(selector);
const $$ = (selector, context = document) => [...context.querySelectorAll(selector)];

function formatTime(seconds) {
    const mins = Math.floor(Math.max(0, seconds) / 60).toString().padStart(2, '0');
    const secs = (Math.max(0, seconds) % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
}

function formatTimeLong(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
    return `${mins}m ${secs}s`;
}

function formatDate(dateStr) {
    const date = new Date(dateStr + 'T00:00:00');
    return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatDateFull(dateStr) {
    const date = new Date(dateStr + 'T00:00:00');
    return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

function getISODate(date) {
    // Use the phone's local calendar date. toISOString() converts to UTC, which in
    // India (UTC+5:30) turned 1 Jan into 31 Dec and shifted every day back by one.
    const d = new Date(date);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function addDays(dateStr, days) {
    const date = new Date(dateStr + 'T00:00:00');
    date.setDate(date.getDate() + days);
    return getISODate(date);
}

function daysBetween(startStr, endStr) {
    const start = new Date(startStr + 'T00:00:00');
    const end = new Date(endStr + 'T00:00:00');
    return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

// ========================================
// NEW FEATURE: Bodyweight Tracking Helpers
// ========================================
function saveBodyweightLog(date, weight, unit = 'kg') {
    const log = { weight: parseFloat(weight), unit, timestamp: Date.now() };
    State.bodyweightLogs.set(date, log);
    saveToStorage('bodyweightLogs', Object.fromEntries(State.bodyweightLogs));
}

function getBodyweightLog(date) {
    return State.bodyweightLogs.get(date) || null;
}

function getBodyweightHistory() {
    const result = [];
    for (const [date, log] of State.bodyweightLogs.entries()) {
        result.push({ date, ...log });
    }
    return result.sort((a, b) => a.date.localeCompare(b.date));
}

// ========================================
// NEW FEATURE: Pain/Injury Tracking Helpers
// ========================================
function savePainLog(date, joint, severity, notes = '') {
    const log = { joint, severity: parseInt(severity), notes, timestamp: Date.now() };
    const existing = State.painLogs.get(date) || [];
    existing.push(log);
    State.painLogs.set(date, existing);
    saveToStorage('painLogs', Object.fromEntries(State.painLogs));
}

function getPainLogs(date) {
    return State.painLogs.get(date) || [];
}

function getPainHistory() {
    const result = [];
    for (const [date, logs] of State.painLogs.entries()) {
        logs.forEach(log => result.push({ date, ...log }));
    }
    return result.sort((a, b) => b.timestamp - a.timestamp);
}

// ========================================
// NEW FEATURE: Daily Readiness Check-in Helpers
// ========================================
function saveReadinessLog(date, data) {
    const log = { ...data, timestamp: Date.now() };
    State.readinessLogs.set(date, log);
    saveToStorage('readinessLogs', Object.fromEntries(State.readinessLogs));
}

function getReadinessLog(date) {
    return State.readinessLogs.get(date) || null;
}

function getReadinessHistory() {
    const result = [];
    for (const [date, log] of State.readinessLogs.entries()) {
        result.push({ date, ...log });
    }
    return result.sort((a, b) => a.date.localeCompare(b.date));
}

function generateId(prefix = 'id') {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

// ========================================
// STORAGE WRAPPERS (backward compatible)
// ========================================
function saveToStorage(key, data) {
    // Sync call for backward compatibility - fire and forget
    StorageManager.save(key, data).catch(() => {});
}

function loadFromStorage(key, defaultValue = null) {
    // Sync wrapper - returns default immediately, actual load is async
    // For sync callers, we check localStorage directly as fallback
    try {
        const item = localStorage.getItem(`fighter_${key}`);
        if (item) return JSON.parse(item);
    } catch {}
    return defaultValue;
}

// Async versions for new code
async function saveToStorageAsync(key, data) {
    await StorageManager.save(key, data);
}

async function loadFromStorageAsync(key, defaultValue = null) {
    return await StorageManager.load(key, defaultValue);
}

function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function playSound(frequency = 880, duration = 0.5, type = 'sine') {
    if (!State.settings.soundEnabled) return;
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        osc.frequency.value = frequency; osc.type = type;
        gain.gain.setValueAtTime(0.1, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + duration);
    } catch (e) { /* silent */ }
}

function vibrate(pattern) {
    if (!State.settings.vibrationEnabled || !navigator.vibrate) return;
    navigator.vibrate(pattern);
}

// ========================================
// NEW FEATURE: Daily Reminder Notification
// ========================================
function setupDailyReminder({ requestPermission = false } = {}) {
    if (!State.settings.dailyReminderEnabled) return;
    if (!('Notification' in window)) {
        console.warn('[Reminder] Notifications are not supported in this browser.');
        return;
    }
    if (Notification.permission === 'granted') {
        scheduleReminder();
    } else if (Notification.permission === 'default' && requestPermission) {
        Notification.requestPermission().then(permission => {
            if (permission === 'granted' && State.settings.dailyReminderEnabled) scheduleReminder();
        }).catch(error => console.warn('[Reminder] Permission request failed:', error));
    }
}

function scheduleReminder() {
    // Clear any existing reminder
    if (window.reminderTimeout) clearTimeout(window.reminderTimeout);

    const [hours, minutes] = (State.settings.dailyReminderTime || '07:00').split(':').map(Number);
    const now = new Date();
    const reminderTime = new Date();
    reminderTime.setHours(hours, minutes, 0, 0);

    // If time already passed today, schedule for tomorrow
    if (reminderTime <= now) {
        reminderTime.setDate(reminderTime.getDate() + 1);
    }

    const delay = reminderTime.getTime() - now.getTime();

    window.reminderTimeout = setTimeout(() => {
        showReminderNotification();
        // Schedule next day
        scheduleReminder();
    }, delay);
}

function showReminderNotification() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    const today = getISODate(new Date());
    const { week, dayIndex } = getCurrentWeekAndDay();
    const dayData = State.program.schedule[dayIndex];
    const dayName = dayData ? dayData.focus : 'Rest Day';

    new Notification('🥊 Fighter Workout', {
        body: `Time to train! Week ${week} • ${dayName}`,
        icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🥊</text></svg>',
        tag: 'workout-reminder',
        requireInteraction: true
    });
}

async function requestWakeLock() {
    if (!State.settings.wakeLockEnabled || !('wakeLock' in navigator)) return null;
    try {
        const wakeLock = await navigator.wakeLock.request('screen');
        const indicator = $('#wakeLockIndicator');
        if (indicator) indicator.hidden = false;
        wakeLock.addEventListener('release', () => {
            const ind = $('#wakeLockIndicator');
            if (ind) ind.hidden = true;
        });
        return wakeLock;
    } catch (e) {
        console.warn('Wake lock failed:', e);
        return null;
    }
}

function releaseWakeLock(wakeLock) {
    if (wakeLock && typeof wakeLock.release === 'function') {
        Promise.resolve(wakeLock.release()).catch(() => {});
        const indicator = $('#wakeLockIndicator');
        if (indicator) indicator.hidden = true;
    }
}

// ========================================
// DATE / WEEK CALCULATIONS
// ========================================
function getProgramStartDate() {
    return State.settings.startDate || State.program?.schedule?.[0]?.date || '2027-01-01';
}

function getCurrentWeekAndDay() {
    const startDate = getProgramStartDate();
    const today = getISODate(new Date());
    const diffDays = daysBetween(startDate, today);

    if (diffDays < 0) return { week: 1, dayIndex: 0, isFuture: true };

    const scheduleLen = State.program.schedule.length; // 7
    const totalDays = diffDays;
    const week = Math.floor(totalDays / scheduleLen) + 1;
    const dayIndex = totalDays % scheduleLen;

    return { week, dayIndex, isFuture: false };
}

function getDayKey(week, dayIndex) {
    return `w${week}_d${dayIndex}`;
}

function getExerciseKey(week, dayIndex, exerciseId) {
    return `w${week}_d${dayIndex}_${exerciseId}`;
}

function getDayDate(week, dayIndex) {
    const startDate = getProgramStartDate();
    const dayOffset = (week - 1) * 7 + dayIndex;
    return addDays(startDate, dayOffset);
}

function isDayCompleted(week, dayIndex) {
    return State.completedDays.has(getDayKey(week, dayIndex));
}

function isExerciseCompleted(week, dayIndex, exerciseId) {
    return State.completedExercises.has(getExerciseKey(week, dayIndex, exerciseId));
}

// ========================================
// TIMER LOGIC (Timestamp-based, no double-speed)
// ========================================
function startTimer(config) {
    const { duration, type = 'rest', config: timerConfig = {}, onTick, onPhaseChange, onComplete } = config || {};
    const safeDuration = Number(duration);
    if (!Number.isFinite(safeDuration) || safeDuration <= 0) return;

    const rounds = Math.max(1, Math.floor(Number(timerConfig.rounds) || 1));
    const workSeconds = Math.max(1, Number(timerConfig.workSeconds) || safeDuration);
    const restSeconds = Math.max(0, Number(timerConfig.restSeconds) || 0);
    const totalSeconds = type === 'rest'
        ? safeDuration
        : (rounds * workSeconds) + (Math.max(0, rounds - 1) * restSeconds);

    stopTimer();
    const timerState = {
        interval: null,
        startTime: Date.now(),
        targetDuration: totalSeconds * 1000,
        elapsedMs: 0,
        remaining: type === 'rest' ? safeDuration : workSeconds,
        isRunning: true,
        type,
        config: { ...timerConfig, rounds, workSeconds, restSeconds },
        roundState: { current: 1, total: rounds, phase: 'work' },
        onTick,
        onPhaseChange,
        onComplete
    };
    State.timer = timerState;
    updateTimerDisplay();
    timerState.interval = setInterval(timerTick, 100);

    if (State.settings.wakeLockEnabled) {
        requestWakeLock().then(lock => {
            if (!lock) return;
            if (State.timer === timerState && State.timer.isRunning) State.workoutMode.wakeLock = lock;
            else releaseWakeLock(lock);
        });
    }
}

function timerTick() {
    const timer = State.timer;
    if (!timer.isRunning) return;
    const elapsed = Math.min(timer.targetDuration, Math.max(0, Date.now() - timer.startTime));
    timer.elapsedMs = elapsed;

    if (timer.type === 'rest') {
        timer.remaining = Math.max(0, Math.ceil((timer.targetDuration - elapsed) / 1000));
    } else {
        const { workSeconds, restSeconds, rounds } = timer.config;
        const workMs = workSeconds * 1000;
        const restMs = restSeconds * 1000;
        const cycleMs = workMs + restMs;

        if (elapsed >= timer.targetDuration) {
            timer.remaining = 0;
            timer.roundState.current = rounds;
            timer.roundState.phase = 'complete';
            stopTimer();
            updateTimerDisplay();
            if (timer.onComplete) timer.onComplete();
            playSound(880, 0.5);
            vibrate([200, 100, 200]);
            return;
        }

        const roundIndex = Math.min(rounds - 1, Math.floor(elapsed / cycleMs));
        const offset = elapsed - (roundIndex * cycleMs);
        const inRest = restMs > 0 && roundIndex < rounds - 1 && offset >= workMs;
        const phase = inRest ? 'rest' : 'work';
        const phaseElapsed = inRest ? offset - workMs : offset;
        const phaseDuration = inRest ? restMs : workMs;
        const currentRound = roundIndex + 1;

        if (timer.roundState.phase !== phase || timer.roundState.current !== currentRound) {
            timer.roundState.phase = phase;
            timer.roundState.current = currentRound;
            if (timer.onPhaseChange) timer.onPhaseChange(phase, currentRound, rounds);
            playSound(phase === 'work' ? 660 : 440, 0.2);
            vibrate(phase === 'work' ? [50] : [100, 50, 100]);
        }
        timer.remaining = Math.max(0, Math.ceil((phaseDuration - phaseElapsed) / 1000));
    }

    if (timer.type === 'rest' && timer.remaining <= 0) {
        stopTimer();
        updateTimerDisplay();
        if (timer.onComplete) timer.onComplete();
        playSound(880, 0.5);
        vibrate([200, 100, 200]);
        return;
    }
    updateTimerDisplay();
    if (timer.onTick) timer.onTick(timer.remaining, timer.roundState);
}

function pauseTimer() {
    const timer = State.timer;
    if (!timer.isRunning) return;
    timer.elapsedMs = Math.min(timer.targetDuration, Math.max(0, Date.now() - timer.startTime));
    timer.isRunning = false;
    if (timer.interval) {
        clearInterval(timer.interval);
        timer.interval = null;
    }
    releaseWakeLock(State.workoutMode.wakeLock);
    State.workoutMode.wakeLock = null;
}

function resumeTimer() {
    const timer = State.timer;
    if (timer.isRunning || timer.targetDuration <= 0 || timer.elapsedMs >= timer.targetDuration) return;
    timer.isRunning = true;
    timer.startTime = Date.now() - timer.elapsedMs;
    timer.interval = setInterval(timerTick, 100);
    if (State.settings.wakeLockEnabled) {
        const timerState = timer;
        requestWakeLock().then(lock => {
            if (!lock) return;
            if (State.timer === timerState && State.timer.isRunning) State.workoutMode.wakeLock = lock;
            else releaseWakeLock(lock);
        });
    }
}

function resetTimer() {
    stopTimer();
    State.timer.elapsedMs = 0;
    State.timer.remaining = State.timer.type === 'rest'
        ? Math.ceil(State.timer.targetDuration / 1000)
        : Math.max(1, Number(State.timer.config.workSeconds) || 1);
    State.timer.roundState = {
        current: 1,
        total: State.timer.config.rounds || 1,
        phase: 'work'
    };
    updateTimerDisplay();
}

function stopTimer() {
    if (State.timer.interval) {
        clearInterval(State.timer.interval);
        State.timer.interval = null;
    }
    State.timer.isRunning = false;
    releaseWakeLock(State.workoutMode.wakeLock);
    State.workoutMode.wakeLock = null;
}

function updateTimerDisplay() {
    const display = $('#timerDisplay');
    const progressFill = $('#timerProgressFill');
    const progressBar = $('#timerProgressBar');
    const badge = $('#timerTypeBadge');
    const roundInfo = $('#timerRoundInfo');

    if (display) display.textContent = formatTime(State.timer.remaining);

    if (progressFill && progressBar) {
        const total = State.timer.targetDuration / 1000;
        const pct = total > 0 ? (State.timer.elapsedMs / 1000 / total) * 100 : 0;
        progressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        progressBar.setAttribute('aria-valuenow', Math.round(pct));
    }

    if (badge) {
        const labels = { rest: 'Rest', rounds: 'Round', emom: 'EMOM', intervals: 'Interval' };
        badge.textContent = labels[State.timer.type] || 'Timer';
        badge.hidden = State.timer.type === 'rest';
    }

    if (roundInfo && State.timer.type !== 'rest') {
        const { roundState, config } = State.timer;
        const phaseLabel = roundState.phase === 'work' ? 'WORK' : roundState.phase === 'rest' ? 'REST' : 'COMPLETE';
        roundInfo.innerHTML = `<strong>Round ${roundState.current} / ${config.rounds}</strong> — ${phaseLabel}`;
        roundInfo.hidden = false;
    } else if (roundInfo) {
        roundInfo.hidden = true;
    }
}

// ========================================
// RENDER: DAY TABS (Top Nav)
// ========================================
function renderDayTabs() {
    const nav = $('#dayNav');
    if (!nav || !State.program) return;

    const selectedWeek = Math.max(1, Number(State.currentWeek) || 1);
    const today = getCurrentWeekAndDay();
    nav.innerHTML = '';

    State.program.schedule.forEach((day, index) => {
        const isActive = index === State.currentDayIndex;
        const isCompleted = isDayCompleted(selectedWeek, index);
        const isToday = index === today.dayIndex && selectedWeek === today.week;
        const tab = document.createElement('button');
        tab.className = `day-tab ${isActive ? 'active' : ''} ${isCompleted ? 'completed' : ''} ${isToday ? 'today' : ''}`;
        tab.dataset.dayIndex = index;
        tab.dataset.week = selectedWeek;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', isActive);
        tab.setAttribute('aria-label', `Week ${selectedWeek}, Day ${day.day}: ${day.focus}`);
        tab.innerHTML = `
            <span class="day-tab-number">Day ${day.day}</span>
            <span class="day-tab-label">${day.focus.split(' ')[0]}</span>
            ${isCompleted ? '<span class="day-tab-check" aria-hidden="true">✓</span>' : ''}
        `;
        tab.addEventListener('click', () => switchDay(index, selectedWeek));
        nav.appendChild(tab);
    });

    const activeTab = nav.querySelector('.day-tab.active');
    if (activeTab) activeTab.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        inline: 'center'
    });
}

function updateDayTabs() {
    const { week, dayIndex: todayDayIndex } = getCurrentWeekAndDay();
    $$('.day-tab').forEach(tab => {
        const dayIdx = parseInt(tab.dataset.dayIndex, 10);
        const tabWeek = parseInt(tab.dataset.week, 10) || week;
        const isActive = dayIdx === State.currentDayIndex && tabWeek === State.currentWeek;
        const isCompleted = isDayCompleted(tabWeek, dayIdx);
        const isToday = dayIdx === todayDayIndex && tabWeek === week;

        tab.classList.toggle('active', isActive);
        tab.classList.toggle('completed', isCompleted);
        tab.classList.toggle('today', isToday);
        tab.setAttribute('aria-selected', isActive);
        const check = tab.querySelector('.day-tab-check');
        if (check) check.style.display = isCompleted ? 'block' : 'none';
    });
}

// ========================================
// RENDER: PROGRESS RING
// ========================================
function updateProgressRing() {
    const scheduleLen = State.program?.schedule?.length || 7;
    const completed = State.program
        ? State.program.schedule.filter((day, index) => State.completedDays.has(getDayKey(State.currentWeek, index))).length
        : 0;
    const percent = completed / scheduleLen;
    const offset = State.progressCircumference * (1 - percent);

    const circle = $('#progressCircle');
    const text = $('#progressText');
    if (circle) circle.style.strokeDashoffset = offset;
    if (text) text.textContent = `${completed}/${scheduleLen}`;
}

// Initialize progress ring circumference
(function() {
    const r = 24;
    State.progressCircumference = 2 * Math.PI * r;
})();

// ========================================
// RENDER: DATE DISPLAY
// ========================================
function updateCurrentDateDisplay() {
    const display = $('#currentDate');
    if (!display || !State.program) return;

    const day = State.program.schedule[State.currentDayIndex];
    if (day) {
        const dateStr = getDayDate(State.currentWeek, State.currentDayIndex);
        display.textContent = `Week ${State.currentWeek} • ${formatDate(dateStr)}`;
    }
}

// ========================================
// RENDER: MAIN CONTENT (by view)
// ========================================
function renderMainContent() {
    switch (State.currentView) {
        case 'today': renderTodayView(); break;
        case 'calendar': renderCalendarView(); break;
        case 'workout': renderWorkoutMode(); break;
        case 'history': renderHistoryView(); break;
        case 'settings': renderSettingsView(); break;
    }
}

function switchView(view) {
    State.currentView = view;
    $$('.nav-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === view);
        btn.setAttribute('aria-selected', btn.dataset.view === view);
    });
    $$('.day-tab').forEach(tab => tab.classList.remove('active'));
    renderMainContent();
    updateDayTabs();
    closeAllModals();
}

function switchDay(dayIndex, week = State.currentWeek) {
    if (dayIndex < 0 || dayIndex >= State.program.schedule.length) return;
    State.currentDayIndex = dayIndex;
    State.currentWeek = week;
    State.currentView = 'today';
    $$('.nav-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === 'today');
        btn.setAttribute('aria-selected', btn.dataset.view === 'today');
    });
    renderDayTabs();
    updateDayTabs();
    updateCurrentDateDisplay();
    renderMainContent();
    closeAllModals();
}

// ========================================
// TODAY VIEW (List of exercises)
// ========================================
function renderTodayView() {
    const main = $('#mainContent');
    if (!main || !State.program) return;

    const day = State.program.schedule[State.currentDayIndex];
    if (!day) { main.innerHTML = '<div class="empty-state"><p>No workout data</p></div>'; return; }

    const dayKey = getDayKey(State.currentWeek, State.currentDayIndex);
    const dayCompleted = State.completedDays.has(dayKey);
    const totalExercises = day.sections.flatMap(s => s.exercises).length;
    const completedExercises = day.sections.flatMap(s => s.exercises)
        .filter(ex => isExerciseCompleted(State.currentWeek, State.currentDayIndex, ex.id)).length;

    // Rest day handling
    if (day.isRestDay) {
        const activeRecovery = [
            { name: '🚶 Light Walk / Easy Bike', desc: '20-30 min at conversational pace. Promotes blood flow without fatigue.', icon: '🚶' },
            { name: '🧘 Mobility Flow / Yoga', desc: '15-20 min gentle stretching. Focus on hips, thoracic spine, shoulders.', icon: '🧘' },
            { name: '🏊 Swimming / Pool Walking', desc: 'Zero-impact, great for knee recovery. Water pressure helps circulation.', icon: '🏊' },
            { name: '💤 Extra Sleep / Nap', desc: 'Growth hormone peaks during deep sleep. 8-9 hrs + optional 20 min nap.', icon: '💤' },
            { name: '📝 Technique Study', desc: 'Watch fight footage, review form videos, shadow box (no intensity).', icon: '📝' },
            { name: '🍽️ Meal Prep / Hydration Focus', desc: 'Hit protein target (1.6-2g/kg), 3L+ water, prep meals for training days.', icon: '🍽️' }
        ];

        main.innerHTML = `
            <header class="day-header">
                <div class="day-title-group">
                    <span class="day-badge">Week ${State.currentWeek} • Day ${day.day}</span>
                    <h2 class="day-title">${day.focus}</h2>
                    <p class="day-focus">Recovery day — no training scheduled</p>
                </div>
            </header>

            <div class="section">
                <div class="exercise-card" style="background: linear-gradient(135deg, rgba(34,197,94,0.1) 0%, var(--bg-card) 100%); border-color: var(--accent-success);">
                    <div class="exercise-card-header" style="cursor: default; padding: var(--space-xl); text-align: center;">
                        <div class="exercise-main" style="justify-content: center;">
                            <span class="exercise-info" style="text-align: center;">
                                <h4 class="exercise-name" style="font-size: 1.5rem; margin-bottom: var(--space-md);">🛌 Full Rest Day</h4>
                                <p style="color: var(--fg-secondary); max-width: 400px; margin: 0 auto;">Your body builds strength while you rest. Prioritize sleep (8-9 hrs), hydration (3L+), and protein (1.6-2g/kg). Light walking is fine if you feel good.</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div class="section">
                <header class="section-header">
                    <h3 class="section-title"><span class="section-icon" aria-hidden="true">🌿</span>Active Recovery Ideas</h3>
                    <span class="exercise-count">Pick 1-2 • Low intensity only</span>
                </header>
                <div class="exercise-list">
                    ${activeRecovery.map((ar, idx) => `
                        <article class="exercise-card" style="cursor: default;">
                            <header class="exercise-card-header" style="padding: var(--space-md) var(--space-lg);">
                                <div class="exercise-main">
                                    <span class="exercise-number">${idx + 1}.</span>
                                    <div class="exercise-info">
                                        <h4 class="exercise-name">${ar.name}</h4>
                                        <div class="exercise-meta-row"><span class="exercise-muscle">Recovery</span></div>
                                    </div>
                                </div>
                                <div class="exercise-actions">
                                    <span style="color: var(--fg-muted); font-size: 0.75rem;">Optional</span>
                                </div>
                            </header>
                            <div class="exercise-detail-panel" style="display: block; padding: 0 var(--space-lg) var(--space-lg); border-top: none; background: transparent;">
                                <div class="detail-description">${ar.desc}</div>
                            </div>
                        </article>
                    `).join('')}
                </div>
            </div>

            ${!dayCompleted ? `<button class="btn btn-success btn-lg btn-full" id="completeRestDay" style="margin-top: var(--space-lg);">✅ Mark Rest Day Complete</button>` : ''}

            <div class="quick-actions" style="display: flex; flex-wrap: wrap; gap: var(--space-sm); margin-top: var(--space-xl); padding-top: var(--space-lg); border-top: 1px solid var(--border-primary);">
                <button class="btn btn-secondary" id="quickBodyweight" style="flex: 1; min-width: 140px;">⚖️ Log Weight</button>
                <button class="btn btn-secondary" id="quickPainLog" style="flex: 1; min-width: 140px;">🩹 Pain Log</button>
                <button class="btn btn-secondary" id="quickWeeklySummary" style="flex: 1; min-width: 140px;">📊 Week Summary</button>
            </div>
        `;
        const btn = $('#completeRestDay');
        if (btn) btn.addEventListener('click', () => markDayComplete(day));

        // Quick action buttons for rest day
        $('#quickBodyweight')?.addEventListener('click', openBodyweightModal);
        $('#quickPainLog')?.addEventListener('click', openPainLogModal);
        $('#quickWeeklySummary')?.addEventListener('click', () => showWeeklySummary(State.currentWeek));
        return;
    }

    // Get today's readiness if available
    const today = getISODate(new Date());
    const readiness = getReadinessLog(today);
    let readinessHtml = '';
    if (readiness) {
        const total = readiness.sleepQuality + (11 - readiness.soreness) + readiness.energy + readiness.mood;
        const avg = Math.round(total / 4 * 10) / 10;
        let readinessColor = 'var(--accent-success)';
        let readinessLabel = 'Primed';
        if (avg < 4) { readinessColor = 'var(--accent-primary)'; readinessLabel = 'Low'; }
        else if (avg < 6) { readinessColor = 'var(--accent-warning)'; readinessLabel = 'Moderate'; }
        else if (avg < 8) { readinessColor = 'var(--accent-info)'; readinessLabel = 'Good'; }

        readinessHtml = `
            <div class="readiness-indicator" style="margin-top: var(--space-md); padding: var(--space-md); background: ${readinessColor}20; border: 1px solid ${readinessColor}60; border-radius: var(--radius-md); display: flex; align-items: center; gap: var(--space-md); flex-wrap: wrap;">
                <div style="display: flex; align-items: center; gap: var(--space-sm);">
                    <span style="font-size: 1.5rem;">${avg >= 8 ? '🔥' : avg >= 6 ? '✅' : avg >= 4 ? '⚠️' : '🛑'}</span>
                    <div>
                        <div style="font-weight: 700; color: ${readinessColor}; font-family: var(--font-mono);">${avg}/10</div>
                        <div style="font-size: 0.7rem; color: var(--fg-muted); text-transform: uppercase;">${readinessLabel} Readiness</div>
                    </div>
                </div>
                <div style="display: flex; gap: var(--space-lg); font-size: 0.7rem; color: var(--fg-secondary); flex-wrap: wrap;">
                    <span>😴 Sleep: ${readiness.sleepQuality}/10</span>
                    <span>💪 Soreness: ${readiness.soreness}/10</span>
                    <span>⚡ Energy: ${readiness.energy}/10</span>
                    <span>😊 Mood: ${readiness.mood}/10</span>
                </div>
                ${avg < 6 ? `<div style="margin-left: auto; color: var(--accent-warning); font-size: 0.75rem;">Consider reducing volume or focusing on technique today.</div>` : ''}
            </div>
        `;
    } else if (State.settings.showReadinessCheckin) {
        readinessHtml = `
            <div class="readiness-indicator" style="margin-top: var(--space-md); padding: var(--space-md); background: var(--bg-tertiary); border: 1px solid var(--border-primary); border-radius: var(--radius-md); display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-sm);">
                <div style="display: flex; align-items: center; gap: var(--space-sm); color: var(--fg-secondary);">
                    <span>📋</span>
                    <span>No readiness check-in today</span>
                </div>
                <button class="btn btn-secondary btn-sm" id="quickReadiness" style="padding: var(--space-xs) var(--space-md);">Log Now</button>
            </div>
        `;
    }

    // Periodization info
    const blockConfig = getBlockConfig(State.periodization.currentBlock);
    const weekInBlock = State.periodization.currentWeekInBlock;
    const blockProgressPct = Math.round((weekInBlock / 4) * 100);

    // Weekly consistency
    const consistency = checkWeeklyConsistency();
    const consistencyCircumference = 2 * Math.PI * 24;
    const consistencyOffset = consistencyCircumference * (1 - consistency.percentage / 100);

    // Apply readiness scaling to day plan
    let displayDay = day;
    if (readiness) {
        const total = readiness.sleepQuality + (11 - readiness.soreness) + readiness.energy + readiness.mood;
        const avg = Math.round(total / 4 * 10) / 10;
        displayDay = applyReadinessScaling(day, avg);
    }

    main.innerHTML = `
        <header class="day-header">
            <div class="day-title-group">
                <div style="display: flex; align-items: center; gap: var(--space-sm); flex-wrap: wrap; margin-bottom: var(--space-xs);">
                    <span class="day-badge">Week ${State.currentWeek} • Day ${day.day}</span>
                    <span class="block-badge block-${State.periodization.currentBlock}">${blockConfig.name}</span>
                </div>
                <h2 class="day-title">${displayDay.focus}</h2>
                <p class="day-focus">${displayDay.estimatedDurationMinutes} min estimated</p>

                <!-- Block Progress -->
                ${State.settings.showBlockProgress ? `
                <div class="block-progress" style="margin-top: var(--space-sm);">
                    <div class="block-progress-bar">
                        <div class="block-progress-fill block-${State.periodization.currentBlock}" style="width: ${blockProgressPct}%;"></div>
                    </div>
                    <span class="block-progress-text">Week ${weekInBlock}/4</span>
                </div>
                ` : ''}
            </div>
            <div class="day-meta">
                <div class="meta-item"><span>📅</span><strong>${getDayDate(State.currentWeek, State.currentDayIndex)}</strong></div>
                <div class="meta-item"><span>✅</span><strong>${completedExercises}/${totalExercises}</strong> exercises</div>
                ${dayCompleted ? '<span class="day-complete-badge">✅ Day Complete</span>' : ''}

                <!-- Weekly Consistency Ring -->
                <div class="consistency-ring" title="Weekly consistency: ${consistency.completed}/${consistency.target} sessions">
                    <svg class="consistency-svg" width="56" height="56" viewBox="0 0 56 56">
                        <circle class="consistency-bg" cx="28" cy="28" r="24"></circle>
                        <circle class="consistency-fill" cx="28" cy="28" r="24" id="consistencyCircle" style="stroke-dashoffset: ${consistencyOffset};"></circle>
                    </svg>
                    <span class="consistency-text">${consistency.completed}/${consistency.target}</span>
                </div>
            </div>
            ${readinessHtml}
        </header>

        ${displayDay.sections.map(section => renderSection(section)).join('')}

        ${!dayCompleted ? `
            <button class="btn btn-primary btn-lg btn-full complete-day-btn" id="completeDayBtn" style="margin-top: var(--space-lg);">
                ✅ Mark Day Complete
            </button>
        ` : ''}

        <!-- Quick Action Buttons -->
        <div class="quick-actions" style="display: flex; flex-wrap: wrap; gap: var(--space-sm); margin-top: var(--space-xl); padding-top: var(--space-lg); border-top: 1px solid var(--border-primary);">
            <button class="btn btn-secondary" id="quickBodyweight" style="flex: 1; min-width: 140px;">⚖️ Log Weight</button>
            <button class="btn btn-secondary" id="quickPainLog" style="flex: 1; min-width: 140px;">🩹 Pain Log</button>
            <button class="btn btn-secondary" id="quickSubstitutions" style="flex: 1; min-width: 140px;">🔄 Substitutions</button>
            <button class="btn btn-secondary" id="quickWeeklySummary" style="flex: 1; min-width: 140px;">📊 Week Summary</button>
            <button class="btn rescue-btn" id="quickRescue" style="flex: 1; min-width: 140px;">🚑 Rescue (10min)</button>
        </div>
    `;

    attachExerciseListeners(day);
    const completeBtn = $('#completeDayBtn');
    if (completeBtn) completeBtn.addEventListener('click', () => markDayComplete(day));

    // Quick action buttons
    $('#quickReadiness')?.addEventListener('click', showReadinessCheckin);
    $('#quickBodyweight')?.addEventListener('click', openBodyweightModal);
    $('#quickPainLog')?.addEventListener('click', openPainLogModal);
    $('#quickSubstitutions')?.addEventListener('click', openSubstitutionsModal);
    $('#quickWeeklySummary')?.addEventListener('click', () => showWeeklySummary(State.currentWeek));
    $('#quickRescue')?.addEventListener('click', () => showRescueWorkoutModal());

    // Auto-celebrate if all exercises done
    if (completedExercises === totalExercises && totalExercises > 0 && !dayCompleted) {
        setTimeout(() => showCelebration(day), 500);
    }
}

function renderSection(section) {
    const exercisesHtml = section.exercises.map((ex, idx) => renderExerciseCard(ex, idx + 1)).join('');
    return `
        <section class="section" data-section-id="${section.id}">
            <header class="section-header">
                <h3 class="section-title"><span class="section-icon" aria-hidden="true">${section.icon}</span>${section.name}</h3>
                <span class="exercise-count">${section.exercises.length} exercises • ~${section.durationMinutes} min</span>
            </header>
            <div class="exercise-list">${exercisesHtml}</div>
        </section>
    `;
}

function getExerciseTimerSetup(exercise) {
    if (!exercise?.timerType) return null;

    const source = exercise.config || exercise.emomConfig || exercise.roundsConfig || exercise.intervalsConfig;
    if (!source || typeof source !== 'object') return null;

    if (exercise.timerType === 'emom') {
        const minutes = Math.floor(Number(source.minutes));
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60) return null;
        return {
            type: 'emom',
            duration: minutes * 60,
            config: { workSeconds: 60, restSeconds: 0, rounds: minutes },
            label: `EMOM • ${minutes} min`
        };
    }

    // Only conditioning-style intervals are exposed here; round-based combat drills stay unlaunched.
    if (exercise.timerType !== 'intervals') return null;
    const workSeconds = Number(source.workSeconds);
    const restSeconds = Number(source.restSeconds);
    const rounds = Math.floor(Number(source.rounds));
    if (!Number.isFinite(workSeconds) || workSeconds <= 0 ||
        !Number.isFinite(restSeconds) || restSeconds < 0 ||
        !Number.isFinite(rounds) || rounds < 1 || rounds > 100) return null;

    return {
        type: exercise.timerType,
        duration: (rounds * workSeconds) + (Math.max(0, rounds - 1) * restSeconds),
        config: { workSeconds, restSeconds, rounds },
        label: `${exercise.timerType === 'rounds' ? 'Rounds' : 'Intervals'} • ${rounds} rounds`
    };
}

function renderExerciseCard(exercise, number) {
    const week = State.currentWeek;
    const dayIndex = State.currentDayIndex;
    const completed = isExerciseCompleted(week, dayIndex, exercise.id);
    const hasRest = Number(exercise.restSeconds) > 0;
    const programTimer = getExerciseTimerSetup(exercise);
    const exerciseKey = getExerciseKey(week, dayIndex, exercise.id);

    // Get last logged reps/weight for display
    const lastLog = getLastLog(exerciseKey);

    return `
        <article class="exercise-card ${completed ? 'completed' : ''}" data-exercise-id="${exercise.id}" data-exercise-key="${exerciseKey}">
            <header class="exercise-card-header">
                <div class="exercise-main">
                    <span class="exercise-number">${number}.</span>
                    <div class="exercise-info">
                        <h4 class="exercise-name">${exercise.name}</h4>
                        <div class="exercise-meta-row">
                            <span class="exercise-sets-reps">${exercise.sets}</span>
                            ${exercise.muscleGroup ? `<span class="exercise-muscle">${exercise.muscleGroup}</span>` : ''}
                        </div>
                        ${lastLog ? `<div class="exercise-meta-row" style="margin-top: 4px; color: var(--accent-info); font-size: 0.7rem;">Last: ${lastLog.reps} reps ${lastLog.weight ? '• ' + lastLog.weight + 'kg' : ''} ${lastLog.rpe ? '• RPE ' + lastLog.rpe : ''}</div>` : ''}
                    </div>
                </div>
                <div class="exercise-actions">
                    ${hasRest ? `
                        <button class="exercise-rest-btn" data-rest-seconds="${exercise.restSeconds}" data-rest-label="${exercise.name} - Rest" aria-label="Start rest timer for ${exercise.name}">
                            ⏱ ${formatTime(exercise.restSeconds)}
                        </button>
                    ` : ''}
                    ${programTimer ? `
                        <button class="exercise-rest-btn exercise-program-timer-btn" data-exercise-id="${exercise.id}" aria-label="Start ${programTimer.label} timer for ${exercise.name}">
                            ▶ ${programTimer.type.toUpperCase()}
                        </button>
                    ` : ''}
                    <button class="btn-icon ${completed ? 'completed' : ''}" data-exercise-key="${exerciseKey}" aria-label="${completed ? 'Mark incomplete' : 'Mark complete'}" aria-pressed="${completed}">
                        <svg class="check-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    </button>
                    <button class="btn-icon" data-youtube="${exercise.youtubeSearch || ''}" data-exercise-name="${exercise.name}" aria-label="Form help for ${exercise.name}" title="Form help">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
                    </button>
                    <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
            </header>
            <div class="exercise-detail-panel" aria-hidden="true">
                <div class="detail-row"><span class="detail-label">Sets & Reps</span><span class="detail-value">${exercise.sets}</span></div>
                ${exercise.reps ? `<div class="detail-row"><span class="detail-label">Target Reps</span><span class="detail-value">${exercise.reps}</span></div>` : ''}
                ${exercise.durationSeconds ? `<div class="detail-row"><span class="detail-label">Duration</span><span class="detail-value">${formatTime(exercise.durationSeconds)}</span></div>` : ''}
                ${exercise.restSeconds ? `<div class="detail-row"><span class="detail-label">Rest Between Sets</span><span class="detail-value">${formatTime(exercise.restSeconds)}</span></div>` : ''}
                <div class="detail-row"><span class="detail-label">Muscle Group</span><span class="detail-value">${exercise.muscleGroup}</span></div>
                <div class="detail-description">${exercise.description}</div>
                ${exercise.notes ? `<div class="detail-notes"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg><span>${exercise.notes}</span></div>` : ''}
                ${exercise.easier ? `<div class="detail-notes" style="background: rgba(34,197,94,0.1); border-color: rgba(34,197,94,0.3); color: var(--accent-success);"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg><span><strong>Easier:</strong> ${exercise.easier}</span></div>` : ''}
                ${exercise.harder ? `<div class="detail-notes" style="background: rgba(249,115,22,0.1); border-color: rgba(249,115,22,0.3); color: var(--accent-secondary);"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg><span><strong>Harder:</strong> ${exercise.harder}</span></div>` : ''}
            </div>
        </article>
    `;
}

function getLastLog(exerciseKey) {
    const sessions = getPreviousExerciseSessions(exerciseKey);
    if (!sessions.length) return null;
    return sessions[0].logs.reduce((latest, log) =>
        !latest || Number(log.timestamp) > Number(latest.timestamp) ? log : latest, null);
}

function attachExerciseListeners(day) {
    // Expand/collapse
    $$('.exercise-card-header').forEach(header => {
        header.addEventListener('click', (e) => {
            if (e.target.closest('.btn-icon, .exercise-rest-btn')) return;
            const card = header.closest('.exercise-card');
            card.classList.toggle('expanded');
        });
    });

    // Programmed timers defined in workout.json.
    $$('.exercise-program-timer-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const exercise = findExercise(State.currentDayIndex, btn.dataset.exerciseId);
            const setup = getExerciseTimerSetup(exercise);
            if (setup) openTimerModal(setup.duration, setup.label, setup.type, setup.config);
        });
    });

    // Rest timer buttons.
    $$('.exercise-rest-btn:not(.exercise-program-timer-btn)').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const seconds = parseInt(btn.dataset.restSeconds, 10);
            const label = btn.dataset.restLabel || 'Rest';
            openTimerModal(seconds, label, 'rest');
        });
    });

    // Checkbox toggle
    $$('.btn-icon[data-exercise-key]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleExerciseComplete(btn.dataset.exerciseKey, btn);
        });
    });

    // YouTube form help
    $$('.btn-icon[data-youtube]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const search = btn.dataset.youtube;
            const name = btn.dataset.exerciseName;
            if (search) openYoutubeModal(name, search);
        });
    });

    // Exercise name click -> detail modal (optional, header already expands)
    $$('.exercise-name').forEach(nameEl => {
        nameEl.addEventListener('click', (e) => {
            if (e.target.closest('.exercise-card-header')) return;
            const card = nameEl.closest('.exercise-card');
            const exerciseId = card.dataset.exerciseId;
            const exercise = findExercise(State.currentDayIndex, exerciseId);
            if (exercise) openExerciseModal(exercise);
        });
    });
}

function findExercise(dayIndex, exerciseId) {
    if (!State.program) return null;
    const day = State.program.schedule[dayIndex];
    if (!day) return null;
    for (const section of day.sections) {
        const ex = section.exercises.find(e => e.id === exerciseId);
        if (ex) return ex;
    }
    return null;
}

function toggleExerciseComplete(exerciseKey, btn) {
    const completed = State.completedExercises.has(exerciseKey);
    if (completed) {
        State.completedExercises.delete(exerciseKey);
        btn.classList.remove('completed');
        btn.setAttribute('aria-pressed', 'false');
    } else {
        State.completedExercises.add(exerciseKey);
        btn.classList.add('completed');
        btn.setAttribute('aria-pressed', 'true');
    }
    saveToStorage('completedExercises', [...State.completedExercises]);
    renderTodayView(); // Re-render to update progress counts
    updateProgressRing();
}

function markDayComplete(day) {
    if (!day) return;
    const dayKey = getDayKey(State.currentWeek, State.currentDayIndex);
    if (State.completedDays.has(dayKey)) return;

    if (!day.isRestDay) {
        const exercises = day.sections.flatMap(section => section.exercises);
        const incomplete = exercises.filter(exercise => {
            const key = getExerciseKey(State.currentWeek, State.currentDayIndex, exercise.id);
            const logs = State.exerciseLogs.get(key);
            return !State.completedExercises.has(key) && !(Array.isArray(logs) && logs.length > 0);
        });
        if (incomplete.length) {
            alert(`Complete or mark all exercises first. ${incomplete.length} of ${exercises.length} are still pending.`);
            return;
        }
    }

    State.completedDays.add(dayKey);
    saveToStorage('completedDays', [...State.completedDays]);
    updateDayTabs();
    updateProgressRing();
    renderTodayView();
    showCelebration(day);
    setTimeout(showProgramCompletion, 250);
}

// ========================================
// WORKOUT MODE (Guided single-exercise flow)
// ========================================
function renderWorkoutMode() {
    const main = $('#mainContent');
    if (!main || !State.program) return;

    // Build exercise queue if not already built
    if (State.workoutMode.exerciseQueue.length === 0) {
        buildWorkoutQueue();
    }

    if (State.workoutMode.currentIndex >= State.workoutMode.exerciseQueue.length) {
        // Workout complete
        main.innerHTML = `
            <div class="workout-mode">
                <div class="workout-header">
                    <span class="workout-day-badge">Workout Complete</span>
                    <div class="workout-exercise-counter">🏆</div>
                    <button class="workout-close-btn" id="exitWorkoutBtn" aria-label="Exit workout mode">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    </button>
                </div>
                <div class="workout-exercise-card" style="text-align: center; padding: var(--space-2xl);">
                    <h3 style="font-size: 2rem; margin-bottom: var(--space-md); color: var(--accent-success);">Workout Complete!</h3>
                    <p style="color: var(--fg-secondary); margin-bottom: var(--space-xl);">Great work. Log your final sets and mark the day complete.</p>
                    <button class="btn btn-primary btn-xl btn-full" id="finishWorkoutBtn">Finish & Log Workout</button>
                </div>
            </div>
        `;
        $('#finishWorkoutBtn')?.addEventListener('click', finishWorkout);
        $('#exitWorkoutBtn')?.addEventListener('click', exitWorkoutMode);
        return;
    }

    const item = State.workoutMode.exerciseQueue[State.workoutMode.currentIndex];
    const { exercise, sectionId, dayIndex, week } = item;
    const exerciseKey = getExerciseKey(week, dayIndex, exercise.id);
    const targetSets = parseTargetSets(exercise.sets);
    const currentSet = State.workoutMode.currentSet;
    const isLastSet = currentSet >= targetSets;
    const isLastExercise = State.workoutMode.currentIndex >= State.workoutMode.exerciseQueue.length - 1 && isLastSet;

    // Get previous session data for this exercise
    const prevLogs = State.exerciseLogs.get(exerciseKey) || [];
    const lastSession = getLastSessionSummary(exerciseKey);

    main.innerHTML = `
        <div class="workout-mode">
            <div class="workout-header">
                <span class="workout-day-badge">Week ${week} • Day ${State.program.schedule[dayIndex].day}</span>
                <div class="workout-exercise-counter">${State.workoutMode.currentIndex + 1} / ${State.workoutMode.exerciseQueue.length}</div>
                <button class="workout-close-btn" id="exitWorkoutBtn" aria-label="Exit workout mode">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>

            <article class="workout-exercise-card">
                <h3 class="workout-exercise-name">${exercise.name}</h3>
                <div class="workout-exercise-sets">${exercise.sets} ${exercise.muscleGroup ? '• ' + exercise.muscleGroup : ''}</div>

                <!-- Set Counter -->
                <div class="set-counter" role="group" aria-label="Set counter">
                    <button class="set-btn" id="setDecrement" aria-label="Previous set" ${currentSet <= 1 ? 'disabled' : ''}>−</button>
                    <div class="set-count" id="setCount" aria-live="polite">${currentSet} / ${targetSets}</div>
                    <button class="set-btn" id="setIncrement" aria-label="Next set" ${isLastSet ? 'disabled' : ''}>+</button>
                </div>

                <!-- Previous Session -->
                ${lastSession ? `
                <div class="prev-session">
                    <div class="prev-session-item"><span class="prev-session-label">Last Reps</span><span class="prev-session-value">${lastSession.avgReps}</span></div>
                    ${lastSession.avgWeight ? `<div class="prev-session-item"><span class="prev-session-label">Last Weight</span><span class="prev-session-value">${lastSession.avgWeight}kg</span></div>` : ''}
                    ${lastSession.avgRPE ? `<div class="prev-session-item"><span class="prev-session-label">Last RPE</span><span class="prev-session-value">${lastSession.avgRPE}</span></div>` : ''}
                    <div class="prev-session-item"><span class="prev-session-label">Sessions</span><span class="prev-session-value">${lastSession.count}</span></div>
                </div>
                ` : ''}

                <!-- Exercise Notes -->
                ${exercise.notes ? `<div class="detail-notes" style="margin-bottom: var(--space-lg);"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg><span>${exercise.notes}</span></div>` : ''}

                <!-- Easier/Harder -->
                <div style="display: flex; gap: var(--space-sm); margin-bottom: var(--space-lg); flex-wrap: wrap;">
                    ${exercise.easier ? `<button class="btn btn-secondary" data-variation="easier" style="flex: 1; min-width: 120px;">📉 Easier: ${exercise.easier}</button>` : ''}
                    ${exercise.harder ? `<button class="btn btn-secondary" data-variation="harder" style="flex: 1; min-width: 120px;">📈 Harder: ${exercise.harder}</button>` : ''}
                </div>

                <!-- Actions -->
                <div class="workout-actions">
                    <div class="workout-main-actions">
                        <button class="btn btn-primary btn-xl" id="startRestBtn" ${Number(exercise.restSeconds) > 0 ? '' : 'disabled'}>
                            ${State.timer.isRunning && State.timer.type === 'rest' ? '⏸ Pause Rest' : `⏱ Start Rest (${formatTime(Number(exercise.restSeconds) || 0)})`}
                        </button>
                        ${getExerciseTimerSetup(exercise) ? '<button class="btn btn-secondary btn-xl" id="startProgramTimerBtn">▶ Start ' + getExerciseTimerSetup(exercise).type.toUpperCase() + '</button>' : ''}
                        <button class="btn btn-success btn-xl" id="logSetBtn">✅ Log Set ${currentSet}</button>
                    </div>
                    <div class="workout-secondary-actions">
                        <button class="btn btn-secondary" id="prevExerciseBtn" ${State.workoutMode.currentIndex === 0 ? 'disabled' : ''}>← Previous</button>
                        <button class="btn btn-primary" id="nextExerciseBtn" ${isLastExercise ? 'disabled' : ''}>Next →</button>
                    </div>
                </div>

                <!-- Log Set Form (hidden by default) -->
                <form class="log-set-form" id="logSetForm" hidden>
                    <div class="form-group">
                        <label for="logReps">Reps</label>
                        <input type="number" id="logReps" name="reps" min="0" max="100" step="1" required autocomplete="off">
                    </div>
                    ${exercise.allowBackpackWeight ? `
                    <div class="form-group">
                        <label for="logWeight">Backpack (kg)</label>
                        <input type="number" id="logWeight" name="weight" min="0" max="50" step="0.5" autocomplete="off">
                    </div>
                    ` : ''}
                    <div class="form-group">
                        <label for="logRPE">RPE (1-10)</label>
                        <input type="number" id="logRPE" name="rpe" min="1" max="10" step="0.5" value="7" autocomplete="off">
                    </div>
                    <button type="submit" class="btn btn-primary btn-lg">Save Set</button>
                    <button type="button" class="btn btn-secondary btn-lg" id="cancelLogBtn">Cancel</button>
                </form>
            </article>
        </div>
    `;

    attachWorkoutModeListeners(exercise, item, targetSets, isLastSet, isLastExercise);
}

function parseTargetSets(setsString) {
    // Extract first number from strings like "4 × 6–8 reps" or "3 × 10–12 reps per side"
    const match = setsString.match(/^(\d+)\s*[×x]/);
    return match ? parseInt(match[1], 10) : 3;
}

function buildWorkoutQueue() {
    State.workoutMode.exerciseQueue = [];
    const day = State.program.schedule[State.currentDayIndex];
    if (!day || day.isRestDay) return;

    day.sections.forEach(section => {
        // Skip warmup/cooldown in guided mode? Include them but without rest timers
        section.exercises.forEach(exercise => {
            State.workoutMode.exerciseQueue.push({
                exercise,
                sectionId: section.id,
                dayIndex: State.currentDayIndex,
                week: State.currentWeek
            });
        });
    });
    State.workoutMode.currentIndex = 0;
    State.workoutMode.currentSet = 1;
}

function getExerciseKeyParts(exerciseKey) {
    const match = /^w(\d+)_d(\d+)_(.+)$/.exec(exerciseKey || '');
    if (!match) return null;
    return { week: Number(match[1]), dayIndex: Number(match[2]), exerciseId: match[3] };
}

function getPreviousExerciseSessions(exerciseKey) {
    const current = getExerciseKeyParts(exerciseKey);
    if (!current) return [];
    const targetExercise = findExercise(current.dayIndex, current.exerciseId);
    if (!targetExercise) return [];
    const currentDate = getDayDate(current.week, current.dayIndex);
    const sessions = [];

    State.exerciseLogs.forEach((logs, key) => {
        if (key === exerciseKey) return;
        const parts = getExerciseKeyParts(key);
        if (!parts) return;
        const otherExercise = findExercise(parts.dayIndex, parts.exerciseId);
        if (!otherExercise) return;
        const sameExercise = targetExercise.progressKey
            ? otherExercise.progressKey === targetExercise.progressKey
            : otherExercise.name === targetExercise.name;
        if (!sameExercise) return;
        const date = getDayDate(parts.week, parts.dayIndex);
        if (date >= currentDate || !Array.isArray(logs) || !logs.length) return;
        sessions.push({ date, logs });
    });
    return sessions.sort((a, b) => b.date.localeCompare(a.date));
}

function getLastSessionSummary(exerciseKey) {
    const sessions = getPreviousExerciseSessions(exerciseKey);
    if (!sessions.length) return null;
    const logs = sessions[0].logs;
    const avgReps = Math.round(logs.reduce((sum, log) => sum + (Number(log.reps) || 0), 0) / logs.length);
    const weighted = logs.filter(log => Number(log.weight) > 0);
    const rated = logs.filter(log => Number(log.rpe) > 0);
    const avgWeight = weighted.length
        ? Math.round(weighted.reduce((sum, log) => sum + Number(log.weight), 0) / weighted.length * 10) / 10
        : null;
    const avgRPE = rated.length
        ? Math.round(rated.reduce((sum, log) => sum + Number(log.rpe), 0) / rated.length * 10) / 10
        : null;
    return { avgReps, avgWeight, avgRPE, count: sessions.length };
}

function attachWorkoutModeListeners(exercise, item, targetSets, isLastSet, isLastExercise) {
    $('#exitWorkoutBtn')?.addEventListener('click', exitWorkoutMode);

    // Set counter
    $('#setDecrement')?.addEventListener('click', () => {
        if (State.workoutMode.currentSet > 1) {
            State.workoutMode.currentSet--;
            updateWorkoutSetDisplay(targetSets);
        }
    });
    $('#setIncrement')?.addEventListener('click', () => {
        if (State.workoutMode.currentSet < targetSets) {
            State.workoutMode.currentSet++;
            updateWorkoutSetDisplay(targetSets);
        }
    });

    // Programmed timer defined by workout.json.
    $('#startProgramTimerBtn')?.addEventListener('click', () => {
        const setup = getExerciseTimerSetup(exercise);
        if (setup) openTimerModal(setup.duration, setup.label, setup.type, setup.config);
    });

    // Rest timer
    $('#startRestBtn')?.addEventListener('click', () => {
        if (exercise.restSeconds) {
            if (State.timer.isRunning && State.timer.type === 'rest') {
                pauseTimer();
                $('#startRestBtn').innerHTML = `⏱ Resume Rest (${formatTime(State.timer.remaining)})`;
            } else if (State.timer.remaining > 0 && State.timer.type === 'rest') {
                resumeTimer();
                $('#startRestBtn').innerHTML = '⏸ Pause Rest';
            } else {
                openTimerModal(exercise.restSeconds, `${exercise.name} - Rest`, 'rest', {}, () => {
                    $('#startRestBtn').innerHTML = `⏱ Start Rest (${formatTime(exercise.restSeconds)})`;
                });
            }
        }
    });

    // Log set
    $('#logSetBtn')?.addEventListener('click', () => showLogForm(exercise));
    $('#cancelLogBtn')?.addEventListener('click', hideLogForm);
    $('#logSetForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        saveSetLog(exercise);
    });

    // Variation buttons
    $$('[data-variation]').forEach(btn => {
        btn.addEventListener('click', () => {
            const variation = btn.dataset.variation;
            const text = variation === 'easier' ? exercise.easier : exercise.harder;
            alert(`${variation === 'easier' ? '📉 Easier' : '📈 Harder'} variation:\n\n${text}`);
        });
    });

    // Navigation
    $('#prevExerciseBtn')?.addEventListener('click', () => navigateWorkout(-1));
    $('#nextExerciseBtn')?.addEventListener('click', () => navigateWorkout(1));
}

function updateWorkoutSetDisplay(targetSets) {
    const setCount = $('#setCount');
    const decBtn = $('#setDecrement');
    const incBtn = $('#setIncrement');
    const logBtn = $('#logSetBtn');

    if (setCount) setCount.textContent = `${State.workoutMode.currentSet} / ${targetSets}`;
    if (decBtn) decBtn.disabled = State.workoutMode.currentSet <= 1;
    if (incBtn) incBtn.disabled = State.workoutMode.currentSet >= targetSets;
    if (logBtn) logBtn.textContent = `✅ Log Set ${State.workoutMode.currentSet}`;
}

function showLogForm(exercise) {
    const form = $('#logSetForm');
    const btn = $('#logSetBtn');
    const repsInput = $('#logReps');
    if (form) form.hidden = false;
    if (btn) btn.hidden = true;
    if (repsInput) repsInput.focus();

    // Pre-fill with last logged values
    const exerciseKey = getExerciseKey(State.currentWeek, State.currentDayIndex, exercise.id);
    const lastLog = getLastLog(exerciseKey);
    if (lastLog) {
        const repsEl = $('#logReps');
        const weightEl = $('#logWeight');
        const rpeEl = $('#logRPE');
        if (repsEl) repsEl.value = lastLog.reps;
        if (exercise.allowBackpackWeight && lastLog.weight && weightEl) weightEl.value = lastLog.weight;
        if (lastLog.rpe && rpeEl) rpeEl.value = lastLog.rpe;
    }
}

function hideLogForm() {
    const form = $('#logSetForm');
    const btn = $('#logSetBtn');
    if (form) form.hidden = true;
    if (btn) btn.hidden = false;
}

function saveSetLog(exercise) {
    const reps = parseInt($('#logReps')?.value, 10);
    const weight = exercise.allowBackpackWeight ? parseFloat($('#logWeight')?.value) || 0 : 0;
    const rpe = parseFloat($('#logRPE')?.value) || 0;
    const exerciseKey = getExerciseKey(State.currentWeek, State.currentDayIndex, exercise.id);

    if (!Number.isInteger(reps) || reps <= 0) { alert('Enter a whole-number rep count above zero'); return; }
    if (rpe < 1 || rpe > 10) { alert('RPE must be between 1 and 10'); return; }
    if (exercise.allowBackpackWeight && (!Number.isFinite(weight) || weight < 0 || weight > 50)) {
        alert('Enter a valid weight between 0 and 50 kg.');
        return;
    }

    const logEntry = {
        reps,
        weight: weight || null,
        rpe: rpe || null,
        timestamp: Date.now(),
        setNum: State.workoutMode.currentSet,
        week: State.currentWeek,
        dayIndex: State.currentDayIndex
    };

    if (!State.exerciseLogs.has(exerciseKey)) State.exerciseLogs.set(exerciseKey, []);
    State.exerciseLogs.get(exerciseKey).push(logEntry);
    saveToStorage('exerciseLogs', Object.fromEntries(State.exerciseLogs));

    hideLogForm();
    renderWorkoutMode(); // Re-render to show updated prev session
}

function navigateWorkout(direction) {
    const { currentIndex, currentSet, exerciseQueue } = State.workoutMode;
    const targetSets = parseTargetSets(exerciseQueue[currentIndex].exercise.sets);
    const isLastSet = currentSet >= targetSets;

    if (direction === 1) {
        if (isLastSet && currentIndex < exerciseQueue.length - 1) {
            State.workoutMode.currentIndex++;
            State.workoutMode.currentSet = 1;
        } else if (!isLastSet) {
            State.workoutMode.currentSet++;
        }
    } else {
        if (currentSet <= 1 && currentIndex > 0) {
            State.workoutMode.currentIndex--;
            const prevTargetSets = parseTargetSets(exerciseQueue[State.workoutMode.currentIndex].exercise.sets);
            State.workoutMode.currentSet = prevTargetSets;
        } else if (currentSet > 1) {
            State.workoutMode.currentSet--;
        }
    }
    stopTimer();
    renderWorkoutMode();
}

function exitWorkoutMode() {
    stopTimer();
    State.workoutMode = { active: false, exerciseQueue: [], currentIndex: 0, currentSet: 1, targetSets: 0, restTimer: null, wakeLock: null };
    switchView(State.lastViewBeforeWorkout || 'today');
}

function finishWorkout() {
    const day = State.program?.schedule?.[State.currentDayIndex];
    exitWorkoutMode();
    if (day) setTimeout(() => markDayComplete(day), 300);
}

// ========================================
// CALENDAR VIEW
// ========================================
function renderCalendarView() {
    const main = $('#mainContent');
    if (!main || !State.program) return;

    const startDate = getProgramStartDate();
    const today = getISODate(new Date());
    const totalWeeks = 12; // Show 12 weeks

    let html = `
        <div class="calendar-view">
            <div class="calendar-header">
                <h2 class="calendar-month">Training Calendar</h2>
                <div class="calendar-nav">
                    <button class="btn btn-secondary" id="calPrevWeek" aria-label="Previous week">← Week</button>
                    <span id="calWeekDisplay" style="font-family: var(--font-mono); font-weight: 600; color: var(--accent-primary);">Week ${State.currentWeek}</span>
                    <button class="btn btn-secondary" id="calNextWeek" aria-label="Next week">Week →</button>
                </div>
            </div>
            <div class="calendar-grid" id="calendarGrid"></div>
        </div>
    `;
    main.innerHTML = html;

    renderCalendarGrid();
    $('#calPrevWeek')?.addEventListener('click', () => changeCalendarWeek(-1));
    $('#calNextWeek')?.addEventListener('click', () => changeCalendarWeek(1));
}

function renderCalendarGrid() {
    const grid = $('#calendarGrid');
    if (!grid) return;

    const startDate = getProgramStartDate();
    const today = getISODate(new Date());
    const weekStartOffset = (State.currentWeek - 1) * 7;
    const weekStartDate = addDays(startDate, weekStartOffset);

    // Day names
    let html = '';
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const firstWeekday = new Date(weekStartDate + 'T00:00:00').getDay();
    for (let i = 0; i < 7; i++) {
        html += `<div class="calendar-day-name">${weekdayNames[(firstWeekday + i) % 7]}</div>`;
    }

    // Days
    for (let i = 0; i < 7; i++) {
        const dayDate = addDays(weekStartDate, i);
        const dayIndex = i;
        const dayData = State.program.schedule[dayIndex];
        const isToday = dayDate === today;
        const isCompleted = isDayCompleted(State.currentWeek, dayIndex);
        const isFuture = dayDate > today;
        const isPast = dayDate < today && !isCompleted;

        html += `
            <div class="calendar-day ${isToday ? 'today' : ''} ${isCompleted ? 'completed' : ''} ${isFuture ? 'future' : ''} ${isPast ? 'missed' : ''}"
                 data-week="${State.currentWeek}" data-day="${dayIndex}" style="cursor: ${isFuture ? 'not-allowed' : 'pointer'};">
                <span class="calendar-day-number">${new Date(dayDate + 'T00:00:00').getDate()}</span>
                ${isCompleted ? '<span class="calendar-day-check">✓</span>' : ''}
                ${dayData ? `<span class="calendar-day-day">${dayData.focus.split(' ')[0]}</span>` : ''}
            </div>
        `;
    }

    grid.innerHTML = html;
    $('#calWeekDisplay').textContent = `Week ${State.currentWeek}`;

    // Click handlers
    $$('.calendar-day:not(.future):not(.empty)').forEach(dayEl => {
        dayEl.addEventListener('click', () => {
            const week = parseInt(dayEl.dataset.week, 10);
            const day = parseInt(dayEl.dataset.day, 10);
            switchDay(day, week);
            switchView('today');
        });
    });
}

function changeCalendarWeek(delta) {
    State.currentWeek = Math.max(1, Math.min(52, State.currentWeek + delta));
    renderCalendarGrid();
}

// ========================================
// HISTORY / PROGRESS VIEW
// ========================================
function renderHistoryView() {
    const main = $('#mainContent');
    if (!main) return;

    const totalWorkouts = [...State.completedDays].filter(key => /^w\d+_d\d+$/.test(key)).length;
    let totalSets = 0;
    let totalReps = 0;
    State.exerciseLogs.forEach(logs => {
        logs.forEach(log => {
            totalSets++;
            totalReps += Number(log.reps) || 0;
        });
    });
    const currentStreak = calculateStreak();

    main.innerHTML = `
        <div class="history-view">
            <h2 style="margin-bottom: var(--space-lg);">History & Progress</h2>
            <div class="history-stats">
                <div class="stat-card"><div class="stat-value">${totalWorkouts}</div><div class="stat-label">Workouts Done</div></div>
                <div class="stat-card"><div class="stat-value">${currentStreak}</div><div class="stat-label">Current Streak</div></div>
                <div class="stat-card"><div class="stat-value">${totalSets}</div><div class="stat-label">Total Sets</div></div>
                <div class="stat-card"><div class="stat-value">${totalReps}</div><div class="stat-label">Total Reps</div></div>
            </div>
            <div class="progress-charts" id="progressCharts"></div>
            <h3 style="margin: var(--space-xl) 0 var(--space-md); font-size: 1rem;">Recent Sessions</h3>
            <div class="history-list" id="historyList"></div>
        </div>
    `;
    renderProgressCharts();
    renderHistoryList();
}

function calculateStreak() {
    // Simple streak: consecutive days with completed workouts from today backwards
    const startDate = getProgramStartDate();
    const today = getISODate(new Date());
    let streak = 0;
    let checkDate = today;

    for (let i = 0; i < 365; i++) {
        const diff = daysBetween(startDate, checkDate);
        if (diff < 0) break;
        const week = Math.floor(diff / 7) + 1;
        const dayIndex = diff % 7;
        if (isDayCompleted(week, dayIndex)) {
            streak++;
            checkDate = addDays(checkDate, -1);
        } else {
            break;
        }
    }
    return streak;
}

function renderProgressCharts() {
    const container = $('#progressCharts');
    if (!container) return;

    // For each tracked exercise, create a mini chart
    const trackedExercises = [
        { key: 'pullups', label: 'Pull-Ups', color: '#ef4444' },
        { key: 'chinups', label: 'Chin-Ups', color: '#f97316' },
        { key: 'diamondPushups', label: 'Diamond Push-Ups', color: '#22c55e' },
        { key: 'explosivePushups', label: 'Explosive Push-Ups', color: '#eab308' },
        { key: 'bulgarianSplitSquats', label: 'Bulgarian Split Squats', color: '#3b82f6' },
        { key: 'overheadPress', label: 'Overhead Press', color: '#a855f7' }
    ];

    let html = '';
    trackedExercises.forEach(ex => {
        const data = getProgressData(ex.key);
        if (data.length === 0) return;

        html += `
            <div class="chart-card">
                <div class="chart-title">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 20V10M12 20V4M6 20v-6"></path></svg>
                    ${ex.label}
                </div>
                <canvas class="chart-canvas" id="chart-${ex.key}" width="400" height="200"></canvas>
            </div>
        `;
    });
    container.innerHTML = html;

    // Draw charts
    trackedExercises.forEach(ex => {
        const data = getProgressData(ex.key);
        if (data.length > 0) drawChart(`chart-${ex.key}`, data, ex.color);
    });
}

function getProgressData(progressKey) {
    const weeklyData = new Map();

    State.exerciseLogs.forEach((logs, key) => {
        const parsed = /^w(\d+)_d(\d+)_(.+)$/.exec(key);
        if (!parsed) return;
        const weekFromKey = Number(parsed[1]);
        const dayIndex = Number(parsed[2]);
        const exercise = findExercise(dayIndex, parsed[3]);
        if (!exercise || exercise.progressKey !== progressKey) return;

        logs.forEach(log => {
            const week = Number(log.week) || weekFromKey;
            const reps = Number(log.reps);
            if (!Number.isFinite(week) || !Number.isFinite(reps)) return;
            if (!weeklyData.has(week)) weeklyData.set(week, { reps: [], weights: [], sets: 0 });
            const entry = weeklyData.get(week);
            entry.reps.push(reps);
            const weight = Number(log.weight);
            if (Number.isFinite(weight) && weight > 0) entry.weights.push(weight);
            entry.sets++;
        });
    });

    return [...weeklyData.entries()].map(([week, data]) => ({
        week,
        avgReps: Math.round(data.reps.reduce((a, b) => a + b, 0) / data.reps.length * 10) / 10,
        maxReps: Math.max(...data.reps),
        avgWeight: data.weights.length
            ? Math.round(data.weights.reduce((a, b) => a + b, 0) / data.weights.length * 10) / 10
            : 0,
        sets: data.sets
    })).sort((a, b) => a.week - b.week);
}

function findExerciseByProgressKey(progressKey) {
    if (!State.program) return null;
    for (const day of State.program.schedule) {
        for (const section of day.sections) {
            for (const ex of section.exercises) {
                if (ex.progressKey === progressKey) return ex;
            }
        }
    }
    return null;
}

function drawChart(canvasId, data, color) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const padding = 40;

    ctx.clearRect(0, 0, w, h);

    if (data.length < 2) {
        // Single point
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(w/2, h/2, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#71717a'; // --fg-secondary
        ctx.font = '12px JetBrains Mono';
        ctx.textAlign = 'center';
        ctx.fillText(`Week ${data[0].week}: ${data[0].avgReps} reps`, w/2, h/2 + 30);
        return;
    }

    // Find min/max
    const weeks = data.map(d => d.week);
    const values = data.map(d => d.avgReps);
    const minWeek = Math.min(...weeks), maxWeek = Math.max(...weeks);
    const minVal = Math.min(...values), maxVal = Math.max(...values);
    const valRange = maxVal - minVal || 1;

    // Axes
    ctx.strokeStyle = '#3f3f46';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding, padding);
    ctx.lineTo(padding, h - padding);
    ctx.lineTo(w - padding, h - padding);
    ctx.stroke();

    // Grid lines
    ctx.strokeStyle = '#27272a';
    for (let i = 1; i < 5; i++) {
        const y = padding + (h - 2*padding) * i / 4;
        ctx.beginPath();
        ctx.moveTo(padding, y);
        ctx.lineTo(w - padding, y);
        ctx.stroke();
    }

    // Line
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    data.forEach((d, i) => {
        const x = padding + (w - 2*padding) * (d.week - minWeek) / (maxWeek - minWeek || 1);
        const y = h - padding - (h - 2*padding) * (d.avgReps - minVal) / valRange;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Points
    ctx.fillStyle = color;
    data.forEach(d => {
        const x = padding + (w - 2*padding) * (d.week - minWeek) / (maxWeek - minWeek || 1);
        const y = h - padding - (h - 2*padding) * (d.avgReps - minVal) / valRange;
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
    });

    // Labels
    ctx.fillStyle = '#71717a';
    ctx.font = '11px JetBrains Mono';
    ctx.textAlign = 'center';
    data.forEach(d => {
        const x = padding + (w - 2*padding) * (d.week - minWeek) / (maxWeek - minWeek || 1);
        ctx.fillText(`W${d.week}`, x, h - padding + 18);
    });
    ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
        const val = minVal + valRange * (4-i) / 4;
        const y = padding + (h - 2*padding) * i / 4;
        ctx.fillText(Math.round(val).toString(), padding - 8, y + 4);
    }
}

function renderHistoryList() {
    const list = $('#historyList');
    if (!list) return;

    const sessions = new Map();
    State.exerciseLogs.forEach((logs, key) => {
        const parsed = /^w(\d+)_d(\d+)_(.+)$/.exec(key);
        if (!parsed) return;
        const week = Number(parsed[1]);
        const dayIndex = Number(parsed[2]);
        const sessionKey = `w${week}_d${dayIndex}`;
        if (!sessions.has(sessionKey)) {
            sessions.set(sessionKey, {
                week, dayIndex, date: getDayDate(week, dayIndex), exercises: []
            });
        }
        logs.forEach(log => sessions.get(sessionKey).exercises.push({
            ...log,
            week: Number(log.week) || week,
            dayIndex: Number.isInteger(log.dayIndex) ? log.dayIndex : dayIndex,
            exerciseId: parsed[3]
        }));
    });

    const sortedSessions = [...sessions.values()]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 20);

    if (sortedSessions.length === 0) {
        list.innerHTML = '<div class="empty-state" style="min-height: 20vh;"><p class="empty-message">No workout history yet. Start your first workout!</p></div>';
        return;
    }

    list.innerHTML = sortedSessions.map(session => {
        const dayData = State.program.schedule[session.dayIndex];
        const totalSets = session.exercises.length;
        const totalReps = session.exercises.reduce((sum, log) => sum + (Number(log.reps) || 0), 0);
        const duration = Math.round(totalSets * 2.5);
        return `
            <article class="history-day">
                <header class="history-day-header">
                    <div>
                        <div class="history-day-date">${formatDateFull(session.date)}</div>
                        <div class="history-day-focus">${dayData?.focus || 'Workout'}</div>
                    </div>
                    <div style="text-align: right;">
                        <div class="history-day-complete">${totalSets} sets • ${totalReps} reps</div>
                        <div style="font-size: 0.7rem; color: var(--fg-muted);">~${duration} min</div>
                    </div>
                </header>
                <div class="history-day-exercises">
                    ${session.exercises.map(log => {
                        const exercise = findExerciseByLog(log);
                        return `
                            <div class="history-exercise">
                                <span class="history-exercise-name">${exercise?.name || 'Exercise'}</span>
                                <span class="history-exercise-sets">${log.reps} reps ${log.weight ? '• ' + log.weight + 'kg' : ''} ${log.rpe ? '• RPE ' + log.rpe : ''}</span>
                            </div>
                        `;
                    }).join('')}
                </div>
            </article>
        `;
    }).join('');
}

function findExerciseByLog(log) {
    if (!State.program || !log) return null;
    const dayIndex = Number(log.dayIndex);
    if (!Number.isInteger(dayIndex) || !log.exerciseId) return null;
    return findExercise(dayIndex, log.exerciseId);
}

// ========================================
// SETTINGS VIEW
// ========================================
function renderSettingsView() {
    const main = $('#mainContent');
    if (!main) return;

    main.innerHTML = `
        <div class="settings-view" style="max-width: 500px; margin: 0 auto;">
            <h2 style="margin-bottom: var(--space-xl);">Settings</h2>

            <div class="settings-content">
                <div class="settings-section">
                    <h3>Program</h3>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Start Date</span>
                            <span class="setting-desc">When did/will you start Week 1?</span>
                        </div>
                        <div class="select-wrap">
                            <input type="date" id="settingStartDate" class="btn btn-secondary" style="padding: var(--space-sm) var(--space-md); font-family: var(--font-mono);" value="${State.settings.startDate || '2027-01-01'}">
                        </div>
                    </div>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Daily Readiness Check-in</span>
                            <span class="setting-desc">Ask how you're feeling each morning</span>
                        </div>
                        <label class="toggle"><input type="checkbox" id="settingReadiness" ${State.settings.showReadinessCheckin ? 'checked' : ''}><span class="toggle-slider"></span></label>
                    </div>
                </div>

                <div class="settings-section">
                    <h3>Timers & Feedback</h3>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Sound</span>
                            <span class="setting-desc">Play completion sounds</span>
                        </div>
                        <label class="toggle"><input type="checkbox" id="settingSound" ${State.settings.soundEnabled ? 'checked' : ''}><span class="toggle-slider"></span></label>
                    </div>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Vibration</span>
                            <span class="setting-desc">Haptic feedback on timer complete</span>
                        </div>
                        <label class="toggle"><input type="checkbox" id="settingVibration" ${State.settings.vibrationEnabled ? 'checked' : ''}><span class="toggle-slider"></span></label>
                    </div>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Screen Wake Lock</span>
                            <span class="setting-desc">Keep screen on during timers</span>
                        </div>
                        <label class="toggle"><input type="checkbox" id="settingWakeLock" ${State.settings.wakeLockEnabled ? 'checked' : ''}><span class="toggle-slider"></span></label>
                    </div>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Daily Reminder</span>
                            <span class="setting-desc">Get notified at workout time</span>
                        </div>
                        <label class="toggle"><input type="checkbox" id="settingReminder" ${State.settings.dailyReminderEnabled ? 'checked' : ''}><span class="toggle-slider"></span></label>
                    </div>
                    <div class="setting-row" id="reminderTimeRow" style="${State.settings.dailyReminderEnabled ? '' : 'display:none;'}">
                        <div class="setting-label">
                            <span class="setting-title">Reminder Time</span>
                            <span class="setting-desc">When to notify you</span>
                        </div>
                        <input type="time" id="settingReminderTime" class="btn btn-secondary" style="padding: var(--space-sm) var(--space-md); font-family: var(--font-mono);" value="${State.settings.dailyReminderTime || '07:00'}">
                    </div>
                </div>

                <div class="settings-section">
                    <h3>Tracking</h3>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Bodyweight Unit</span>
                            <span class="setting-desc">kg or lbs</span>
                        </div>
                        <div class="select-wrap">
                            <select id="settingBodyweightUnit" class="btn btn-secondary" style="padding: var(--space-sm) var(--space-md); font-family: var(--font-mono);">
                                <option value="kg" ${State.settings.bodyweightUnit === 'kg' ? 'selected' : ''}>Kilograms (kg)</option>
                                <option value="lbs" ${State.settings.bodyweightUnit === 'lbs' ? 'selected' : ''}>Pounds (lbs)</option>
                            </select>
                        </div>
                    </div>
                </div>

                <div class="settings-section">
                    <h3>Data</h3>
                    <div class="backup-btns" style="display: flex; flex-direction: column; gap: var(--space-sm);">
                        <button class="btn btn-primary" id="btnExport">📤 Export Progress (JSON)</button>
                        <button class="btn btn-secondary" id="btnImport">📥 Import Progress</button>
                        <button class="btn btn-danger" id="btnResetAll">🗑️ Reset All Data</button>
                    </div>
                    <div class="backup-info" id="storageInfo"></div>
                </div>

                <div class="settings-section">
                    <h3>Quick Actions</h3>
                    <div class="backup-btns" style="display: flex; flex-direction: column; gap: var(--space-sm);">
                        <button class="btn btn-secondary" id="btnBodyweight">⚖️ Bodyweight Log</button>
                        <button class="btn btn-secondary" id="btnPainLog">🩹 Pain & Injury Log</button>
                        <button class="btn btn-secondary" id="btnSubstitutions">🔄 Exercise Substitutions</button>
                        <button class="btn btn-secondary" id="btnWeeklySummary">📊 Weekly Summary</button>
                    </div>
                </div>

                <div class="settings-section">
                    <h3>Safety Rules</h3>
                    <div style="font-size: 0.85rem; color: var(--fg-secondary); line-height: 1.8;">
                        ${State.program?.program?.safetyRules?.map(rule => `<div>• ${rule}</div>`).join('') || ''}
                    </div>
                </div>
            </div>
        </div>
    `;

    // Event listeners
    $('#settingStartDate')?.addEventListener('change', (e) => {
        if (e.target.value && Number.isNaN(new Date(e.target.value + 'T00:00:00').getTime())) {
            alert('Please select a valid start date.');
            e.target.value = State.settings.startDate || '2027-01-01';
            return;
        }
        State.settings.startDate = e.target.value || '2027-01-01';
        saveToStorage('settings', State.settings);
        const current = getCurrentWeekAndDay();
        State.currentWeek = current.week;
        State.currentDayIndex = current.dayIndex;
        initializePeriodization();
        renderDayTabs();
        updateCurrentDateDisplay();
        updateProgressRing();
        switchView('today');
    });

    $('#settingReadiness')?.addEventListener('change', (e) => {
        State.settings.showReadinessCheckin = e.target.checked;
        saveToStorage('settings', State.settings);
    });

    $('#settingSound')?.addEventListener('change', (e) => {
        State.settings.soundEnabled = e.target.checked;
        saveToStorage('settings', State.settings);
    });

    $('#settingVibration')?.addEventListener('change', (e) => {
        State.settings.vibrationEnabled = e.target.checked;
        saveToStorage('settings', State.settings);
    });

    $('#settingWakeLock')?.addEventListener('change', (e) => {
        State.settings.wakeLockEnabled = e.target.checked;
        saveToStorage('settings', State.settings);
    });

    $('#settingReminder')?.addEventListener('change', (e) => {
        State.settings.dailyReminderEnabled = e.target.checked;
        saveToStorage('settings', State.settings);
        $('#reminderTimeRow').style.display = e.target.checked ? '' : 'none';
        if (e.target.checked) setupDailyReminder({ requestPermission: true });
        else if (window.reminderTimeout) clearTimeout(window.reminderTimeout);
    });

    $('#settingReminderTime')?.addEventListener('change', (e) => {
        State.settings.dailyReminderTime = e.target.value;
        saveToStorage('settings', State.settings);
        if (State.settings.dailyReminderEnabled) setupDailyReminder();
    });

    $('#settingBodyweightUnit')?.addEventListener('change', (e) => {
        State.settings.bodyweightUnit = e.target.value;
        saveToStorage('settings', State.settings);
    });

    $('#btnExport')?.addEventListener('click', exportProgress);
    $('#btnImport')?.addEventListener('click', () => $('#importFile')?.click());
    $('#btnResetAll')?.addEventListener('click', resetAllData);

    $('#btnBodyweight')?.addEventListener('click', openBodyweightModal);
    $('#btnPainLog')?.addEventListener('click', openPainLogModal);
    $('#btnSubstitutions')?.addEventListener('click', openSubstitutionsModal);
    $('#btnWeeklySummary')?.addEventListener('click', () => showWeeklySummary(State.currentWeek));

    // Hidden file input for import
    if (!$('#importFile')) {
        const input = document.createElement('input');
        input.type = 'file';
        input.id = 'importFile';
        input.accept = '.json';
        input.hidden = true;
        input.addEventListener('change', importProgress);
        document.body.appendChild(input);
    }

    updateStorageInfo();
}

function updateStorageInfo() {
    const info = $('#storageInfo');
    if (!info) return;
    const logsCount = State.exerciseLogs.size;
    const completedCount = [...State.completedDays].filter(key => /^w\d+_d\d+$/.test(key)).length;
    const exercisesCount = State.completedExercises.size;
    info.textContent = `Stored: ${completedCount} days, ${exercisesCount} exercises checked, ${logsCount} exercises with logs.`;
}

function exportProgress() {
    const data = {
        version: 3,
        schemaVersion: STORAGE_VERSION,
        exportedAt: new Date().toISOString(),
        settings: State.settings,
        completedDays: [...State.completedDays],
        completedExercises: [...State.completedExercises],
        exerciseLogs: Object.fromEntries(State.exerciseLogs),
        sessionHistory: State.sessionHistory,
        bodyweightLogs: Object.fromEntries(State.bodyweightLogs),
        painLogs: Object.fromEntries(State.painLogs),
        readinessLogs: Object.fromEntries(State.readinessLogs),
        periodization: State.periodization,
        adherence: State.adherence,
        deviceId: State.deviceId || null
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fighter-workout-backup-${getISODate(new Date())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importProgress(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
        if (file.size > 10 * 1024 * 1024) throw new Error('Backup file is too large (10 MB limit).');
        const data = JSON.parse(await file.text());
        const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
        const requireRecord = (value, name) => {
            if (!isRecord(value)) throw new Error(`Backup field "${name}" must be an object.`);
            return value;
        };
        const optionalRecord = (value, name) => {
            if (value === undefined || value === null) return {};
            return requireRecord(value, name);
        };
        const requireStringArray = (value, name) => {
            if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) {
                throw new Error(`Backup field "${name}" must be an array of strings.`);
            }
            return value;
        };

        if (!isRecord(data) || ![2, 3].includes(data.version)) {
            throw new Error('Unsupported or invalid backup format.');
        }
        const backupSettings = requireRecord(data.settings, 'settings');
        const nextCompletedDays = requireStringArray(data.completedDays, 'completedDays');
        const nextCompletedExercises = requireStringArray(data.completedExercises, 'completedExercises');
        const nextSessionHistory = Array.isArray(data.sessionHistory) ? data.sessionHistory : null;
        if (!nextSessionHistory) throw new Error('Backup field "sessionHistory" must be an array.');

        const nextExerciseLogs = requireRecord(data.exerciseLogs, 'exerciseLogs');
        for (const [key, logs] of Object.entries(nextExerciseLogs)) {
            if (!/^w\d+_d\d+_.+$/.test(key) || !Array.isArray(logs)) {
                throw new Error(`Invalid exercise log entry: ${key}`);
            }
            for (const log of logs) {
                if (!isRecord(log) || !Number.isFinite(Number(log.reps)) || Number(log.reps) < 0) {
                    throw new Error(`Invalid set log in ${key}`);
                }
                if (log.timestamp !== undefined && !Number.isFinite(Number(log.timestamp))) {
                    throw new Error(`Invalid timestamp in ${key}`);
                }
            }
        }

        const bodyweightLogs = optionalRecord(data.bodyweightLogs, 'bodyweightLogs');
        const painLogs = optionalRecord(data.painLogs, 'painLogs');
        const readinessLogs = optionalRecord(data.readinessLogs, 'readinessLogs');
        const periodization = data.periodization == null
            ? State.periodization
            : requireRecord(data.periodization, 'periodization');
        const adherence = data.adherence == null
            ? State.adherence
            : requireRecord(data.adherence, 'adherence');

        const nextSettings = { ...State.settings, ...backupSettings };
        if (nextSettings.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextSettings.startDate)) {
            throw new Error('Backup contains an invalid program start date.');
        }
        if (data.deviceId !== undefined && data.deviceId !== null && typeof data.deviceId !== 'string') {
            throw new Error('Backup contains an invalid device ID.');
        }

        const imported = {
            schemaVersion: STORAGE_VERSION,
            settings: nextSettings,
            completedDays: nextCompletedDays,
            completedExercises: nextCompletedExercises,
            exerciseLogs: nextExerciseLogs,
            sessionHistory: nextSessionHistory,
            bodyweightLogs,
            painLogs,
            readinessLogs,
            periodization,
            adherence,
            deviceId: data.deviceId || State.deviceId
        };

        // The storage layer replaces the state atomically; in-memory state changes only after commit.
        await StorageManager.importFullState(imported);
        State.settings = nextSettings;
        State.completedDays = new Set(nextCompletedDays);
        State.completedExercises = new Set(nextCompletedExercises);
        State.exerciseLogs = new Map(Object.entries(nextExerciseLogs));
        State.sessionHistory = nextSessionHistory;
        State.bodyweightLogs = new Map(Object.entries(bodyweightLogs));
        State.painLogs = new Map(Object.entries(painLogs));
        State.readinessLogs = new Map(Object.entries(readinessLogs));
        State.periodization = periodization;
        State.adherence = adherence;
        State.deviceId = imported.deviceId;

        const current = getCurrentWeekAndDay();
        State.currentWeek = current.week;
        State.currentDayIndex = current.dayIndex;
        State.currentView = 'today';
        initializePeriodization();
        renderDayTabs();
        switchView('today');
        updateProgressRing();
        updateDayTabs();
        alert('Progress imported successfully!');
    } catch (error) {
        alert('Import failed: ' + (error?.message || 'Invalid backup file.'));
    } finally {
        e.target.value = '';
    }
}

async function resetAllData() {
    if (!confirm('⚠️ This will DELETE ALL your workout progress. Are you sure?')) return;
    if (!confirm('Last chance! This cannot be undone. Continue?')) return;
    try {
        stopTimer();
        await StorageManager.clearAll();
        if (window.reminderTimeout) clearTimeout(window.reminderTimeout);
        State.completedDays = new Set();
        State.completedExercises = new Set();
        State.exerciseLogs = new Map();
        State.sessionHistory = [];
        State.bodyweightLogs = new Map();
        State.painLogs = new Map();
        State.readinessLogs = new Map();
        State.periodization = {
            currentBlock: 1, currentWeekInBlock: 1, blockHistory: [],
            autoDeloadEnabled: true, progressionMode: 'auto'
        };
        State.adherence = {
            weeklyTargetSessions: 4, minEffectiveDose: true, streakType: 'weekly',
            currentWeekSessions: 0, weekStartDate: null, rescueWorkoutsCompleted: 0
        };
        State.settings = {
            reducedMotion: prefersReducedMotion(),
            soundEnabled: true, vibrationEnabled: true, wakeLockEnabled: true,
            startDate: '2027-01-01', theme: 'dark',
            dailyReminderEnabled: false, dailyReminderTime: '07:00',
            showReadinessCheckin: true, bodyweightUnit: 'kg',
            autoDeloadEnabled: true, weeklyTargetSessions: 4, showBlockProgress: true
        };
        State.deviceId = generateId('device');
        State.workoutMode = {
            active: false, exerciseQueue: [], currentIndex: 0, currentSet: 1,
            targetSets: 0, restTimer: null, wakeLock: null
        };
        State.currentView = 'today';
        const current = getCurrentWeekAndDay();
        State.currentWeek = current.week;
        State.currentDayIndex = current.dayIndex;
        initializePeriodization();
        alert('All workout data has been reset.');
        location.reload();
    } catch (error) {
        console.error('[Reset] Could not clear workout data:', error);
        alert('Reset failed. Please retry; data may not have been fully cleared.');
    }
}

// ========================================
// MODALS
// ========================================
function openTimerModal(seconds, label, type = 'rest', config = {}, onComplete) {
    const modal = $('#timerModal');
    if (!modal) return;
    const duration = Number(seconds);
    if (!Number.isFinite(duration) || duration <= 0) return;

    stopTimer();
    State.timer = {
        interval: null, startTime: 0, targetDuration: duration * 1000,
        elapsedMs: 0, remaining: duration, isRunning: false, type,
        config: { ...(config || {}) },
        roundState: { current: 1, total: Number(config?.rounds) || 1, phase: 'work' },
        onTick: null, onPhaseChange: null, onComplete: null
    };

    $('#timerTitle').textContent = label;
    const presetsEl = $('#timerPresets');
    presetsEl.hidden = type !== 'rest';
    const presets = [30, 60, 90, 120, 180, 240, 300];
    presetsEl.innerHTML = presets.map(time => `
        <button class="timer-preset-btn ${time === duration ? 'active' : ''}" data-seconds="${time}">${formatTime(time)}</button>
    `).join('');

    $$('#timerPresets .timer-preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            $$('#timerPresets .timer-preset-btn').forEach(item => item.classList.remove('active'));
            btn.classList.add('active');
            const nextDuration = Number(btn.dataset.seconds);
            resetTimer();
            State.timer.targetDuration = nextDuration * 1000;
            State.timer.remaining = nextDuration;
            updateTimerDisplay();
        });
    });

    const startButton = $('#timerStart');
    const showStart = () => {
        startButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><span>Start</span>';
    };
    const showPause = () => {
        startButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg><span>Pause</span>';
    };

    startButton.onclick = () => {
        if (State.timer.isRunning) {
            pauseTimer();
            startButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><span>Resume</span>';
            return;
        }
        if (State.timer.elapsedMs > 0) {
            resumeTimer();
            if (State.timer.isRunning) showPause();
            return;
        }
        startTimer({
            duration: State.timer.targetDuration / 1000,
            type,
            config,
            onComplete: () => {
                showStart();
                if (typeof onComplete === 'function') onComplete();
            }
        });
        if (State.timer.isRunning) showPause();
    };

    $('#timerPause').onclick = () => {
        if (State.timer.isRunning) {
            pauseTimer();
            startButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><span>Resume</span>';
        } else {
            resumeTimer();
            if (State.timer.isRunning) showPause();
        }
    };
    $('#timerReset').onclick = () => {
        resetTimer();
        showStart();
    };
    $('#closeTimer').onclick = () => {
        stopTimer();
        closeModal('timerModal');
    };

    showStart();
    updateTimerDisplay();
    modal.hidden = false;
    setTimeout(() => $('#timerStart')?.focus(), 100);
}

function openExerciseModal(exercise) {
    const modal = $('#exerciseModal');
    if (!modal) return;

    $('#exerciseModalTitle').textContent = exercise.name;
    $('#exerciseDetailContent').innerHTML = `
        <div class="exercise-detail" style="padding: 0;">
            <div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Sets & Reps</span><span class="detail-value">${exercise.sets}</span></div>
            ${exercise.reps ? `<div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Target Reps</span><span class="detail-value">${exercise.reps}</span></div>` : ''}
            ${exercise.durationSeconds ? `<div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Duration</span><span class="detail-value">${formatTime(exercise.durationSeconds)}</span></div>` : ''}
            ${exercise.restSeconds ? `<div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Rest Between Sets</span><span class="detail-value">${formatTime(exercise.restSeconds)}</span></div>` : ''}
            <div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Muscle Group</span><span class="detail-value">${exercise.muscleGroup}</span></div>
            <div class="detail-description" style="padding: var(--space-lg) 0; border: none;">${exercise.description}</div>
            ${exercise.notes ? `<div class="detail-notes" style="margin-top: var(--space-lg);"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg><span>${exercise.notes}</span></div>` : ''}
            ${exercise.easier ? `<div class="detail-notes" style="background: rgba(34,197,94,0.1); border-color: rgba(34,197,94,0.3); color: var(--accent-success); margin-top: var(--space-md);"><strong>Easier:</strong> ${exercise.easier}</div>` : ''}
            ${exercise.harder ? `<div class="detail-notes" style="background: rgba(249,115,22,0.1); border-color: rgba(249,115,22,0.3); color: var(--accent-secondary); margin-top: var(--space-md);"><strong>Harder:</strong> ${exercise.harder}</div>` : ''}
            ${exercise.restSeconds ? `<button class="btn btn-primary" style="width:100%; margin-top: var(--space-lg);" id="startRestFromModal">⏱ Start Rest Timer (${formatTime(exercise.restSeconds)})</button>` : ''}
        </div>
    `;

    $('#startRestFromModal')?.addEventListener('click', () => {
        closeModal('exerciseModal');
        openTimerModal(exercise.restSeconds, `${exercise.name} - Rest`, 'rest');
    });

    $('#closeExerciseModal').onclick = () => closeModal('exerciseModal');
    modal.hidden = false;
    setTimeout(() => $('#closeExerciseModal')?.focus(), 100);
}

function openYoutubeModal(exerciseName, searchQuery) {
    const modal = $('#youtubeModal');
    if (!modal) return;

    $('#youtubeTitle').textContent = `${exerciseName} — Form Help`;
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery + ' form tutorial')}`;
    $('#youtubeContent').innerHTML = `
        <a class="youtube-link" href="${url}" target="_blank" rel="noopener noreferrer">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M22.54 6.42a2.78 2.78 0 00-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 00-1.94 2A29 29 0 00.5 11.98a29 29 0 000 4.04A2.78 2.78 0 003.06 19.54C6.92 20 12 20 12 20s5.08 0 8.6-.46a2.78 2.78 0 001.94-2 29 29 0 000-4.04A29 29 0 0022.54 6.42z"></path><polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02"></polygon></svg>
            <div class="youtube-link-info">
                <div class="youtube-link-title">Search YouTube: "${searchQuery} form tutorial"</div>
                <div class="youtube-link-desc">Opens in new tab • Results filtered for technique videos</div>
            </div>
        </a>
        <p style="font-size: 0.8rem; color: var(--fg-muted); margin-top: var(--space-md);">We don't store or recommend specific videos. Search results show current best tutorials.</p>
    `;

    $('#closeYoutube').onclick = () => closeModal('youtubeModal');
    modal.hidden = false;
    setTimeout(() => $('#closeYoutube')?.focus(), 100);
}

function showCelebration(day) {
    const modal = $('#celebrationModal');
    if (!modal) return;

    const totalExercises = day.sections.flatMap(s => s.exercises).length;
    const totalMinutes = day.sections.reduce((sum, s) => sum + s.durationMinutes, 0);

    $('#celebrationMessage').textContent = `You crushed ${day.focus}!`;
    $('#celebrationStats').innerHTML = `
        <div class="celebration-stat"><span class="celebration-stat-value">${totalExercises}</span><span class="celebration-stat-label">Exercises</span></div>
        <div class="celebration-stat"><span class="celebration-stat-value">${totalMinutes}</span><span class="celebration-stat-label">Minutes</span></div>
    `;

    $('#celebrationClose').onclick = () => {
        closeModal('celebrationModal');
        // Don't auto-mark day complete here - let user decide
    };

    modal.hidden = false;
    vibrate([100, 50, 100, 50, 200]);
    setTimeout(() => $('#celebrationClose')?.focus(), 100);
}

function closeModal(modalId) {
    const modal = $(`#${modalId}`);
    if (modal) modal.hidden = true;
    if (modalId === 'timerModal') stopTimer();
}

function closeAllModals() {
    $$('.modal-overlay').forEach(m => m.hidden = true);
    stopTimer();
}

// ========================================
// NEW FEATURE: Daily Readiness Check-in
// ========================================
function showReadinessCheckin() {
    const modal = $('#readinessModal');
    if (!modal) return;

    const today = getISODate(new Date());
    const existing = getReadinessLog(today);

    $('#readinessContent').innerHTML = `
        <form id="readinessForm" style="display: flex; flex-direction: column; gap: var(--space-lg);">
            <p style="color: var(--fg-secondary); font-size: 0.9rem;">How are you feeling today? This helps adjust training intensity.</p>
            
            <div class="form-group">
                <label>Sleep Duration</label>
                <div style="display: flex; gap: var(--space-sm);">
                    <input type="number" id="rdSleepHours" name="sleepHours" min="0" max="12" step="0.5" value="${existing?.sleepHours || ''}" placeholder="Hours" style="flex: 1;" required>
                    <input type="number" id="rdSleepMins" name="sleepMins" min="0" max="45" step="15" value="${existing?.sleepMins || '0'}" placeholder="Mins" style="width: 80px;">
                </div>
            </div>

            <div class="form-group">
                <label for="rdSleepQuality">Sleep Quality (1-10)</label>
                <input type="range" id="rdSleepQuality" name="sleepQuality" min="1" max="10" value="${existing?.sleepQuality || 7}" class="range-input" oninput="document.getElementById('rdSleepQualityValue').textContent = this.value">
                <div style="text-align: right; font-family: var(--font-mono); color: var(--accent-primary);"><span id="rdSleepQualityValue">${existing?.sleepQuality || 7}</span>/10</div>
            </div>

            <div class="form-group">
                <label for="rdSoreness">Muscle Soreness (1-10)</label>
                <input type="range" id="rdSoreness" name="soreness" min="1" max="10" value="${existing?.soreness || 3}" class="range-input" oninput="document.getElementById('rdSorenessValue').textContent = this.value">
                <div style="text-align: right; font-family: var(--font-mono); color: var(--accent-warning);"><span id="rdSorenessValue">${existing?.soreness || 3}</span>/10 <span style="color: var(--fg-muted); font-size: 0.7rem;">(1=Fresh, 10=Very Sore)</span></div>
            </div>

            <div class="form-group">
                <label for="rdEnergy">Energy Level (1-10)</label>
                <input type="range" id="rdEnergy" name="energy" min="1" max="10" value="${existing?.energy || 7}" class="range-input" oninput="document.getElementById('rdEnergyValue').textContent = this.value">
                <div style="text-align: right; font-family: var(--font-mono); color: var(--accent-info);"><span id="rdEnergyValue">${existing?.energy || 7}</span>/10</div>
            </div>

            <div class="form-group">
                <label for="rdMood">Mood / Motivation (1-10)</label>
                <input type="range" id="rdMood" name="mood" min="1" max="10" value="${existing?.mood || 7}" class="range-input" oninput="document.getElementById('rdMoodValue').textContent = this.value">
                <div style="text-align: right; font-family: var(--font-mono); color: var(--accent-success);"><span id="rdMoodValue">${existing?.mood || 7}</span>/10</div>
            </div>

            <div class="form-group">
                <label for="rdNotes">Notes (optional)</label>
                <textarea id="rdNotes" name="notes" rows="3" placeholder="Any aches, stress, excitement...">${existing?.notes || ''}</textarea>
            </div>

            <div style="display: flex; gap: var(--space-sm);">
                <button type="submit" class="btn btn-primary btn-lg" style="flex: 1;">Save Check-in</button>
                <button type="button" class="btn btn-secondary btn-lg" id="skipReadiness" style="flex: 1;">Skip Today</button>
            </div>
            
            <p style="font-size: 0.7rem; color: var(--fg-muted); text-align: center;">Based on your inputs, we'll suggest intensity adjustments for today's workout.</p>
        </form>
    `;

    $('#readinessForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const formData = new FormData(e.target);
        const data = {
            sleepHours: parseFloat(formData.get('sleepHours')) || 0,
            sleepMins: parseInt(formData.get('sleepMins')) || 0,
            sleepQuality: parseInt(formData.get('sleepQuality')) || 7,
            soreness: parseInt(formData.get('soreness')) || 3,
            energy: parseInt(formData.get('energy')) || 7,
            mood: parseInt(formData.get('mood')) || 7,
            notes: formData.get('notes') || ''
        };
        saveReadinessLog(today, data);
        closeModal('readinessModal');
        showReadinessFeedback(data);
    });

    $('#skipReadiness')?.addEventListener('click', () => closeModal('readinessModal'));
    const closeReadinessEl = $('#closeReadiness');
    if (closeReadinessEl) closeReadinessEl.onclick = () => closeModal('readinessModal');

    modal.hidden = false;
    setTimeout(() => $('#rdSleepHours')?.focus(), 100);
}

function showReadinessFeedback(data) {
    let message = 'Readiness check-in saved. ';
    const total = data.sleepQuality + (11 - data.soreness) + data.energy + data.mood;
    const average = total / 4;

    if (average >= 8) {
        message += 'Good readiness. Follow the planned session and keep your form controlled.';
    } else if (average >= 6) {
        message += 'Follow the planned session at a comfortable pace.';
    } else if (average >= 4) {
        message += 'Consider a lighter session or recovery-focused activity.';
    } else {
        message += 'Recovery may be the better choice today. Listen to your body and seek adult or coach guidance if you feel unwell.';
    }
    const sleepHours = data.sleepHours + data.sleepMins / 60;
    if (sleepHours < 7) message += '\nPrioritize sleep and recovery.';
    alert(message);
}

// ========================================
// NEW FEATURE: Bodyweight Log Modal
// ========================================
function openBodyweightModal() {
    const modal = $('#bodyweightModal');
    if (!modal) return;

    const history = getBodyweightHistory();
    const today = getISODate(new Date());
    const todayLog = getBodyweightLog(today);
    const unit = State.settings.bodyweightUnit || 'kg';

    $('#bodyweightContent').innerHTML = `
        <div style="margin-bottom: var(--space-lg);">
            <label style="display: block; margin-bottom: var(--space-sm); font-weight: 600;">Log Today's Weight (${unit})</label>
            <div style="display: flex; gap: var(--space-sm);">
                <input type="number" id="bwWeight" name="weight" min="30" max="200" step="0.1" value="${todayLog?.weight || ''}" placeholder="e.g., 65.5" style="flex: 1;" required>
                <button type="button" class="btn btn-primary" id="saveBodyweight">Save</button>
            </div>
            <div style="display: flex; gap: var(--space-sm); margin-top: var(--space-sm);">
                <label class="btn btn-secondary" style="flex: 1; cursor: pointer;">
                    <input type="radio" name="bwUnit" value="kg" ${unit === 'kg' ? 'checked' : ''} style="display: none;"> kg
                </label>
                <label class="btn btn-secondary" style="flex: 1; cursor: pointer;">
                    <input type="radio" name="bwUnit" value="lbs" ${unit === 'lbs' ? 'checked' : ''} style="display: none;"> lbs
                </label>
            </div>
        </div>

        ${history.length > 0 ? `
        <div style="border-top: 1px solid var(--border-primary); padding-top: var(--space-lg);">
            <h4 style="margin-bottom: var(--space-md);">History</h4>
            <canvas id="bodyweightChart" width="400" height="200" style="max-width: 100%;"></canvas>
            <div class="history-list" id="bodyweightHistory" style="margin-top: var(--space-lg); max-height: 200px; overflow-y: auto;"></div>
        </div>
        ` : '<p style="color: var(--fg-muted); text-align: center; padding: var(--space-xl);">No weight logs yet. Start tracking!</p>'}
    `;

    // Draw chart
    if (history.length > 0) drawBodyweightChart('bodyweightChart', history, unit);

    // Render history list
    const historyEl = $('#bodyweightHistory');
    if (historyEl) {
        historyEl.innerHTML = [...history].reverse().slice(0, 20).map(log => `
            <div class="history-exercise" style="justify-content: space-between; padding: var(--space-sm); border-bottom: 1px solid var(--border-primary);">
                <span>${formatDateFull(log.date)}</span>
                <strong>${log.weight} ${log.unit}</strong>
            </div>
        `).join('');
    }

    $('#saveBodyweight')?.addEventListener('click', () => {
        const weight = parseFloat($('#bwWeight')?.value);
        const unitVal = document.querySelector('input[name="bwUnit"]:checked')?.value || 'kg';
        if (!weight || weight < 30 || weight > 200) { alert('Enter valid weight'); return; }
        State.settings.bodyweightUnit = unitVal;
        saveToStorage('settings', State.settings);
        saveBodyweightLog(today, weight, unitVal);
        openBodyweightModal(); // Refresh
    });

    $$('input[name="bwUnit"]').forEach(r => r.addEventListener('change', () => {
        State.settings.bodyweightUnit = r.value;
        saveToStorage('settings', State.settings);
        openBodyweightModal();
    }));

    const closeBodyweightEl = $('#closeBodyweight');
    if (closeBodyweightEl) closeBodyweightEl.onclick = () => closeModal('bodyweightModal');
    modal.hidden = false;
    setTimeout(() => $('#bwWeight')?.focus(), 100);
}

function drawBodyweightChart(canvasId, data, unit) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const padding = 40;

    ctx.clearRect(0, 0, w, h);

    if (data.length < 2) {
        ctx.fillStyle = '#3b82f6';
        ctx.beginPath();
        ctx.arc(w/2, h/2, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#71717a';
        ctx.font = '12px JetBrains Mono';
        ctx.textAlign = 'center';
        ctx.fillText(`${data[0].weight} ${unit}`, w/2, h/2 + 30);
        return;
    }

    const weights = data.map(d => d.weight);
    const minVal = Math.min(...weights), maxVal = Math.max(...weights);
    const valRange = maxVal - minVal || 1;

    // Axes
    ctx.strokeStyle = '#3f3f46';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding, padding);
    ctx.lineTo(padding, h - padding);
    ctx.lineTo(w - padding, h - padding);
    ctx.stroke();

    // Line
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    data.forEach((d, i) => {
        const x = padding + (w - 2*padding) * i / (data.length - 1);
        const y = h - padding - (h - 2*padding) * (d.weight - minVal) / valRange;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Points
    ctx.fillStyle = '#3b82f6';
    data.forEach((d, i) => {
        const x = padding + (w - 2*padding) * i / (data.length - 1);
        const y = h - padding - (h - 2*padding) * (d.weight - minVal) / valRange;
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
    });

    // Labels
    ctx.fillStyle = '#71717a';
    ctx.font = '11px JetBrains Mono';
    ctx.textAlign = 'center';
    data.forEach((d, i) => {
        const x = padding + (w - 2*padding) * i / (data.length - 1);
        if (i % Math.max(1, Math.ceil(data.length / 6)) === 0 || i === data.length - 1) {
            ctx.fillText(formatDate(d.date).split(' ')[1], x, h - padding + 18);
        }
    });
    ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
        const val = minVal + valRange * (4-i) / 4;
        const y = padding + (h - 2*padding) * i / 4;
        ctx.fillText(val.toFixed(1) + ' ' + unit, padding - 8, y + 4);
    }
}

// ========================================
// NEW FEATURE: Pain/Injury Log Modal
// ========================================
function openPainLogModal() {
    const modal = $('#painLogModal');
    if (!modal) return;

    const today = getISODate(new Date());
    const todayLogs = getPainLogs(today);
    const history = getPainHistory();

    $('#painLogContent').innerHTML = `
        <div style="margin-bottom: var(--space-lg); padding: var(--space-md); background: rgba(239,68,68,0.08); border: 1px solid rgba(239,68,68,0.2); border-radius: var(--radius-md);">
            <h4 style="margin-bottom: var(--space-md); color: var(--accent-primary);">Log Pain for Today</h4>
            <form id="painLogForm" style="display: flex; flex-direction: column; gap: var(--space-md);">
                <div class="form-group">
                    <label for="plJoint">Joint / Area</label>
                    <select id="plJoint" name="joint" required>
                        <option value="">Select...</option>
                        <option value="knee_left">Left Knee</option>
                        <option value="knee_right">Right Knee</option>
                        <option value="shoulder_left">Left Shoulder</option>
                        <option value="shoulder_right">Right Shoulder</option>
                        <option value="elbow_left">Left Elbow</option>
                        <option value="elbow_right">Right Elbow</option>
                        <option value="lower_back">Lower Back</option>
                        <option value="upper_back">Upper Back / Neck</option>
                        <option value="hip_left">Left Hip</option>
                        <option value="hip_right">Right Hip</option>
                        <option value="ankle_left">Left Ankle</option>
                        <option value="ankle_right">Right Ankle</option>
                        <option value="wrist_left">Left Wrist</option>
                        <option value="wrist_right">Right Wrist</option>
                        <option value="other">Other</option>
                    </select>
                </div>
                <div class="form-group">
                    <label for="plSeverity">Severity (1-10)</label>
                    <input type="range" id="plSeverity" name="severity" min="1" max="10" value="3" class="range-input" oninput="document.getElementById('plSeverityValue').textContent = this.value">
                    <div style="text-align: right; font-family: var(--font-mono); color: var(--accent-primary);"><span id="plSeverityValue">3</span>/10 <span style="color: var(--fg-muted); font-size: 0.7rem;">(1=Mild awareness, 10=Sharp/debilitating)</span></div>
                </div>
                <div class="form-group">
                    <label for="plNotes">Notes (what triggered it, what helps, etc.)</label>
                    <textarea id="plNotes" name="notes" rows="2" placeholder="e.g., Felt during Bulgarian split squats, better after warmup..."></textarea>
                </div>
                <button type="submit" class="btn btn-danger btn-lg">Log Pain</button>
            </form>
        </div>

        ${history.length > 0 ? `
        <div>
            <h4 style="margin-bottom: var(--space-md);">Recent Pain Logs</h4>
            <div class="history-list" id="painHistory" style="max-height: 300px; overflow-y: auto;"></div>
        </div>
        ` : '<p style="color: var(--fg-muted); text-align: center; padding: var(--space-xl);">No pain logs yet. Great job staying healthy!</p>'}
    `;

    // Render history
    const historyEl = $('#painHistory');
    if (historyEl) {
        historyEl.innerHTML = history.slice(0, 30).map(log => {
            const jointLabels = {
                knee_left: 'Left Knee', knee_right: 'Right Knee',
                shoulder_left: 'Left Shoulder', shoulder_right: 'Right Shoulder',
                elbow_left: 'Left Elbow', elbow_right: 'Right Elbow',
                lower_back: 'Lower Back', upper_back: 'Upper Back / Neck',
                hip_left: 'Left Hip', hip_right: 'Right Hip',
                ankle_left: 'Left Ankle', ankle_right: 'Right Ankle',
                wrist_left: 'Left Wrist', wrist_right: 'Right Wrist',
                other: 'Other'
            };
            const severityColor = log.severity >= 7 ? 'var(--accent-primary)' : log.severity >= 4 ? 'var(--accent-warning)' : 'var(--accent-success)';
            return `
                <div class="history-exercise" style="padding: var(--space-md); border-bottom: 1px solid var(--border-primary);">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: var(--space-xs);">
                        <strong>${jointLabels[log.joint] || log.joint}</strong>
                        <span style="font-family: var(--font-mono); color: ${severityColor};">${log.severity}/10</span>
                    </div>
                    <div style="font-size: 0.8rem; color: var(--fg-secondary);">${formatDateFull(log.date)}</div>
                    ${log.notes ? `<div style="font-size: 0.75rem; color: var(--fg-muted); margin-top: var(--space-xs); font-style: italic;">"${log.notes}"</div>` : ''}
                </div>
            `;
        }).join('');
    }

    $('#painLogForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const formData = new FormData(e.target);
        savePainLog(today, formData.get('joint'), formData.get('severity'), formData.get('notes'));
        openPainLogModal(); // Refresh
    });

    const closePainLogEl = $('#closePainLog');
    if (closePainLogEl) closePainLogEl.onclick = () => closeModal('painLogModal');
    modal.hidden = false;
}

// ========================================
// NEW FEATURE: Weekly Summary Modal
// ========================================
function showWeeklySummary(week = State.currentWeek) {
    const modal = $('#weeklySummaryModal');
    if (!modal) return;

    const startDate = getProgramStartDate();
    const weekStartOffset = (week - 1) * 7;
    const weekStartDate = addDays(startDate, weekStartOffset);
    const weekEndDate = addDays(weekStartDate, 6);

    // Calculate stats for this week
    let workoutsDone = 0;
    let totalSets = 0;
    let totalReps = 0;
    let totalDuration = 0;
    const exercisesDone = new Set();

    for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
        const dayKey = `w${week}_d${dayIndex}`;
        if (State.completedDays.has(dayKey)) {
            workoutsDone++;
            const dayData = State.program.schedule[dayIndex];
            if (dayData && !dayData.isRestDay) {
                totalDuration += dayData.estimatedDurationMinutes;
                dayData.sections.forEach(section => {
                    section.exercises.forEach(ex => {
                        const exKey = `w${week}_d${dayIndex}_${ex.id}`;
                        if (State.completedExercises.has(exKey)) {
                            exercisesDone.add(ex.id);
                        }
                        const logs = State.exerciseLogs.get(exKey) || [];
                        logs.forEach(log => {
                            if (log.week === week) {
                                totalSets++;
                                totalReps += log.reps;
                            }
                        });
                    });
                });
            }
        }
    }

    // Readiness avg for week
    const readinessHistory = getReadinessHistory();
    const weekReadiness = readinessHistory.filter(r => {
        const rDate = new Date(r.date + 'T00:00:00');
        const wStart = new Date(weekStartDate + 'T00:00:00');
        const wEnd = new Date(weekEndDate + 'T00:00:00');
        return rDate >= wStart && rDate <= wEnd;
    });
    let avgReadiness = 0;
    if (weekReadiness.length > 0) {
        const total = weekReadiness.reduce((sum, r) => sum + r.sleepQuality + (11 - r.soreness) + r.energy + r.mood, 0);
        avgReadiness = Math.round(total / (weekReadiness.length * 4) * 10) / 10;
    }

    // Bodyweight change
    const bwHistory = getBodyweightHistory();
    const weekBW = bwHistory.filter(b => {
        const bDate = new Date(b.date + 'T00:00:00');
        const wStart = new Date(weekStartDate + 'T00:00:00');
        const wEnd = new Date(weekEndDate + 'T00:00:00');
        return bDate >= wStart && bDate <= wEnd;
    });
    let bwChange = 0;
    if (weekBW.length >= 2) {
        bwChange = Math.round((weekBW[weekBW.length - 1].weight - weekBW[0].weight) * 10) / 10;
    }

    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const dayStatus = dayNames.map((name, i) => {
        const dayKey = `w${week}_d${i}`;
        const completed = State.completedDays.has(dayKey);
        const dayData = State.program.schedule[i];
        return { name, completed, focus: dayData?.focus || 'Rest', isRest: dayData?.isRestDay };
    });

    $('#weeklySummaryContent').innerHTML = `
        <div class="weekly-summary-header">
            <h3 style="margin: 0;">Week ${week} Summary</h3>
            <span style="font-family: var(--font-mono); color: var(--fg-secondary);">${formatDate(weekStartDate)} – ${formatDate(weekEndDate)}</span>
        </div>

        <div class="history-stats" style="margin: var(--space-lg) 0;">
            <div class="stat-card"><div class="stat-value">${workoutsDone}/7</div><div class="stat-label">Workouts Done</div></div>
            <div class="stat-card"><div class="stat-value">${totalSets}</div><div class="stat-label">Total Sets</div></div>
            <div class="stat-card"><div class="stat-value">${totalReps}</div><div class="stat-label">Total Reps</div></div>
            <div class="stat-card"><div class="stat-value">${totalDuration}</div><div class="stat-label">Min Trained</div></div>
            ${weekReadiness.length ? `<div class="stat-card"><div class="stat-value">${avgReadiness}/10</div><div class="stat-label">Avg Readiness</div></div>` : ''}
            ${bwChange !== 0 ? `<div class="stat-card"><div class="stat-value" style="color: ${bwChange > 0 ? 'var(--accent-primary)' : 'var(--accent-success)'};">${bwChange > 0 ? '+' : ''}${bwChange}kg</div><div class="stat-label">Weight Change</div></div>` : ''}
        </div>

        <div style="margin: var(--space-lg) 0;">
            <h4 style="margin-bottom: var(--space-md);">Day-by-Day</h4>
            <div style="display: grid; grid-template-columns: repeat(7, 1fr); gap: var(--space-xs);">
                ${dayStatus.map(d => `
                    <div class="calendar-day ${d.completed ? 'completed' : ''} ${d.isRest ? 'future' : ''}" style="padding: var(--space-md) var(--space-xs); text-align: center; min-height: 80px; display: flex; flex-direction: column; justify-content: center;">
                        <div style="font-weight: 700; font-size: 1.2rem; color: ${d.completed ? 'var(--accent-success)' : d.isRest ? 'var(--fg-muted)' : 'var(--fg-primary)'};">${d.name.slice(0,1)}</div>
                        <div style="font-size: 0.6rem; text-transform: uppercase; color: var(--fg-muted);">${d.name}</div>
                        ${d.completed ? '<div style="color: var(--accent-success);">✓</div>' : d.isRest ? '<div style="color: var(--accent-info);">🛌</div>' : '<div style="color: var(--fg-muted); font-size: 0.7rem;">—</div>'}
                    </div>
                `).join('')}
            </div>
        </div>

        ${weekReadiness.length ? `
        <div style="margin: var(--space-lg) 0; padding: var(--space-md); background: var(--bg-tertiary); border-radius: var(--radius-md);">
            <h4 style="margin-bottom: var(--space-sm);">📈 Readiness Trends</h4>
            <canvas id="weeklyReadinessChart" width="400" height="150" style="max-width: 100%;"></canvas>
        </div>
        ` : ''}

        <button class="btn btn-primary btn-full" id="exportWeeklyCSV" style="margin-top: var(--space-lg);">📥 Export Week ${week} to CSV</button>
    `;

    // Draw readiness chart
    if (weekReadiness.length > 0) drawWeeklyReadinessChart('weeklyReadinessChart', weekReadiness);

    $('#exportWeeklyCSV')?.addEventListener('click', () => exportWeeklyCSV(week));
    const closeWeeklySummaryEl = $('#closeWeeklySummary');
    if (closeWeeklySummaryEl) closeWeeklySummaryEl.onclick = () => closeModal('weeklySummaryModal');

    modal.hidden = false;
}

function drawWeeklyReadinessChart(canvasId, data) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const padding = 40;

    ctx.clearRect(0, 0, w, h);

    // Sort by date
    data = [...data].sort((a,b) => a.date.localeCompare(b.date));

    // Axes
    ctx.strokeStyle = '#3f3f46';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding, padding);
    ctx.lineTo(padding, h - padding);
    ctx.lineTo(w - padding, h - padding);
    ctx.stroke();

    const metrics = [
        { key: 'sleepQuality', label: 'Sleep Quality', color: '#3b82f6' },
        { key: 'energy', label: 'Energy', color: '#22c55e' },
        { key: 'mood', label: 'Mood', color: '#a855f7' },
        { key: 'soreness', label: 'Soreness (inv)', color: '#f97316' }
    ];

    metrics.forEach(m => {
        ctx.strokeStyle = m.color;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        data.forEach((d, i) => {
            let val = d[m.key];
            if (m.key === 'soreness') val = 11 - val; // Invert
            const x = padding + (w - 2*padding) * i / Math.max(1, data.length - 1);
            const y = h - padding - (h - 2*padding) * (val - 1) / 9;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();
    });

    // Legend
    ctx.font = '10px JetBrains Mono';
    ctx.textAlign = 'left';
    metrics.forEach((m, i) => {
        ctx.fillStyle = m.color;
        ctx.fillRect(padding + i * 90, padding - 25, 12, 12);
        ctx.fillStyle = '#71717a';
        ctx.fillText(m.label, padding + i * 90 + 16, padding - 16);
    });
}

// ========================================
// NEW FEATURE: Exercise Substitutions Modal
// ========================================
function openSubstitutionsModal() {
    const modal = $('#substitutionsModal');
    if (!modal) return;

    const substitutions = {
        'Bulgarian Split Squats': {
            easier: ['Split Squats (rear foot on floor)', 'Step-Ups (low box)', 'Wall Sit', 'Glute Bridges'],
            harder: ['Front-Foot Elevated Split Squats', 'Deficit Split Squats', 'Pistol Squat Progression (assisted)']
        },
        'Single-Leg RDL': {
            easier: ['Staggered Stance RDL (both feet down)', 'Wall-Supported RDL', 'Glute Bridges', 'Good Mornings (bodyweight)'],
            harder: ['Single-Leg RDL + Backpack', 'Single-Leg RDL (eyes closed)', 'Airplane (bodyweight)']
        },
        'Single-Leg Calf Raises': {
            easier: ['Double-Leg Calf Raises', 'Seated Calf Raises', 'Calf Raises holding wall'],
            harder: ['Deficit Calf Raises', 'Single-Leg Calf Raises + Backpack', 'Explosive Calf Raises']
        },
        'Pull-Ups / Chin-Ups': {
            easier: ['Band-Assisted', 'Negative Only (5 sec down)', 'Australian Rows (low bar)', 'Dead Hangs + Scapular Depressions'],
            harder: ['Weighted (Backpack)', 'L-Sit Pull-Ups', 'Chest-to-Bar', 'Typewriter Pull-Ups']
        },
        'Push-Ups (Archer, Pike, Diamond)': {
            easier: ['Incline Push-Ups (hands on bench)', 'Knee Push-Ups', 'Wall Push-Ups', 'Band-Assisted'],
            harder: ['Feet Elevated', 'Pseudo Planche Lean', 'Decline Archer', 'Explosive/Clap Push-Ups']
        },
        'Hanging Knee Raises': {
            easier: ['Lying Leg Raises', 'Dead Bug', 'Knee Tucks on Floor', 'Hanging Knee Raises (straps)'],
            harder: ['Straight Leg Raises', 'Toes to Bar', 'L-Sit Holds', 'Windshield Wipers']
        },
        'Burpees': {
            easier: ['Step-Back Burpees (no jump)', 'Squat + Plank + Stand', 'Mountain Climbers', 'Incline Burpees (hands on bench)'],
            harder: ['Burpee + Pull-Up', 'Burpee + Box Jump', 'Burpee + Tuck Jump', 'Single-Leg Burpees']
        }
    };

    let html = '<div style="max-height: 60vh; overflow-y: auto;">';
    for (const [exercise, variants] of Object.entries(substitutions)) {
        html += `
            <div style="margin-bottom: var(--space-lg); padding: var(--space-md); background: var(--bg-tertiary); border-radius: var(--radius-md); border: 1px solid var(--border-primary);">
                <h4 style="margin-bottom: var(--space-sm); color: var(--accent-primary);">${exercise}</h4>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-md);">
                    <div>
                        <strong style="color: var(--accent-success);">📉 Easier / Regressions</strong>
                        <ul style="margin: var(--space-sm) 0 0 var(--space-lg); font-size: 0.85rem; color: var(--fg-secondary); line-height: 2;">
                            ${variants.easier.map(v => `<li>${v}</li>`).join('')}
                        </ul>
                    </div>
                    <div>
                        <strong style="color: var(--accent-secondary);">📈 Harder / Progressions</strong>
                        <ul style="margin: var(--space-sm) 0 0 var(--space-lg); font-size: 0.85rem; color: var(--fg-secondary); line-height: 2;">
                            ${variants.harder.map(v => `<li>${v}</li>`).join('')}
                        </ul>
                    </div>
                </div>
            </div>
        `;
    }
    html += '</div>';

    $('#substitutionsContent').innerHTML = html;
    const closeSubstitutionsEl = $('#closeSubstitutions');
    if (closeSubstitutionsEl) closeSubstitutionsEl.onclick = () => closeModal('substitutionsModal');
    modal.hidden = false;
}

// ========================================
// NEW FEATURE: Program Completion Celebration
// ========================================
function checkProgramCompletion() {
    // Check if all 12 weeks (84 days) are completed
    const totalDays = 12 * 7;
    let completedCount = 0;
    for (let week = 1; week <= 12; week++) {
        for (let day = 0; day < 7; day++) {
            if (State.completedDays.has(`w${week}_d${day}`)) completedCount++;
        }
    }
    return completedCount >= totalDays;
}

function showProgramCompletion() {
    if (localStorage.getItem('fighter_completion_shown')) return;
    if (!checkProgramCompletion()) return;

    const modal = $('#completionModal');
    if (!modal) return;

    const totalWorkouts = [...State.completedDays].filter(key => /^w\d+_d\d+$/.test(key)).length;
    const totalSets = [...State.exerciseLogs.values()].flat().length;
    const totalReps = [...State.exerciseLogs.values()].flat().reduce((a, b) => a + b.reps, 0);
    const startDate = State.settings.startDate || '2027-01-01';
    const today = getISODate(new Date());
    const daysElapsed = daysBetween(startDate, today);

    $('#completionMessage').textContent = `You completed the full 12-week Fighter Workout System!`;
    $('#completionStats').innerHTML = `
        <div class="celebration-stat"><span class="celebration-stat-value">${totalWorkouts}</span><span class="celebration-stat-label">Workouts</span></div>
        <div class="celebration-stat"><span class="celebration-stat-value">${totalSets}</span><span class="celebration-stat-label">Sets</span></div>
        <div class="celebration-stat"><span class="celebration-stat-value">${totalReps}</span><span class="celebration-stat-label">Reps</span></div>
        <div class="celebration-stat"><span class="celebration-stat-value">${daysElapsed}</span><span class="celebration-stat-label">Days</span></div>
    `;

    $('#completionClose').onclick = () => {
        closeModal('completionModal');
        localStorage.setItem('fighter_completion_shown', 'true');
    };

    modal.hidden = false;
    vibrate([100, 50, 100, 50, 100, 50, 300]);
    setTimeout(() => $('#completionClose')?.focus(), 100);
}

// ========================================
// NEW FEATURE: Export Weekly CSV
// ========================================
function exportWeeklyCSV(week) {
    const startDate = getProgramStartDate();
    const weekStartDate = addDays(startDate, (week - 1) * 7);
    const escapeCsv = value => {
        const text = String(value ?? '');
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const rows = [['Date', 'Day', 'Exercise', 'Set', 'Reps', 'Weight (kg)', 'RPE']];

    for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
        const dayDate = addDays(weekStartDate, dayIndex);
        const dayData = State.program.schedule[dayIndex];
        if (!dayData || dayData.isRestDay) continue;

        dayData.sections.forEach(section => {
            section.exercises.forEach(exercise => {
                const key = `w${week}_d${dayIndex}_${exercise.id}`;
                const logs = State.exerciseLogs.get(key) || [];
                logs.forEach(log => {
                    // Older backups may not store week on each log; the Map key is authoritative.
                    if (log.week !== undefined && Number(log.week) !== week) return;
                    rows.push([
                        dayDate,
                        `Day ${dayIndex + 1} (${dayData.focus})`,
                        exercise.name,
                        log.setNum ?? '',
                        log.reps ?? '',
                        log.weight ?? '',
                        log.rpe ?? ''
                    ]);
                });
            });
        });
    }

    const csv = rows.map(row => row.map(escapeCsv).join(',')).join('\r\n') + '\r\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fighter-workout-week-${week}-${weekStartDate}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ========================================
// NEW FEATURE: Check & Show Readiness on App Load
// ========================================
function checkAndShowReadiness() {
    if (!State.settings.showReadinessCheckin) return;
    const today = getISODate(new Date());
    if (!getReadinessLog(today)) {
        // Show after a short delay so UI is ready
        setTimeout(() => showReadinessCheckin(), 1500);
    }
}

// ========================================
// PAIN CHECK (Before Workout Mode)
// ========================================
function showPainCheck() {
    const modal = $('#painCheckModal');
    if (!modal) return;

    $('#painYes').onclick = () => {
        closeModal('painCheckModal');
        alert('⚠️ STOP. Sharp joint pain means do not train. Tell an adult/coach. Rest and recover.');
    };

    $('#painNo').onclick = () => {
        closeModal('painCheckModal');
        enterWorkoutMode();
    };

    modal.hidden = false;
    setTimeout(() => $('#painNo')?.focus(), 100);
}

function enterWorkoutMode() {
    State.lastViewBeforeWorkout = State.currentView;
    State.currentView = 'workout';
    State.workoutMode.active = true;
    $$('.nav-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === 'workout');
        btn.setAttribute('aria-selected', btn.dataset.view === 'workout');
    });
    renderMainContent();
}

// ========================================
// KEYBOARD NAVIGATION
// ========================================
function handleKeydown(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;

    if (e.key === 'Escape') {
        closeAllModals();
        if (State.currentView === 'workout') exitWorkoutMode();
        return;
    }

    // Modal-specific keys
    if (!document.querySelector('.modal-overlay:not([hidden])')) {
        // View switching with numbers
        if (e.key >= '1' && e.key <= '5') {
            const views = ['today', 'calendar', 'workout', 'history', 'settings'];
            const selectedView = views[parseInt(e.key) - 1];
            if (selectedView === 'workout') showPainCheck();
            else switchView(selectedView);
        }

        // Arrow keys for day navigation (when in today view)
        if (State.currentView === 'today') {
            if (e.key === 'ArrowLeft' && State.currentDayIndex > 0) {
                switchDay(State.currentDayIndex - 1);
            } else if (e.key === 'ArrowRight' && State.currentDayIndex < State.program.schedule.length - 1) {
                switchDay(State.currentDayIndex + 1);
            }
        }

        // Space/Enter to toggle exercise (when focused on checkbox)
        if ((e.key === ' ' || e.key === 'Enter')) {
            const focused = document.activeElement;
            if (focused?.classList.contains('btn-icon') && focused.dataset.exerciseKey) {
                e.preventDefault();
                toggleExerciseComplete(focused.dataset.exerciseKey, focused);
            }
        }
    } else {
        // Timer modal shortcuts
        const timerModal = $('#timerModal');
        if (timerModal && !timerModal.hidden) {
            if (e.key === ' ') {
                e.preventDefault();
                if (State.timer.isRunning) pauseTimer(); else resumeTimer();
            }
            if (e.key === 'r' || e.key === 'R') resetTimer();
        }
    }
}

// ========================================
// PERIODIZATION ENGINE
// ========================================
function initializePeriodization() {
    const startDate = State.settings.startDate || '2027-01-01';
    const today = getISODate(new Date());
    const totalDays = daysBetween(startDate, today);
    const totalWeeks = Math.max(1, Math.floor(totalDays / 7) + 1);

    // Calculate current block (1-4) and week in block (1-4)
    // Block 1: weeks 1-4, Block 2: weeks 5-8, Block 3: weeks 9-12, Block 4: week 13 (deload)
    const blockNum = Math.min(4, Math.ceil(totalWeeks / 4));
    const weekInBlock = ((totalWeeks - 1) % 4) + 1;

    State.periodization.currentBlock = blockNum;
    State.periodization.currentWeekInBlock = weekInBlock;

    // Initialize weekStartDate for adherence tracking
    if (!State.adherence.weekStartDate) {
        const weekStart = addDays(startDate, (State.currentWeek - 1) * 7);
        State.adherence.weekStartDate = weekStart;
    }

    // Initialize blockHistory if empty
    if (State.periodization.blockHistory.length === 0 && totalWeeks > 0) {
        for (let b = 1; b <= blockNum; b++) {
            const blockStartWeek = (b - 1) * 4 + 1;
            const blockEndWeek = Math.min(b * 4, totalWeeks);
            const blockStartDate = addDays(startDate, (blockStartWeek - 1) * 7);
            const blockEndDate = addDays(startDate, blockEndWeek * 7 - 1);
            State.periodization.blockHistory.push({
                block: b,
                week: blockStartWeek,
                startDate: blockStartDate,
                endDate: blockEndDate,
                completed: b < blockNum,
                notes: ''
            });
        }
    }
}

function getBlockConfig(block) {
    const configs = {
        1: { name: 'Base Conditioning', focus: 'Volume & Technique', color: '#3b82f6', volumeMult: 1.0, intensityMult: 0.8 },
        2: { name: 'Fight Power/Speed', focus: 'Explosive Power', color: '#f97316', volumeMult: 0.9, intensityMult: 1.1 },
        3: { name: 'Peak/Taper', focus: 'Sharpening', color: '#a855f7', volumeMult: 0.7, intensityMult: 1.2 },
        4: { name: 'Deload/Recovery', focus: 'Recovery & Test', color: '#22c55e', volumeMult: 0.5, intensityMult: 0.9 }
    };
    return configs[block] || configs[1];
}

function scaleExerciseForBlock(exercise, block) {
    const config = getBlockConfig(block);
    const scaled = { ...exercise };

    // Parse sets (e.g., "4 × 6–8 reps" -> 4)
    const setsMatch = exercise.sets.match(/^(\d+)\s*[×x]/);
    if (setsMatch) {
        const baseSets = parseInt(setsMatch[1], 10);
        const newSets = Math.max(1, Math.round(baseSets * config.volumeMult));
        scaled.sets = exercise.sets.replace(/^\d+/, newSets.toString());
    }

    // For deload block, add note
    if (block === 4) {
        scaled.notes = (scaled.notes ? scaled.notes + ' | ' : '') + '🔄 DELLOAD: 50% volume, perfect form, same weight';
    }

    return scaled;
}

function getDayPlanForBlock(dayIndex, block) {
    if (!State.program) return null;
    const day = State.program.schedule[dayIndex];
    if (!day || day.isRestDay) return day;

    const config = getBlockConfig(block);
    return {
        ...day,
        sections: day.sections.map(section => ({
            ...section,
            exercises: section.exercises.map(ex => scaleExerciseForBlock(ex, block))
        }))
    };
}

// Readiness-based auto-scaling
function applyReadinessScaling(dayPlan, readinessScore) {
    if (!dayPlan || dayPlan.isRestDay) return dayPlan;

    let volumeMult = 1.0;
    const notes = [];
    if (readinessScore < 4) {
        volumeMult = 0.7;
        notes.push('Low readiness: consider a lighter session and prioritize recovery.');
    } else if (readinessScore < 6) {
        volumeMult = 0.85;
        notes.push('Moderate readiness: keep the session controlled and focus on technique.');
    } else if (readinessScore >= 8) {
        notes.push('Good readiness: follow the planned session; no extra sets are added.');
    }
    if (volumeMult === 1.0) return dayPlan;

    return {
        ...dayPlan,
        sections: dayPlan.sections.map(section => ({
            ...section,
            exercises: section.exercises.map(exercise => {
                const scaled = { ...exercise };
                const setsMatch = exercise.sets.match(/^(\d+)\s*[×x]/);
                if (setsMatch) {
                    const baseSets = parseInt(setsMatch[1], 10);
                    const newSets = Math.max(1, Math.round(baseSets * volumeMult));
                    scaled.sets = exercise.sets.replace(/^\d+/, newSets.toString());
                }
                scaled.readinessNote = notes.join('; ');
                return scaled;
            })
        }))
    };
}

// Periodization controls
function advanceBlock(action) {
    // action: 'repeat' | 'advance' | 'deload'
    const currentBlock = State.periodization.currentBlock;
    let newBlock = currentBlock;

    if (action === 'advance' && currentBlock < 4) newBlock = currentBlock + 1;
    else if (action === 'deload') newBlock = 4;
    else if (action === 'repeat') newBlock = currentBlock;

    State.periodization.currentBlock = newBlock;
    State.periodization.currentWeekInBlock = 1;

    // Add to history
    const startDate = State.settings.startDate || '2027-01-01';
    const weekStart = (newBlock - 1) * 4 + 1;
    const blockStartDate = addDays(startDate, (weekStart - 1) * 7);
    const blockEndDate = addDays(startDate, weekStart * 7 + 2); // 3 weeks + buffer

    State.periodization.blockHistory.push({
        block: newBlock,
        week: weekStart,
        startDate: blockStartDate,
        endDate: blockEndDate,
        completed: false,
        notes: `Started via ${action}`
    });

    saveToStorage('periodization', State.periodization);
    renderMainContent();
    return getBlockConfig(newBlock);
}

// ========================================
// ADHERENCE SYSTEM
// ========================================
function checkWeeklyConsistency() {
    State.adherence.weekStartDate = getDayDate(State.currentWeek, 0);
    let sessions = 0;
    for (let i = 0; i < 7; i++) {
        if (State.completedDays.has(getDayKey(State.currentWeek, i))) sessions++;
    }
    State.adherence.currentWeekSessions = sessions;
    saveToStorage('adherence', State.adherence);
    const target = Math.max(1, Number(State.adherence.weeklyTargetSessions) || 1);
    return { completed: sessions, target, percentage: Math.min(100, Math.round((sessions / target) * 100)) };
}

function logRestDay(reason) {
    if (!['planned', 'low_readiness', 'other'].includes(reason)) return;
    const { week, dayIndex } = getCurrentWeekAndDay();
    const dayKey = getDayKey(week, dayIndex);
    State.completedDays.add(dayKey);
    saveToStorage('completedDays', [...State.completedDays]);
    if (reason === 'planned' || reason === 'low_readiness') {
        State.adherence.currentWeekSessions = Number(State.adherence.currentWeekSessions || 0) + 1;
        saveToStorage('adherence', State.adherence);
    }
    updateDayTabs();
    updateProgressRing();
    renderMainContent();
}

function getRescueWorkout(type = 'full') {
    const workouts = {
        upper: {
            name: 'Upper Rescue (10 min)',
            estimatedDurationMinutes: 10,
            sections: [{
                id: 'rescue_upper',
                name: 'Upper Body Rescue',
                icon: '🚑',
                durationMinutes: 10,
                exercises: [
                    { id: 'r1', name: 'Push-Ups', sets: '2 × max reps', restSeconds: 60, muscleGroup: 'Chest/Shoulders/Triceps', description: 'Standard or incline. Stop 2 reps shy of failure.' },
                    { id: 'r2', name: 'Band Pull-Aparts', sets: '2 × 15', restSeconds: 30, muscleGroup: 'Rear Delts/Rhomboids', description: 'Band or towel. Pinch shoulder blades.' },
                    { id: 'r3', name: 'Plank Shoulder Taps', sets: '2 × 20 total', restSeconds: 30, muscleGroup: 'Core/Shoulders', description: 'Plank position, tap opposite shoulder. Anti-rotation.' }
                ]
            }]
        },
        lower: {
            name: 'Lower Rescue (10 min)',
            estimatedDurationMinutes: 10,
            sections: [{
                id: 'rescue_lower',
                name: 'Lower Body Rescue',
                icon: '🚑',
                durationMinutes: 10,
                exercises: [
                    { id: 'r1', name: 'Bodyweight Split Squats', sets: '2 × 10/leg', restSeconds: 60, muscleGroup: 'Quads/Glutes', description: 'Rear foot on floor (easier). Knee over toes.' },
                    { id: 'r2', name: 'Glute Bridges', sets: '2 × 15', restSeconds: 30, muscleGroup: 'Glutes', description: 'Squeeze at top. 2 sec hold.' },
                    { id: 'r3', name: 'Single-Leg Calf Raises', sets: '2 × 15/leg', restSeconds: 30, muscleGroup: 'Calves', description: 'Full stretch, explode up.' }
                ]
            }]
        },
        core: {
            name: 'Core + Mobility (10 min)',
            estimatedDurationMinutes: 10,
            sections: [{
                id: 'rescue_core',
                name: 'Core + Mobility',
                icon: '🚑',
                durationMinutes: 10,
                exercises: [
                    { id: 'r1', name: 'Dead Bug', sets: '2 × 10 total', restSeconds: 30, muscleGroup: 'Core', description: 'Back flat, opposite arm/leg. Exhale on extension.' },
                    { id: 'r2', name: 'Bird Dog', sets: '2 × 10 total', restSeconds: 30, muscleGroup: 'Core/Back', description: 'All fours, opposite arm/leg. Hips level.' },
                    { id: 'r3', name: 'Cat-Camel + Child\'s Pose', sets: '2 × 30 sec each', restSeconds: 15, muscleGroup: 'Spine/Hips', description: 'Flow between positions. Breathe.' }
                ]
            }]
        },
        full: {
            name: 'Full Body Rescue (10 min)',
            estimatedDurationMinutes: 10,
            sections: [{
                id: 'rescue_full',
                name: 'Full Body Rescue',
                icon: '🚑',
                durationMinutes: 10,
                exercises: [
                    { id: 'r1', name: 'Incline Push-Ups', sets: '2 × 8-10', restSeconds: 45, muscleGroup: 'Upper Push', description: 'Hands on bench/chair. Perfect form.' },
                    { id: 'r2', name: 'Bodyweight Rows', sets: '2 × 10', restSeconds: 45, muscleGroup: 'Upper Pull', description: 'Under table or low bar. Chest to bar.' },
                    { id: 'r3', name: 'Split Squats', sets: '2 × 8/leg', restSeconds: 45, muscleGroup: 'Lower', description: 'Rear foot down. Control down.' },
                    { id: 'r4', name: 'Plank', sets: '2 × 30 sec', restSeconds: 30, muscleGroup: 'Core', description: 'Hard style: glutes squeezed, abs braced.' }
                ]
            }]
        }
    };

    return workouts[type] || workouts.full;
}

function showRescueWorkoutModal(type = 'full') {
    let modal = $('#rescueWorkoutModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.className = 'modal-overlay';
        modal.id = 'rescueWorkoutModal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'rescueWorkoutTitle');
        modal.innerHTML = `
            <div class="modal modal-lg">
                <div class="modal-header">
                    <h2 id="rescueWorkoutTitle">Alternative Session</h2>
                    <button class="modal-close" id="closeRescueWorkout" aria-label="Close">&times;</button>
                </div>
                <div class="modal-body" id="rescueWorkoutContent"></div>
            </div>
        `;
        document.body.appendChild(modal);
        modal.addEventListener('click', event => {
            if (event.target === modal) modal.hidden = true;
        });
        $('#closeRescueWorkout')?.addEventListener('click', () => { modal.hidden = true; });
    }

    const workout = getRescueWorkout(type);
    const content = $('#rescueWorkoutContent');
    const options = [
        ['full', 'Full body'], ['upper', 'Upper body'],
        ['lower', 'Lower body'], ['core', 'Core & mobility']
    ];
    content.innerHTML = `
        <p class="backup-info">Choose one option as an alternative to the planned session, not an extra session to add on top.</p>
        <div class="backup-btns" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-sm);margin:var(--space-md) 0;">
            ${options.map(([key, label]) => `<button type="button" class="btn ${key === type ? 'btn-primary' : 'btn-secondary'}" data-rescue-type="${key}">${label}</button>`).join('')}
        </div>
        <section>
            <h3>${workout.name}</h3>
            ${workout.sections.map(section => `
                <div class="section">
                    <h4 class="section-title">${section.icon} ${section.name}</h4>
                    ${section.exercises.map(exercise => `
                        <article class="history-exercise" style="padding:var(--space-sm) 0;border-bottom:1px solid var(--border-primary);">
                            <strong>${exercise.name}</strong>
                            <div class="exercise-meta-row">${exercise.sets} • Rest: ${exercise.restSeconds} sec</div>
                            <div class="detail-description">${exercise.description}</div>
                        </article>
                    `).join('')}
                </div>
            `).join('')}
        </section>
    `;
    $('[data-rescue-type]', content).forEach(button => {
        button.addEventListener('click', () => showRescueWorkoutModal(button.dataset.rescueType));
    });
    modal.hidden = false;
}

// ========================================
// ERROR BOUNDARY & FALLBACK UI
// ========================================
function showErrorFallback(error) {
    const main = $('#mainContent');
    if (!main) return;

    main.innerHTML = `
        <div class="error-fallback" style="display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 60vh; padding: var(--space-xl); text-align: center;">
            <div class="error-icon" style="font-size: 4rem; margin-bottom: var(--space-lg);">🛠️</div>
            <h2 class="error-title" style="margin-bottom: var(--space-md); color: var(--accent-primary);">Something went wrong</h2>
            <p class="error-message" style="color: var(--fg-secondary); margin-bottom: var(--space-lg); max-width: 400px;">
                The app failed to initialize. This is usually a temporary issue.
            </p>
            <details style="margin-bottom: var(--space-lg); text-align: left; color: var(--fg-muted); font-size: 0.8rem; max-width: 400px;">
                <summary style="cursor: pointer; color: var(--fg-secondary);">Error details (tap to expand)</summary>
                <pre style="margin-top: var(--space-sm); padding: var(--space-md); background: var(--bg-tertiary); border-radius: var(--radius-md); overflow-x: auto; white-space: pre-wrap;">${error?.message || 'Unknown error'}\n${error?.stack || ''}</pre>
            </details>
            <div style="display: flex; gap: var(--space-md); flex-wrap: wrap; justify-content: center;">
                <button class="btn btn-primary btn-lg" id="retryInitBtn">🔄 Retry</button>
                <button class="btn btn-secondary btn-lg" id="clearDataBtn">🗑️ Clear Data & Restart</button>
            </div>
            <p style="margin-top: var(--space-lg); font-size: 0.75rem; color: var(--fg-muted);">
                Your workout data is stored safely in IndexedDB/localStorage and will not be lost.
            </p>
        </div>
    `;

    $('#retryInitBtn')?.addEventListener('click', () => {
        location.reload();
    });

    $('#clearDataBtn')?.addEventListener('click', async () => {
        if (!confirm('This will clear all Fighter Workout data. Are you sure?')) return;
        try {
            await StorageManager.clearAll();
            location.reload();
        } catch (resetError) {
            console.error('[Reset] Recovery reset failed:', resetError);
            alert('Could not clear app data. Please retry.');
        }
    });
}    });
}

// ========================================
// SERVICE WORKER UPDATE LISTENER
// ========================================
function setupSWUpdateListener(registration) {
    if (!('serviceWorker' in navigator) || !registration) return;

    let hadController = Boolean(navigator.serviceWorker.controller);
    const checkWaitingWorker = () => {
        if (registration.waiting && navigator.serviceWorker.controller) showUpdateToast();
    };

    registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                showUpdateToast();
            }
        });
    });

    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) showUpdateToast();
        hadController = true;
    });

    checkWaitingWorker();
    setInterval(() => {
        registration.update()
            .then(checkWaitingWorker)
            .catch(error => console.warn('[PWA] Update check failed:', error));
    }, 60 * 60 * 1000);
}

function showUpdateToast() {
    // Don't show if already visible
    if ($('#updateToast')) return;

    const toast = document.createElement('div');
    toast.id = 'updateToast';
    toast.style.cssText = `
        position: fixed; bottom: 100px; left: var(--space-md); right: var(--space-md);
        max-width: 400px; margin: 0 auto; z-index: 1000;
        background: var(--bg-secondary); border: 1px solid var(--accent-primary);
        border-radius: var(--radius-lg); padding: var(--space-md);
        box-shadow: var(--shadow-lg), var(--shadow-glow);
        animation: slideUp 0.3s ease;
        display: flex; align-items: center; gap: var(--space-md); flex-wrap: wrap;
    `;
    toast.innerHTML = `
        <span style="flex: 1; font-size: 0.9rem;">🔄 New version available</span>
        <button class="btn btn-primary btn-sm" id="toastReloadBtn">Reload</button>
        <button class="btn btn-secondary btn-sm" id="toastDismissBtn">Later</button>
    `;
    document.body.appendChild(toast);

    $('#toastReloadBtn')?.addEventListener('click', async () => {
        const registration = await navigator.serviceWorker?.getRegistration();
        if (registration?.waiting) {
            navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
            registration.waiting.postMessage({ type: 'skipWaiting' });
        } else {
            location.reload();
        }
    });

    $('#toastDismissBtn')?.addEventListener('click', () => {
        toast.remove();
    });

    // Auto-dismiss after 30 seconds
    setTimeout(() => toast.remove(), 30000);
}

// Add slideUp animation
const style = document.createElement('style');
style.textContent = `
@keyframes slideUp {
    from { opacity: 0; transform: translateY(20px); }
    to { opacity: 1; transform: translateY(0); }
}
`;
document.head.appendChild(style);

// ========================================
// INITIALIZATION
// ========================================
async function init() {
    // Error boundary: catch any init errors and show fallback UI
    try {
        await initCore();
    } catch (error) {
        console.error('[Init] Fatal error:', error);
        State.initError = error;
        showErrorFallback(error);
    }
}

async function initCore() {
    // Cache DOM elements
    DOM.mainContent = $('#mainContent');
    DOM.dayNav = $('#dayNav');
    DOM.bottomNav = $('#bottomNav');
    DOM.fabWorkout = $('#fabWorkout');
    DOM.wakeLockIndicator = $('#wakeLockIndicator');

    // Initialize StorageManager (IndexedDB)
    await StorageManager.init();

    // Load saved state with migration
    const rawState = await StorageManager.exportFullState();
    const migratedState = await migrateState(rawState);

    // Apply migrated state to State object
    State.completedExercises = new Set(migratedState.completedExercises || []);
    State.completedDays = new Set(migratedState.completedDays || []);
    State.exerciseLogs = new Map(Object.entries(migratedState.exerciseLogs || {}));
    State.sessionHistory = migratedState.sessionHistory || [];
    State.settings = { ...State.settings, ...(migratedState.settings || {}) };
    State.settings.reducedMotion = prefersReducedMotion();

    // Load new features state
    State.bodyweightLogs = new Map(Object.entries(migratedState.bodyweightLogs || {}));
    State.painLogs = new Map(Object.entries(migratedState.painLogs || {}));
    State.readinessLogs = new Map(Object.entries(migratedState.readinessLogs || {}));

    // Load v3 state
    State.periodization = migratedState.periodization || State.periodization;
    State.adherence = migratedState.adherence || State.adherence;
    State.deviceId = migratedState.deviceId || ('device_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9));

    // Save migrated state back if version changed
    if (migratedState.schemaVersion !== (rawState.schemaVersion || 1)) {
        await StorageManager.importFullState(migratedState);
        console.log('[Migration] State migrated to v' + STORAGE_VERSION);
    }

    // Load workout data
    try {
        const response = await fetch('assets/data/workout.json');
        if (!response.ok) throw new Error('Failed to load workout data');
        State.program = await response.json();
    } catch (error) {
        console.error('Failed to load program:', error);
        $('#mainContent').innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">⚠️</div>
                <h3 class="empty-title">Failed to Load Workout</h3>
                <p class="empty-message">Could not load workout data. Please check console.</p>
            </div>
        `;
        return;
    }

    // Initialize periodization (calculate current block/week)
    initializePeriodization();

    // Determine starting day
    const { week, dayIndex } = getCurrentWeekAndDay();
    State.currentWeek = week;
    State.currentDayIndex = dayIndex;

    // Initial render
    renderDayTabs();
    updateDayTabs();
    updateCurrentDateDisplay();
    updateProgressRing();

    // Show safety reminder on first load
    const hasSeenSafety = localStorage.getItem('fighter_safety_seen');
    if (!hasSeenSafety) {
        setTimeout(() => {
            alert('⚠️ SAFETY FIRST: Sharp joint pain = STOP. Tell an adult. Warm-up 10 min every session. Form > Reps > Weight.');
            localStorage.setItem('fighter_safety_seen', 'true');
        }, 1000);
    }

    // Check and show daily readiness check-in
    checkAndShowReadiness();

    // Check for program completion
    setTimeout(showProgramCompletion, 2000);

    renderMainContent();

    // Event listeners
    document.addEventListener('keydown', handleKeydown);

    // Bottom nav & FAB - both must show pain check before workout
    $$('.nav-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.dataset.view === 'workout') {
                showPainCheck();
            } else {
                switchView(btn.dataset.view);
            }
        });
    });

    // FAB
    const fab = $('#fabWorkout');
    if (fab) {
        fab.addEventListener('click', () => {
            if (State.currentView !== 'workout') {
                showPainCheck();
            }
        });
    }

    // Close modals on overlay click
    $$('.modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeAllModals();
        });
    });

    // Setup daily reminder if enabled
    if (State.settings.dailyReminderEnabled) {
        setupDailyReminder();
    }

    // Service Worker registration (relative path for GitHub Pages)
    if ('serviceWorker' in navigator) {
        try {
            const registration = await navigator.serviceWorker.register('sw.js', { scope: './' });
            setupSWUpdateListener(registration);
        } catch (e) { /* SW optional */ }
    }

    console.log('🥊 Fighter Workout System v2.0 initialized');
    console.log(`📅 Week ${State.currentWeek}, Day ${State.currentDayIndex + 1}: ${State.program.schedule[State.currentDayIndex].focus}`);
}

// ========================================
// START APP
// ========================================
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}

// Export for debugging
window.FighterWorkout = { State, switchDay, switchView, getState: () => State };