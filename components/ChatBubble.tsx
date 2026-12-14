import { Text, View } from 'react-native';
export function ChatBubble({ text, mine }: { text: string; mine: boolean }) { return <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', backgroundColor: mine ? '#d8f3dc' : '#f1f5f9', padding: 10, borderRadius: 14, marginVertical: 4, maxWidth: '80%' }}><Text>{text}</Text></View>; }
