import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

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
  const time = formatTime(createdAt);
  if (mine) {
    return (
      <LinearGradient
        colors={['#22b79b', '#1f8a70', '#0f766e']}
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

const styles = StyleSheet.create({
  bubble: {
    maxWidth: '80%',
    marginVertical: 3,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 19,
    shadowColor: '#0f172a',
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
    borderColor: 'rgba(94, 234, 212, 0.45)',
    shadowColor: '#0f766e',
    shadowOpacity: 0.22,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  other: {
    alignSelf: 'flex-start',
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 5,
    borderBottomLeftRadius: 19,
    borderBottomRightRadius: 19,
    borderTopRightRadius: 19,
    borderWidth: 1,
    borderColor: '#dcebe6',
  },
  text: {
    color: '#0f172a',
    fontSize: 15,
    lineHeight: 21,
  },
  mineText: {
    color: '#ffffff',
  },
  time: {
    marginTop: 3,
    alignSelf: 'flex-end',
    fontSize: 10.5,
    color: '#94a3b8',
    fontVariant: ['tabular-nums'],
  },
  mineTime: {
    color: 'rgba(236, 254, 255, 0.82)',
  },
});
