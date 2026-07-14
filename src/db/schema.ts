import type { SQLiteDatabase } from 'expo-sqlite';

export const DB_NAME = 'regymin.db';

export type DayType = 'Upper 1' | 'Lower 1' | 'Upper 2' | 'Lower 2';

export interface DailyEntry {
  date: string; // YYYY-MM-DD, primary key
  weight: number | null; // lb
  calories: number | null;
  protein: number | null; // grams
  water: number | null; // oz
  sleepHours: number | null;
  steps: number | null;
  workoutType: string | null;
  notes: string | null;
}

export interface LiftEntry {
  id: number;
  date: string; // YYYY-MM-DD
  dayType: DayType;
  exerciseName: string;
  weight: number | null;
  reps: string | null; // e.g. "8,8,7,6"
}

export interface Settings {
  id: 1;
  startWeight: number | null;
  goalWeight: number | null;
  heightInches: number | null;
  calorieTarget: number | null;
  proteinTarget: number | null;
}

export async function migrateDbIfNeeded(db: SQLiteDatabase) {
  const result = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const currentVersion = result?.user_version ?? 0;
  if (currentVersion >= 1) return;

  await db.execAsync(`
    PRAGMA journal_mode = 'wal';

    CREATE TABLE IF NOT EXISTS daily_entries (
      date TEXT PRIMARY KEY,
      weight REAL,
      calories INTEGER,
      protein INTEGER,
      water REAL,
      sleep_hours REAL,
      steps INTEGER,
      workout_type TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS lift_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      day_type TEXT NOT NULL,
      exercise_name TEXT NOT NULL,
      weight REAL,
      reps TEXT,
      UNIQUE(date, exercise_name)
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      start_weight REAL,
      goal_weight REAL,
      height_inches REAL,
      calorie_target INTEGER,
      protein_target INTEGER
    );

    INSERT OR IGNORE INTO settings (id, goal_weight, calorie_target, protein_target)
    VALUES (1, NULL, NULL, NULL);

    PRAGMA user_version = 1;
  `);
}
