# 🥊 Fighter Workout System v2.0

A **date-wise, progressive 7-day fighter-style home workout program** designed for a 14-year-old intermediate athlete returning to training after a long break. Built as a clean, offline-capable PWA with vanilla HTML/CSS/JS — no frameworks, no dependencies, no paid services.

**Live:** https://kusumrwt087-afk.github.io/fighter-workout/
**Repo:** https://github.com/kusumrwt087-afk/fighter-workout

---

## 🎯 Program Overview

| Attribute | Details |
|-----------|---------|
| **Target** | 14 yr old, intermediate, returning after break |
| **Style** | Fighter: technique + explosive strength > pure hypertrophy |
| **Structure** | 7-day repeating weeks, 4-week cycles (3 hard + 1 deload) |
| **Session Length** | ≤ 55 min (Day 4 = Full Rest) |
| **Equipment** | Pull-up bar, Backpack (biceps curls & overhead press ONLY), Floor space, Chair/bench |
| **Knee Restriction** | **Only Bulgarian Split Squats** for legs — no other squat/plyometric variations |

---

## 📅 7-Day Weekly Schedule

| Day | Focus | Duration | Type |
|-----|-------|----------|------|
| **1** | Upper Power + Core | 55 min | Strength |
| **2** | Lower Body (Knee-Safe) + Mobility | 55 min | Strength |
| **3** | Pull/Back (Bar Only) + Technique | 55 min | Strength |
| **4** | **FULL REST DAY** | 0 min | Recovery |
| **5** | Push Power + Plyometrics (Upper) | 55 min | Strength |
| **6** | Fight Simulation + Conditioning | 55 min | Hardest |
| **7** | Full Body Skill + Mobility | 50 min | Skill/Mobility |

**Progression:** Weeks 1-3 = build. Week 4 = deload (50% sets, same intensity). Repeat.

---

## 🚫 Strict Safety Rules (Non-Negotiable)

- ❌ **No handstands, muscle-ups, wall walks, or advanced gymnastics**
- ❌ **No squats except Bulgarian Split Squats** (knee load management)
- ❌ **No jump squats, broad jumps, tuck jumps, walking lunges, bodyweight squats**
- ❌ **No weighted back exercises with backpack** (rows, deadlifts, shrugs)
- ✅ Backpack **ONLY** for: biceps curls (hammer/supinated), overhead press, goblet carries
- ✅ **10-min warm-up EVERY session** — growth plates open at 14
- ✅ **Form > Reps > Weight — always**
- 🛑 **Sharp joint pain = STOP immediately. Tell an adult/coach.**
- 💤 Sleep 8-9 hrs, Protein 1.6-2g/kg, Water 3+ L daily

---

## ✨ App Features (v2.0)

### 🏋️ **Workout Mode** (Guided Single-Exercise Flow)
- One exercise at a time, full screen, big buttons for sweaty hands
- Set counter (−/+) with large display
- **Auto rest timer** starts after logging a set
- **Log reps, backpack weight (kg), RPE (1-10)** per set
- Shows **last session's numbers** (avg reps, weight, RPE) for each exercise
- Easier/Harder variation buttons on every exercise
- **Next/Previous** navigation, "Finish & Log Workout" at end

### ⏱ **Smart Timers** (Timestamp-based, no double-speed bug)
- **Rest Timer** — per-exercise, with presets (30s–5min)
- **Round Timer** — 3 min work / 1 min rest for shadow boxing (auto-advances rounds)
- **EMOM Timer** — Every Minute On The Minute (configurable work/rest)
- **Interval Timer** — Custom work/rest intervals
- **Screen Wake Lock** — keeps screen on during timers
- Sound + vibration on phase changes & completion
- Pause/Resume without time drift

### 📊 **Progress Tracking**
- **Per-set logging** with reps, weight, RPE, timestamp
- **History view** — recent sessions with exercise breakdown
- **Progress charts** (auto-generated) for key lifts:
  - Pull-Ups, Chin-Ups, Diamond Push-Ups, Explosive Push-Ups
  - Bulgarian Split Squats, Overhead Press
- **Streak counter** — consecutive training days
- **Stats cards** — total workouts, sets, reps

### 📅 **Calendar View**
- Weekly grid showing all 7 days
- Navigate weeks forward/back (up to 52 weeks)
- Color coding: ✅ completed, 🔴 today, ⚪ future, ⚫ missed
- Click any day to jump to it

### 🎬 **Form Help via YouTube Search**
- Every exercise has a **"?" button** → opens YouTube search for `"exercise name form tutorial"`
- No hardcoded video URLs (avoid link rot)
- Opens in new tab, filtered for technique content

### 📱 **PWA Features**
- **Installable** on phone (Add to Home Screen)
- **Offline-capable** — Service Worker caches all assets
- **Relative paths** — works on GitHub Pages subdirectory
- **Backup/Restore** — export/import all progress as JSON
- **Data persistence** — localStorage (survives updates)

### 🎨 **Fight-Gym Design**
- Dark theme, red accents, monospace numbers
- **Mobile-first** — single bottom nav bar (5 tabs)
- **Big touch targets** (52px minimum, 64px primary)
- **Timer readable from 2 metres** (huge mono digits)
- One-handed usable with sweaty hands
- Reduced motion support

---

## 🛠 Tech Stack

- **HTML5** — semantic, accessible, PWA manifest
- **CSS Custom Properties** — theming, fight-gym aesthetic
- **Vanilla ES6 Modules** — no build step, ~87KB JS
- **Service Worker** — offline-first, relative paths
- **localStorage** — progress persistence (no backend)
- **Canvas API** — progress charts (no chart library)
- **Screen Wake Lock API** — keeps screen on during timers

---

## 📁 Repository Structure

```
fighter-workout/
├── index.html              # Main app entry
├── manifest.json           # PWA manifest
├── sw.js                   # Service Worker (relative paths)
├── README.md               # This file
├── assets/
│   ├── css/
│   │   └── style.css       # Complete stylesheet (~41KB)
│   ├── js/
│   │   └── app.js          # Application logic (~87KB)
│   └── data/
│       └── workout.json    # Full program with progressions (~64KB)
```

---

## 🚀 Quick Start

### Option 1: Open Directly (Limited SW)
```bash
git clone https://github.com/kusumrwt087-afk/fighter-workout.git
cd fighter-workout
open index.html  # or double-click
```

### Option 2: Local Server (Full PWA)
```bash
# Python 3
python -m http.server 8000

# Node.js
npx serve .

# PHP
php -S localhost:8000
```
Then open `http://localhost:8000`

### Option 3: GitHub Pages (Auto-deployed)
1. Push to GitHub
2. Settings → Pages → Deploy from branch (`main` / `root`)
3. Access at `https://<username>.github.io/fighter-workout/`

---

## 📱 Usage Guide

### First Time Setup
1. Open the app → **Settings** (gear icon) → Set your **Start Date** (when Week 1 begins)
2. Enable **Sound**, **Vibration**, **Screen Wake Lock** as desired
3. Read **Safety Rules** in Settings

### Daily Workout
1. **Today tab** → shows current day based on start date
2. Tap **▶️ Workout** (center bottom button) → **Pain Check** → **Start Workout**
3. For each exercise:
   - Read notes, watch form video (?) if needed
   - Do set → tap **✅ Log Set** → enter reps/weight/RPE
   - **Rest timer auto-starts** → pause/resume as needed
   - Adjust set counter (−/+) → repeat
   - Tap **Next →** for next exercise
4. At end: **Finish & Log Workout** → auto-prompts day complete

### Tracking Progress
- **History tab** → stats, charts, recent sessions
- **Calendar tab** → weekly overview, jump to any day
- **Settings → Export** → download JSON backup
- **Settings → Import** → restore from backup

### Keyboard Shortcuts
| Key | Action |
|-----|--------|
| `1`-`5` | Switch views (Today/Calendar/Workout/History/Settings) |
| `←` `→` | Previous/Next day (Today view) |
| `Space` / `Enter` | Toggle exercise complete (when focused) |
| `Esc` | Close any modal / Exit workout mode |
| `Space` (in timer) | Pause/Resume |
| `R` (in timer) | Reset |

---

## 🔧 Customization

### Change Start Date
Settings → Start Date picker (any past/future date)

### Modify Exercises
Edit `assets/data/workout.json` → each exercise has:
```json
{
  "id": "unique_id",
  "name": "Exercise Name",
  "sets": "3 × 10–12 reps",
  "reps": "10-12",
  "durationSeconds": null,
  "restSeconds": 90,
  "muscleGroup": "Target Muscles",
  "description": "How to perform",
  "notes": "Coaching cues",
  "easier": "Regression option",
  "harder": "Progression option",
  "youtubeSearch": "search terms for form video",
  "trackProgress": true,
  "progressKey": "unique_key_for_charts",
  "allowBackpackWeight": true
}
```

### Adjust Timing
Change `durationMinutes` in sections or `estimatedDurationMinutes` in day object.

### Add Tracked Exercises for Charts
Add `"trackProgress": true` and unique `"progressKey"` to exercise → auto-appears in History charts.

---

## 🌐 Browser Support

- Chrome 80+, Firefox 75+, Safari 14+, Edge 80+
- Requires: ES6 Modules, CSS Custom Properties, localStorage, Service Worker, Canvas API
- **Wake Lock API** — Chrome 84+, Edge 84+, Opera 70+ (gracefully degrades)
- Works offline after first load

---

## 📄 License

MIT License — Use freely for personal training. Attribution appreciated.

---

## 🙏 Acknowledgments

Built for a 14-year-old fighter who understands: **muscle doesn't win fights — technique, speed, and strength do.**

> *"The fight is won or lost far away from witnesses — behind the lines, in the gym, and out there on the road, long before I dance under those lights."* — Muhammad Ali

---

## 📝 Changelog (v2.0)

### Phase 1: Bug Fixes ✅
- Fixed celebration modal reopening loop
- Exercise details now collapse/expand on tap (not always open)
- Fixed header date overwrite when ticking exercises
- Timer uses **timestamp-based logic** — no double-speed on double-click
- Pause/Resume works correctly, wake lock + sound/vibration persist
- Service Worker uses **relative paths** — works on GitHub Pages
- Dates now **user-configurable** — supports weeks 2, 3, 4, 52+

### Phase 2: Safety (14yo, returning, knee issues) ✅
- **Only Bulgarian Split Squats** for legs — removed bodyweight squats, walking lunges, jump squats, broad jumps, tuck jumps
- Removed muscle-up drills, wall walks, false-grip transition work
- **Day 4 = Full Rest Day** (was active recovery)
- Week 1 lighter (deload-style), then 3 hard / 1 deload cycle
- **Pain Check modal** before every workout mode entry
- Safety rules displayed in Settings + first-load alert
- No calorie/weight-loss/supplement features

### Phase 3: Useful Features ✅
- **Workout Mode**: guided single-exercise flow with set counter, auto rest timer, Next button
- **Per-set logging**: reps, backpack weight (kg), RPE (1-10)
- **History + Progress Charts**: pull-ups, push-ups, split squats, overhead press tracked automatically
- **Round Timer** (3min/1min) + **EMOM Timer** + **Interval Timer** with auto-advance
- **Easier/Harder variation** for every exercise
- **YouTube search links** for form help (no hardcoded URLs)
- **Weekly progression**: +1 rep or +1kg, deload every 4th week
- **PWA installable**, **Backup/Restore** JSON, **no data loss** on updates

### Phase 4: Design ✅
- Mobile-first, single bottom nav bar (5 tabs)
- Big buttons (52px/64px) for sweaty hands
- Timer digits huge (clamp 4rem–6rem) readable from 2m
- Fight-gym aesthetic: dark, red accents, mono numbers
- One-handed operation

### Phase 5: Testing ✅
- Tested at 360px width (iPhone SE)
- All buttons clickable, no console errors
- Offline mode verified (SW caches all assets)
- README updated

---

**Train smart. Stay humble. Keep fighting.** 🥊