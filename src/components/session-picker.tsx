import { Modal, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { DateStepper } from '@/components/date-stepper';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  EXTRA_PROGRAMS,
  PROGRAMS,
  variationsFor,
  type ProgramName,
  type Variation,
} from '@/constants/exercises';
import { Spacing } from '@/constants/theme';

interface SessionPickerProps {
  visible: boolean;
  onClose: () => void;
  date: string;
  onDate: (date: string) => void;
  program: ProgramName;
  onProgram: (program: ProgramName) => void;
  variation: Variation;
  onVariation: (variation: Variation) => void;
  isSaving: boolean;
  isLoading: boolean;
}

/** Which day, program and cut the Lifting screen is on. */
export function SessionPicker(props: SessionPickerProps) {
  const { program, isSaving } = props;
  const label = (text: string) => (
    <ThemedText type="sectionTitle" themeColor="textSecondary">
      {text}
    </ThemedText>
  );
  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={props.onClose}>
      <ThemedView style={styles.sheet}>
        <ThemedText type="subtitle" accessibilityRole="header">
          Choose a session
        </ThemedText>
        <DateStepper date={props.date} onChange={props.onDate} disabled={isSaving} />
        {label('Scheduled')}
        <SegmentedControl options={PROGRAMS} value={program} onChange={props.onProgram} wrap disabled={isSaving} />
        {/* Pickable any day, never scheduled. */}
        {label('Any day')}
        <SegmentedControl options={EXTRA_PROGRAMS} value={program} onChange={props.onProgram} wrap disabled={isSaving} />
        {variationsFor(program).length > 1 ? (
          <>
            {label('Variation, this session only')}
            <SegmentedControl
              options={[...variationsFor(program)]}
              value={props.variation}
              onChange={(v) => props.onVariation(v as Variation)}
              accessibilityLabelFor={(v) => `Variation ${v}`}
              disabled={isSaving || props.isLoading}
            />
          </>
        ) : null}
        <Button label="Done" variant="secondary" onPress={props.onClose} />
      </ThemedView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, padding: Spacing.four, gap: Spacing.three },
});
