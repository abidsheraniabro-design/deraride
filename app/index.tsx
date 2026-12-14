import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useAuthStore } from '@/store/authStore';
export default function Index() { const { loading, session, profile, roleSelected } = useAuthStore(); if (loading) return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator /></View>; if (!session) return <Redirect href="/(auth)/login" />; if (!profile || !roleSelected) return <Redirect href="/(auth)/role-select" />; return <Redirect href={profile.role === 'driver' ? '/(driver)/dashboard' : '/(customer)/home'} />; }
