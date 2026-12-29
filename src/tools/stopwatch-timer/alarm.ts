// 時間になったときの音。Web Audio API の発振器で短い電子音（ピピピッ）を1秒ごとに鳴らす。音のファイルは持たない。
// ブラウザーは利用者の操作なしに音を出さないため、スタートを押したときに prepare() で鳴らせる状態にしておく。

const PITCH = 880;
const VOLUME = 0.2;
/** 1秒の中で鳴らす音の始まり（秒）。 */
const BEEPS = [0, 0.16, 0.32];
const BEEP_LENGTH = 0.1;
/** 鳴らし続ける長さ（秒）。 */
const RING_LENGTH = 30;

export function createAlarm() {
  let context: AudioContext | undefined;
  let playing: { oscillator: OscillatorNode; gain: GainNode } | undefined;

  function stop() {
    if (!playing) return;
    const { oscillator, gain } = playing;
    playing = undefined;
    try {
      oscillator.stop();
    } catch {
      // すでに止まっている。
    }
    gain.disconnect();
  }

  return {
    /** スタートの操作の中で呼ぶ。音を出せない環境では何もしない（時間の計測は続ける）。 */
    prepare() {
      try {
        context ??= new AudioContext();
        if (context.state === 'suspended') void context.resume().catch(() => {});
      } catch {
        context = undefined;
      }
    },
    /** RING_LENGTH 秒のあいだ鳴らす。音を出せない環境では何もしない（時間切れの表示と知らせは続ける）。 */
    ring() {
      stop();
      if (!context) return;
      try {
        const begin = context.currentTime + 0.05;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = PITCH;
        gain.gain.setValueAtTime(0, begin);
        for (let second = 0; second < RING_LENGTH; second += 1) {
          for (const offset of BEEPS) {
            const at = begin + second + offset;
            gain.gain.setValueAtTime(0, at);
            gain.gain.linearRampToValueAtTime(VOLUME, at + 0.01);
            gain.gain.setValueAtTime(VOLUME, at + BEEP_LENGTH - 0.02);
            gain.gain.linearRampToValueAtTime(0, at + BEEP_LENGTH);
          }
        }
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(begin);
        oscillator.stop(begin + RING_LENGTH);
        playing = { oscillator, gain };
        oscillator.addEventListener('ended', () => {
          if (playing?.oscillator === oscillator) stop();
        });
      } catch {
        // 音を鳴らせなくても、呼び出し元の処理は止めない。
      }
    },
    stop,
  };
}
