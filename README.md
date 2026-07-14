# Regymin

A personal, continuous health tracker: weight (with a 7-day rolling average, not daily noise), BMI, calories, protein, water, sleep, and a 4-day upper/lower lifting split. Single user, fully local — no backend, no login, no cloud sync.

## Stack

- Expo + Expo Router (file-based routing under `src/app`, Native Tabs for iOS/Android)
- TypeScript, React 19
- `expo-sqlite` for local, on-device data (see `src/db/`)
- `date-fns` for date math

## Getting started

```bash
npm install
npx expo start
```

Scan the QR code with Expo Go on your phone, or press `i` / `a` for the iOS/Android simulator.

## Project structure

```text
src/
  app/            # Expo Router screens (file-based routing)
  components/     # Shared UI (ThemedText, ThemedView, WeightChart, tab bar)
  constants/      # Theme (colors/spacing) and fixed exercise reference lists
  db/             # SQLite schema + queries
  hooks/          # useTheme, useColorScheme
  lib/            # Core calculations (rolling average, BMI, weekly summaries)
```

## Data model

- `daily_entries` — one row per date: weight, calories, protein, water, sleep, steps, workout type, notes
- `lift_entries` — one row per date + exercise: weight, reps
- `settings` — goal weight, optional starting weight, height (for BMI), calorie/protein targets

## Notes

- The 7-day rolling average uses the trailing 7 calendar days, averaging whatever was actually logged in that window (missing days are skipped, not interpolated), and only appears once at least 7 days have passed since your first entry.
- The workout split (Upper 1 / Lower 1 / Upper 2 / Lower 2 / Rest) auto-suggests based on weekday (Mon-Fri) and is editable per entry.
- No push notifications in v1 — see the project history for why (iOS Web/local push reliability without a backend).
- Distribution is direct-to-device for now (Expo Go / `expo run:ios` / `expo run:android`), not an app store listing. EAS Build + Submit is the path if that changes later.
