import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

/**
 * Neon 3D-style walking traveller with a suitcase. Built as vector art so it
 * stays crisp at every screen density and needs no external image asset.
 */
export function CustomerNeonIcon({ size = 104 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Defs>
        <RadialGradient id="customerGlow" cx="50%" cy="50%" rx="50%" ry="50%">
          <Stop offset="0%" stopColor="#67e8f9" stopOpacity="0.55" />
          <Stop offset="55%" stopColor="#14b8a6" stopOpacity="0.20" />
          <Stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
        </RadialGradient>
        <LinearGradient id="customerNeon" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor="#e0ffff" />
          <Stop offset="32%" stopColor="#5eead4" />
          <Stop offset="68%" stopColor="#22d3ee" />
          <Stop offset="100%" stopColor="#0ea5e9" />
        </LinearGradient>
        <LinearGradient id="customerCase" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor="#7dd3fc" />
          <Stop offset="55%" stopColor="#22d3ee" />
          <Stop offset="100%" stopColor="#0f766e" />
        </LinearGradient>
      </Defs>

      <Circle cx="60" cy="60" r="57" fill="url(#customerGlow)" />

      {/* soft neon halo */}
      <G opacity="0.32">
        <Path
          d="M61 35 C59 44 57 53 56 62"
          stroke="#22d3ee"
          strokeWidth="18"
          strokeLinecap="round"
          fill="none"
        />
        <Path
          d="M56 61 C51 70 47 80 43 91"
          stroke="#22d3ee"
          strokeWidth="16"
          strokeLinecap="round"
          fill="none"
        />
        <Path
          d="M57 61 C64 70 70 79 75 90"
          stroke="#0ea5e9"
          strokeWidth="16"
          strokeLinecap="round"
          fill="none"
        />
      </G>

      <Circle cx="64" cy="24" r="8.5" fill="url(#customerNeon)" />
      <Circle cx="61.5" cy="21.5" r="2.6" fill="#ffffff" opacity="0.55" />

      {/* torso and legs */}
      <Path
        d="M61 35 C59 44 57 53 56 62"
        stroke="url(#customerNeon)"
        strokeWidth="10.5"
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d="M56 61 C51 70 47 80 43 91"
        stroke="url(#customerNeon)"
        strokeWidth="9.5"
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d="M57 61 C64 70 70 79 75 90"
        stroke="url(#customerNeon)"
        strokeWidth="9.5"
        strokeLinecap="round"
        fill="none"
      />

      {/* shoes */}
      <Path
        d="M50 95 L39 95"
        stroke="#a5f3fc"
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <Path
        d="M78 94 L89 94"
        stroke="#a5f3fc"
        strokeWidth="5.5"
        strokeLinecap="round"
      />

      {/* arms and suitcase handle */}
      <Path
        d="M61 40 C52 42 45 46 38 51"
        stroke="url(#customerNeon)"
        strokeWidth="7.5"
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d="M63 41 C69 46 74 53 77 60"
        stroke="url(#customerNeon)"
        strokeWidth="7"
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d="M30 63 L30 52 L38 52"
        stroke="#7dd3fc"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />

      {/* suitcase */}
      <Rect x="16" y="63" width="27" height="31" rx="6" fill="url(#customerCase)" />
      <Rect
        x="19"
        y="66"
        width="21"
        height="25"
        rx="4"
        fill="none"
        stroke="#ecfeff"
        strokeOpacity="0.55"
        strokeWidth="1.6"
      />
      <Path d="M22 78 L36 78" stroke="#ecfeff" strokeOpacity="0.45" strokeWidth="1.8" strokeLinecap="round" />
      <Path d="M22 82 L36 82" stroke="#ecfeff" strokeOpacity="0.28" strokeWidth="1.8" strokeLinecap="round" />
      <Circle cx="22" cy="96" r="3.2" fill="#083344" stroke="#67e8f9" strokeWidth="1.5" />
      <Circle cx="37" cy="96" r="3.2" fill="#083344" stroke="#67e8f9" strokeWidth="1.5" />

      {/* white core highlights */}
      <Path
        d="M60 37 C58.5 45 57 52 56 59"
        stroke="#ffffff"
        strokeOpacity="0.50"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d="M55 62 C51 70 47 80 44 88"
        stroke="#ffffff"
        strokeOpacity="0.38"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
      <Circle cx="62" cy="22" r="2.2" fill="#ffffff" opacity="0.75" />
    </Svg>
  );
}

/**
 * Neon 3D-style sleek red car with speed streaks. Used on the Driver role card.
 */
export function DriverNeonIcon({ size = 104 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Defs>
        <RadialGradient id="driverGlow" cx="50%" cy="50%" rx="52%" ry="48%">
          <Stop offset="0%" stopColor="#ff7a59" stopOpacity="0.62" />
          <Stop offset="52%" stopColor="#ef4444" stopOpacity="0.24" />
          <Stop offset="100%" stopColor="#ef4444" stopOpacity="0" />
        </RadialGradient>
        <LinearGradient id="carBody" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor="#ffb199" />
          <Stop offset="28%" stopColor="#ff5a3c" />
          <Stop offset="68%" stopColor="#ef2b2d" />
          <Stop offset="100%" stopColor="#991b1b" />
        </LinearGradient>
        <LinearGradient id="carGlass" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor="#1e3a4a" />
          <Stop offset="100%" stopColor="#0b1220" />
        </LinearGradient>
        <LinearGradient id="speedLine" x1="0%" y1="0%" x2="100%" y2="0%">
          <Stop offset="0%" stopColor="#ff7a59" stopOpacity="0" />
          <Stop offset="45%" stopColor="#ff6b4a" stopOpacity="0.85" />
          <Stop offset="100%" stopColor="#fecaca" stopOpacity="0.1" />
        </LinearGradient>
      </Defs>

      <Ellipse cx="60" cy="62" rx="57" ry="46" fill="url(#driverGlow)" />
      <Ellipse cx="60" cy="91" rx="45" ry="5.5" fill="#000000" opacity="0.38" />

      {/* body */}
      <Path
        d="M12 65 C13 57 20 53 30 52 L43 39 C47 34 53 32 61 32 L78 32 C87 32 93 36 97 43 L103 54 C111 56 114 62 111 68 C109 73 104 75 98 75 L24 75 C16 75 11 71 12 65 Z"
        fill="url(#carBody)"
      />
      {/* body highlights */}
      <Path
        d="M18 60 C23 54 32 53 43 52 L51 43 C54 39 58 37 64 37 L78 37"
        stroke="#ffe4dc"
        strokeOpacity="0.62"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d="M17 68 L104 68"
        stroke="#7f1d1d"
        strokeOpacity="0.45"
        strokeWidth="1.5"
        strokeLinecap="round"
      />

      {/* windows */}
      <Path
        d="M45 51 L53 40 C55 37 58 36 62 36 L75 36 C80 36 84 38 87 42 L92 51 Z"
        fill="url(#carGlass)"
      />
      <Path d="M63 37 L63 50" stroke="#ff9f8a" strokeOpacity="0.55" strokeWidth="1.5" />
      <Path
        d="M48 49 L54 41"
        stroke="#7dd3fc"
        strokeOpacity="0.42"
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      {/* lights */}
      <Rect x="100" y="56.5" width="9" height="5.5" rx="2.8" fill="#fff7cc" />
      <Rect x="11.5" y="57" width="5.5" height="5" rx="2.5" fill="#ff2d2d" />

      {/* wheels */}
      <Circle cx="36" cy="76" r="11.5" fill="#0b1120" stroke="#ff6b4a" strokeWidth="2.4" />
      <Circle cx="36" cy="76" r="6" fill="#1f2937" stroke="#d1d5db" strokeWidth="1.6" />
      <Circle cx="36" cy="76" r="2.2" fill="#fca5a5" />
      <Circle cx="88" cy="76" r="11.5" fill="#0b1120" stroke="#ff6b4a" strokeWidth="2.4" />
      <Circle cx="88" cy="76" r="6" fill="#1f2937" stroke="#d1d5db" strokeWidth="1.6" />
      <Circle cx="88" cy="76" r="2.2" fill="#fca5a5" />

      {/* speed streaks */}
      <Path d="M18 91 L48 91" stroke="url(#speedLine)" strokeWidth="3" strokeLinecap="round" />
      <Path d="M54 96 L88 96" stroke="url(#speedLine)" strokeWidth="3" strokeLinecap="round" />
      <Path d="M24 100 L46 100" stroke="url(#speedLine)" strokeWidth="2.4" strokeLinecap="round" />
    </Svg>
  );
}
