import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  PanResponder,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  REQUEST_BUBBLE_SIZE,
  clampBubblePosition,
  defaultBubblePosition,
  type BubbleBounds,
  type BubblePosition,
} from '@/lib/rideBubbles';
import { useTheme } from '@/lib/theme';
import type { Ride } from '@/store/rideStore';

const STORAGE_PREFIX = '@deraride/request-bubble/';
const TAP_SLOP = 8;

function storageKey(userId: string, rideId: string) {
  return `${STORAGE_PREFIX}${userId}/${rideId}`;
}

type BubbleProps = {
  ride: Ride;
  index: number;
  userId: string;
  bounds: Omit<BubbleBounds, 'x' | 'y'>;
  onOpen: (ride: Ride) => void;
};

function RequestBubble({ ride, index, userId, bounds, onOpen }: BubbleProps) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const initial = defaultBubblePosition(index, bounds);
  const positionRef = useRef<BubblePosition>(initial);
  const startRef = useRef<BubblePosition>(initial);
  const anim = useRef(new Animated.ValueXY(initial)).current;

  useEffect(() => {
    let active = true;
    const key = storageKey(userId, ride.id);
    void AsyncStorage.getItem(key)
      .then(raw => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw) as Partial<BubblePosition>;
        if (typeof parsed.x !== 'number' || typeof parsed.y !== 'number') return;
        if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return;
        const clamped = clampBubblePosition({ ...boundsRef.current, x: parsed.x, y: parsed.y });
        positionRef.current = clamped;
        anim.setValue(clamped);
      })
      .catch(() => {
        // Ignore unreadable saved bubble positions.
      });
    return () => {
      active = false;
    };
  }, [anim, ride.id, userId]);

  useEffect(() => {
    const clamped = clampBubblePosition({
      ...bounds,
      x: positionRef.current.x,
      y: positionRef.current.y,
    });
    positionRef.current = clamped;
    anim.setValue(clamped);
  }, [anim, bounds]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_event, gesture) =>
        Math.abs(gesture.dx) > 2 || Math.abs(gesture.dy) > 2,
      onPanResponderGrant: () => {
        startRef.current = positionRef.current;
      },
      onPanResponderMove: (_event: GestureResponderEvent, gesture: PanResponderGestureState) => {
        const next = clampBubblePosition({
          ...boundsRef.current,
          x: startRef.current.x + gesture.dx,
          y: startRef.current.y + gesture.dy,
        });
        positionRef.current = next;
        anim.setValue(next);
      },
      onPanResponderRelease: (_event, gesture) => {
        if (Math.abs(gesture.dx) < TAP_SLOP && Math.abs(gesture.dy) < TAP_SLOP) {
          const restored = clampBubblePosition({
            ...boundsRef.current,
            x: startRef.current.x,
            y: startRef.current.y,
          });
          positionRef.current = restored;
          anim.setValue(restored);
          onOpenRef.current(ride);
          return;
        }
        const final = clampBubblePosition({
          ...boundsRef.current,
          x: positionRef.current.x,
          y: positionRef.current.y,
        });
        positionRef.current = final;
        anim.setValue(final);
        void AsyncStorage.setItem(storageKey(userId, ride.id), JSON.stringify(final)).catch(
          () => {},
        );
      },
      onPanResponderTerminate: () => {
        const final = clampBubblePosition({
          ...boundsRef.current,
          x: positionRef.current.x,
          y: positionRef.current.y,
        });
        positionRef.current = final;
        anim.setValue(final);
      },
      onPanResponderTerminationRequest: () => false,
    }),
  ).current;

  const label = `${ride.pickup_city || ride.pickup_address || 'New'} ride request. Drag to move, tap to open chat.`;

  return (
    <Animated.View
      {...panResponder.panHandlers}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[
        styles.bubble,
        { transform: anim.getTranslateTransform() },
      ]}
    >
      <Ionicons name="person" size={22} color={colors.onPrimary} />
      <Text numberOfLines={1} style={styles.bubbleLabel}>
        {(ride.pickup_city || 'New').slice(0, 10)}
      </Text>
      <View style={styles.newDot} />
    </Animated.View>
  );
}

/**
 * One draggable customer-icon bubble per live pending request. Bubbles can be
 * moved anywhere on the screen but are clamped above the floating bottom dock
 * and safe areas. Tapping a bubble opens that customer's deal chat.
 */
export function RequestBubbleLayer({
  rides,
  userId,
  onOpen,
}: {
  rides: Ride[];
  userId: string | null | undefined;
  onOpen: (ride: Ride) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const bounds = useMemo(
    () => ({
      screenWidth: width,
      screenHeight: height,
      safeTop: insets.top,
      safeBottom: insets.bottom,
      bubbleSize: REQUEST_BUBBLE_SIZE,
    }),
    [height, insets.bottom, insets.top, width],
  );

  if (!userId || rides.length === 0) return null;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {rides.map((ride, index) => (
        <RequestBubble
          key={ride.id}
          ride={ride}
          index={index}
          userId={userId}
          bounds={bounds}
          onOpen={onOpen}
        />
      ))}
    </View>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    bubble: {
      position: 'absolute',
      left: 0,
      top: 0,
      width: REQUEST_BUBBLE_SIZE,
      height: REQUEST_BUBBLE_SIZE,
      borderRadius: REQUEST_BUBBLE_SIZE / 2,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
      borderWidth: 2,
      borderColor: c.accent,
      shadowColor: c.primary,
      shadowOpacity: 0.35,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 12,
    },
    bubbleLabel: {
      color: c.onPrimary,
      fontSize: 8,
      fontWeight: '900',
      marginTop: 1,
      maxWidth: REQUEST_BUBBLE_SIZE - 12,
      textAlign: 'center',
    },
    newDot: {
      position: 'absolute',
      right: 2,
      top: 2,
      width: 11,
      height: 11,
      borderRadius: 6,
      backgroundColor: c.success,
      borderWidth: 1.5,
      borderColor: c.card,
    },
  });
