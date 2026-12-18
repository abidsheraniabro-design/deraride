import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { Vibration } from 'react-native';
import { devWarn } from './logger';

const NEW_RIDE_SOUND = require('../assets/sounds/new-ride.mp3');
const CAR_START_SOUND = require('../assets/sounds/car-start.mp3');
const REQUEST_VIBRATION_INTERVAL_MS = 1500;

let newRidePlayer: AudioPlayer | null = null;
let carStartPlayer: AudioPlayer | null = null;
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

function ensureCarStartPlayer(): AudioPlayer | null {
  if (carStartPlayer) return carStartPlayer;
  try {
    carStartPlayer = createAudioPlayer(CAR_START_SOUND, { updateInterval: 500 });
  } catch (error) {
    devWarn('[sounds] could not create car-start player', errorText(error));
    return null;
  }
  return carStartPlayer;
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
      if (carStartPlayer) {
        try {
          carStartPlayer.pause();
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

/** Short non-blocking engine-start/rev effect played only after going online. */
export async function playCarStartSound(): Promise<void> {
  const generation = ++carStartGeneration;
  try {
    await setAudioModeAsync({
      playsInSilentMode: false,
      allowsRecording: false,
      interruptionMode: 'mixWithOthers',
      shouldPlayInBackground: false,
    });
    if (requestAlertActive || generation !== carStartGeneration) return;
    const player = ensureCarStartPlayer();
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
    devWarn('[sounds] car start failed', errorText(error));
  }
}
