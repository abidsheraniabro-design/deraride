import { StyleSheet, Text, View } from 'react-native';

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
  return (
    <View
      style={{
        alignSelf: mine ? 'flex-end' : 'flex-start',
        maxWidth: '80%',
        marginVertical: 3,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 16,
        borderTopRightRadius: mine ? 4 : 16,
        borderTopLeftRadius: mine ? 16 : 4,
        backgroundColor: mine ? '#1f8a70' : '#ffffff',
        borderWidth: mine ? 0 : StyleSheet.hairlineWidth,
        borderColor: '#e2e8f0',
        shadowColor: '#0f172a',
        shadowOpacity: 0.05,
        shadowRadius: 2,
        shadowOffset: { width: 0, height: 1 },
        elevation: 1,
      }}
    >
      <Text style={{ color: mine ? '#ffffff' : '#0f172a', fontSize: 15, lineHeight: 21 }}>
        {text}
      </Text>
      {Boolean(time) && (
        <Text
          style={{
            marginTop: 3,
            alignSelf: 'flex-end',
            fontSize: 11,
            color: mine ? 'rgba(255,255,255,0.75)' : '#94a3b8',
          }}
        >
          {time}
        </Text>
      )}
    </View>
  );
}
