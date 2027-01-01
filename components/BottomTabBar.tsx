import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { NeonRing } from '@/components/NeonRing';
import { useTheme } from '@/lib/theme';

export type TabRole = 'customer' | 'driver';
export type TabKey = 'home' | 'discovery' | 'profile';

export const TAB_BAR_HEIGHT = 76;
export const TAB_BAR_BOTTOM_GAP = 12;
const BUBBLE_SIZE = 56;
const DOCK_RADIUS = 30;
const NOTCH_DEPTH = 30;

const CUSTOMER_TABS: Array<{
  key: TabKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconActive: keyof typeof Ionicons.glyphMap;
  route: string;
}> = [
  { key: 'home', label: 'Home', icon: 'home-outline', iconActive: 'home', route: '/(customer)/home' },
  {
    key: 'discovery',
    label: 'Drivers',
    icon: 'car-sport-outline',
    iconActive: 'car-sport',
    route: '/(customer)/discovery',
  },
  {
    key: 'profile',
    label: 'Profile',
    icon: 'settings-outline',
    iconActive: 'settings',
    route: '/(customer)/profile',
  },
];

const DRIVER_TABS: typeof CUSTOMER_TABS = [
  { key: 'home', label: 'Home', icon: 'home-outline', iconActive: 'home', route: '/(driver)/dashboard' },
  {
    key: 'discovery',
    label: 'Customers',
    icon: 'people-outline',
    iconActive: 'people',
    route: '/(driver)/discovery',
  },
  {
    key: 'profile',
    label: 'Profile',
    icon: 'settings-outline',
    iconActive: 'settings',
    route: '/(driver)/profile',
  },
];

/** Vertical space the floating dock occupies, including the safe-area inset. */
export function useTabBarSpace() {
  const insets = useSafeAreaInsets();
  return TAB_BAR_HEIGHT + Math.max(insets.bottom, TAB_BAR_BOTTOM_GAP) + 18;
}

/** Bottom offset for floating elements (active-ride bubble) sitting above the dock. */
export function useAboveTabBarOffset() {
  const insets = useSafeAreaInsets();
  return TAB_BAR_HEIGHT + Math.max(insets.bottom, TAB_BAR_BOTTOM_GAP) + 26;
}

function dockPath(width: number, height: number, notchX: number) {
  const r = DOCK_RADIUS;
  const half = 38;
  const x = Math.max(r + half, Math.min(width - r - half, notchX));
  return [
    `M 0 ${r}`,
    `Q 0 0 ${r} 0`,
    `H ${x - half}`,
    `C ${x - 20} 0 ${x - 18} ${NOTCH_DEPTH} ${x} ${NOTCH_DEPTH}`,
    `C ${x + 18} ${NOTCH_DEPTH} ${x + 20} 0 ${x + half} 0`,
    `H ${width - r}`,
    `Q ${width} 0 ${width} ${r}`,
    `V ${height - r}`,
    `Q ${width} ${height} ${width - r} ${height}`,
    `H ${r}`,
    `Q 0 ${height} 0 ${height - r}`,
    'Z',
  ].join(' ');
}

type Props = {
  role: TabRole;
  active: TabKey;
};

/**
 * Premium floating pill dock with a true SVG cut-out notch, a smooth sliding
 * active bubble with a rotating neon ring, and cross-fading labels/icons.
 * Hides itself while the keyboard is open so chat/search inputs are never
 * covered. `useTabBarSpace()` includes the safe-area inset so content always
 * clears the dock and its floating active bubble.
 */
export function BottomTabBar({ role, active }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const tabs = role === 'customer' ? CUSTOMER_TABS : DRIVER_TABS;
  const activeIndex = Math.max(
    0,
    tabs.findIndex(tab => tab.key === active),
  );
  const dockWidth = Math.min(screenWidth - 24, 520);
  const left = (screenWidth - dockWidth) / 2;
  const tabWidth = dockWidth / 3;
  const activeCenter = (activeIndex + 0.5) * tabWidth;
  const bottom = Math.max(insets.bottom, TAB_BAR_BOTTOM_GAP);
  const bubbleX = useRef(new Animated.Value(activeCenter - BUBBLE_SIZE / 2)).current;
  const bubblePop = useRef(new Animated.Value(1)).current;
  const previousIndex = useRef(activeIndex);
  const hasMounted = useRef(false);

  useEffect(() => {
    const showEvent = 'keyboardDidShow';
    const hideEvent = 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardOpen(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardOpen(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    const target = activeCenter - BUBBLE_SIZE / 2;
    if (previousIndex.current === activeIndex) {
      bubbleX.setValue(target);
      return;
    }
    previousIndex.current = activeIndex;
    Animated.spring(bubbleX, {
      toValue: target,
      useNativeDriver: true,
      speed: 13,
      bounciness: 8,
    }).start();
    if (hasMounted.current) {
      bubblePop.setValue(0.72);
      Animated.spring(bubblePop, {
        toValue: 1,
        useNativeDriver: true,
        speed: 18,
        bounciness: 10,
      }).start();
    }
    hasMounted.current = true;
  }, [activeCenter, activeIndex, bubblePop, bubbleX]);

  const path = useMemo(
    () => dockPath(dockWidth, TAB_BAR_HEIGHT, activeCenter),
    [activeCenter, dockWidth],
  );

  if (keyboardOpen) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { left, width: dockWidth, bottom }]}
    >
      <View style={[styles.shadow, { shadowColor: colors.shadow }]}>
        <Svg width={dockWidth} height={TAB_BAR_HEIGHT}>
          <Path
            d={path}
            fill={colors.bottomBarBg}
            stroke={colors.accent}
            strokeOpacity={0.38}
            strokeWidth={1.2}
          />
        </Svg>
      </View>

      <Animated.View
        pointerEvents="none"
        style={[
          styles.bubble,
          {
            backgroundColor: colors.primary,
            borderColor: colors.accent,
            shadowColor: colors.accent,
            transform: [{ translateX: bubbleX }, { scale: bubblePop }],
          },
        ]}
      >
        <NeonRing
          width={BUBBLE_SIZE + 10}
          height={BUBBLE_SIZE + 10}
          radius={(BUBBLE_SIZE + 10) / 2}
          strokeWidth={2.2}
          style={styles.bubbleNeon}
        />
        <Ionicons
          name={tabs[activeIndex]?.iconActive ?? 'ellipse'}
          size={25}
          color={colors.onPrimary}
        />
      </Animated.View>

      <View style={styles.tabsRow} pointerEvents="box-none">
        {tabs.map((tab, index) => {
          const selected = index === activeIndex;
          return (
            <TabButton
              key={tab.key}
              tab={tab}
              selected={selected}
              inactiveColor={colors.onDark}
              activeColor={colors.accent}
              onPress={() => {
                if (selected) return;
                router.replace(tab.route as Parameters<typeof router.replace>[0]);
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

function TabButton({
  tab,
  selected,
  inactiveColor,
  activeColor,
  onPress,
}: {
  tab: (typeof CUSTOMER_TABS)[number];
  selected: boolean;
  inactiveColor: string;
  activeColor: string;
  onPress: () => void;
}) {
  const anim = useRef(new Animated.Value(selected ? 1 : 0)).current;

  useEffect(() => {
    Animated.spring(anim, {
      toValue: selected ? 1 : 0,
      useNativeDriver: false,
      speed: 16,
      bounciness: 6,
    }).start();
  }, [anim, selected]);

  const iconOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 0] });
  const iconScale = anim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.82] });
  const labelScale = anim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] });
  const labelOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] });
  const labelColor = anim.interpolate({ inputRange: [0, 1], outputRange: [inactiveColor, activeColor] });

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      accessibilityLabel={`${tab.label} tab`}
      onPress={onPress}
      style={styles.tab}
    >
      {!selected ? (
        <Animated.View
          style={[
            styles.tabIconWrap,
            {
              opacity: iconOpacity,
              transform: [{ scale: iconScale }],
            },
          ]}
        >
          <Ionicons name={tab.icon} size={22} color={inactiveColor} />
        </Animated.View>
      ) : (
        <View style={styles.tabIconSpacer} />
      )}
      <Animated.Text
        numberOfLines={1}
        style={[
          styles.tabLabel,
          {
            color: labelColor,
            opacity: labelOpacity,
            transform: [{ scale: labelScale }],
          },
          selected && styles.tabLabelActive,
        ]}
      >
        {tab.label}
      </Animated.Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    height: TAB_BAR_HEIGHT,
    zIndex: 50,
    elevation: 24,
  },
  shadow: {
    ...StyleSheet.absoluteFillObject,
    shadowOpacity: 0.34,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 18,
    borderRadius: DOCK_RADIUS,
  },
  tabsRow: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 9,
    gap: 2,
  },
  tabIconWrap: {
    height: 24,
    marginBottom: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabIconSpacer: {
    height: 24,
    marginBottom: 2,
  },
  tabLabel: {
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  tabLabelActive: {
    fontWeight: '800',
  },
  bubble: {
    position: 'absolute',
    left: 0,
    top: -14,
    width: BUBBLE_SIZE,
    height: BUBBLE_SIZE,
    borderRadius: BUBBLE_SIZE / 2,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.8,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
    elevation: 12,
    zIndex: 3,
  },
  bubbleNeon: {
    position: 'absolute',
    left: -7,
    top: -7,
  },
});
