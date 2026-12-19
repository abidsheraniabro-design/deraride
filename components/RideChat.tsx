import { devLog } from '@/lib/logger';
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
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AudioQuality,
  IOSOutputFormat,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  type RecordingOptions,
} from 'expo-audio';
import { File } from 'expo-file-system';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { ChatBubble } from './ChatBubble';
import { RealtimeDebugLine } from './RealtimeDebugLine';
import { RideContactCard } from './RideContactCard';
import { RideLiveMiniMap } from './RideLiveMiniMap';
import { VoiceBubble } from './VoiceBubble';
import { useRealtimeDebug } from '@/hooks/useRealtimeDebug';
import { useTheme } from '@/lib/theme';
import { withRetry } from '@/lib/network';
import {
  ensureRealtimeAuth,
  logRealtimePayload,
  observeChannel,
} from '@/lib/realtime';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';

type Message = {
  id: string;
  content: string | null;
  sender_id: string;
  created_at: string;
  message_type: string | null;
  audio_url: string | null;
  audio_duration: number | null;
};

const HEADER_BAR_HEIGHT = 56;
const MAX_VOICE_SECONDS = 20;
const MAX_VOICE_MS = MAX_VOICE_SECONDS * 1000;
const CHAT_POLL_MS = 5000;
const SEND_FALLBACK_MS = 3000;
const MESSAGE_COLUMNS = 'id,content,sender_id,created_at,message_type,audio_url,audio_duration';

// Low-bitrate mono AAC in an M4A container (48 kbps, ~120 KB for 20s max).
const VOICE_RECORDING_OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  extension: '.m4a',
  sampleRate: 44100,
  numberOfChannels: 1,
  bitRate: 48000,
  android: {
    ...RecordingPresets.HIGH_QUALITY.android,
    extension: '.m4a',
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    ...RecordingPresets.HIGH_QUALITY.ios,
    extension: '.m4a',
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.MEDIUM,
  },
  web: {
    ...RecordingPresets.HIGH_QUALITY.web,
    mimeType: 'audio/mp4',
    bitsPerSecond: 48000,
  },
};

function formatDuration(seconds: number) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const clamped = Math.min(safe, MAX_VOICE_SECONDS);
  const minutes = Math.floor(clamped / 60);
  const rest = Math.floor(clamped % 60);
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function uuidV4() {
  const bytes = new Uint8Array(16);
  const cryptoApi = (globalThis as {
    crypto?: { getRandomValues?: (array: Uint8Array) => Uint8Array };
  }).crypto;
  if (cryptoApi?.getRandomValues) {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const QUICK_REPLIES: Record<'customer' | 'driver', string[]> = {
  customer: [
    'Main 2 min me pohanch raha hoon',
    'Aap kahan hain?',
    'Fare PKR ___ theek hai?',
  ],
  driver: [
    'Main aa raha hoon',
    'Main 2 min me pohanch raha hoon',
    'Aap kahan hain?',
  ],
};

export function RideChat({
  rideId,
  title = 'Ride chat',
  role,
}: {
  rideId: string;
  title?: string;
  role: 'customer' | 'driver';
}) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const user = useAuthStore(s => s.session?.user);
  const quickReplies = QUICK_REPLIES[role];

  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [sendError, setSendError] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [uploadingVoice, setUploadingVoice] = useState(false);
  const recorder = useAudioRecorder(VOICE_RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 200);
  const recordingRef = useRef(false);
  const finishingRef = useRef(false);
  const preparedRef = useRef(false);
  const autoStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopRecordingRef = useRef<(mode: 'send' | 'cancel') => Promise<void>>(async () => {});
  const sendFallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRealtimeAtRef = useRef(0);
  const {
    status: realtimeStatus,
    setStatus: setRealtimeStatus,
    lastEventAt,
    lastEventType,
    markEvent,
  } = useRealtimeDebug();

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

  /** Merge messages from the server without clobbering optimistic local rows. */
  const fetchMessages = useCallback(
    async (initial: boolean) => {
      if (!rideId) return;
      if (initial) {
        setLoading(true);
        setLoadError('');
      }
      const { data, error } = await supabase
        .from('messages')
        .select(MESSAGE_COLUMNS)
        .eq('ride_id', rideId)
        .order('created_at', { ascending: true });
      if (error) {
        if (initial) {
          setLoadError(error.message);
          setLoading(false);
        } else {
          devLog('[realtime:chat] fallback poll failed', error.message);
        }
        return;
      }
      const rows = (data as Message[]) ?? [];
      setMessages(prev => {
        const byId = new Map<string, Message>();
        for (const message of prev) byId.set(message.id, message);
        for (const message of rows) byId.set(message.id, message);
        return Array.from(byId.values()).sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
        );
      });
      if (initial) {
        setLoading(false);
        requestAnimationFrame(() => scrollToEnd(false));
      }
    },
    [rideId, scrollToEnd],
  );

  useEffect(() => {
    if (!rideId) {
      setLoading(false);
      return;
    }
    let active = true;
    let channel: RealtimeChannel | null = null;
    const label = `chat:${rideId}`;

    void fetchMessages(true);

    // Fallback: poll for new messages every 5 seconds while the chat is open,
    // so messages still arrive even when Realtime is unavailable.
    const poll = setInterval(() => {
      if (!active) return;
      void fetchMessages(false).then(() => {
        if (active && atBottom.current) scrollToEnd();
      });
    }, CHAT_POLL_MS);

    void (async () => {
      // Resolve the stored session and set the Realtime access token BEFORE
      // creating/subscribing the channel. Without this the join payload has no
      // token, RLS is never evaluated and message INSERTs are dropped.
      const authed = await ensureRealtimeAuth(label);
      if (!active) return;
      if (!authed) {
        setRealtimeStatus('CHANNEL_ERROR');
        return;
      }
      const next = supabase
        .channel(`ride-chat-${rideId}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'messages', filter: `ride_id=eq.${rideId}` },
          payload => {
            if (!active) return;
            logRealtimePayload(label, payload);
            const incoming = payload.new as Message;
            if (!incoming?.id) return;
            lastRealtimeAtRef.current = Date.now();
            markEvent(payload.eventType ?? 'INSERT');
            setMessages(prev =>
              prev.some(m => m.id === incoming.id) ? prev : [...prev, incoming],
            );
            if (atBottom.current) scrollToEnd();
          },
        );
      channel = next;
      observeChannel(next, label, status => {
        if (active) setRealtimeStatus(status);
      });
    })();

    return () => {
      active = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [rideId, fetchMessages, markEvent, setRealtimeStatus, scrollToEnd]);

  /**
   * If no Realtime event arrives within 3 seconds of sending, fetch once so
   * the other side's reply/echo is never blocked by a dead subscription. The
   * 5-second poll above keeps running afterwards.
   */
  const scheduleSendFallback = useCallback(
    (sentAt: number) => {
      if (sendFallbackTimer.current) clearTimeout(sendFallbackTimer.current);
      sendFallbackTimer.current = setTimeout(() => {
        sendFallbackTimer.current = null;
        if (lastRealtimeAtRef.current >= sentAt) return;
        devLog('[realtime:chat] no realtime event 3s after send; fetching messages');
        void fetchMessages(false).then(() => {
          if (atBottom.current) scrollToEnd();
        });
      }, SEND_FALLBACK_MS);
    },
    [fetchMessages, scrollToEnd],
  );

  useEffect(
    () => () => {
      if (sendFallbackTimer.current) {
        clearTimeout(sendFallbackTimer.current);
        sendFallbackTimer.current = null;
      }
    },
    [],
  );

  async function send() {
    const value = text.trim();
    if (!value || !user || sending) return;
    setSending(true);
    setSendError('');
    setText('');
    const sentAt = Date.now();
    const { data, error } = await supabase
      .from('messages')
      .insert({ ride_id: rideId, sender_id: user.id, content: value, message_type: 'text' })
      .select(MESSAGE_COLUMNS)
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
      scheduleSendFallback(sentAt);
    }
    setSending(false);
  }

  function errorText(error: unknown) {
    return error instanceof Error ? error.message : JSON.stringify(error);
  }

  useEffect(() => {
    if (recording && recorderState.durationMillis >= MAX_VOICE_MS) {
      void stopRecordingRef.current('send');
    }
  }, [recording, recorderState.durationMillis]);

  useEffect(() => {
    return () => {
      if (autoStopTimer.current) {
        clearTimeout(autoStopTimer.current);
        autoStopTimer.current = null;
      }
      // Leaving the chat mid-recording must release the microphone.
      if (recordingRef.current) {
        recordingRef.current = false;
        void recorder.stop().catch(() => {});
        void setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
      }
    };
  }, [recorder]);

  async function startRecording() {
    if (recording || recordingRef.current || uploadingVoice || sending) return;
    setSendError('');
    Keyboard.dismiss();
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setSendError('Microphone permission is required to record a voice message.');
        return;
      }
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      // prepareToRecordAsync() initialises a fresh native recording session.
      // stop() releases the previous recorder, so this runs before every note
      // and the second, third and later voice notes keep working.
      if (!preparedRef.current) {
        await recorder.prepareToRecordAsync();
        preparedRef.current = true;
      }
      finishingRef.current = false;
      recordingRef.current = true;
      recorder.record();
      setRecording(true);
      if (autoStopTimer.current) clearTimeout(autoStopTimer.current);
      autoStopTimer.current = setTimeout(() => {
        void stopRecordingRef.current('send');
      }, MAX_VOICE_MS);
    } catch (error) {
      recordingRef.current = false;
      preparedRef.current = false;
      setRecording(false);
      setSendError(`Could not start recording: ${errorText(error)}`);
      void setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
    }
  }

  async function stopRecording(mode: 'send' | 'cancel') {
    if (!recordingRef.current || finishingRef.current) return;
    finishingRef.current = true;
    recordingRef.current = false;
    if (autoStopTimer.current) {
      clearTimeout(autoStopTimer.current);
      autoStopTimer.current = null;
    }
    setRecording(false);
    let uri: string | null = null;
    try {
      const durationMillis = Math.min(recorderState.durationMillis, MAX_VOICE_MS);
      await recorder.stop();
      preparedRef.current = false;
      uri = recorder.uri;
      if (mode === 'cancel') return;
      if (!uri) throw new Error('The recording produced no audio file.');
      const seconds = Math.min(durationMillis / 1000, MAX_VOICE_SECONDS);
      if (seconds < 0.5) {
        setSendError('Voice message too short — hold the mic a little longer.');
        return;
      }
      await uploadVoice(uri, seconds);
    } catch (error) {
      setSendError(`Could not finish the recording: ${errorText(error)}`);
    } finally {
      // Fully reset the recorder session for the next note. stop() releases
      // the native recorder; startRecording() prepares a fresh one after the
      // audio mode is set back to recording, so every note starts cleanly.
      recordingRef.current = false;
      finishingRef.current = false;
      setRecording(false);
      setUploadingVoice(false);
      if (autoStopTimer.current) {
        clearTimeout(autoStopTimer.current);
        autoStopTimer.current = null;
      }
      if (uri) {
        try {
          new File(uri).delete();
        } catch {
          // The temp file may already have been cleaned up by the OS.
        }
      }
      preparedRef.current = false;
      try {
        await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      } catch {
        // Ignore audio-mode reset failures; the next note re-enables recording.
      }
    }
  }
  stopRecordingRef.current = stopRecording;

  async function uploadVoice(uri: string, seconds: number) {
    if (!user) return;
    setUploadingVoice(true);
    setSendError('');
    try {
      // UUID + timestamp: even two fast recordings in the same millisecond
      // cannot collide, and upsert is deliberately disabled.
      const path = `${rideId}/${uuidV4()}-${Date.now()}.m4a`;
      // Upload an ArrayBuffer (no FormData/Blob) for reliable Android release uploads.
      const { error: uploadError } = await withRetry('Voice upload', async () => {
        const bytes = await new File(uri).arrayBuffer();
        return supabase.storage
          .from('chat-voice')
          .upload(path, bytes, { contentType: 'audio/mp4', upsert: false });
      });
      if (uploadError) throw uploadError;

      const audioUrl = supabase.storage.from('chat-voice').getPublicUrl(path).data.publicUrl;
      const sentAt = Date.now();
      const { data, error } = await supabase
        .from('messages')
        .insert({
          ride_id: rideId,
          sender_id: user.id,
          content: null,
          message_type: 'voice',
          audio_url: audioUrl,
          audio_duration: Number(seconds.toFixed(1)),
        })
        .select(MESSAGE_COLUMNS)
        .single();
      if (error) throw error;

      if (data) {
        const inserted = data as Message;
        setMessages(prev => (prev.some(m => m.id === inserted.id) ? prev : [...prev, inserted]));
        atBottom.current = true;
        scrollToEnd();
        scheduleSendFallback(sentAt);
      }
    } catch (error) {
      setSendError(`Voice message not sent: ${errorText(error)}`);
    } finally {
      setUploadingVoice(false);
    }
  }

  const canSend = Boolean(text.trim()) && !sending;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View
        style={{
          height: headerHeight,
          paddingTop: insets.top,
          paddingHorizontal: 6,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          backgroundColor: colors.primary,
        }}
      >
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={{ padding: 8 }}
        >
          <Ionicons name="chevron-back" size={26} color={colors.onPrimary} />
        </Pressable>
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: colors.onPrimary, fontSize: 17, fontWeight: '700' }}
        >
          {title}
        </Text>
      </View>

      {/* Contact header for the other party (avatar, phone, city, car details).
          Only rendered while the ride is active; sits above the KAV so chat and
          keyboard resizing continue to use the remaining height. */}
      <RideContactCard rideId={rideId} />
      <RideLiveMiniMap rideId={rideId} />
      <RealtimeDebugLine
        label="chat"
        status={realtimeStatus}
        lastEventAt={lastEventAt}
        lastEventType={lastEventType}
      />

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
            <ActivityIndicator color={colors.primary} />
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
                <Text style={{ color: colors.textMuted, fontSize: 15, textAlign: 'center' }}>
                  No messages yet — say hi!
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const mine = item.sender_id === user?.id;
              if (item.message_type === 'voice' && item.audio_url) {
                return (
                  <VoiceBubble
                    uri={item.audio_url}
                    duration={Number(item.audio_duration) || 0}
                    mine={mine}
                    createdAt={item.created_at}
                  />
                );
              }
              return (
                <ChatBubble text={item.content ?? ''} mine={mine} createdAt={item.created_at} />
              );
            }}
          />
        )}

        <View
          style={{
            paddingHorizontal: 16,
            paddingVertical: 5,
            backgroundColor: colors.surface,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
          }}
        >
          <Text style={{ color: colors.textMuted, fontSize: 11, textAlign: 'center' }}>
            Chats are automatically deleted 7 days after the ride ends.
          </Text>
        </View>

        {Boolean(loadError) && (
          <Text style={{ color: colors.danger, paddingHorizontal: 16, paddingBottom: 6, fontSize: 13 }}>
            Could not load messages: {loadError}
          </Text>
        )}
        {Boolean(sendError) && (
          <Text style={{ color: colors.danger, paddingHorizontal: 16, paddingBottom: 6, fontSize: 13 }}>
            Could not send: {sendError}
          </Text>
        )}

        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
            backgroundColor: colors.card,
          }}
        >
          {!recording ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{
                paddingHorizontal: 10,
                paddingTop: 8,
                gap: 6,
              }}
              accessibilityLabel="Quick replies"
            >
              {quickReplies.map(reply => (
                <Pressable
                  key={reply}
                  onPress={() => setText(reply)}
                  accessibilityRole="button"
                  accessibilityLabel={`Quick reply: ${reply}`}
                  style={{
                    paddingHorizontal: 11,
                    paddingVertical: 7,
                    borderRadius: 16,
                    backgroundColor: colors.primarySoft,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.border,
                  }}
                >
                  <Text
                    style={{
                      color: colors.primary,
                      fontSize: 12.5,
                      fontWeight: '700',
                    }}
                  >
                    {reply}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: 8,
              paddingHorizontal: 10,
              paddingTop: 8,
              paddingBottom: keyboardOpen ? 8 : Math.max(insets.bottom, 8),
            }}
          >
            {recording ? (
            <>
              <View
                style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger, marginBottom: 16 }}
              />
              <Text
                style={{
                  minWidth: 44,
                  marginBottom: 12,
                  color: colors.text,
                  fontSize: 15,
                  fontWeight: '600',
                  fontVariant: ['tabular-nums'],
                }}
              >
                {formatDuration(recorderState.durationMillis / 1000)}
              </Text>
              <Text style={{ flex: 1, marginBottom: 12, color: colors.textMuted, fontSize: 14 }}>
                Recording voice message…
              </Text>
              <Pressable
                onPress={() => void stopRecording('cancel')}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Cancel recording"
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 21,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.dangerSoft,
                }}
              >
                <Ionicons name="trash-outline" size={19} color={colors.danger} />
              </Pressable>
              <Pressable
                onPress={() => void stopRecording('send')}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Send voice message"
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 21,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.primary,
                }}
              >
                <Ionicons name="checkmark" size={22} color={colors.onPrimary} />
              </Pressable>
            </>
          ) : (
            <>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="Message"
                placeholderTextColor={colors.textMuted}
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
                  backgroundColor: colors.inputBg,
                  color: colors.text,
                  fontSize: 16,
                }}
              />
              {uploadingVoice ? (
                <View
                  style={{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }}
                >
                  <ActivityIndicator color={colors.primary} />
                </View>
              ) : (
                <Pressable
                  onPress={canSend ? send : startRecording}
                  disabled={sending || (!canSend && uploadingVoice)}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={canSend ? 'Send message' : 'Record voice message'}
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 21,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: canSend
                      ? colors.primary
                      : sending
                        ? colors.border
                        : colors.primarySoft,
                  }}
                >
                  <Ionicons
                    name={canSend ? 'send' : 'mic'}
                    size={canSend ? 19 : 20}
                    color={
                      canSend
                        ? colors.onPrimary
                        : sending
                          ? colors.textMuted
                          : colors.primary
                    }
                  />
                </Pressable>
              )}
            </>
          )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
