import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { Vibration } from 'react-native';
import { devWarn } from './logger';

const NEW_RIDE_SOUND = require('../assets/sounds/new-ride.mp3');
const ENGINE_START_SOUND = require('../assets/sounds/engine-start.mp3');
const DOOR_OPEN_SOUND = require('../assets/sounds/door-open.mp3');
const REQUEST_VIBRATION_INTERVAL_MS = 1500;

let newRidePlayer: AudioPlayer | null = null;
let engineStartPlayer: AudioPlayer | null = null;
let doorOpenPlayer: AudioPlayer | null = null;
let requestAlertActive = false;
let requestAlertGeneration = 0;
let vibrationTimer: ReturnType<typeof setInterval> | null = null;
let carStartGeneration = 0;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function ensureNewRidePlayer(): AudioPlayer | null {
  if (newRidePlayer) return newRidePlayer;
  try {
    newRidePlayer = createAudioPlayer(NEW_RIDE_SOUND, { updateInterval: 500 });
  } catch (error) {
    devWarn('[sounds] could not create new-ride player', errorText(error));
    return null;
  }
  return newRidePlayer;
}

function ensureEngineStartPlayer(): AudioPlayer | null {
  if (engineStartPlayer) return engineStartPlayer;
  try {
    engineStartPlayer = createAudioPlayer(ENGINE_START_SOUND, { updateInterval: 500 });
  } catch (error) {
    devWarn('[sounds] could not create engine-start player', errorText(error));
    return null;
  }
  return engineStartPlayer;
}

function ensureDoorOpenPlayer(): AudioPlayer | null {
  if (doorOpenPlayer) return doorOpenPlayer;
  try {
    doorOpenPlayer = createAudioPlayer(DOOR_OPEN_SOUND, { updateInterval: 500 });
  } catch (error) {
    devWarn('[sounds] could not create door-open player', errorText(error));
    return null;
  }
  return doorOpenPlayer;
}

/**
 * Loop the new-request chime and repeat vibration until stopped by Accept,
 * Chat, Hide/Skip, popup dismissal, going offline, or disabling the setting.
 * `playsInSilentMode: false` keeps iOS silent mode respected where possible;
 * vibration still runs even when the phone is muted.
 */
export function startRideRequestAlert(): void {
  if (requestAlertActive) return;
  requestAlertActive = true;
  carStartGeneration += 1;
  const generation = ++requestAlertGeneration;

  Vibration.vibrate(500);
  if (vibrationTimer) clearInterval(vibrationTimer);
  vibrationTimer = setInterval(() => {
    if (!requestAlertActive) return;
    Vibration.vibrate(500);
  }, REQUEST_VIBRATION_INTERVAL_MS);

  void (async () => {
    try {
      await setAudioModeAsync({
        playsInSilentMode: false,
        allowsRecording: false,
        interruptionMode: 'duckOthers',
        shouldPlayInBackground: false,
      });
    } catch (error) {
      devWarn('[sounds] request audio mode failed', errorText(error));
    }
    if (!requestAlertActive || generation !== requestAlertGeneration) return;

    const player = ensureNewRidePlayer();
    if (!player) return;
    try {
      if (engineStartPlayer) {
        try {
          engineStartPlayer.pause();
        } catch {
          // Ignore a lingering car-start player; it may not be loaded yet.
        }
      }
      player.loop = true;
      player.volume = 1;
      try {
        await player.seekTo(0);
      } catch {
        // A never-played player is already at the start.
      }
      if (!requestAlertActive || generation !== requestAlertGeneration) return;
      player.play();
    } catch (error) {
      devWarn('[sounds] request chime failed', errorText(error));
    }
  })();
}

/** Stop repeating chime + vibration and restore voice-note-friendly audio mode. */
export function stopRideRequestAlert(): void {
  if (!requestAlertActive && !vibrationTimer) return;
  requestAlertActive = false;
  requestAlertGeneration += 1;
  if (vibrationTimer) {
    clearInterval(vibrationTimer);
    vibrationTimer = null;
  }
  Vibration.cancel();
  if (newRidePlayer) {
    try {
      newRidePlayer.pause();
      newRidePlayer.loop = false;
      void newRidePlayer.seekTo(0).catch(() => {});
    } catch (error) {
      devWarn('[sounds] request chime stop failed', errorText(error));
    }
  }
  void setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
}

/** Stop a pending/stale engine-start sound (used when going online fails or goes offline). */
export function stopEngineStartSound(): void {
  carStartGeneration += 1;
  if (!engineStartPlayer) return;
  try {
    engineStartPlayer.pause();
    void engineStartPlayer.seekTo(0).catch(() => {});
  } catch (error) {
    devWarn('[sounds] engine stop failed', errorText(error));
  }
}

/**
 * Loud bundled engine-start effect. Call ONLY after an Offline -> Online status
 * update has fully succeeded; never on launch, offline, or other taps.
 */
export async function playEngineStartSound(): Promise<void> {
  const generation = ++carStartGeneration;
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      allowsRecording: false,
      interruptionMode: 'mixWithOthers',
      shouldPlayInBackground: false,
    });
    if (requestAlertActive || generation !== carStartGeneration) return;
    const player = ensureEngineStartPlayer();
    if (!player) return;
    player.loop = false;
    player.volume = 1;
    try {
      await player.seekTo(0);
    } catch {
      // Already at the start.
    }
    if (requestAlertActive || generation !== carStartGeneration) return;
    player.play();
  } catch (error) {
    devWarn('[sounds] engine start failed', errorText(error));
  }
}

/** Backwards-compatible alias for older call sites. */
export const playCarStartSound = playEngineStartSound;

/** Short non-blocking car-door open effect for the floating car menu. */
export async function playDoorOpenSound(): Promise<void> {
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      allowsRecording: false,
      interruptionMode: 'mixWithOthers',
      shouldPlayInBackground: false,
    });
    const player = ensureDoorOpenPlayer();
    if (!player) return;
    player.loop = false;
    player.volume = 1;
    try {
      await player.seekTo(0);
    } catch {
      // Already at the start.
    }
    player.play();
  } catch (error) {
    devWarn('[sounds] door open failed', errorText(error));
  }
}
