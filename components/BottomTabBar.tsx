import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { NeonRing } from '@/components/NeonRing';
import { useTheme, type ThemeColors } from '@/lib/theme';

export type TabRole = 'customer' | 'driver';
export type TabKey = 'home' | 'discovery' | 'profile';

export const TAB_BAR_HEIGHT = 76;
export const TAB_BAR_BOTTOM_GAP = 12;
/** Extra clearance for the raised active bubble/ring protruding above the dock. */
export const TAB_BAR_BUBBLE_OVERHANG = 20;
const BUBBLE_SIZE = 56;
const BUBBLE_TOP = -14;
const DOCK_RADIUS = 26;
const NOTCH_HALF = 30;
const NOTCH_DEPTH = 30;
const RING_SIZE = BUBBLE_SIZE + 6;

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

// Remember the last tab index per role so the bubble can glide from the old
// tab to the new one even though each tab screen mounts its own dock.
const lastActiveIndexByRole: Record<TabRole, number | null> = {
  customer: null,
  driver: null,
};

/** Vertical space the floating dock occupies, including safe-area and bubble overhang. */
export function useTabBarSpace() {
  const insets = useSafeAreaInsets();
  return TAB_BAR_HEIGHT + Math.max(insets.bottom, TAB_BAR_BOTTOM_GAP) + TAB_BAR_BUBBLE_OVERHANG;
}

/** Bottom offset for floating elements (active-ride bubble) sitting above the dock. */
export function useAboveTabBarOffset() {
  const insets = useSafeAreaInsets();
  return TAB_BAR_HEIGHT + Math.max(insets.bottom, TAB_BAR_BOTTOM_GAP) + 26;
}

function dockPath(width: number, height: number, notchX: number) {
  const r = DOCK_RADIUS;
  const x = Math.max(r, Math.min(width - r, notchX));
  const leftHalf = Math.min(NOTCH_HALF, Math.max(8, x - r));
  const rightHalf = Math.min(NOTCH_HALF, Math.max(8, width - r - x));
  const xl = x - leftHalf;
  const xr = x + rightHalf;
  return [
    `M 0 ${r}`,
    `Q 0 0 ${r} 0`,
    `H ${xl}`,
    `C ${xl + leftHalf * 0.42} 0 ${x - leftHalf * 0.68} ${NOTCH_DEPTH} ${x} ${NOTCH_DEPTH}`,
    `C ${x + rightHalf * 0.68} ${NOTCH_DEPTH} ${xr - rightHalf * 0.42} 0 ${xr} 0`,
    `H ${width - r}`,
    `Q ${width} 0 ${width} ${r}`,
    `V ${height - r}`,
    `Q ${width} ${height} ${width - r} ${height}`,
    `H ${r}`,
    `Q 0 ${height} 0 ${height - r}`,
    'Z',
  ].join(' ');
}

function AnimatedDock({
  width,
  height,
  progress,
  tabWidth,
  initialIndex,
  activeIndex,
  colors,
}: {
  width: number;
  height: number;
  progress: Animated.Value;
  tabWidth: number;
  initialIndex: number;
  activeIndex: number;
  colors: ThemeColors;
}) {
  const [notchCenter, setNotchCenter] = useState((0.5 + initialIndex) * tabWidth);
  const lastTabWidth = useRef(tabWidth);

  useEffect(() => {
    const id = progress.addListener(({ value }) => {
      setNotchCenter((0.5 + value) * tabWidth);
    });
    return () => {
      progress.removeListener(id);
    };
  }, [progress, tabWidth]);

  useEffect(() => {
    if (lastTabWidth.current !== tabWidth) {
      lastTabWidth.current = tabWidth;
      setNotchCenter((0.5 + activeIndex) * tabWidth);
    }
  }, [activeIndex, tabWidth]);

  const path = useMemo(
    () => dockPath(width, height, notchCenter),
    [height, notchCenter, width],
  );

  return (
    <Svg width={width} height={height}>
      <Path
        d={path}
        fill={colors.bottomBarBg}
        stroke={colors.neonGlow}
        strokeOpacity={0.32}
        strokeWidth={1.2}
      />
    </Svg>
  );
}

type Props = {
  role: TabRole;
  active: TabKey;
};

/**
 * Floating pill dock with an animated SVG cut-out notch, a spring-driven
 * active bubble with a thin concentric rotating/pulsing neon ring, and
 * cross-fading labels/icons. Every tab/role uses the identical active circle
 * and ring treatment. Hides while the keyboard is open; `useTabBarSpace()`
 * reserves safe-area + bubble clearance so content never sits under the dock.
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
  const bottom = Math.max(insets.bottom, TAB_BAR_BOTTOM_GAP);
  const initialIndexRef = useRef(lastActiveIndexByRole[role] ?? activeIndex);
  const initialIndex = initialIndexRef.current;
  const progress = useRef(new Animated.Value(initialIndex)).current;
  const bubblePop = useRef(new Animated.Value(initialIndex === activeIndex ? 1 : 0.78)).current;
  const previousIndex = useRef(initialIndex);

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    lastActiveIndexByRole[role] = activeIndex;
    if (previousIndex.current === activeIndex) return;
    previousIndex.current = activeIndex;
    Animated.spring(progress, {
      toValue: activeIndex,
      useNativeDriver: false,
      speed: 13,
      bounciness: 8,
    }).start();
    bubblePop.setValue(0.78);
    Animated.spring(bubblePop, {
      toValue: 1,
      // Same (JS) driver as the sliding bubble/notch animation on this view.
      useNativeDriver: false,
      speed: 18,
      bounciness: 10,
    }).start();
  }, [activeIndex, bubblePop, progress, role]);

  const bubbleTranslate = useMemo(
    () =>
      progress.interpolate({
        inputRange: [0, 1, 2],
        outputRange: [
          0.5 * tabWidth - BUBBLE_SIZE / 2,
          1.5 * tabWidth - BUBBLE_SIZE / 2,
          2.5 * tabWidth - BUBBLE_SIZE / 2,
        ],
      }),
    [progress, tabWidth],
  );

  if (keyboardOpen) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { left, width: dockWidth, bottom }]}
    >
      <View style={[styles.shadow, { shadowColor: colors.shadow }]}>
        <AnimatedDock
          width={dockWidth}
          height={TAB_BAR_HEIGHT}
          progress={progress}
          tabWidth={tabWidth}
          initialIndex={initialIndex}
          activeIndex={activeIndex}
          colors={colors}
        />
      </View>

      <Animated.View
        pointerEvents="none"
        style={[
          styles.bubble,
          {
            backgroundColor: colors.primary,
            shadowColor: colors.neonGlow,
            transform: [{ translateX: bubbleTranslate }, { scale: bubblePop }],
          },
        ]}
      >
        <NeonRing
          width={RING_SIZE}
          height={RING_SIZE}
          radius={RING_SIZE / 2}
          strokeWidth={1.8}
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
              enterFromInactive={initialIndex !== activeIndex && selected}
              inactiveColor={colors.bottomBarInactive}
              activeColor={colors.neonGlow}
              onPress={() => {
                if (selected) return;
                lastActiveIndexByRole[role] = activeIndex;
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
  enterFromInactive,
  inactiveColor,
  activeColor,
  onPress,
}: {
  tab: (typeof CUSTOMER_TABS)[number];
  selected: boolean;
  enterFromInactive?: boolean;
  inactiveColor: string;
  activeColor: string;
  onPress: () => void;
}) {
  const anim = useRef(new Animated.Value(selected && !enterFromInactive ? 1 : 0)).current;

  useEffect(() => {
    Animated.spring(anim, {
      toValue: selected ? 1 : 0,
      useNativeDriver: false,
      speed: 16,
      bounciness: 6,
    }).start();
  }, [anim, selected]);

  const iconOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0.95, 0] });
  const iconScale = anim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.82] });
  const labelScale = anim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] });
  const labelOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] });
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
    top: BUBBLE_TOP,
    width: BUBBLE_SIZE,
    height: BUBBLE_SIZE,
    borderRadius: BUBBLE_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.72,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 0 },
    elevation: 12,
    zIndex: 3,
  },
  bubbleNeon: {
    position: 'absolute',
    left: (BUBBLE_SIZE - RING_SIZE) / 2,
    top: (BUBBLE_SIZE - RING_SIZE) / 2,
  },
});
