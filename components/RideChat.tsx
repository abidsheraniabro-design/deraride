import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChatBubble } from './ChatBubble';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';

type Message = { id: string; content: string | null; sender_id: string; created_at: string };

const HEADER_BAR_HEIGHT = 56;

export function RideChat({ rideId, title = 'Ride chat' }: { rideId: string; title?: string }) {
  const insets = useSafeAreaInsets();
  const user = useAuthStore(s => s.session?.user);

  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [sendError, setSendError] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const listRef = useRef<FlatList<Message>>(null);
  // Only follow new messages when the reader is already at the bottom, so
  // scrolling back through history is not interrupted.
  const atBottom = useRef(true);
  const headerHeight = insets.top + HEADER_BAR_HEIGHT;

  const scrollToEnd = useCallback((animated = true) => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated }));
  }, []);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => {
        setKeyboardOpen(true);
        atBottom.current = true;
        scrollToEnd();
      },
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardOpen(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, [scrollToEnd]);

  useEffect(() => {
    if (!rideId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError('');

    void supabase
      .from('messages')
      .select('id,content,sender_id,created_at')
      .eq('ride_id', rideId)
      .order('created_at', { ascending: true })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setLoadError(error.message);
        else setMessages((data as Message[]) ?? []);
        setLoading(false);
        scrollToEnd(false);
      });

    const channel = supabase
      .channel(`ride-chat-${rideId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `ride_id=eq.${rideId}` },
        payload => {
          const next = payload.new as Message;
          setMessages(prev => (prev.some(m => m.id === next.id) ? prev : [...prev, next]));
          if (atBottom.current) scrollToEnd();
        },
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [rideId, scrollToEnd]);

  async function send() {
    const value = text.trim();
    if (!value || !user || sending) return;
    setSending(true);
    setSendError('');
    setText('');
    const { data, error } = await supabase
      .from('messages')
      .insert({ ride_id: rideId, sender_id: user.id, content: value })
      .select('id,content,sender_id,created_at')
      .single();
    if (error) {
      setSendError(error.message);
      setText(value);
    } else if (data) {
      // Optimistic append: realtime may be disabled on the table, and the
      // duplicate id check in the subscription keeps this from showing twice.
      const inserted = data as Message;
      setMessages(prev => (prev.some(m => m.id === inserted.id) ? prev : [...prev, inserted]));
      atBottom.current = true;
      scrollToEnd();
    }
    setSending(false);
  }

  const canSend = Boolean(text.trim()) && !sending;

  return (
    <View style={{ flex: 1, backgroundColor: '#f5f6f8' }}>
      <View
        style={{
          height: headerHeight,
          paddingTop: insets.top,
          paddingHorizontal: 6,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          backgroundColor: '#1f8a70',
        }}
      >
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={{ padding: 8 }}
        >
          <Ionicons name="chevron-back" size={26} color="#ffffff" />
        </Pressable>
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: '#ffffff', fontSize: 17, fontWeight: '700' }}
        >
          {title}
        </Text>
      </View>

      {/* The header above lives inside this screen root, so the KAV frame
          already starts at the top of the window. Passing the header height
          here would double-count it and leave a gap above the keyboard. */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        {loading ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color="#1f8a70" />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={m => m.id}
            contentContainerStyle={
              messages.length
                ? { flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: 12, paddingVertical: 14 }
                : { flexGrow: 1 }
            }
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            onScrollBeginDrag={Keyboard.dismiss}
            onScroll={event => {
              const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
              atBottom.current =
                contentSize.height - layoutMeasurement.height - contentOffset.y < 48;
            }}
            scrollEventThrottle={64}
            onContentSizeChange={() => {
              if (atBottom.current && messages.length) scrollToEnd();
            }}
            ListEmptyComponent={
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
                <Text style={{ color: '#64748b', fontSize: 15, textAlign: 'center' }}>
                  No messages yet — say hi!
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <ChatBubble
                text={item.content ?? ''}
                mine={item.sender_id === user?.id}
                createdAt={item.created_at}
              />
            )}
          />
        )}

        {Boolean(loadError) && (
          <Text style={{ color: '#b91c1c', paddingHorizontal: 16, paddingBottom: 6, fontSize: 13 }}>
            Could not load messages: {loadError}
          </Text>
        )}
        {Boolean(sendError) && (
          <Text style={{ color: '#b91c1c', paddingHorizontal: 16, paddingBottom: 6, fontSize: 13 }}>
            Could not send: {sendError}
          </Text>
        )}

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: 8,
            paddingHorizontal: 10,
            paddingTop: 8,
            paddingBottom: keyboardOpen ? 8 : Math.max(insets.bottom, 8),
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: '#d1d5db',
            backgroundColor: '#ffffff',
          }}
        >
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Message"
            placeholderTextColor="#94a3b8"
            multiline
            maxLength={2000}
            accessibilityLabel="Message"
            style={{
              flex: 1,
              minHeight: 42,
              maxHeight: 120,
              paddingHorizontal: 16,
              paddingTop: 10,
              paddingBottom: 10,
              borderRadius: 21,
              backgroundColor: '#f1f5f9',
              color: '#0f172a',
              fontSize: 16,
            }}
          />
          <Pressable
            onPress={send}
            disabled={!canSend}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Send message"
            style={{
              width: 42,
              height: 42,
              borderRadius: 21,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: canSend ? '#1f8a70' : '#cbd5e1',
            }}
          >
            <Ionicons name="send" size={19} color="#ffffff" />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
