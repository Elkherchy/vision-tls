import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Vector3,
} from "three";
import type {
  AutoReport,
  ClassificationGuess,
  HeatmapBundle,
  HeatmapLegendEntry,
  HeatmapType,
  ModelAnalysis,
  PrintableQualityReport,
  RepairIssue,
} from "./types";

const vA = new Vector3();
const vB = new Vector3();
const vC = new Vector3();
const edge1 = new Vector3();
const edge2 = new Vector3();
const normal = new Vector3();
const tmp = new Vector3();
const centroid = new Vector3();
const helper = new Vector3();
const upVector = new Vector3(0, 1, 0);

const formatNumber = (value: number, fractionDigits = 2) =>
  Number(value).toLocaleString("fr-FR", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });

const inferShape = (
  size: Vector3,
  thinnessScore: number,
  fillRatio: number
) => {
  const sorted = [size.x, size.y, size.z].sort((a, b) => b - a);
  const [largest, middle, smallest] = sorted;
  const ratioMaxMin = largest / Math.max(smallest, 1e-6);
  const ratioMaxMid = largest / Math.max(middle, 1e-6);
  const ratioMidMin = middle / Math.max(smallest, 1e-6);

  if (ratioMaxMin < 1.2) {
    return "Bloc quasi cubique / sphérique";
  }
  if (ratioMaxMid < 1.2 && ratioMidMin > 2) {
    return "Disque ou plateau très aplati";
  }
  if (ratioMaxMid > 1.8 && ratioMidMin < 1.3) {
    return "Prisme ou cylindre allongé";
  }
  if (thinnessScore < 0.15) {
    return "Coque très fine / structure creuse";
  }
  if (fillRatio > 0.65) {
    return "Solide dense";
  }
  return "Forme organique / libre";
};

export const computeModelAnalysis = (
  geometry: BufferGeometry,
  filename: string
): ModelAnalysis => {
  const cloned = geometry.clone();
  cloned.computeBoundingBox();
  cloned.computeBoundingSphere();

  const bbox = cloned.boundingBox;
  const bsphere = cloned.boundingSphere;
  if (!bbox || !bsphere) {
    throw new Error(
      "Impossible de calculer la boîte englobante du modèle importé."
    );
  }

  const size = new Vector3();
  bbox.getSize(size);
  const center = new Vector3();
  bbox.getCenter(center);

  const positions = cloned
    .getAttribute("position")
    .clone() as BufferAttribute;
  const vertices = positions.count;
  const faces = Math.max(Math.floor(vertices / 3), 1);

  let surfaceArea = 0;
  let volume = 0;
  for (let i = 0; i < vertices; i += 3) {
    vA.fromBufferAttribute(positions, i);
    vB.fromBufferAttribute(positions, i + 1);
    vC.fromBufferAttribute(positions, i + 2);

    edge1.subVectors(vB, vA);
    edge2.subVectors(vC, vA);
    normal.crossVectors(edge1, edge2);
    surfaceArea += normal.length() * 0.5;

    tmp.copy(vB).cross(vC);
    volume += vA.dot(tmp) / 6;
  }
  surfaceArea = Math.abs(surfaceArea);
  volume = Math.abs(volume);

  const fillRatio =
    volume / Math.max(size.x * size.y * size.z, Number.EPSILON);
  const thinnessScore =
    Math.min(size.x, size.y, size.z) /
    Math.max(size.x, size.y, size.z, Number.EPSILON);

  const shapeHint = inferShape(size, thinnessScore, fillRatio);

  const axisLengths = [
    { axis: "X", value: size.x },
    { axis: "Y", value: size.y },
    { axis: "Z", value: size.z },
  ].sort((a, b) => b.value - a.value);
  const orientation = `Axe dominant : ${axisLengths[0].axis} (≈ ${formatNumber(
    axisLengths[0].value,
    2
  )} unités)`;

  const complexity =
    faces < 20000 ? "léger" : faces < 80000 ? "moyen" : "dense";

  let stabilityHint = "Structure équilibrée prête pour la visualisation.";
  if (thinnessScore < 0.18) {
    stabilityHint =
      "Sections très fines détectées : envisager un épaississement avant impression.";
  } else if (fillRatio < 0.22) {
    stabilityHint =
      "Maillage creux / léger : prévoir des supports lors de l'impression.";
  } else if (faces > 120000) {
    stabilityHint =
      "Maillage dense : un léger décimation peut accélérer le rendu Web.";
  }

  return {
    filename,
    faces,
    vertices,
    surfaceArea,
    volume,
    dimensions: {
      width: size.x,
      height: size.y,
      depth: size.z,
    },
    center: {
      x: center.x,
      y: center.y,
      z: center.z,
    },
    orientation,
    shapeHint,
    boundingRadius: bsphere.radius,
    fillRatio,
    thinnessScore,
    complexity,
    stabilityHint,
  };
};

const gradientStops = [
  { stop: 0, color: new Color("#0ea5e9") },
  { stop: 0.33, color: new Color("#22d3ee") },
  { stop: 0.66, color: new Color("#facc15") },
  { stop: 1, color: new Color("#f43f5e") },
];

const buildStops = (palette?: string[]) => {
  if (!palette || palette.length === 0) {
    return gradientStops;
  }
  return palette.map((hex, idx) => ({
    stop: palette.length === 1 ? 1 : idx / (palette.length - 1),
    color: new Color(hex),
  }));
};

const sampleGradient = (t: number, palette?: string[]) => {
  const stops = buildStops(palette);
  const clamped = Math.min(Math.max(t, 0), 1);
  for (let i = 0; i < stops.length - 1; i++) {
    const current = stops[i];
    const next = stops[i + 1];
    if (clamped >= current.stop && clamped <= next.stop) {
      const localT =
        (clamped - current.stop) / Math.max(next.stop - current.stop, 1e-6);
      return current.color.clone().lerp(next.color, localT);
    }
  }
  return stops[stops.length - 1].color.clone();
};

type VertexMetricMap = {
  distance: Float32Array;
  thickness: Float32Array;
  curvature: Float32Array;
  overhang: Float32Array;
  symmetry: Float32Array;
  twist: Float32Array;
  stress: Float32Array;
};

type MetricExtremes = Record<keyof VertexMetricMap, { min: number; max: number }>;

const palettePresets: Record<HeatmapType, string[]> = {
  distance: ["#0ea5e9", "#22d3ee", "#facc15", "#f43f5e"],
  thickness: ["#064e3b", "#16a34a", "#bef264", "#fde047"],
  curvature: ["#312e81", "#6366f1", "#f472b6", "#f87171"],
  stress: ["#111827", "#f97316", "#ef4444", "#facc15"],
  symmetry: ["#0f172a", "#1d4ed8", "#a855f7", "#ec4899"],
  twist: ["#083344", "#0ea5e9", "#a5f3fc", "#f0abfc"],
};

const metricDescriptions: Record<HeatmapType, string> = {
  distance: "Distance depuis le centre géométrique.",
  thickness: "Estimation relative d'épaisseur locale.",
  curvature: "Courbure locale basée sur les angles de faces.",
  stress: "Score combinant courbure, finesse et surplombs.",
  symmetry: "Alignement par rapport aux axes principaux.",
  twist: "Intensité de torsion (normales vs axe vertical).",
};

const computeVertexMetrics = (
  geometry: BufferGeometry
): { metrics: VertexMetricMap; extremes: MetricExtremes } => {
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.computeVertexNormals();

  const bbox = geometry.boundingBox;
  const sphere = geometry.boundingSphere;
  const normals = geometry.getAttribute("normal") as BufferAttribute;
  const positions = geometry.getAttribute("position") as BufferAttribute;

  if (!bbox || !sphere) {
    throw new Error("Impossible de calculer les métriques avancées.");
  }

  const vertexCount = positions.count;
  const size = new Vector3();
  bbox.getSize(size);
  const center = sphere.center.clone();
  const radius = sphere.radius || 1;

  const metrics: VertexMetricMap = {
    distance: new Float32Array(vertexCount),
    thickness: new Float32Array(vertexCount),
    curvature: new Float32Array(vertexCount),
    overhang: new Float32Array(vertexCount),
    symmetry: new Float32Array(vertexCount),
    twist: new Float32Array(vertexCount),
    stress: new Float32Array(vertexCount),
  };

  const extremes = Object.keys(metrics).reduce(
    (acc, key) => {
      acc[key as keyof VertexMetricMap] = {
        min: Number.POSITIVE_INFINITY,
        max: Number.NEGATIVE_INFINITY,
      };
      return acc;
    },
    {} as MetricExtremes
  );

  for (let i = 0; i < vertexCount; i++) {
    helper.fromBufferAttribute(positions, i);
    const normalVector = normals
      ? normal.fromBufferAttribute(normals, i).clone().normalize()
      : helper.clone().normalize();

    const distance = helper.distanceTo(center);
    const thickness = 1 - distance / Math.max(radius, 1e-4);
    const overhang = Math.max(0, normalVector.angleTo(upVector)) / Math.PI; // 0 (vertical) -> 1 (down)
    const symmetryScore =
      1 -
      (Math.abs(helper.x) / Math.max(size.x / 2, 1e-4) +
        Math.abs(helper.y) / Math.max(size.y / 2, 1e-4) +
        Math.abs(helper.z) / Math.max(size.z / 2, 1e-4)) /
        3;
    const twist =
      Math.abs(
        normalVector
          .clone()
          .cross(helper.clone().sub(center).normalize())
          .length()
      ) || 0;

    metrics.distance[i] = distance;
    metrics.thickness[i] = thickness;
    metrics.overhang[i] = overhang;
    metrics.symmetry[i] = Math.max(0, Math.min(1, symmetryScore));
    metrics.twist[i] = Math.max(0, Math.min(1, twist));
  }

  // Curvature estimation per face
  for (let i = 0; i < vertexCount; i += 3) {
    vA.fromBufferAttribute(positions, i);
    vB.fromBufferAttribute(positions, i + 1);
    vC.fromBufferAttribute(positions, i + 2);

    edge1.subVectors(vB, vA);
    edge2.subVectors(vC, vA);
    const angleA = edge1.angleTo(edge2);

    edge1.subVectors(vA, vB);
    edge2.subVectors(vC, vB);
    const angleB = edge1.angleTo(edge2);

    edge1.subVectors(vA, vC);
    edge2.subVectors(vB, vC);
    const angleC = edge1.angleTo(edge2);

    metrics.curvature[i] += Math.abs(Math.PI - angleA);
    metrics.curvature[i + 1] += Math.abs(Math.PI - angleB);
    metrics.curvature[i + 2] += Math.abs(Math.PI - angleC);
  }

  for (let i = 0; i < vertexCount; i++) {
    const curvatureNormalized = Math.min(1, metrics.curvature[i]);
    const stress =
      curvatureNormalized * 0.4 +
      metrics.overhang[i] * 0.4 +
      (1 - metrics.thickness[i]) * 0.2;
    metrics.stress[i] = Math.max(0, Math.min(1, stress));
  }

  (Object.keys(metrics) as Array<keyof VertexMetricMap>).forEach((key) => {
    const arr = metrics[key];
    for (let i = 0; i < arr.length; i++) {
      const value = arr[i];
      extremes[key].min = Math.min(extremes[key].min, value);
      extremes[key].max = Math.max(extremes[key].max, value);
    }
  });

  return { metrics, extremes };
};

const mapToColors = (
  values: Float32Array,
  min: number,
  max: number,
  palette: string[]
) => {
  const colors = new Float32Array(values.length * 3);
  const range = Math.max(max - min, 1e-6);

  for (let i = 0; i < values.length; i++) {
    const ratio = (values[i] - min) / range;
    const color = sampleGradient(ratio, palette);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }

  const legend: HeatmapLegendEntry[] = [0, 0.25, 0.5, 0.75, 1].map(
    (ratio) => ({
      label: formatNumber(min + range * ratio, 2),
      color: sampleGradient(ratio, palette).getStyle(),
      value: ratio,
    })
  );

  return { colors, legend };
};

export const buildHeatmapBundles = (geometry: BufferGeometry) => {
  const { metrics, extremes } = computeVertexMetrics(geometry);
  const bundles: Record<HeatmapType, HeatmapBundle> = {} as Record<
    HeatmapType,
    HeatmapBundle
  >;

  (Object.keys(palettePresets) as HeatmapType[]).forEach((type) => {
    const { colors, legend } = mapToColors(
      metrics[type],
      extremes[type].min,
      extremes[type].max,
      palettePresets[type]
    );
    bundles[type] = {
      type,
      label: type,
      description: metricDescriptions[type],
      colors,
      legend,
      minValue: extremes[type].min,
      maxValue: extremes[type].max,
    };
  });

  return bundles;
};

export const generateAutoReport = (analysis: ModelAnalysis): AutoReport => {
  const formattedDims = `${formatNumber(
    analysis.dimensions.width
  )} × ${formatNumber(analysis.dimensions.depth)} × ${formatNumber(
    analysis.dimensions.height
  )} u`;

  const densityLabel =
    analysis.fillRatio > 0.55
      ? "structure compacte"
      : analysis.fillRatio > 0.3
        ? "structure équilibrée"
        : "structure légère / creuse";

  const paragraphs = [
    `Le modèle « ${analysis.filename} » contient ${analysis.faces.toLocaleString(
      "fr-FR"
    )} faces et ${analysis.vertices.toLocaleString(
      "fr-FR"
    )} vertices, soit une complexité ${analysis.complexity}.`,
    `Les dimensions englobantes sont ${formattedDims}. L'axe le plus long est ${analysis.orientation.toLowerCase()}.`,
    `Typologie estimée : ${analysis.shapeHint}.`,
    `La surface totale est d'environ ${formatNumber(
      analysis.surfaceArea
    )} u² et le volume estimé ${formatNumber(analysis.volume)} u³, indiquant une ${densityLabel}.`,
  ];

  const recommendations: string[] = [];
  if (analysis.thinnessScore < 0.2) {
    recommendations.push(
      "Épaissir les parois les plus fines (>0,8 mm recommandé pour l'impression FDM)."
    );
  }
  if (analysis.faces > 120000) {
    recommendations.push(
      "Envisager une simplification (remeshing) pour garantir un chargement fluide sur mobile."
    );
  }
  if (analysis.fillRatio < 0.25) {
    recommendations.push(
      "Prévoir des supports ou un remplissage plus dense pour éviter les déformations."
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      "RAS – le modèle est équilibré pour une prévisualisation Web et une impression standard."
    );
  }

  return {
    headline: `Analyse automatique de ${analysis.filename}`,
    paragraphs,
    recommendations,
  };
};

export const readableNumber = (value: number, unit = "") =>
  `${formatNumber(value)}${unit ? ` ${unit}` : ""}`;

export const estimatePrintableQuality = (
  geometry: BufferGeometry,
  analysis: ModelAnalysis
): PrintableQualityReport => {
  const { metrics } = computeVertexMetrics(geometry);
  const minThickness = Math.min(...metrics.thickness);
  const avgOverhang =
    metrics.overhang.reduce((sum, value) => sum + value, 0) /
    metrics.overhang.length;
  const riskyAreaRatio =
    metrics.stress.filter((value) => value > 0.7).length /
    metrics.stress.length;
  const holesDetected =
    metrics.symmetry.filter((value) => value < 0.2).length / 200;

  let score = 100;
  score -= (1 - minThickness) * 25;
  score -= avgOverhang * 20;
  score -= riskyAreaRatio * 35;
  score -= Math.min(holesDetected, 10);
  score = Math.max(5, Math.min(100, score));

  const suggestions: string[] = [];
  if (minThickness < 0.25) {
    suggestions.push("Épaissir les parois les plus fines (>0,8 mm conseillé).");
  }
  if (avgOverhang > 0.6) {
    suggestions.push("Réorienter ou ajouter des supports pour les surplombs.");
  }
  if (riskyAreaRatio > 0.3) {
    suggestions.push("Renforcer les zones soumises à fortes contraintes.");
  }
  if (holesDetected > 0) {
    suggestions.push("Vérifier l'étanchéité du mesh (trous potentiels).");
  }
  if (suggestions.length === 0) {
    suggestions.push("Modèle prêt pour une impression 3D standard.");
  }

  return {
    score: Math.round(score),
    metrics: {
      minThickness: Number((analysis.boundingRadius * minThickness).toFixed(3)),
      avgOverhang: Number((avgOverhang * 180).toFixed(1)),
      riskyAreaRatio: Number((riskyAreaRatio * 100).toFixed(1)),
      holesDetected: Math.round(holesDetected),
    },
    suggestions,
  };
};

export const detectRepairIssues = (
  geometry: BufferGeometry
): RepairIssue[] => {
  const issues: RepairIssue[] = [];
  const positions = geometry.getAttribute("position") as BufferAttribute;
  const normals = geometry.getAttribute("normal") as BufferAttribute;

  let nanCount = 0;
  for (let i = 0; i < positions.count; i++) {
    helper.fromBufferAttribute(positions, i);
    if (!Number.isFinite(helper.x + helper.y + helper.z)) {
      nanCount += 1;
    }
  }

  if (nanCount > 0) {
    issues.push({
      id: "nan_vertices",
      type: "Vertices",
      severity: "critical",
      message: `${nanCount} sommets contiennent des valeurs invalides.`,
      affectedVertices: nanCount,
    });
  }

  if (!normals || normals.count === 0) {
    issues.push({
      id: "missing_normals",
      type: "Normals",
      severity: "warning",
      message: "Le mesh ne contient pas de normales. Recalcul recommandé.",
    });
  }

  if (!geometry.index) {
    issues.push({
      id: "non_indexed",
      type: "Topology",
      severity: "info",
      message:
        "Maillage non indexé (typique STL). Optimisez via une fusion des sommets pour réduire la taille.",
    });
  }

  return issues;
};

export const classifyStructure = (
  analysis: ModelAnalysis,
  quality: PrintableQualityReport
): ClassificationGuess[] => {
  const guesses: ClassificationGuess[] = [];

  const aspectRatio =
    Math.max(
      analysis.dimensions.width,
      analysis.dimensions.height,
      analysis.dimensions.depth
    ) /
    Math.max(
      Math.min(
        analysis.dimensions.width,
        analysis.dimensions.height,
        analysis.dimensions.depth
      ),
      1e-3
    );

  if (aspectRatio > 3 && analysis.thinnessScore < 0.2) {
    guesses.push({
      label: "Antenne / pylône",
      confidence: 0.72,
      rationale: "Forme très élancée avec sections fines.",
    });
  }

  if (analysis.complexity === "dense" && analysis.fillRatio < 0.3) {
    guesses.push({
      label: "Drone / structure mécanique creuse",
      confidence: 0.68,
      rationale:
        "Grand nombre de faces mais un remplissage léger, typique d'un châssis.",
    });
  }

  if (analysis.shapeHint.includes("cylindre")) {
    guesses.push({
      label: "Composant industriel ou réservoir",
      confidence: 0.61,
      rationale: analysis.shapeHint,
    });
  }

  if (quality.score > 80 && analysis.shapeHint.includes("Bloc")) {
    guesses.push({
      label: "Prototype prêt à l'impression",
      confidence: 0.7,
      rationale: "Score d'imprimabilité élevé et volume équilibré.",
    });
  }

  if (guesses.length === 0) {
    guesses.push({
      label: "Sculpture organique / concept",
      confidence: 0.5,
      rationale: "Forme libre sans catégorie stricte détectée.",
    });
  }

  return guesses;
};

export const createExplodedDirections = (geometry: BufferGeometry) => {
  const positions = geometry.getAttribute("position") as BufferAttribute;
  const directions = new Float32Array(positions.array.length);

  for (let i = 0; i < positions.count; i += 3) {
    vA.fromBufferAttribute(positions, i);
    vB.fromBufferAttribute(positions, i + 1);
    vC.fromBufferAttribute(positions, i + 2);
    centroid.addVectors(vA, vB).add(vC).divideScalar(3);

    [vA, vB, vC].forEach((vertex, idx) => {
      helper.copy(vertex).sub(centroid).normalize();
      const index = i + idx;
      directions[index * 3] = helper.x;
      directions[index * 3 + 1] = helper.y;
      directions[index * 3 + 2] = helper.z;
    });
  }

  return directions;
};

export const generatePuzzleOffsets = (
  geometry: BufferGeometry,
  clusterDivisions = 2
) => {
  geometry.computeBoundingBox();
  const bbox = geometry.boundingBox;
  if (!bbox) {
    throw new Error("Boîte englobante introuvable.");
  }
  const size = new Vector3();
  bbox.getSize(size);
  const min = bbox.min.clone();

  const positions = geometry.getAttribute("position") as BufferAttribute;
  const offsets = new Float32Array(positions.array.length);

  const clusters: Vector3[] = [];
  const totalClusters = clusterDivisions ** 3;
  for (let i = 0; i < totalClusters; i++) {
    clusters.push(
      new Vector3(
        (Math.random() - 0.5) * size.x * 0.6,
        (Math.random() - 0.5) * size.y * 0.6,
        (Math.random() - 0.5) * size.z * 0.6
      )
    );
  }

  for (let i = 0; i < positions.count; i++) {
    helper.fromBufferAttribute(positions, i);
    const normalized = helper.clone().sub(min).divide(size);
    const ix = Math.min(
      clusterDivisions - 1,
      Math.max(0, Math.floor(normalized.x * clusterDivisions))
    );
    const iy = Math.min(
      clusterDivisions - 1,
      Math.max(0, Math.floor(normalized.y * clusterDivisions))
    );
    const iz = Math.min(
      clusterDivisions - 1,
      Math.max(0, Math.floor(normalized.z * clusterDivisions))
    );
    const clusterIndex = ix * clusterDivisions * clusterDivisions + iy * clusterDivisions + iz;
    const randomness = clusters[clusterIndex];

    offsets[i * 3] = randomness.x;
    offsets[i * 3 + 1] = randomness.y;
    offsets[i * 3 + 2] = randomness.z;
  }

  return offsets;
};

