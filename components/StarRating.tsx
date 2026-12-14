import { Pressable, Text, View } from 'react-native';
export function StarRating({ value, onChange }: { value: number; onChange: (n: number) => void }) { return <View style={{ flexDirection: 'row' }}>{[1,2,3,4,5].map(n => <Pressable key={n} onPress={() => onChange(n)}><Text style={{ fontSize: 30, color: n <= value ? '#f4a261' : '#cbd5e1' }}>★</Text></Pressable>)}</View>; }
