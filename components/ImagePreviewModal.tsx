import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/lib/theme';

type Props = {
  visible: boolean;
  uri: string | null;
  title?: string;
  onClose: () => void;
};

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const DOUBLE_TAP_MS = 300;

function touchDistance(touches: ReadonlyArray<{ pageX: number; pageY: number }>) {
  if (touches.length < 2) return 0;
  const [a, b] = touches;
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

/**
 * Full-screen photo preview with pinch-to-zoom, double-tap zoom and a close
 * button. Works on Android and iOS without extra native gesture libraries.
 */
export function ImagePreviewModal({ visible, uri, title, onClose }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const scale = useRef(new Animated.Value(1)).current;
  const scaleValue = useRef(1);
  const pinch = useRef<{ distance: number; scale: number } | null>(null);
  const lastTap = useRef(0);
  const singleTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const clearSingleTap = useCallback(() => {
    if (singleTapTimer.current) {
      clearTimeout(singleTapTimer.current);
      singleTapTimer.current = null;
    }
  }, []);

  const animateTo = useCallback(
    (value: number) => {
      scaleValue.current = value;
      Animated.spring(scale, {
        toValue: value,
        useNativeDriver: true,
        friction: 7,
        tension: 80,
      }).start();
    },
    [scale],
  );

  const applyScale = useCallback(
    (value: number) => {
      const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, value));
      scaleValue.current = clamped;
      scale.setValue(clamped);
    },
    [scale],
  );

  const close = useCallback(() => {
    clearSingleTap();
    onCloseRef.current();
  }, [clearSingleTap]);

  useEffect(() => {
    if (visible) {
      clearSingleTap();
      pinch.current = null;
      lastTap.current = 0;
      scaleValue.current = 1;
      scale.setValue(1);
    } else {
      clearSingleTap();
    }
  }, [visible, uri, scale, clearSingleTap]);

  useEffect(() => () => clearSingleTap(), [clearSingleTap]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: event => {
          const touches = event.nativeEvent.touches;
          if (touches.length >= 2) {
            clearSingleTap();
            pinch.current = { distance: touchDistance(touches), scale: scaleValue.current };
            return;
          }
          const now = Date.now();
          if (now - lastTap.current < DOUBLE_TAP_MS) {
            lastTap.current = 0;
            clearSingleTap();
            animateTo(scaleValue.current > 1.05 ? MIN_SCALE : DOUBLE_TAP_SCALE);
          } else {
            lastTap.current = now;
            clearSingleTap();
            // Single tap closes, but only after the double-tap window and only
            // while the photo is not zoomed in.
            singleTapTimer.current = setTimeout(() => {
              singleTapTimer.current = null;
              if (scaleValue.current <= 1.05) onCloseRef.current();
            }, DOUBLE_TAP_MS);
          }
        },
        onPanResponderMove: event => {
          const touches = event.nativeEvent.touches;
          if (touches.length < 2) return;
          if (!pinch.current) {
            pinch.current = { distance: touchDistance(touches), scale: scaleValue.current };
          }
          const start = pinch.current;
          if (start.distance > 0) {
            applyScale((start.scale * touchDistance(touches)) / start.distance);
          }
        },
        onPanResponderRelease: () => {
          pinch.current = null;
          if (scaleValue.current < 1.15) animateTo(MIN_SCALE);
        },
        onPanResponderTerminate: () => {
          pinch.current = null;
          if (scaleValue.current < 1.15) animateTo(MIN_SCALE);
        },
      }),
    [animateTo, applyScale, clearSingleTap],
  );

  return (
    <Modal
      visible={visible && Boolean(uri)}
      transparent
      animationType="fade"
      onRequestClose={close}
      statusBarTranslucent
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.topBar,
            { paddingTop: insets.top + 8 },
          ]}
          pointerEvents="box-none"
        >
          <Text numberOfLines={1} style={styles.title}>
            {title || 'Photo'}
          </Text>
          <Pressable
            onPress={close}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close photo preview"
            style={styles.closeButton}
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </Pressable>
        </View>

        {uri ? (
          <View style={styles.stage} {...panResponder.panHandlers}>
            <Animated.Image
              source={{ uri }}
              resizeMode="contain"
              style={[styles.image, { transform: [{ scale }] }]}
            />
          </View>
        ) : (
          <View style={styles.stage} />
        )}

        <Text style={[styles.hint, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          Pinch or double-tap to zoom · tap to close
        </Text>
      </View>
    </Modal>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: c.bottomBarBg,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingHorizontal: 14,
      paddingBottom: 8,
    },
    title: {
      flex: 1,
      color: '#FFFFFF',
      fontSize: 15,
      fontWeight: '700',
    },
    closeButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.overlay,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    stage: {
      flex: 1,
      width: '100%',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    image: {
      width: '100%',
      height: '100%',
    },
    hint: {
      color: '#FFFFFF',
      opacity: 0.65,
      fontSize: 12,
      textAlign: 'center',
      paddingTop: 8,
      paddingHorizontal: 16,
    },
  });
