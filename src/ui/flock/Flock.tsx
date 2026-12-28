// 背景の群れを置く部品。親の中の data-flock-avoid と avoid（CSS セレクター）を避けて泳ぐ。動きの設定は端末の「視差効果を減らす」にも従う。
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { prefersReducedMotion } from '../../lib/platform';
import { storedSignal } from '../../lib/storage';
import { mountFlock } from './animation.js';

/** 「背景の動き」の設定。旧版の「背景の流れ」と同じキーで、止めた設定を引き継ぐ。 */
export const motionOn = storedSignal<boolean>(
  'toolbox-flow',
  (text) => text !== 'off',
  (value) => (value ? null : 'off'),
);
export const reduced = signal(prefersReducedMotion.matches);
prefersReducedMotion.addEventListener('change', () => {
  reduced.value = prefersReducedMotion.matches;
});

export function Flock({
  active,
  colors,
  density = 1,
  avoid = '',
}: {
  active: boolean;
  colors: string[];
  density?: number;
  avoid?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const flock = useRef<ReturnType<typeof mountFlock>>();
  const moving = motionOn.value && !reduced.value;
  useEffect(() => {
    const element = canvas.current!;
    flock.current = mountFlock(element, element.parentElement!, {
      active,
      colors,
      moving,
      density,
      avoid,
    });
    return () => flock.current?.stop();
  }, [density, avoid]);
  useEffect(() => {
    flock.current?.set({ active, moving, colors });
  }, [active, moving, colors.join(), density, avoid]);
  return <canvas ref={canvas} class="tb-flock" aria-hidden="true" />;
}
