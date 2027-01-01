# 🥊 Fighter Workout System

A **date-wise, 7-day fighter-style home workout program** designed for a 14-year-old intermediate athlete returning to training. Built as a clean, offline-capable PWA with HTML/CSS/JS — no frameworks, no dependencies.

## 🎯 Program Overview

| Attribute | Details |
|-----------|---------|
| **Target** | 14 yr old, intermediate, returning after break |
| **Style** | Fighter: technique + explosive strength > pure hypertrophy |
| **Duration** | 7 days (Jan 1–7, 2027) |
| **Session Length** | ≤ 60 minutes (Day 4 = 45 min active recovery) |
| **Equipment** | Pull-up bar, Backpack (biceps curls & overhead press ONLY), Floor space |
| **Knee Restriction** | **Only Bulgarian Split Squats** for legs — no other squat variations |

---

## 📅 7-Day Schedule

| Date | Day | Focus | Duration |
|------|-----|-------|----------|
| **Jan 1 (Fri)** | Day 1 | Upper Body Power + Core | 60 min |
| **Jan 2 (Sat)** | Day 2 | Lower Body Explosive + Mobility | 60 min |
| **Jan 3 (Sun)** | Day 3 | Pull/Back (Bar Only) + Technique | 60 min |
| **Jan 4 (Mon)** | Day 4 | **Active Recovery / Mobility Flow** | 45 min |
| **Jan 5 (Tue)** | Day 5 | Push Power + Plyometrics | 60 min |
| **Jan 6 (Wed)** | Day 6 | **Fight Simulation + Conditioning** (Hardest) | 60 min |
| **Jan 7 (Thu)** | Day 7 | Full Body Skill + Mobility | 50 min |

---

## 🚫 Strict Restrictions (Knee-Safe & Age-Appropriate)

- ❌ **No handstands, muscle-ups, or advanced gymnastics**
- ❌ **No squats except Bulgarian Split Squats** (knee load management)
- ❌ **No weighted back exercises with backpack** (rows, deadlifts, shrugs)
- ✅ Backpack **ONLY** for: biceps curls (hammer/supinated), overhead press, goblet carries
- ✅ 10-min warm-up **non-negotiable** (growth plates open at 14)
- ✅ Form > Reps > Weight — always

---

## ✨ App Features

- **Date-wise navigation** — tabs + bottom nav (mobile)
- **Exercise detail expansion** — sets, reps, duration, rest, muscle group, description, coaching notes
- **Rest timer modal** — with presets (30s–5min), sound/vibration on complete
- **Progress tracking** — per-exercise checkboxes, day completion, progress ring
- **Celebration modal** — on day completion with stats
- **Offline-capable** — Service Worker caches all assets
- **Keyboard accessible** — Arrow keys navigate days, Space/Enter toggles exercises
- **Reduced motion support** — respects `prefers-reduced-motion`
- **Data persistence** — localStorage (completed exercises/days)
- **Zero dependencies** — vanilla ES6 modules, ~50KB total

---

## 🛠 Tech Stack

- **HTML5** — semantic, accessible markup
- **CSS Custom Properties** — theming, dark fighter aesthetic
- **Vanilla ES6 Modules** — no build step required
- **Service Worker** — offline-first caching
- **localStorage** — progress persistence

---

## 📁 Repository Structure

```
fighter-workout/
├── index.html              # Main app entry
├── README.md               # This file
├── assets/
│   ├── css/
│   │   └── style.css       # Complete stylesheet (~23KB)
│   ├── js/
│   │   └── app.js          # Application logic (~29KB)
│   └── data/
│       └── workout.json    # Full 7-day program (~58KB)
└── sw.js                   # Service Worker (optional)
```

---

## 🚀 Quick Start

### Option 1: Open Directly
```bash
# Clone and open in browser
git clone <your-repo-url>
cd fighter-workout
open index.html  # or double-click
```

### Option 2: Local Server (Recommended for SW)
```bash
# Python 3
python -m http.server 8000

# Node.js (npx)
npx serve .

# PHP
php -S localhost:8000
```
Then open `http://localhost:8000`

### Option 3: GitHub Pages
1. Push to GitHub
2. Settings → Pages → Deploy from branch (`main` / `root`)
3. Access at `https://<username>.github.io/fighter-workout/`

---

## 📱 Usage

1. **Open the app** — loads Day 1 (or your last incomplete day)
2. **Swipe/click tabs** to navigate days
3. **Tap exercise header** to expand details (form cues, coaching notes)
4. **Tap ⏱ rest button** to start rest timer with presets
5. **Tap ✓ icon** to mark exercise complete
6. **Complete all exercises** → auto-triggers celebration → mark day complete
7. **Progress saved automatically** in browser localStorage

### Keyboard Shortcuts
| Key | Action |
|-----|--------|
| `←` `→` | Previous/Next day |
| `Space` / `Enter` | Toggle exercise (when focused) |
| `Esc` | Close any modal |

---

## 📊 Program Design Principles

### For 14-Year-Old Returning Athlete
- **Growth plate safety**: No axial spinal loading, no failed heavy reps
- **Joint preparation**: 10-min warm-up every session (wrists, shoulders, hips, ankles)
- **Technique first**: Fighter style = movement quality > fatigue
- **Progressive overload**: +1 rep/set or +1kg backpack weekly

### Fighter-Specific
- **Shadow boxing daily** — technique, footwork, defense, visualization
- **Explosive power** — clap push-ups, jump squats, broad jumps, tuck jumps
- **Core for rotation** — hollow body, hanging leg raises, side plank dips, Russian twists
- **Pulling strength** — pull-ups, chin-ups, rows, commando pull-ups (grappling/clinch carryover)

### Knee-Safe Leg Training
| Allowed | Forbidden |
|---------|-----------|
| Bulgarian Split Squats (only squat) | Back/front/goblet squats |
| Jump Squats (plyometric) | Lunges (if knee pain) |
| Single-Leg RDL | Step-ups (if knee pain) |
| Calf Raises | Leg press/extensions |

---

## 🔧 Customization

### Change Dates
Edit `assets/data/workout.json` → each day's `date` field (YYYY-MM-DD)

### Add/Remove Exercises
Modify the `exercises` arrays in each section. Required fields:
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
  "notes": "Coaching cues"
}
```

### Adjust Timing
Change `durationMinutes` in sections or `estimatedDurationMinutes` in day object.

---

## 🌐 Browser Support

- Chrome 80+, Firefox 75+, Safari 14+, Edge 80+
- Requires: ES6 Modules, CSS Custom Properties, localStorage, Service Worker (optional)
- Works offline after first load

---

## 📄 License

MIT License — Use freely for personal training. Attribution appreciated.

---

## 🙏 Acknowledgments

Built for a 14-year-old fighter who understands: **muscle doesn't win fights — technique, speed, and strength do.**

> *"The fight is won or lost far away from witnesses — behind the lines, in the gym, and out there on the road, long before I dance under those lights."* — Muhammad Ali

---

**Train smart. Stay humble. Keep fighting.** 🥊