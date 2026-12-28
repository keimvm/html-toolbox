export interface FlockOptions {
  colors: string[];
  moving: boolean;
  active: boolean;
  density: number;
  avoid: string;
}
export function mountFlock(
  canvas: HTMLCanvasElement,
  root: HTMLElement,
  initial: FlockOptions,
): { set(next: Pick<FlockOptions, 'active' | 'moving' | 'colors'>): void; stop(): void } | null;
