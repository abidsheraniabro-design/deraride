import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { PaperProvider } from 'react-native-paper';
import { useAuthStore } from '@/store/authStore';
export default function Layout() { const initialize = useAuthStore(s => s.initialize); useEffect(() => { void initialize(); }, [initialize]); return <PaperProvider><Stack screenOptions={{ headerShown: false }} /></PaperProvider>; }
