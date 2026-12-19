import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme';
import { useDebugStore } from '@/store/debugStore';

function clock(value: number | null) {
  if (!value) return '—';
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Small diagnostics strip shown on ride/chat/dashboard screens while testing
 * Realtime: channel status + timestamp of the last received event.
 *
 * Visible automatically in __DEV__ builds; in release builds it is hidden
 * unless the tester opts in from Profile → Realtime diagnostics.
 */
export function RealtimeDebugLine({
  label,
  status,
  lastEventAt,
  lastEventType,
}: {
  label: string;
  status: string;
  lastEventAt: number | null;
  lastEventType?: string | null;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const diagnosticsEnabled = useDebugStore(s => s.realtimeDiagnostics);
  if (!__DEV__ && !diagnosticsEnabled) return null;
  const healthy = status === 'SUBSCRIBED';
  return (
    <View style={styles.wrap} accessibilityLabel={`Realtime ${label} status ${status}`}>
      <View style={[styles.dot, { backgroundColor: healthy ? colors.success : colors.warning }]} />
      <Text numberOfLines={1} style={styles.text}>
        RT[{label}] {status} · last event {clock(lastEventAt)}
        {lastEventType ? ` (${lastEventType})` : ''}
      </Text>
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    wrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 4,
      backgroundColor: c.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    dot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    text: {
      flex: 1,
      color: c.textMuted,
      fontSize: 10.5,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
  });
