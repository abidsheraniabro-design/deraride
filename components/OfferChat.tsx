import { devLog } from '@/lib/logger';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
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
import { ImagePreviewModal } from './ImagePreviewModal';
import { RideLiveMiniMap } from './RideLiveMiniMap';
import { VoiceBubble } from './VoiceBubble';
import { useFocusedState } from '@/hooks/useFocusedState';
import { initials, openExternalUrl, placeText, telUrl, whatsappUrl } from '@/lib/contact';
import { notifyLocal } from '@/lib/notify';
import { claimRideAcceptanceAnnouncement } from '@/lib/rideAcceptanceNotice';
import {
  ensureRealtimeAuth,
  logRealtimePayload,
  observeChannel,
} from '@/lib/realtime';
import {
  acceptRideDeal,
  cleanupRideOffers,
  fetchOfferMessages,
  fetchRideOffer,
  proposeRideDeal,
  rejectRideDeal,
  sendOfferText,
  sendOfferVoice,
} from '@/lib/rideOffers';
import {
  formatPkr,
  isDealPending,
  offerStatusLabel,
  proposalSecondsLeft,
  routeSummaryText,
  type OfferMessage,
  type RideOffer,
} from '@/lib/rideBidding';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';
import type { Ride } from '@/store/rideStore';
import { useAuthStore } from '@/store/authStore';

const MAX_VOICE_SECONDS = 20;
const MAX_VOICE_MS = MAX_VOICE_SECONDS * 1000;
const POLL_MS = 4000;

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

type OtherProfile = {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  phone: string | null;
  role: string | null;
};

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

export function OfferChat({
  offerId,
  role: roleProp,
}: {
  offerId: string;
  role?: 'customer' | 'driver';
}) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const user = useAuthStore(s => s.session?.user);
  const focused = useFocusedState();

  const [offer, setOffer] = useState<RideOffer | null>(null);
  const [ride, setRide] = useState<Ride | null>(null);
  const [other, setOther] = useState<OtherProfile | null>(null);
  const [messages, setMessages] = useState<OfferMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [text, setText] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [dealText, setDealText] = useState('');
  const [dealBusy, setDealBusy] = useState(false);
  const [counterMode, setCounterMode] = useState(false);
  const [actionBusy, setActionBusy] = useState<'accept' | 'reject' | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [brokenAvatar, setBrokenAvatar] = useState('');
  const [preview, setPreview] = useState<{ uri: string; title: string } | null>(null);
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

  const dealInputRef = useRef<TextInput>(null);
  const listRef = useRef<FlatList<OfferMessage>>(null);
  const atBottom = useRef(true);
  const expireCalledRef = useRef(false);
  const mountedRef = useRef(true);
  const lastOfferStatusRef = useRef<string | null>(null);

  const scrollToEnd = useCallback((animated = true) => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated }));
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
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
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const actualRole: 'customer' | 'driver' =
    offer && user ? (offer.customer_id === user.id ? 'customer' : 'driver') : roleProp ?? 'customer';

  const loadMessages = useCallback(
    async (merge: boolean) => {
      if (!offerId) return;
      try {
        const rows = await fetchOfferMessages(offerId);
        if (!mountedRef.current) return;
        setMessages(prev => {
          if (!merge) return rows;
          const byId = new Map<string, OfferMessage>();
          for (const message of prev) byId.set(message.id, message);
          for (const message of rows) byId.set(message.id, message);
          return Array.from(byId.values()).sort(
            (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
          );
        });
      } catch (error) {
        if (!mountedRef.current) return;
        setLoadError(prev => prev || (error instanceof Error ? error.message : String(error)));
      }
    },
    [offerId],
  );

  const loadAll = useCallback(
    async (initial = false) => {
      if (!offerId) return;
      if (initial) {
        setLoading(true);
        setLoadError('');
      }
      const nextOffer = await fetchRideOffer(offerId);
      if (!mountedRef.current) return;
      if (!nextOffer) {
        setLoadError('Offer thread not found or expired.');
        setLoading(false);
        return;
      }
      setOffer(nextOffer);

      const otherId =
        nextOffer.customer_id === user?.id ? nextOffer.driver_id : nextOffer.customer_id;
      const contactUnlocked = nextOffer.status === 'accepted';
      const profileFields = contactUnlocked
        ? 'id,full_name,avatar_url,phone,role'
        : 'id,full_name,avatar_url,role';
      const [{ data: rideData }, { data: otherData }] = await Promise.all([
        supabase.from('rides').select('*').eq('id', nextOffer.ride_id).maybeSingle(),
        supabase.from('profiles').select(profileFields).eq('id', otherId).maybeSingle(),
      ]);
      if (!mountedRef.current) return;
      if (rideData) setRide(rideData as Ride);
      if (otherData) setOther(otherData as unknown as OtherProfile);
      await loadMessages(!initial);
      if (!mountedRef.current) return;
      setLoading(false);
      if (initial) {
        requestAnimationFrame(() => scrollToEnd(false));
      }
    },
    [loadMessages, offerId, scrollToEnd, user?.id],
  );

  useEffect(() => {
    if (!offerId) {
      setLoading(false);
      return;
    }
    let active = true;
    let channel: RealtimeChannel | null = null;
    const label = `offer-chat:${offerId}`;
    void cleanupRideOffers();
    void loadAll(true);

    const poll = setInterval(() => {
      if (!active) return;
      void loadAll(false).then(() => {
        if (active && atBottom.current) scrollToEnd();
      });
    }, POLL_MS);

    void (async () => {
      const authed = await ensureRealtimeAuth(label);
      if (!active || !authed) return;
      const next = supabase
        .channel(`offer-chat-${offerId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'ride_offers', filter: `id=eq.${offerId}` },
          payload => {
            if (!active) return;
            logRealtimePayload(label, payload);
            if (payload.new && (payload.new as RideOffer).id) {
              setOffer(payload.new as RideOffer);
            }
            void loadAll(false);
          },
        )
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'offer_messages', filter: `offer_id=eq.${offerId}` },
          payload => {
            if (!active) return;
            logRealtimePayload(label, payload);
            const incoming = payload.new as OfferMessage;
            if (!incoming?.id) return;
            setMessages(prev =>
              prev.some(m => m.id === incoming.id) ? prev : [...prev, incoming],
            );
            if (atBottom.current) scrollToEnd();
          },
        );
      if (!active) {
        void supabase.removeChannel(next);
        return;
      }
      channel = next;
      observeChannel(next, label);
    })();

    return () => {
      active = false;
      clearInterval(poll);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [offerId, loadAll, scrollToEnd]);

  // Server-side + client-side 60-second proposal timeout.
  const secondsLeft = proposalSecondsLeft(offer, nowMs);
  useEffect(() => {
    if (offer?.status === 'proposed' && secondsLeft <= 0) {
      if (expireCalledRef.current) return;
      expireCalledRef.current = true;
      void cleanupRideOffers(true).then(() => loadAll(false));
      return;
    }
    if (offer?.status !== 'proposed' || secondsLeft > 0) {
      expireCalledRef.current = false;
    }
  }, [offer?.status, secondsLeft, loadAll]);

  // Notify both sides when the deal flips to accepted (local or remote).
  useEffect(() => {
    if (!offer) return;
    const previous = lastOfferStatusRef.current;
    lastOfferStatusRef.current = offer.status;
    if (!previous || previous === 'accepted' || offer.status !== 'accepted') return;
    if (!claimRideAcceptanceAnnouncement(offer.ride_id)) return;
    const fare = formatPkr(offer.agreed_fare ?? offer.current_rate);
    if (actualRole === 'driver') {
      Alert.alert('Booked! / Ride Confirmed', `Agreed Fare: PKR ${fare}`);
      void notifyLocal('Booked! / Ride Confirmed', `Agreed Fare: PKR ${fare}`);
    } else {
      Alert.alert(`Driver accepted PKR ${fare}`, 'Agreed fare locked. Contact and live location are now unlocked.');
      void notifyLocal(`Driver accepted PKR ${fare}`, 'Agreed fare locked. Contact and live location are now unlocked.');
    }
  }, [actualRole, offer]);

  useEffect(() => {
    if (counterMode && focused) {
      const timer = setTimeout(() => dealInputRef.current?.focus(), 180);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [counterMode, focused]);

  async function sendTextMessage() {
    const value = text.trim();
    if (!value || !offer || sendingText) return;
    setSendingText(true);
    setActionError('');
    setText('');
    const result = await sendOfferText(offer.id, value);
    if (result.error) {
      setActionError(result.error);
      setText(value);
    } else {
      if (result.data) {
        const inserted = result.data;
        setMessages(prev => (prev.some(m => m.id === inserted.id) ? prev : [...prev, inserted]));
      }
      atBottom.current = true;
      scrollToEnd();
      void loadAll(false);
    }
    setSendingText(false);
  }

  async function submitDeal() {
    if (!offer || dealBusy) return;
    const value = Number(dealText.replace(/[^0-9]/g, ''));
    if (!Number.isFinite(value) || value <= 0) {
      setActionError('Enter a valid fare in PKR (for example 1000).');
      return;
    }
    setDealBusy(true);
    setActionError('');
    const result = await proposeRideDeal(offer.id, value, counterMode);
    setDealBusy(false);
    if (result.error) {
      setActionError(result.error);
      void loadAll(false);
      return;
    }
    setDealText('');
    setCounterMode(false);
    Keyboard.dismiss();
    if (result.data) {
      const inserted = result.data;
      setMessages(prev => (prev.some(m => m.id === inserted.id) ? prev : [...prev, inserted]));
    }
    atBottom.current = true;
    scrollToEnd();
    void loadAll(false);
  }

  async function handleAccept() {
    if (!offer || actionBusy) return;
    setActionBusy('accept');
    setActionError('');
    const result = await acceptRideDeal(offer.id);
    setActionBusy(null);
    if (result.error) {
      setActionError(result.error);
      void loadAll(false);
      return;
    }
    const acceptedOffer = result.data;
    if (acceptedOffer) setOffer(acceptedOffer);
    void cleanupRideOffers(true);
    void loadAll(false);
  }

  async function handleReject() {
    if (!offer || actionBusy) return;
    setActionBusy('reject');
    setActionError('');
    const result = await rejectRideDeal(offer.id);
    setActionBusy(null);
    if (result.error) {
      setActionError(result.error);
      void loadAll(false);
      return;
    }
    if (result.data) setOffer(result.data);
    void loadAll(false);
  }

  function handleCounter() {
    if (!offer) return;
    const rate = offer.current_rate;
    setDealText(rate !== null && rate !== undefined ? String(rate) : '');
    setCounterMode(true);
    setActionError('Send a new price to keep negotiating.');
  }

  // ---- Voice recording (same low-bitrate M4A workflow as RideChat) ----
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
      if (recordingRef.current) {
        recordingRef.current = false;
        void recorder.stop().catch(() => {});
        void setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
      }
    };
  }, [recorder]);

  function errorText(error: unknown) {
    return error instanceof Error ? error.message : JSON.stringify(error);
  }

  async function startRecording() {
    if (recording || recordingRef.current || uploadingVoice || sendingText) return;
    setActionError('');
    Keyboard.dismiss();
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setActionError('Microphone permission is required to record a voice message.');
        return;
      }
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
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
      setActionError(`Could not start recording: ${errorText(error)}`);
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
        setActionError('Voice message too short — hold the mic a little longer.');
        return;
      }
      await uploadVoice(uri, seconds);
    } catch (error) {
      setActionError(`Could not finish the recording: ${errorText(error)}`);
    } finally {
      recordingRef.current = false;
      finishingRef.current = false;
      setRecording(false);
      setUploadingVoice(false);
      if (autoStopTimer.current) clearTimeout(autoStopTimer.current);
      autoStopTimer.current = null;
      if (uri) {
        try {
          new File(uri).delete();
        } catch {
          // Temp file may already be gone.
        }
      }
      preparedRef.current = false;
      try {
        await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      } catch {
        // Ignore audio-mode reset failures.
      }
    }
  }
  stopRecordingRef.current = stopRecording;

  async function uploadVoice(uri: string, seconds: number) {
    if (!user || !offer) return;
    setUploadingVoice(true);
    setActionError('');
    try {
      const path = `offer-${offer.id}/${uuidV4()}-${Date.now()}.m4a`;
      const { error: uploadError } = await supabase.storage
        .from('chat-voice')
        .upload(path, await new File(uri).arrayBuffer(), {
          contentType: 'audio/mp4',
          upsert: false,
        });
      if (uploadError) throw uploadError;
      const audioUrl = supabase.storage.from('chat-voice').getPublicUrl(path).data.publicUrl;
      const result = await sendOfferVoice(offer.id, audioUrl, seconds);
      if (result.error) throw new Error(result.error);
      if (result.data) {
        const inserted = result.data;
        setMessages(prev => (prev.some(m => m.id === inserted.id) ? prev : [...prev, inserted]));
      }
      atBottom.current = true;
      scrollToEnd();
      void loadAll(false);
    } catch (error) {
      setActionError(`Voice message not sent: ${errorText(error)}`);
    } finally {
      setUploadingVoice(false);
    }
  }

  if (loading && !offer) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (!offer || !ride) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={12} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={24} color={colors.onPrimary} />
          </Pressable>
          <Text style={styles.headerTitle}>Request chat</Text>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 }}>
          <Text style={{ color: colors.textMuted, textAlign: 'center', fontSize: 14 }}>
            {loadError || 'This offer thread is no longer available.'}
          </Text>
        </View>
      </View>
    );
  }

  const accepted = offer.status === 'accepted';
  const lostToOtherDriver =
    Boolean(ride.driver_id && ride.driver_id !== offer.driver_id) ||
    (!accepted && new Date(offer.expires_at).getTime() <= nowMs);
  const closed =
    offer.status === 'cancelled' ||
    offer.status === 'superseded' ||
    ride.status === 'cancelled' ||
    ride.status === 'completed' ||
    lostToOtherDriver;
  const otherName = other?.full_name?.trim() || (actualRole === 'customer' ? 'Driver' : 'Customer');
  const avatarUrl = other?.avatar_url?.trim() || '';
  const avatarOk = Boolean(avatarUrl) && brokenAvatar !== avatarUrl;
  const phone = other?.phone?.trim() || '';
  const pickupText = placeText(ride.pickup_city, ride.pickup_address) || 'Pickup not provided';
  const dropText = placeText(ride.drop_city, ride.drop_address) || 'Drop not provided';
  const routeText = routeSummaryText(
    ride.pickup_city,
    ride.pickup_address,
    ride.drop_city,
    ride.drop_address,
  );
  const agreedFare = offer.agreed_fare ?? (accepted ? offer.current_rate : null);
  const canSend = Boolean(text.trim()) && !sendingText && !closed;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View
        style={[
          styles.header,
          { paddingTop: insets.top + 8, backgroundColor: colors.primary },
        ]}
      >
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.backBtn}
        >
          <Ionicons name="chevron-back" size={24} color={colors.onPrimary} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={styles.headerTitle}>
            {otherName}
          </Text>
          <Text numberOfLines={1} style={styles.headerSubtitle}>
            {routeText}
          </Text>
        </View>
        <View style={styles.headerBadge}>
          <Text numberOfLines={1} style={styles.headerBadgeText}>
            {accepted ? 'CONFIRMED' : offer.status === 'proposed' ? `${secondsLeft}s` : 'NEGOTIATING'}
          </Text>
        </View>
      </View>

      {/* Read-only counterparty header. Phone/WhatsApp are hidden pre-accept. */}
      <View style={styles.partyCard}>
        <Pressable
          disabled={!avatarOk}
          onPress={() => setPreview({ uri: avatarUrl, title: otherName })}
          accessibilityRole="imagebutton"
          accessibilityLabel={`View ${otherName} photo`}
          style={styles.avatarWrap}
        >
          {avatarOk ? (
            <Image
              source={{ uri: avatarUrl }}
              style={styles.avatar}
              onError={() => setBrokenAvatar(avatarUrl)}
            />
          ) : (
            <Text style={styles.avatarInitials}>{initials(otherName)}</Text>
          )}
        </Pressable>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text numberOfLines={1} style={styles.partyName}>
              {otherName}
            </Text>
            <View style={styles.rolePill}>
              <Text style={styles.rolePillText}>{actualRole === 'customer' ? 'DRIVER' : 'CUSTOMER'}</Text>
            </View>
          </View>
          <Text numberOfLines={1} style={styles.routeLine}>
            {routeText}
          </Text>
          <Text numberOfLines={1} style={styles.partyHint}>
            {accepted
              ? 'Contact details unlocked after mutual accept.'
              : 'Phone / WhatsApp unlock after mutual accept.'}
          </Text>
          {accepted && phone ? (
            <Text selectable numberOfLines={1} style={styles.partyPhone}>
              {phone}
            </Text>
          ) : null}
        </View>
        {accepted && phone ? (
          <View style={styles.contactBtns}>
            <Pressable
              onPress={() => void openExternalUrl(telUrl(phone), 'Call')}
              accessibilityRole="button"
              accessibilityLabel={`Call ${otherName}`}
              style={styles.callBtn}
            >
              <Ionicons name="call" size={14} color={colors.onPrimary} />
            </Pressable>
            <Pressable
              onPress={() => void openExternalUrl(whatsappUrl(phone), 'WhatsApp')}
              accessibilityRole="button"
              accessibilityLabel={`WhatsApp ${otherName}`}
              style={styles.waBtn}
            >
              <Ionicons name="logo-whatsapp" size={16} color={colors.success} />
            </Pressable>
          </View>
        ) : null}
      </View>

      {accepted && !closed ? <RideLiveMiniMap rideId={offer.ride_id} /> : null}
      {accepted && (ride.status === 'cancelled' || ride.status === 'completed') ? (
        <View style={styles.closedBanner}>
          <Ionicons name="time-outline" size={16} color={colors.textMuted} />
          <Text style={styles.closedText}>
            Ride {ride.status === 'completed' ? 'completed' : 'cancelled'}. Chat history is kept
            for 7 days.
          </Text>
        </View>
      ) : null}

      {/* Sticky deal box fixed above the message timeline. */}
      {accepted ? (
        <View style={styles.agreedBox}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.agreedLabel}>Agreed Fare: PKR {formatPkr(agreedFare)}</Text>
            <Text numberOfLines={1} style={styles.agreedRoute}>
              {routeText}
            </Text>
          </View>
          <Ionicons name="checkmark-circle" size={22} color={colors.success} />
        </View>
      ) : !closed ? (
        <View style={styles.dealBox}>
          <View style={styles.dealTopRow}>
            <Text style={styles.dealTitle}>
              {offer.status === 'proposed' && offer.proposal_expires_at
                ? `Offer PKR ${formatPkr(offer.current_rate)} · ${secondsLeft}s left`
                : counterMode
                  ? 'Counter offer'
                  : 'Negotiable fare'}
            </Text>
            <Text style={styles.dealHint}>Pickup → Drop auto-added</Text>
          </View>
          <View style={styles.dealRow}>
            <TextInput
              ref={dealInputRef}
              value={dealText}
              onChangeText={value => setDealText(value.replace(/[^0-9]/g, ''))}
              keyboardType="numeric"
              inputMode="numeric"
              placeholder="Enter fare (e.g. 1000)"
              placeholderTextColor={colors.textMuted}
              style={styles.dealInput}
              accessibilityLabel="Fare in Pakistani rupees"
              editable={!dealBusy}
            />
            <Pressable
              disabled={dealBusy}
              onPress={() => void submitDeal()}
              accessibilityRole="button"
              accessibilityLabel={counterMode ? 'Send counter offer' : 'Ask Confirmation'}
              style={[styles.dealBtn, dealBusy && styles.disabled]}
            >
              {dealBusy ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Text style={styles.dealBtnText}>
                  {counterMode ? 'Send Counter' : 'Ask Confirmation'}
                </Text>
              )}
            </Pressable>
          </View>
          {counterMode ? (
            <Pressable onPress={() => { setCounterMode(false); setDealText(''); }} accessibilityRole="button">
              <Text style={styles.cancelCounterText}>Cancel counter</Text>
            </Pressable>
          ) : null}
          {offer.status === 'expired' ? (
            <Text style={styles.expiredHint}>
              Previous offer expired. Enter a new price to restart negotiation.
            </Text>
          ) : null}
        </View>
      ) : (
        <View style={styles.closedBanner}>
          <Ionicons name="close-circle-outline" size={17} color={colors.textMuted} />
          <Text style={styles.closedText}>
            {lostToOtherDriver
              ? 'This ride was confirmed with another driver.'
              : 'This ride request is closed.'}
          </Text>
        </View>
      )}

      {Boolean(actionError) && (
        <Text style={styles.errorText}>{actionError}</Text>
      )}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={item => item.id}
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
          contentContainerStyle={
            messages.length
              ? { flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: 12, paddingVertical: 12, gap: 8 }
              : { flexGrow: 1 }
          }
          ListEmptyComponent={
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 }}>
              <Text style={{ color: colors.textMuted, fontSize: 14, textAlign: 'center' }}>
                No messages yet. Send a fare offer or say hi.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            if (item.message_type === 'system') {
              return (
                <View style={styles.systemRow}>
                  <Text style={styles.systemText}>{item.content || ''}</Text>
                </View>
              );
            }
            if (item.message_type === 'deal') {
              const mine = item.sender_id === user?.id;
              const pendingMine = isDealPending(item, offer, user?.id, nowMs);
              const status = item.deal_status || 'pending';
              return (
                <View
                  style={[
                    styles.dealCard,
                    mine ? styles.dealCardMine : styles.dealCardOther,
                    status === 'accepted' && styles.dealCardAccepted,
                  ]}
                >
                  <Text style={styles.dealCardTitle}>Deal offer</Text>
                  <Text style={styles.dealCardText}>
                    {item.content || `PKR ${formatPkr(item.deal_rate)}`}
                  </Text>
                  <Text style={styles.dealCardMeta}>
                    {status === 'pending'
                      ? proposalSecondsLeft(offer, nowMs) > 0
                        ? `Waiting for response · ${proposalSecondsLeft(offer, nowMs)}s`
                        : 'Expired'
                      : status === 'accepted'
                        ? 'Accepted ✅'
                        : status === 'rejected'
                          ? 'Rejected ❌'
                          : 'Expired'}
                  </Text>
                  {pendingMine ? (
                    <View style={styles.dealActions}>
                      <Pressable
                        disabled={actionBusy !== null}
                        onPress={() => void handleAccept()}
                        accessibilityRole="button"
                        accessibilityLabel="Accept offer"
                        style={[styles.actionBtn, styles.acceptAction]}
                      >
                        <Text style={styles.acceptActionText}>Accepted ✅</Text>
                      </Pressable>
                      <Pressable
                        disabled={actionBusy !== null}
                        onPress={() => void handleReject()}
                        accessibilityRole="button"
                        accessibilityLabel="Reject offer"
                        style={[styles.actionBtn, styles.rejectAction]}
                      >
                        <Text style={styles.rejectActionText}>Reject ❌</Text>
                      </Pressable>
                      <Pressable
                        disabled={actionBusy !== null}
                        onPress={handleCounter}
                        accessibilityRole="button"
                        accessibilityLabel="Counter offer"
                        style={[styles.actionBtn, styles.counterAction]}
                      >
                        <Text style={styles.counterActionText}>Counter ❕</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              );
            }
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
            return <ChatBubble text={item.content ?? ''} mine={mine} createdAt={item.created_at} />;
          }}
        />

        {!closed ? (
          <View style={styles.composerWrap}>
            <Text style={styles.retentionNote}>
              Chats auto-delete within 24 hours before confirmation, or 7 days after confirmation.
            </Text>
            <View
              style={[
                styles.composerRow,
                { paddingBottom: keyboardOpen ? 8 : Math.max(insets.bottom, 8) },
              ]}
            >
              {recording ? (
                <>
                  <View style={styles.recordingDot} />
                  <Text style={styles.recordingText}>
                    {Math.min(MAX_VOICE_SECONDS, recorderState.durationMillis / 1000).toFixed(1)}s
                  </Text>
                  <Pressable
                    onPress={() => void stopRecording('cancel')}
                    style={styles.recordCancelBtn}
                  >
                    <Text style={styles.recordCancelText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void stopRecording('send')}
                    style={styles.sendBtn}
                  >
                    <Ionicons name="send" size={17} color={colors.onPrimary} />
                  </Pressable>
                </>
              ) : (
                <>
                  <TextInput
                    value={text}
                    onChangeText={setText}
                    placeholder="Type a message…"
                    placeholderTextColor={colors.textMuted}
                    style={styles.textInput}
                    multiline
                    editable={!sendingText}
                    accessibilityLabel="Chat message"
                  />
                  {canSend ? (
                    <Pressable
                      onPress={() => void sendTextMessage()}
                      disabled={sendingText}
                      accessibilityRole="button"
                      accessibilityLabel="Send message"
                      style={styles.sendBtn}
                    >
                      {sendingText ? (
                        <ActivityIndicator size="small" color={colors.onPrimary} />
                      ) : (
                        <Ionicons name="send" size={17} color={colors.onPrimary} />
                      )}
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() => void startRecording()}
                      disabled={uploadingVoice}
                      accessibilityRole="button"
                      accessibilityLabel="Record voice message"
                      style={styles.micBtn}
                    >
                      {uploadingVoice ? (
                        <ActivityIndicator size="small" color={colors.primary} />
                      ) : (
                        <Ionicons name="mic" size={19} color={colors.primary} />
                      )}
                    </Pressable>
                  )}
                </>
              )}
            </View>
          </View>
        ) : null}
      </KeyboardAvoidingView>

      <ImagePreviewModal
        visible={Boolean(preview)}
        uri={preview?.uri ?? null}
        title={preview?.title}
        onClose={() => setPreview(null)}
      />
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 6,
      paddingBottom: 10,
    },
    backBtn: {
      padding: 7,
    },
    headerTitle: {
      color: c.onPrimary,
      fontSize: 17,
      fontWeight: '800',
    },
    headerSubtitle: {
      color: c.onPrimary,
      opacity: 0.82,
      fontSize: 11.5,
      fontWeight: '600',
      marginTop: 1,
    },
    headerBadge: {
      backgroundColor: 'rgba(255,255,255,0.18)',
      borderRadius: 11,
      paddingHorizontal: 8,
      paddingVertical: 4,
      marginRight: 6,
      maxWidth: 96,
    },
    headerBadgeText: {
      color: c.onPrimary,
      fontSize: 9.5,
      fontWeight: '900',
      letterSpacing: 0.4,
    },
    partyCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      backgroundColor: c.card,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    avatarWrap: {
      width: 44,
      height: 44,
      borderRadius: 22,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
      borderWidth: 1.5,
      borderColor: c.accent,
    },
    avatar: {
      width: 44,
      height: 44,
    },
    avatarInitials: {
      color: c.primary,
      fontSize: 16,
      fontWeight: '800',
    },
    partyName: {
      color: c.text,
      fontSize: 15,
      fontWeight: '800',
      flexShrink: 1,
    },
    rolePill: {
      borderRadius: 8,
      backgroundColor: c.primarySoft,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    rolePillText: {
      color: c.primary,
      fontSize: 8.5,
      fontWeight: '900',
      letterSpacing: 0.5,
    },
    routeLine: {
      color: c.text,
      fontSize: 12.5,
      fontWeight: '700',
    },
    partyHint: {
      color: c.textMuted,
      fontSize: 10.5,
    },
    partyPhone: {
      color: c.primary,
      fontSize: 11.5,
      fontWeight: '800',
    },
    contactBtns: {
      flexDirection: 'row',
      gap: 6,
    },
    callBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
    },
    waBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    dealBox: {
      backgroundColor: c.card,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      paddingHorizontal: 12,
      paddingTop: 9,
      paddingBottom: 10,
      gap: 7,
      elevation: 3,
      shadowColor: c.shadow,
      shadowOpacity: 0.08,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
    },
    dealTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    dealTitle: {
      color: c.text,
      fontSize: 12.5,
      fontWeight: '800',
      flexShrink: 1,
    },
    dealHint: {
      color: c.textMuted,
      fontSize: 10,
    },
    dealRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    dealInput: {
      flex: 1,
      height: 42,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.inputBg,
      paddingHorizontal: 12,
      color: c.text,
      fontSize: 15,
      fontWeight: '700',
    },
    dealBtn: {
      height: 42,
      borderRadius: 12,
      paddingHorizontal: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
    },
    dealBtnText: {
      color: c.onPrimary,
      fontSize: 12.5,
      fontWeight: '800',
    },
    cancelCounterText: {
      color: c.textMuted,
      fontSize: 11,
      fontWeight: '700',
      textDecorationLine: 'underline',
    },
    expiredHint: {
      color: c.warning,
      fontSize: 11,
      fontWeight: '600',
    },
    agreedBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: c.primarySoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    agreedLabel: {
      color: c.text,
      fontSize: 15,
      fontWeight: '900',
    },
    agreedRoute: {
      color: c.textMuted,
      fontSize: 11.5,
      fontWeight: '600',
      marginTop: 2,
    },
    closedBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: c.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    closedText: {
      color: c.textMuted,
      fontSize: 12,
      fontWeight: '700',
    },
    errorText: {
      color: c.danger,
      fontSize: 12,
      paddingHorizontal: 12,
      paddingVertical: 5,
      backgroundColor: c.dangerSoft,
    },
    systemRow: {
      alignItems: 'center',
      paddingVertical: 2,
    },
    systemText: {
      color: c.textMuted,
      fontSize: 10.5,
      fontWeight: '600',
      backgroundColor: c.surface,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 4,
      overflow: 'hidden',
    },
    dealCard: {
      maxWidth: '88%',
      borderRadius: 16,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 4,
    },
    dealCardMine: {
      alignSelf: 'flex-end',
      backgroundColor: c.primarySoft,
      borderColor: c.primary,
    },
    dealCardOther: {
      alignSelf: 'flex-start',
      backgroundColor: c.card,
      borderColor: c.border,
    },
    dealCardAccepted: {
      borderColor: c.success,
    },
    dealCardTitle: {
      color: c.textMuted,
      fontSize: 10,
      fontWeight: '900',
      letterSpacing: 0.5,
      textTransform: 'uppercase',
    },
    dealCardText: {
      color: c.text,
      fontSize: 14.5,
      fontWeight: '800',
    },
    dealCardMeta: {
      color: c.textMuted,
      fontSize: 11,
      fontWeight: '600',
    },
    dealActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 5,
    },
    actionBtn: {
      paddingHorizontal: 9,
      paddingVertical: 7,
      borderRadius: 10,
      borderWidth: 1,
    },
    acceptAction: {
      backgroundColor: c.success,
      borderColor: c.success,
    },
    acceptActionText: {
      color: c.onPrimary,
      fontSize: 11,
      fontWeight: '800',
    },
    rejectAction: {
      backgroundColor: c.dangerSoft,
      borderColor: c.danger,
    },
    rejectActionText: {
      color: c.danger,
      fontSize: 11,
      fontWeight: '800',
    },
    counterAction: {
      backgroundColor: c.warningSoft,
      borderColor: c.warning,
    },
    counterActionText: {
      color: c.warning,
      fontSize: 11,
      fontWeight: '800',
    },
    composerWrap: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
      backgroundColor: c.card,
    },
    retentionNote: {
      color: c.textMuted,
      fontSize: 10,
      textAlign: 'center',
      paddingTop: 4,
    },
    composerRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      paddingHorizontal: 10,
      paddingTop: 6,
    },
    textInput: {
      flex: 1,
      minHeight: 42,
      maxHeight: 110,
      borderRadius: 18,
      backgroundColor: c.inputBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      paddingHorizontal: 13,
      paddingTop: 10,
      paddingBottom: 10,
      color: c.text,
      fontSize: 14.5,
    },
    sendBtn: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
    },
    micBtn: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    recordingDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: c.danger,
      marginBottom: 16,
    },
    recordingText: {
      color: c.text,
      fontSize: 13,
      fontWeight: '700',
      marginBottom: 12,
      minWidth: 40,
    },
    recordCancelBtn: {
      paddingHorizontal: 10,
      paddingVertical: 8,
      marginBottom: 3,
    },
    recordCancelText: {
      color: c.textMuted,
      fontSize: 12,
      fontWeight: '700',
    },
    disabled: {
      opacity: 0.6,
    },
  });
