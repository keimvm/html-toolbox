// 時間になったときの音。Web Audio API の発振器で短い電子音（ピピピッ）を1秒ごとに鳴らす。音のファイルは持たない。
// ブラウザーは利用者の操作なしに音を出さないため、スタートを押したときに prepare() で鳴らせる状態にしておく。

const PITCH = 880;
const VOLUME = 0.2;
/** 1秒の中で鳴らす音の始まり（秒）。 */
const BEEPS = [0, 0.16, 0.32];
const BEEP_LENGTH = 0.1;

export function createAlarm(seconds = 30) {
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
    /** seconds 秒のあいだ鳴らす。鳴らせたら真。 */
    ring() {
      stop();
      if (!context) return false;
      try {
        const begin = context.currentTime + 0.05;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = PITCH;
        gain.gain.setValueAtTime(0, begin);
        for (let second = 0; second < seconds; second += 1) {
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
        oscillator.stop(begin + seconds);
        playing = { oscillator, gain };
        oscillator.addEventListener('ended', () => {
          if (playing?.oscillator === oscillator) stop();
        });
        return true;
      } catch {
        return false;
      }
    },
    stop,
  };
}
