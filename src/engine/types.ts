export type SculptMode = 'full' | 'head-body';

export type ColorTone = 'tinted' | 'icy';

export type PresetId = 'cat' | 'dog' | 'friend' | 'custom';

export type PointKind = 'solid' | 'glass' | 'flake' | 'star' | 'spark';

export interface Point3D {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  lum: number;
  kind: PointKind;
  char?: string;
  /** 0..1 stagger for bottom-to-top snow convergence animation */
  buildDelay?: number;
  /** Starting swirl position during build animation */
  startX?: number;
  startY?: number;
  startZ?: number;
  /** Flag for dark features like eyes/buttons so they render visibly with contrast */
  isDarkDetail?: boolean;
}

export interface FlakeParticle {
  angle: number;
  radius: number;
  y: number;
  speedY: number;
  orbitSpeed: number;
  phase: number;
  char: string;
  brightness: number;
}

export interface StarParticle {
  x: number; // normalized -1..1
  y: number; // normalized -1..1
  phase: number;
  speed: number;
  char: string;
  size: number;
}

export interface CompanionBuildResult {
  points: Point3D[];
  label: string;
}
