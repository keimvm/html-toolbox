// 偽の AudioContext で、音の長さと止め方、音を出せない環境での動きを確かめる。実際の音は検証記録の手順で確かめる。
import { afterEach, expect, test, vi } from 'vitest';
import { createAlarm } from './alarm';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubAudio() {
  const gain = {
    gain: { setValueAtTime() {}, linearRampToValueAtTime() {} },
    connect() {},
    disconnect: vi.fn(),
  };
  const oscillator = {
    frequency: { value: 0 },
    connect: () => gain,
    start: vi.fn<(at: number) => void>(),
    stop: vi.fn<(at?: number) => void>(),
    addEventListener() {},
  };
  const createOscillator = vi.fn(() => oscillator);
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      currentTime = 5;
      createOscillator = createOscillator;
      createGain = () => gain;
    },
  );
  return { gain, oscillator, createOscillator };
}

test('音は30秒で終わり、途中で止めるとすぐに切る', () => {
  const { gain, oscillator } = stubAudio();
  const alarm = createAlarm();
  alarm.prepare();
  alarm.ring();
  const [begin] = oscillator.start.mock.calls[0]!;
  expect(oscillator.stop.mock.calls).toEqual([[begin + 30]]);
  expect(gain.disconnect).not.toHaveBeenCalled();
  alarm.stop();
  expect(oscillator.stop).toHaveBeenLastCalledWith();
  expect(gain.disconnect).toHaveBeenCalledTimes(1);
});

test('音を準備できない・鳴らせない環境でも、時間切れの処理を止めない', () => {
  // Node.js には AudioContext がない。
  const missing = createAlarm();
  missing.prepare();
  expect(() => missing.ring()).not.toThrow();

  const { createOscillator } = stubAudio();
  createOscillator.mockImplementation(() => {
    throw new Error('音を出せません。');
  });
  const broken = createAlarm();
  broken.prepare();
  expect(() => broken.ring()).not.toThrow();
  expect(createOscillator).toHaveBeenCalledTimes(1);
});
