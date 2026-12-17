import { useCallback, useEffect, useRef } from "react";

// Generated ambient sound for focus mode (rain, ocean, city, space, ...),
// built from filtered noise or a low oscillator with the Web Audio API so no
// audio files are downloaded. Stops automatically when the editor unmounts.
export default function useSoundscape() {
  const audioContextRef = useRef(null);
  const soundNodesRef = useRef([]);

  const stopSoundscape = useCallback(() => {
    soundNodesRef.current.forEach(node => {
      try { node.stop?.(); } catch { /* already stopped */ }
      try { node.disconnect?.(); } catch { /* already disconnected */ }
    });
    soundNodesRef.current = [];
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
  }, []);

  const startSoundscape = useCallback((soundscape = "rain") => {
    stopSoundscape();
    if (soundscape === "silence") return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const master = context.createGain();
    master.gain.value = 0.035;
    master.connect(context.destination);

    if (soundscape === "space") {
      const oscillator = context.createOscillator();
      const filter = context.createBiquadFilter();
      oscillator.type = "sine";
      oscillator.frequency.value = 82;
      filter.type = "lowpass";
      filter.frequency.value = 240;
      oscillator.connect(filter).connect(master);
      oscillator.start();
      soundNodesRef.current = [oscillator, filter, master];
    } else {
      const buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      const noise = context.createBufferSource();
      const filter = context.createBiquadFilter();
      noise.buffer = buffer;
      noise.loop = true;
      filter.type = soundscape === "fireplace" ? "bandpass" : soundscape === "ocean" ? "lowpass" : "highpass";
      filter.frequency.value = soundscape === "city" ? 900 : soundscape === "forest" ? 1400 : soundscape === "ocean" ? 420 : 1800;
      noise.connect(filter).connect(master);
      noise.start();
      soundNodesRef.current = [noise, filter, master];
    }
    audioContextRef.current = context;
  }, [stopSoundscape]);

  useEffect(() => stopSoundscape, [stopSoundscape]);

  return { startSoundscape, stopSoundscape };
}
