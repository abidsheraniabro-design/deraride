import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer, useAudioPlayerStatus, type AudioPlayer } from 'expo-audio';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatTime } from './ChatBubble';

function formatDuration(seconds: number) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  const rest = Math.floor(safe % 60);
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

// Only one voice note should play at a time, like WhatsApp.
let activePlayer: AudioPlayer | null = null;

export function VoiceBubble({
  uri,
  duration,
  mine,
  createdAt,
}: {
  uri: string;
  duration: number;
  mine: boolean;
  createdAt?: string;
}) {
  const player = useAudioPlayer(uri, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);
  const busyRef = useRef(false);

  // Never leave audio playing after this bubble unmounts.
  useEffect(
    () => () => {
      if (activePlayer === player) {
        try {
          player.pause();
        } catch {
          // Player may already be released by the hook.
        }
        activePlayer = null;
      }
    },
    [player],
  );

  const total = status.duration || duration || 0;
  const current = Math.min(status.currentTime || 0, total || 0);
  const progress = total > 0 ? Math.min(current / total, 1) : 0;
  const playing = status.playing;

  async function toggle() {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      if (playing) {
        player.pause();
        return;
      }
      if (activePlayer && activePlayer !== player) {
        const previous = activePlayer;
        try {
          previous.pause();
          await previous.seekTo(0);
        } catch {
          // A removed/unloaded player cannot be rewound; move on to this one.
        }
      }
      activePlayer = player;
      try {
        if (status.didJustFinish || (total > 0 && current >= total - 0.05)) {
          await player.seekTo(0);
        }
        player.play();
      } catch (error) {
        console.log('[voice-bubble] playback failed', error);
      }
    } finally {
      busyRef.current = false;
    }
  }

  const ink = mine ? '#ffffff' : '#1f8a70';
  const muted = mine ? 'rgba(255,255,255,0.78)' : '#64748b';

  return (
    <View
      style={{
        alignSelf: mine ? 'flex-end' : 'flex-start',
        maxWidth: '80%',
        minWidth: 186,
        marginVertical: 3,
        paddingHorizontal: 12,
        paddingVertical: 9,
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
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable
          onPress={toggle}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause voice message' : 'Play voice message'}
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: mine ? 'rgba(255,255,255,0.2)' : '#e2f2ee',
          }}
        >
          <Ionicons name={playing ? 'pause' : 'play'} size={18} color={ink} />
        </Pressable>

        <View style={{ flex: 1, gap: 5 }}>
          <View
            style={{
              height: 3,
              borderRadius: 2,
              backgroundColor: mine ? 'rgba(255,255,255,0.32)' : '#cbd5e1',
            }}
          >
            <View
              style={{
                width: `${Math.round(progress * 100)}%`,
                height: 3,
                borderRadius: 2,
                backgroundColor: mine ? '#ffffff' : '#1f8a70',
              }}
            />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 11, color: muted, fontVariant: ['tabular-nums'] }}>
              {formatDuration(current > 0 && !status.didJustFinish ? current : total)}
            </Text>
            {Boolean(createdAt) && (
              <Text style={{ fontSize: 11, color: muted }}>{formatTime(createdAt)}</Text>
            )}
          </View>
        </View>
      </View>
    </View>
  );
}
