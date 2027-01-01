import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';

import { ThemedText, type ThemedTextProps } from '@/components/themed-text';

/**
 * Speaks a result or error to VoiceOver when it appears or changes; iOS has no live regions.
 * shortcut: the same words set again without leaving the screen are not repeated.
 */
export function useAnnounce(message: string | null) {
  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
}

export function StatusText(props: ThemedTextProps & { children: string }) {
  useAnnounce(props.children);
  return <ThemedText {...props} />;
}
