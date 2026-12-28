import type { JSX } from 'preact';
import type { ToolDefinition } from './tool';

/** カードの枠・矢印と背景の群れに同じ色を使う。 */
export const toolColor = ({ colors: [light, dark] }: ToolDefinition) =>
  `light-dark(${light}, ${dark})`;

/** その要素の中で var(--tool) をツールの色にする。 */
export const toolStyle = (tool: ToolDefinition) =>
  ({ '--tool': toolColor(tool) }) as JSX.CSSProperties;
