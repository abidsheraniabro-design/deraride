import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '@/lib/theme';

export function formatTime(iso?: string) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function ChatBubble({
  text,
  mine,
  createdAt,
}: {
  text: string;
  mine: boolean;
  createdAt?: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const time = formatTime(createdAt);
  if (mine) {
    return (
      <LinearGradient
        colors={[colors.bubbleOwn, colors.bubbleOwn, colors.bubbleOwn] as [string, string, string]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.bubble, styles.mine]}
      >
        <Text style={[styles.text, styles.mineText]}>{text}</Text>
        {Boolean(time) && (
          <Text style={[styles.time, styles.mineTime]}>{time}</Text>
        )}
      </LinearGradient>
    );
  }
  return (
    <View style={[styles.bubble, styles.other]}>
      <Text style={styles.text}>{text}</Text>
      {Boolean(time) && <Text style={styles.time}>{time}</Text>}
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    bubble: {
      maxWidth: '80%',
      marginVertical: 3,
      paddingHorizontal: 13,
      paddingVertical: 9,
      borderRadius: 19,
      shadowColor: c.shadow,
      shadowOpacity: 0.07,
      shadowRadius: 5,
      shadowOffset: { width: 0, height: 2 },
      elevation: 2,
    },
    mine: {
      alignSelf: 'flex-end',
      borderTopRightRadius: 5,
      borderBottomRightRadius: 19,
      borderBottomLeftRadius: 19,
      borderTopLeftRadius: 19,
      borderWidth: 1,
      borderColor: c.border,
      shadowColor: c.shadow,
      shadowOpacity: 0.22,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 4 },
      elevation: 3,
    },
    other: {
      alignSelf: 'flex-start',
      backgroundColor: c.bubbleOther,
      borderTopLeftRadius: 5,
      borderBottomLeftRadius: 19,
      borderBottomRightRadius: 19,
      borderTopRightRadius: 19,
      borderWidth: 1,
      borderColor: c.border,
    },
    text: {
      color: c.text,
      fontSize: 15,
      lineHeight: 21,
    },
    mineText: {
      color: '#FFFFFF',
    },
    time: {
      marginTop: 3,
      alignSelf: 'flex-end',
      fontSize: 10.5,
      color: c.textMuted,
      fontVariant: ['tabular-nums'],
    },
    mineTime: {
      color: 'rgba(255, 255, 255, 0.95)',
    },
  });
