export type Tool = 'pen' | 'rect' | 'ellipse' | 'text';
export type Point = [number, number];

export type Annotation = {
  kind: Tool;
  color: string;
  width: number;
  points: Point[];
  text: string;
};

export type AnnotationCommand =
  | { action: 'tool'; tool: Tool }
  | { action: 'style'; color: string; width: number }
  | { action: 'mode'; enabled: boolean }
  | { action: 'undo' }
  | { action: 'clear' };

export type AnnotationState = { count: number; drawing: boolean };
