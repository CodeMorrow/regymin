import { useToday } from '@/hooks/use-today';
import type { useSettings } from '@/hooks/use-settings';
import { calculateTargets, weightForTargets } from '@/lib/calculations';

/** Targets from what is saved, not from half-typed input. */
export function useTargets(data: ReturnType<typeof useSettings>['data']) {
  const today = useToday();
  const settings = data?.settings;
  const weight = data ? weightForTargets(data.entries, today, data.firstEntryDate, data.settings.startWeight) : null;
  const targets = calculateTargets({
    weightLb: weight,
    heightInches: settings?.heightInches ?? null,
    age: settings?.age ?? null,
    deficitCalories: settings?.deficitTarget ?? null,
  });
  return { targets, weight };
}
