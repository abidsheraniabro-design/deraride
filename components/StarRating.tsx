import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme';
export function StarRating({ value, onChange }: { value: number; onChange: (n: number) => void }) { const { colors } = useTheme(); return <View style={{ flexDirection: 'row' }}>{[1,2,3,4,5].map(n => <Pressable key={n} onPress={() => onChange(n)}><Text style={{ fontSize: 30, color: n <= value ? colors.warning : colors.textMuted }}>★</Text></Pressable>)}</View>; }
