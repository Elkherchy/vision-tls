export type VisualizationMode =
  | "shaded"
  | "wireframe"
  | "xray"
  | "heatmap"
  | "hologram"
  | "neon"
  | "blueprint"
  | "retro";

export type BackgroundTheme = "nebula" | "blueprint" | "void";

export type HeatmapType =
  | "distance"
  | "thickness"
  | "curvature"
  | "stress"
  | "symmetry"
  | "twist";

export interface DimensionTriple {
  width: number;
  height: number;
  depth: number;
}

export interface Vector3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface ModelAnalysis {
  filename: string;
  faces: number;
  vertices: number;
  surfaceArea: number;
  volume: number;
  dimensions: DimensionTriple;
  center: Vector3Tuple;
  orientation: string;
  shapeHint: string;
  boundingRadius: number;
  fillRatio: number;
  thinnessScore: number;
  complexity: "léger" | "moyen" | "dense";
  stabilityHint: string;
}

export interface HeatmapLegendEntry {
  label: string;
  color: string;
  value: number;
}

export interface HeatmapBundle {
  type: HeatmapType;
  label: string;
  description: string;
  colors: Float32Array;
  legend: HeatmapLegendEntry[];
  minValue: number;
  maxValue: number;
}

export interface AutoReport {
  headline: string;
  paragraphs: string[];
  recommendations: string[];
}

export interface ScreenshotPayload {
  url: string;
  createdAt: number;
}

export interface PrintableQualityReport {
  score: number;
  metrics: {
    minThickness: number;
    avgOverhang: number;
    riskyAreaRatio: number;
    holesDetected: number;
  };
  suggestions: string[];
}

export interface RepairIssue {
  id: string;
  type: string;
  severity: "info" | "warning" | "critical";
  message: string;
  affectedVertices?: number;
}

export interface ClassificationGuess {
  label: string;
  confidence: number;
  rationale: string;
}

export interface ColorPaletteSuggestion {
  colors: string[];
  context?: string;
}

export interface StoryPayload {
  title: string;
  beats: string[];
  camera: string[];
}

export interface TextureStyleSuggestion {
  styleName: string;
  description: string;
  palette: string[];
}

