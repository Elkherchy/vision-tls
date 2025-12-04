"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  AdditiveBlending,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Clock,
  Color,
  DoubleSide,
  DirectionalLight,
  GridHelper,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Plane,
  RingGeometry,
  Quaternion,
  Raycaster,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import { Body, Box, Vec3, World } from "cannon-es";
import { jsPDF } from "jspdf";
import {
  buildHeatmapBundles,
  classifyStructure,
  computeModelAnalysis,
  createExplodedDirections,
  detectRepairIssues,
  estimatePrintableQuality,
  formatNumber,
  generateAutoReport,
  generatePuzzleOffsets,
  readableNumber,
} from "@/lib/stl-analysis";
import type {
  AutoReport,
  BackgroundTheme,
  ClassificationGuess,
  ColorPaletteSuggestion,
  HeatmapBundle,
  HeatmapLegendEntry,
  HeatmapType,
  ModelAnalysis,
  PrintableQualityReport,
  RepairIssue,
  StoryPayload,
  TextureStyleSuggestion,
  VisualizationMode,
} from "@/lib/types";

type VisionaryTask = "shape" | "palette" | "story" | "texture";

const MAX_FILE_SIZE_MB = 80;
const PUZZLE_CLUSTER_DIVISIONS = 2;
const VISUALIZATION_MODES: Array<{
  value: VisualizationMode;
  label: string;
  helper: string;
}> = [
  { value: "shaded", label: "Shaded", helper: "Éclairage standard" },
  { value: "wireframe", label: "Wireframe", helper: "Maille polygonale" },
  { value: "xray", label: "X-Ray", helper: "Effet rayon X lumineux" },
  { value: "heatmap", label: "Heatmap", helper: "Analyses géométriques" },
  { value: "hologram", label: "Hologramme", helper: "Scan lines & glow" },
  { value: "neon", label: "Neon Edge", helper: "Bords futuristes" },
  { value: "blueprint", label: "Blueprint", helper: "Mode plan technique" },
  { value: "retro", label: "Retro CRT", helper: "Shader VHS" },
];

const BACKGROUND_THEMES: Record<
  BackgroundTheme,
  { label: string; css: string; sceneColor: string | null }
> = {
  nebula: {
    label: "Nébuleuse",
    css: "radial-gradient(circle at 20% 20%, #38bdf8 0%, #0f172a 45%, #020617 100%)",
    sceneColor: null,
  },
  blueprint: {
    label: "Blueprint",
    css: "linear-gradient(180deg, #0f172a 0%, #020617 100%)",
    sceneColor: "#081226",
  },
  void: {
    label: "Noir studio",
    css: "#020617",
    sceneColor: "#020617",
  },
};

const HEATMAP_OPTIONS: Array<{ value: HeatmapType; label: string }> = [
  { value: "distance", label: "Distance" },
  { value: "thickness", label: "Épaisseur" },
  { value: "curvature", label: "Courbure" },
  { value: "stress", label: "Stress" },
  { value: "symmetry", label: "Symétrie" },
  { value: "twist", label: "Torsion" },
];

const DEFAULT_STATUS = "Glisse un STL ou importe-le pour démarrer.";
const paintHelperVector = new Vector3();

const createMaterials = (): Record<VisualizationMode, MeshStandardMaterial | ShaderMaterial> => ({
  shaded: new MeshStandardMaterial({
    color: new Color("#f4f4f5"),
    metalness: 0.05,
    roughness: 0.65,
    vertexColors: true,
    transparent: false,
  }),
  wireframe: new MeshStandardMaterial({
    color: new Color("#93c5fd"),
    wireframe: true,
    transparent: true,
    opacity: 0.85,
    vertexColors: true,
  }),
  heatmap: new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.45,
    metalness: 0.25,
    emissive: new Color("#020617"),
  }),
  xray: new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      colorA: { value: new Color("#38bdf8") },
      colorB: { value: new Color("#e0f2fe") },
    },
    vertexShader: `
      varying vec3 vNormal;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vNormal;
      uniform vec3 colorA;
      uniform vec3 colorB;
      void main() {
        float fresnel = pow(1.0 - abs(vNormal.z), 1.5);
        vec3 color = mix(colorA, colorB, fresnel);
        gl_FragColor = vec4(color, 0.55);
      }
    `,
  }),
  hologram: new MeshStandardMaterial({ color: new Color("#38bdf8"), wireframe: true }),
  neon: new MeshStandardMaterial({ color: new Color("#38bdf8"), emissive: new Color("#38bdf8") }),
  blueprint: new MeshStandardMaterial({ color: new Color("#38bdf8"), wireframe: true }),
  retro: new MeshStandardMaterial({ color: new Color("#38bdf8") }),
});

export default function Home() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const rendererRef = useRef<WebGLRenderer | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const gridRef = useRef<GridHelper | null>(null);
  const meshRef = useRef<Mesh | null>(null);
  const materialsRef = useRef<Record<VisualizationMode, MeshStandardMaterial | ShaderMaterial> | null>(null);
  const loaderRef = useRef<STLLoader | null>(null);
  const exporterRef = useRef<STLExporter | null>(null);
  const raycasterRef = useRef(new Raycaster());
  const pointerRef = useRef(new Vector2());
  const colorAttributeRef = useRef<BufferAttribute | null>(null);
  const paintSnapshotRef = useRef<Float32Array | null>(null);
  const geometryRef = useRef<BufferGeometry | null>(null);
  const paintingPointerDownRef = useRef(false);
  const basePositionsRef = useRef<Float32Array | null>(null);
  const explodedDirectionsRef = useRef<Float32Array | null>(null);
  const puzzleOffsetsRef = useRef<Float32Array | null>(null);
  const heatmapBundlesRef =
    useRef<Record<HeatmapType, HeatmapBundle> | null>(null);
  const clippingPlaneRef = useRef<Plane | null>(null);
  const physicsWorldRef = useRef<World | null>(null);
  const physicsBodyRef = useRef<Body | null>(null);
  const clockRef = useRef(new Clock());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sliceBoundsRef = useRef<{ min: number; max: number }>({
    min: -100,
    max: 100,
  });
  const arHitTestSourceRef = useRef<XRHitTestSource | null | undefined>(null);
  const arReferenceSpaceRef = useRef<XRReferenceSpace | null>(null);
  const arReticleRef = useRef<Mesh | null>(null);
  const physicsEnabledRef = useRef(false);
  const proceduralAnimationRef = useRef(false);
  const meshBasePositionRef = useRef(new Vector3());
  const meshBaseQuaternionRef = useRef(new Quaternion());

  const [mode, setMode] = useState<VisualizationMode>("shaded");
  const [background, setBackground] = useState<BackgroundTheme>("nebula");
  const [gridVisible, setGridVisible] = useState(true);
  const [analysis, setAnalysis] = useState<ModelAnalysis | null>(null);
  const [report, setReport] = useState<AutoReport | null>(null);
  const [heatmapLegend, setHeatmapLegend] = useState<HeatmapLegendEntry[]>([]);
  const [heatmapRange, setHeatmapRange] =
    useState<{ min: number; max: number } | null>(null);
  const [statusMessage, setStatusMessage] = useState(DEFAULT_STATUS);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [paintingEnabled, setPaintingEnabled] = useState(false);
  const [brushColor, setBrushColor] = useState("#ff5e5b");
  const [brushSize, setBrushSize] = useState(12);
  const [arMessage, setArMessage] = useState<string | null>(null);
  const [heatmapLayer, setHeatmapLayer] = useState<HeatmapType>("distance");
  const [heatmapBundles, setHeatmapBundles] =
    useState<Record<HeatmapType, HeatmapBundle> | null>(null);
  const [explodedFactor, setExplodedFactor] = useState(0);
  const [puzzleProgress, setPuzzleProgress] = useState(0);
  const [sliceEnabled, setSliceEnabled] = useState(false);
  const [sliceAxis, setSliceAxis] = useState<"x" | "y" | "z">("z");
  const [sliceValue, setSliceValue] = useState(0);
  const [aiShapeDescription, setAiShapeDescription] = useState<string | null>(
    null
  );
  const [aiNicknames, setAiNicknames] = useState<string[]>([]);
  const [aiDescriptionLoading, setAiDescriptionLoading] = useState(false);
  const [paletteTheme, setPaletteTheme] = useState("style cyberpunk");
  const [aiPalette, setAiPalette] = useState<ColorPaletteSuggestion | null>(
    null
  );
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [story, setStory] = useState<StoryPayload | null>(null);
  const [storyLoading, setStoryLoading] = useState(false);
  const [storyMode, setStoryMode] = useState(false);
  const [blueprintLoading, setBlueprintLoading] = useState(false);
  const [printability, setPrintability] =
    useState<PrintableQualityReport | null>(null);
  const [repairIssues, setRepairIssues] = useState<RepairIssue[]>([]);
  const [classificationGuesses, setClassificationGuesses] = useState<
    ClassificationGuess[]
  >([]);
  const [physicsEnabled, setPhysicsEnabled] = useState(false);
  const [proceduralAnimation, setProceduralAnimation] = useState(false);
  const [texturePrompt, setTexturePrompt] = useState(
    "carbone néon futuriste"
  );
  const [textureStyle, setTextureStyle] =
    useState<TextureStyleSuggestion | null>(null);
  const [textureLoading, setTextureLoading] = useState(false);
  const [avatarMode, setAvatarMode] = useState(false);

  const summaryText = useMemo(() => {
    if (!report || !analysis) {
      return "Importe un STL pour générer automatiquement une fiche descriptive avec dimensions, densité estimée et recommandations d'impression.";
    }
    const mainGuess = classificationGuesses[0];
    const guessLine = mainGuess
      ? `Hypothèse IA : ${mainGuess.label} (${Math.round(
          mainGuess.confidence * 100
        )}%)`
      : null;
    return [
      report.paragraphs.join(" "),
      aiShapeDescription,
      `Forme estimée : ${analysis.shapeHint}.`,
      guessLine,
      `Focus : ${analysis.stabilityHint}`,
    ]
      .filter(Boolean)
      .join(" ");
  }, [aiShapeDescription, analysis, classificationGuesses, report]);

  const callVisionary = useCallback(
    async <T,>(
      task: VisionaryTask,
      payload: Record<string, unknown> = {}
    ): Promise<T | null> => {
      try {
        const response = await fetch("/api/visionary", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task, ...payload }),
        });
        if (!response.ok) {
          throw new Error(await response.text());
        }
        const data = (await response.json()) as T;
        return data;
      } catch (error) {
        console.error("Visionary call failed:", error);
        return null;
      }
    },
    []
  );

  const applyHeatmapLayer = useCallback(
    (layer: HeatmapType) => {
      if (!heatmapBundlesRef.current || !colorAttributeRef.current) {
        return;
      }
      const bundle = heatmapBundlesRef.current[layer];
      if (!bundle) {
        return;
      }
      colorAttributeRef.current.array.set(bundle.colors);
      colorAttributeRef.current.needsUpdate = true;
      setHeatmapLegend(bundle.legend);
      setHeatmapRange({ min: bundle.minValue, max: bundle.maxValue });
    },
    []
  );

  const applyGeometryMorphTargets = useCallback(() => {
    if (
      !geometryRef.current ||
      !basePositionsRef.current ||
      !geometryRef.current.getAttribute("position")
    ) {
      return;
    }
    const positionAttr = geometryRef.current.getAttribute(
      "position"
    ) as BufferAttribute;
    positionAttr.array.set(basePositionsRef.current);

    if (explodedFactor > 0 && explodedDirectionsRef.current) {
      const explosionScale = explodedFactor * 25;
      for (let i = 0; i < positionAttr.array.length; i += 3) {
        positionAttr.array[i] +=
          explodedDirectionsRef.current[i] * explosionScale;
        positionAttr.array[i + 1] +=
          explodedDirectionsRef.current[i + 1] * explosionScale;
        positionAttr.array[i + 2] +=
          explodedDirectionsRef.current[i + 2] * explosionScale;
      }
    }

    if (puzzleProgress > 0 && puzzleOffsetsRef.current) {
      for (let i = 0; i < positionAttr.array.length; i += 3) {
        positionAttr.array[i] +=
          puzzleOffsetsRef.current[i] * puzzleProgress * 0.8;
        positionAttr.array[i + 1] +=
          puzzleOffsetsRef.current[i + 1] * puzzleProgress * 0.8;
        positionAttr.array[i + 2] +=
          puzzleOffsetsRef.current[i + 2] * puzzleProgress * 0.8;
      }
    }

    positionAttr.needsUpdate = true;
    geometryRef.current.computeVertexNormals();
  }, [explodedFactor, puzzleProgress]);

  const generateProceduralTexture = useCallback((palette: string[]) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return null;
    }
    const gradient = ctx.createLinearGradient(0, 0, 512, 512);
    palette.forEach((color, index) => {
      const stop = palette.length === 1 ? 1 : index / (palette.length - 1);
      gradient.addColorStop(stop, color);
    });
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 512, 512);
    ctx.globalAlpha = 0.2;
    for (let i = 0; i < 40; i++) {
      ctx.strokeStyle = palette[i % palette.length];
      ctx.beginPath();
      ctx.moveTo(Math.random() * 512, 0);
      ctx.lineTo(Math.random() * 512, 512);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return new CanvasTexture(canvas);
  }, []);

  const requestPaletteSuggestion = useCallback(async () => {
    setPaletteLoading(true);
    const payload = await callVisionary<ColorPaletteSuggestion>("palette", {
      prompt: paletteTheme,
    });
    if (payload) {
      setAiPalette(payload);
    }
    setPaletteLoading(false);
  }, [callVisionary, paletteTheme]);

  const requestTextureStyle = useCallback(async () => {
    setTextureLoading(true);
    const payload = await callVisionary<TextureStyleSuggestion>("texture", {
      prompt: texturePrompt,
    });
    if (payload) {
      setTextureStyle(payload);
    }
    setTextureLoading(false);
  }, [callVisionary, texturePrompt]);

  const requestStoryLore = useCallback(async () => {
    if (!analysis) {
      return;
    }
    setStoryLoading(true);
    const payload = await callVisionary<StoryPayload>("story", {
      metrics: { analysis },
    });
    if (payload) {
      setStory(payload);
      setStoryMode(true);
    }
    setStoryLoading(false);
  }, [analysis, callVisionary]);

  const applyTextureStyle = useCallback(() => {
    if (!meshRef.current) {
      return;
    }
    const material = meshRef.current.material;
    if (!(material instanceof MeshStandardMaterial)) {
      return;
    }
    const palette =
      textureStyle?.palette?.length
        ? textureStyle.palette
        : aiPalette?.colors ?? ["#0f172a", "#38bdf8", "#f472b6"];
    const texture = generateProceduralTexture(palette);
    if (!texture) {
      return;
    }
    material.map = texture;
    material.needsUpdate = true;
  }, [aiPalette?.colors, generateProceduralTexture, textureStyle]);

  const enablePhysics = useCallback(() => {
    if (!analysis || !meshRef.current) {
      return;
    }
    const world = new World({ gravity: new Vec3(0, -9.82, 0) });
    const halfExtents = new Vec3(
      Math.max(analysis.dimensions.width / 2, 1),
      Math.max(analysis.dimensions.height / 2, 1),
      Math.max(analysis.dimensions.depth / 2, 1)
    );
    const body = new Body({
      mass: 1,
      shape: new Box(halfExtents),
    });
    body.position.set(
      meshRef.current.position.x,
      meshRef.current.position.y + analysis.dimensions.height,
      meshRef.current.position.z
    );
    world.addBody(body);

    const ground = new Body({
      mass: 0,
      shape: new Box(new Vec3(500, 1, 500)),
    });
    ground.position.set(0, -analysis.dimensions.height, 0);
    world.addBody(ground);

    physicsWorldRef.current = world;
    physicsBodyRef.current = body;
  }, [analysis]);

  const disablePhysics = useCallback(() => {
    if (physicsWorldRef.current && physicsBodyRef.current) {
      physicsWorldRef.current.removeBody(physicsBodyRef.current);
    }
    physicsWorldRef.current = null;
    physicsBodyRef.current = null;
    if (meshRef.current) {
      meshRef.current.position.copy(meshBasePositionRef.current);
      meshRef.current.quaternion.copy(meshBaseQuaternionRef.current);
    }
  }, []);

  const throwPhysicsImpulse = useCallback(() => {
    if (!physicsBodyRef.current || !cameraRef.current) {
      return;
    }
    const direction = new Vector3();
    cameraRef.current.getWorldDirection(direction);
    physicsBodyRef.current.applyImpulse(
      new Vec3(direction.x * 80, Math.abs(direction.y) * 60 + 20, direction.z * 80),
      physicsBodyRef.current.position
    );
  }, []);

  const refreshShapeNarrative = useCallback(async () => {
    if (!analysis || !printability) {
      return;
    }
    setAiDescriptionLoading(true);
    const description = await callVisionary<{
      tagline?: string;
      long?: string;
      nicknames?: string[];
    }>("shape", {
      metrics: {
        analysis,
        quality: printability,
        guesses: classificationGuesses,
      },
    });
    if (description) {
      setAiShapeDescription(description.long ?? description.tagline ?? null);
      setAiNicknames(description.nicknames ?? []);
    }
    setAiDescriptionLoading(false);
  }, [analysis, callVisionary, classificationGuesses, printability]);

  const generateBlueprintPdf = useCallback(async () => {
    if (!analysis || !sceneRef.current) {
      return;
    }
    setBlueprintLoading(true);
    try {
      const captureSize = 768;
      const tempRenderer = new WebGLRenderer({
        antialias: true,
        preserveDrawingBuffer: true,
      });
      tempRenderer.setSize(captureSize, captureSize);
      const orthoCamera = new OrthographicCamera(
        -analysis.boundingRadius * 1.5,
        analysis.boundingRadius * 1.5,
        analysis.boundingRadius * 1.5,
        -analysis.boundingRadius * 1.5,
        -2000,
        2000
      );

      const views = [
        {
          label: "Avant",
          position: new Vector3(0, 0, analysis.boundingRadius * 2.2),
          up: new Vector3(0, 1, 0),
        },
        {
          label: "Profil",
          position: new Vector3(analysis.boundingRadius * 2.2, 0, 0),
          up: new Vector3(0, 1, 0),
        },
        {
          label: "Dessus",
          position: new Vector3(0, analysis.boundingRadius * 2.2, 0),
          up: new Vector3(0, 0, -1),
        },
      ];

      const captures: Array<{ label: string; dataUrl: string }> = [];
      views.forEach((view) => {
        orthoCamera.position.copy(view.position);
        orthoCamera.up.copy(view.up);
        orthoCamera.lookAt(0, 0, 0);
        tempRenderer.render(sceneRef.current!, orthoCamera);
        captures.push({
          label: view.label,
          dataUrl: tempRenderer.domElement.toDataURL("image/png"),
        });
      });

      const doc = new jsPDF({
        orientation: "landscape",
        unit: "pt",
        format: "a4",
      });
      doc.setFontSize(18);
      doc.text(
        `Blueprint – ${analysis.filename} (${formatNumber(analysis.faces)} faces)`,
        40,
        40
      );
      doc.setFontSize(10);
      doc.text(
        `Dimensions: ${readableNumber(analysis.dimensions.width)} × ${readableNumber(
          analysis.dimensions.depth
        )} × ${readableNumber(analysis.dimensions.height)} u`,
        40,
        58
      );

      captures.forEach((capture, index) => {
        doc.text(capture.label, 60 + index * 250, 90);
        doc.addImage(
          capture.dataUrl,
          "PNG",
          40 + index * 250,
          100,
          220,
          220
        );
      });
      doc.save(`${analysis.filename.replace(/\.stl$/i, "")}-blueprint.pdf`);
    } finally {
      setBlueprintLoading(false);
    }
  }, [analysis]);

  useEffect(() => {
    if (!canvasHostRef.current) {
      return;
    }

    const scene = new Scene();
    sceneRef.current = scene;

    const renderer = new WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(
      canvasHostRef.current.clientWidth,
      canvasHostRef.current.clientHeight
    );
    renderer.localClippingEnabled = false;
    canvasHostRef.current.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const camera = new PerspectiveCamera(
      55,
      canvasHostRef.current.clientWidth / canvasHostRef.current.clientHeight,
      0.1,
      5000
    );
    camera.position.set(150, 130, 150);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controlsRef.current = controls;

    const ambient = new AmbientLight(0xffffff, 0.9);
    const keyLight = new DirectionalLight(0xffffff, 1.2);
    keyLight.position.set(120, 160, 80);
    keyLight.castShadow = true;
    const rimLight = new DirectionalLight(0x60a5fa, 0.7);
    rimLight.position.set(-80, 100, -40);
    scene.add(ambient, keyLight, rimLight);

    const grid = new GridHelper(400, 20, 0x1d4ed8, 0x0f172a);
    grid.material.transparent = true;
    grid.material.opacity = 0.18;
    grid.visible = true;
    scene.add(grid);
    gridRef.current = grid;

    const reticle = new Mesh(
      new RingGeometry(0.08, 0.1, 32),
      new MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.9,
        side: DoubleSide,
      })
    );
    reticle.rotation.x = -Math.PI / 2;
    reticle.visible = false;
    scene.add(reticle);
    arReticleRef.current = reticle;

    materialsRef.current = createMaterials();

    const renderLoop = (_time?: number, frame?: XRFrame) => {
      const delta = clockRef.current.getDelta();

      if (
        physicsEnabledRef.current &&
        physicsWorldRef.current &&
        physicsBodyRef.current &&
        meshRef.current
      ) {
        physicsWorldRef.current.step(1 / 60, delta, 3);
        meshRef.current.position.set(
          physicsBodyRef.current.position.x,
          physicsBodyRef.current.position.y,
          physicsBodyRef.current.position.z
        );
        meshRef.current.quaternion.set(
          physicsBodyRef.current.quaternion.x,
          physicsBodyRef.current.quaternion.y,
          physicsBodyRef.current.quaternion.z,
          physicsBodyRef.current.quaternion.w
        );
      } else if (meshRef.current && proceduralAnimationRef.current) {
        meshRef.current.rotation.y += delta * 0.5;
        meshRef.current.position.y = Math.sin(performance.now() * 0.001) * 3;
      }

      if (
        frame &&
        renderer.xr.isPresenting &&
        arHitTestSourceRef.current &&
        arReferenceSpaceRef.current &&
        arReticleRef.current
      ) {
        const hitTestResults = frame.getHitTestResults(
          arHitTestSourceRef.current
        );
        if (hitTestResults.length > 0) {
          const pose = hitTestResults[0].getPose(arReferenceSpaceRef.current);
          if (pose) {
            arReticleRef.current.visible = true;
            arReticleRef.current.position.set(
              pose.transform.position.x,
              pose.transform.position.y,
              pose.transform.position.z
            );
          }
        }
      }

      controls.update();
      renderer.render(scene, camera);
    };

    renderer.setAnimationLoop(renderLoop);

    const handleResize = () => {
      if (!canvasHostRef.current || !rendererRef.current || !cameraRef.current) {
        return;
      }
      const { clientWidth, clientHeight } = canvasHostRef.current;
      rendererRef.current.setSize(clientWidth, clientHeight);
      cameraRef.current.aspect = clientWidth / clientHeight;
      cameraRef.current.updateProjectionMatrix();
    };

    window.addEventListener("resize", handleResize);

    return () => {
      renderer.setAnimationLoop(null);
      window.removeEventListener("resize", handleResize);
      controls.dispose();
      renderer.dispose();
      if (materialsRef.current) {
        Object.values(materialsRef.current).forEach((material) =>
          material.dispose()
        );
      }
      reticle.geometry.dispose();
      (reticle.material as MeshBasicMaterial).dispose();
    };
  }, []);

  useEffect(() => {
    const theme = BACKGROUND_THEMES[background];
    if (sceneRef.current) {
      sceneRef.current.background = theme.sceneColor
        ? new Color(theme.sceneColor)
        : null;
    }
  }, [background]);

  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.visible = gridVisible;
    }
  }, [gridVisible]);

  useEffect(() => {
    applyGeometryMorphTargets();
  }, [applyGeometryMorphTargets]);

  useEffect(() => {
    if (!meshRef.current || !materialsRef.current) {
      return;
    }
    const nextMaterial = materialsRef.current[mode];
    if (nextMaterial) {
      meshRef.current.material = nextMaterial;
      meshRef.current.material.needsUpdate = true;
    }

    const colorAttr = colorAttributeRef.current;
    if (!colorAttr) {
      return;
    }

    if (mode === "heatmap") {
      if (!paintSnapshotRef.current) {
        paintSnapshotRef.current = new Float32Array(colorAttr.array);
      }
      applyHeatmapLayer(heatmapLayer);
    } else if (paintSnapshotRef.current) {
      colorAttr.array.set(paintSnapshotRef.current);
      colorAttr.needsUpdate = true;
      paintSnapshotRef.current = null;
    }
  }, [mode, heatmapLayer, applyHeatmapLayer]);

  useEffect(() => {
    if (mode === "heatmap" && paintingEnabled) {
      setPaintingEnabled(false);
    }
  }, [mode, paintingEnabled]);

  useEffect(() => {
    if (!materialsRef.current || !rendererRef.current) {
      return;
    }

    rendererRef.current.localClippingEnabled = sliceEnabled;
    const plane = sliceEnabled
      ? new Plane(
          new Vector3(
            sliceAxis === "x" ? 1 : 0,
            sliceAxis === "y" ? 1 : 0,
            sliceAxis === "z" ? 1 : 0
          ),
          -sliceValue
        )
      : null;

    clippingPlaneRef.current = plane;
    Object.values(materialsRef.current).forEach((material) => {
      material.clippingPlanes = plane ? [plane] : null;
      material.needsUpdate = true;
    });
  }, [sliceAxis, sliceEnabled, sliceValue]);

  const resetColors = useCallback(() => {
    const colorAttr = colorAttributeRef.current;
    const geometry = geometryRef.current;
    if (!colorAttr || !geometry) {
      return;
    }
    for (let i = 0; i < colorAttr.array.length; i += 3) {
      colorAttr.array[i] = 0.93;
      colorAttr.array[i + 1] = 0.94;
      colorAttr.array[i + 2] = 0.96;
    }
    colorAttr.needsUpdate = true;
  }, []);

  const applyPaint = useCallback(
    (event: PointerEvent) => {
      if (
        !paintingEnabled ||
        !meshRef.current ||
        !rendererRef.current ||
        !cameraRef.current ||
        !colorAttributeRef.current
      ) {
        return;
      }
      const rect = rendererRef.current.domElement.getBoundingClientRect();
      pointerRef.current.x =
        ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointerRef.current.y =
        -((event.clientY - rect.top) / rect.height) * 2 + 1;

      raycasterRef.current.setFromCamera(
        pointerRef.current,
        cameraRef.current
      );
      const intersections = raycasterRef.current.intersectObject(
        meshRef.current,
        false
      );
      if (!intersections.length) {
        return;
      }
      const intersect = intersections[0];
      const geometry = meshRef.current.geometry as BufferGeometry;
      const positionAttr = geometry.getAttribute("position") as BufferAttribute;
      const colorAttr = colorAttributeRef.current;
      const colorArray = colorAttr.array as Float32Array;

      const brushRadius = brushSize;
      const color = new Color(brushColor);

      for (let i = 0; i < positionAttr.count; i++) {
        paintHelperVector.fromBufferAttribute(positionAttr, i);
        const distance = paintHelperVector.distanceTo(intersect.point);
        if (distance <= brushRadius) {
          const softness = 1 - distance / brushRadius;
          const idx = i * 3;
          colorArray[idx] =
            color.r * softness + colorArray[idx] * (1 - softness);
          colorArray[idx + 1] =
            color.g * softness + colorArray[idx + 1] * (1 - softness);
          colorArray[idx + 2] =
            color.b * softness + colorArray[idx + 2] * (1 - softness);
        }
      }
      colorAttr.needsUpdate = true;
    },
    [brushColor, brushSize, paintingEnabled]
  );

  useEffect(() => {
    if (!rendererRef.current) {
      return;
    }
    const element = rendererRef.current.domElement;

    const handlePointerDown = (event: PointerEvent) => {
      if (!paintingEnabled) {
        return;
      }
      paintingPointerDownRef.current = true;
      applyPaint(event);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!paintingEnabled || !paintingPointerDownRef.current) {
        return;
      }
      applyPaint(event);
    };

    const handlePointerUp = () => {
      paintingPointerDownRef.current = false;
    };

    element.addEventListener("pointerdown", handlePointerDown);
    element.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);

    return () => {
      element.removeEventListener("pointerdown", handlePointerDown);
      element.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [applyPaint, paintingEnabled]);

  useEffect(() => {
    if (!controlsRef.current) {
      return;
    }
    controlsRef.current.autoRotate = storyMode;
    controlsRef.current.autoRotateSpeed = storyMode ? 1.2 : 0;
  }, [storyMode]);

  useEffect(() => {
    physicsEnabledRef.current = physicsEnabled;
    if (physicsEnabled) {
      enablePhysics();
    } else {
      disablePhysics();
    }
  }, [disablePhysics, enablePhysics, physicsEnabled]);

  useEffect(() => {
    proceduralAnimationRef.current = proceduralAnimation;
  }, [proceduralAnimation]);

  useEffect(() => {
    let isMounted = true;
    if (!avatarMode) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setAvatarMode(false);
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user" } })
      .then((stream) => {
        if (!isMounted) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      })
      .catch(() => {
        setAvatarMode(false);
      });

    return () => {
      isMounted = false;
    };
  }, [avatarMode]);

  const focusModel = useCallback((dimensions: Vector3) => {
    if (!cameraRef.current || !controlsRef.current) {
      return;
    }
    const maxDimension = Math.max(dimensions.x, dimensions.y, dimensions.z);
    const distance = maxDimension * 1.8 + 60;
    cameraRef.current.position.set(distance, distance * 0.6, distance);
    controlsRef.current.target.set(0, 0, 0);
    controlsRef.current.update();
  }, []);

  const updateGridScale = useCallback((dimensions: Vector3) => {
    if (!sceneRef.current) {
      return;
    }
    if (gridRef.current) {
      sceneRef.current.remove(gridRef.current);
    }
    const maxDimension = Math.max(dimensions.x, dimensions.z);
    const size = Math.max(maxDimension * 3, 200);
    const grid = new GridHelper(size, 20, 0x38bdf8, 0x1f2937);
    grid.material.transparent = true;
    grid.material.opacity = 0.25;
    grid.visible = gridVisible;
    sceneRef.current.add(grid);
    gridRef.current = grid;
  }, [gridVisible]);

  const disposeCurrentMesh = useCallback(() => {
    if (meshRef.current && sceneRef.current) {
      sceneRef.current.remove(meshRef.current);
      meshRef.current.geometry.dispose();
    }
    disablePhysics();
  }, [disablePhysics]);

  const handleFile = useCallback(
    async (file: File) => {
      setError(null);
      setLoading(true);
      setStatusMessage("Chargement et analyse du STL en cours...");
      try {
        if (!file.name.toLowerCase().endsWith(".stl")) {
          throw new Error("Format non supporté. Importez un fichier .stl");
        }
        if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
          throw new Error(
            `Fichier trop lourd (${MAX_FILE_SIZE_MB} Mo max pour la visionneuse).`
          );
        }

        if (!loaderRef.current) {
          loaderRef.current = new STLLoader();
        }

        const arrayBuffer = await file.arrayBuffer();
        const rawGeometry = loaderRef.current.parse(arrayBuffer);
        const analysisGeometry = rawGeometry.clone();
        const stats = computeModelAnalysis(analysisGeometry, file.name);
        const qualityReport = estimatePrintableQuality(analysisGeometry, stats);
        const repairReport = detectRepairIssues(analysisGeometry);
        const guesses = classifyStructure(stats, qualityReport);

        rawGeometry.center();
        rawGeometry.computeVertexNormals();
        geometryRef.current = rawGeometry;

        const bundles = buildHeatmapBundles(rawGeometry);
        heatmapBundlesRef.current = bundles;
        setHeatmapBundles(bundles);
        const defaultBundle = bundles[heatmapLayer];
        if (defaultBundle) {
          setHeatmapLegend(defaultBundle.legend);
          setHeatmapRange({
            min: defaultBundle.minValue,
            max: defaultBundle.maxValue,
          });
        } else {
          setHeatmapLegend([]);
          setHeatmapRange(null);
        }

        const positionAttr = rawGeometry.getAttribute(
          "position"
        ) as BufferAttribute;
        basePositionsRef.current = new Float32Array(positionAttr.array);
        explodedDirectionsRef.current = createExplodedDirections(rawGeometry);
        puzzleOffsetsRef.current = generatePuzzleOffsets(
          rawGeometry,
          PUZZLE_CLUSTER_DIVISIONS
        );
        applyGeometryMorphTargets();
        const colorArray = new Float32Array(
          positionAttr.count * 3
        );
        for (let i = 0; i < colorArray.length; i += 3) {
          colorArray[i] = 0.93;
          colorArray[i + 1] = 0.94;
          colorArray[i + 2] = 0.96;
        }
        const colorAttribute = new BufferAttribute(colorArray, 3);
        rawGeometry.setAttribute("color", colorAttribute);
        colorAttributeRef.current = colorAttribute;
        paintSnapshotRef.current = null;

        disposeCurrentMesh();

        const material =
          materialsRef.current?.[mode] ?? createMaterials().shaded;
        const mesh = new Mesh(rawGeometry, material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        sceneRef.current?.add(mesh);
        meshRef.current = mesh;
        meshBasePositionRef.current.copy(mesh.position);
        meshBaseQuaternionRef.current.copy(mesh.quaternion);

        const dims = new Vector3(
          stats.dimensions.width,
          stats.dimensions.height,
          stats.dimensions.depth
        );
        focusModel(dims);
        updateGridScale(dims);

        setAnalysis(stats);
        setReport(generateAutoReport(stats));
        setPrintability(qualityReport);
        setRepairIssues(repairReport);
        setClassificationGuesses(guesses);
        setStatusMessage(`${file.name} prêt·e à être exploré.`);
        setPhysicsEnabled(false);
        setProceduralAnimation(false);
        setExplodedFactor(0);
        setPuzzleProgress(0);
        setStoryMode(false);
        setAiShapeDescription(null);
        setAiNicknames([]);

        const radius = stats.boundingRadius;
        sliceBoundsRef.current = { min: -radius * 2, max: radius * 2 };
        setSliceValue(0);

        setAiDescriptionLoading(true);
        const description = await callVisionary<{
          tagline?: string;
          long?: string;
          nicknames?: string[];
        }>("shape", {
          metrics: {
            analysis: stats,
            quality: qualityReport,
            guesses,
          },
        });
        if (description) {
          setAiShapeDescription(description.long ?? description.tagline ?? null);
          setAiNicknames(description.nicknames ?? []);
        } else {
          setAiShapeDescription(null);
          setAiNicknames([]);
        }
        setAiDescriptionLoading(false);

        setLoading(false);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Impossible de charger ce STL. Réessaie avec un autre fichier.";
        setError(message);
        setAnalysis(null);
        setReport(null);
        setLoading(false);
        setStatusMessage(DEFAULT_STATUS);
      }
    },
    [
      applyGeometryMorphTargets,
      callVisionary,
      disposeCurrentMesh,
      focusModel,
      heatmapLayer,
      mode,
      updateGridScale,
    ]
  );

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDropActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDropActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDropActive(false);
  };

  const exportStl = () => {
    if (!meshRef.current) {
      setError("Charge un modèle avant d'exporter.");
      return;
    }
    if (!exporterRef.current) {
      exporterRef.current = new STLExporter();
    }
    const result = exporterRef.current.parse(meshRef.current, { binary: true });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const blob = new Blob([result as any], { type: "model/stl" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = analysis
      ? `${analysis.filename.replace(/\.stl$/i, "")}-painted.stl`
      : "visionneuse-export.stl";
    link.click();
    URL.revokeObjectURL(url);
  };

  const downloadPdf = () => {
    if (!analysis || !report) {
      return;
    }
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text(report.headline, 14, 20);
    doc.setFontSize(12);
    doc.text(
      `Dimensions: ${readableNumber(analysis.dimensions.width)} × ${readableNumber(
        analysis.dimensions.depth
      )} × ${readableNumber(analysis.dimensions.height)} u`,
      14,
      32
    );
    doc.text(
      `Faces: ${analysis.faces.toLocaleString("fr-FR")} • Volume: ${readableNumber(
        analysis.volume,
        "u³"
      )}`,
      14,
      40
    );
    let cursor = 52;
    report.paragraphs.forEach((paragraph) => {
      const lines = doc.splitTextToSize(paragraph, 180);
      doc.text(lines, 14, cursor);
      cursor += lines.length * 6;
    });
    doc.setFontSize(14);
    doc.text("Recommandations :", 14, cursor + 8);
    doc.setFontSize(12);
    report.recommendations.forEach((rec, index) => {
      doc.text(`- ${rec}`, 18, cursor + 18 + index * 6);
    });
    doc.save(`${analysis.filename.replace(/\.stl$/i, "")}-rapport.pdf`);
  };

  const launchAr = async () => {
    if (!rendererRef.current || !meshRef.current) {
      setArMessage("Charge un modèle avant d'activer le mode AR.");
      return;
    }
    if (!navigator.xr?.isSessionSupported) {
      setArMessage("WebXR AR n'est pas supporté sur ce navigateur.");
      return;
    }
    try {
      const supported = await navigator.xr.isSessionSupported("immersive-ar");
      if (!supported) {
        setArMessage("Ce navigateur/device ne supporte pas l'AR immersive.");
        return;
      }
      rendererRef.current.xr.enabled = true;
      const session = await navigator.xr.requestSession("immersive-ar", {
        requiredFeatures: ["local-floor", "hit-test"],
      });
      session.addEventListener("end", () => {
        const hitTestSource = arHitTestSourceRef.current;
        if (hitTestSource) {
          if (typeof hitTestSource.cancel === 'function') {
            hitTestSource.cancel();
          }
        }
        arHitTestSourceRef.current = null;
        arReferenceSpaceRef.current = null;
        if (arReticleRef.current) {
          arReticleRef.current.visible = false;
        }
        setArMessage("Session AR terminée.");
      });
      rendererRef.current.xr.setReferenceSpaceType?.("local-floor");
      await rendererRef.current.xr.setSession(session);

      const localRefSpace = await session.requestReferenceSpace("local-floor");
      arReferenceSpaceRef.current = localRefSpace;
      const viewerSpace = await session.requestReferenceSpace("viewer");
      if (session.requestHitTestSource) {
        const hitTestSource = await session.requestHitTestSource({
          space: viewerSpace,
        });
        arHitTestSourceRef.current = hitTestSource ?? null;
      }

      session.addEventListener("select", () => {
        if (arReticleRef.current && meshRef.current) {
          meshRef.current.position.copy(arReticleRef.current.position);
          meshRef.current.visible = true;
        }
      });

      setArMessage(
        "Session AR démarrée. Balaye une surface plane puis touche l'écran pour placer l'objet."
      );
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Impossible de démarrer la session AR.";
      setArMessage(message);
    }
  };

  return (
    <div className="min-h-screen text-white">
      <main className="mx-auto flex max-w-8xl flex-col gap-8 px-4 py-10 sm:px-6 lg:py-16">
        <header className="rounded-4xl border border-white/10 bg-white/5 p-6 shadow-1xl shadow-slate-900/50 backdrop-blur">
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-sky-200">
            Nuit de l&rsquo;Info · Visionneuse 3D STL interactive
          </p>
          <h1 className="mt-4 text-3xl font-semibold text-white sm:text-4xl">
            Importe, explore, analyse et partage ton modèle 3D directement dans
            le navigateur.
          </h1>
          <p className="mt-4 text-base text-slate-100/80 sm:text-lg">
            Modes X-Ray, filaire, heatmap dynamique, analyse numérique,
            peinture par vertex et export STL/PDF. Optimisé pour des maillages
            jusqu&rsquo;à 150k faces.
          </p>
        </header>

        <section className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div
            className="rounded-4xl border border-white/10 p-4 shadow-2xl shadow-slate-950/50"
            style={{ background: BACKGROUND_THEMES[background].css }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-white/20 bg-slate-950/40 p-4">
              <div>
                <p className="text-xs uppercase tracking-widest text-sky-200">
                  Importation STL
                </p>
                <p className="text-sm text-slate-100/80">
                  {analysis ? analysis.filename : "Aucun modèle chargé"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-2xl bg-white/90 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-white"
                >
                  Choisir un fichier
                </button>
                <input
                  type="file"
                  accept=".stl"
                  ref={fileInputRef}
                  className="hidden"
                  onChange={handleInputChange}
                />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2 rounded-3xl border border-white/15 bg-slate-950/30 p-3">
              {VISUALIZATION_MODES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setMode(item.value)}
                  className={`flex-1 rounded-2xl px-3 py-2 text-sm font-medium transition ${
                    mode === item.value
                      ? "bg-sky-400 text-slate-900 shadow-lg shadow-sky-500/30"
                      : "bg-white/5 text-slate-200 hover:bg-white/10"
                  }`}
                >
                  <span className="block">{item.label}</span>
                  <span className="text-xs text-slate-100/70">
                    {item.helper}
                  </span>
                </button>
              ))}
            </div>

            {mode === "heatmap" && heatmapBundles && (
              <div className="mt-3 flex flex-wrap gap-2">
                {HEATMAP_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setHeatmapLayer(option.value)}
                    className={`rounded-2xl px-3 py-1 text-xs font-semibold ${
                      heatmapLayer === option.value
                        ? "bg-white/90 text-slate-900"
                        : "bg-white/10 text-white/80 hover:bg-white/20"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}

            <div
              className={`mt-4 min-h-[420px] rounded-4xl border border-white/15 bg-slate-950/30 p-3 ${
                dropActive ? "ring-2 ring-sky-400" : ""
              }`}
              onDrop={handleDrop}
              onDragOver={(event) => event.preventDefault()}
              onDragEnter={handleDragEnter}
              onDragLeave={handleDragLeave}
            >
              <div
                className={`relative h-[400px] w-full overflow-hidden rounded-3xl ${
                  avatarMode ? "bg-transparent" : "bg-black/40"
                }`}
              >
                {avatarMode && (
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="absolute inset-0 h-full w-full object-cover brightness-75"
                  />
                )}
                <div
                  ref={canvasHostRef}
                  className={`relative h-full w-full ${
                    avatarMode ? "mix-blend-screen" : ""
                  }`}
                >
                  {!analysis && !loading && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-sm text-slate-100/70">
                      <p>Déposez un fichier STL ou cliquez sur &laquo; Choisir &raquo;.</p>
                      <p>Navigation : orbite (clic gauche), pan (clic droit), zoom (scroll).</p>
                    </div>
                  )}
                  {loading && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-sm text-sky-100">
                      <span className="animate-spin text-3xl">⏳</span>
                      <p>Optimisation du mesh...</p>
                    </div>
                  )}
                </div>
              </div>
              <p className="mt-3 text-sm text-slate-100/70">{statusMessage}</p>
              {error && (
                <p className="mt-2 rounded-2xl border border-red-400/50 bg-red-500/10 px-3 py-2 text-sm text-red-100">
                  {error}
                </p>
              )}
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="rounded-3xl border border-white/15 bg-slate-950/20 p-4">
                <div className="flex items-center justify-between text-sm text-slate-100/80">
                  <span>Mode explosé</span>
                  <span>{Math.round(explodedFactor * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={explodedFactor}
                  onChange={(event) =>
                    setExplodedFactor(Number(event.target.value))
                  }
                  className="mt-2 w-full accent-sky-400"
                />
              </div>
              <div className="rounded-3xl border border-white/15 bg-slate-950/20 p-4">
                <div className="flex items-center justify-between text-sm text-slate-100/80">
                  <span>Puzzle 3D</span>
                  <span>{Math.round(puzzleProgress * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={puzzleProgress}
                  onChange={(event) =>
                    setPuzzleProgress(Number(event.target.value))
                  }
                  className="mt-2 w-full accent-amber-400"
                />
                <div className="mt-2 flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setPuzzleProgress(1)}
                    className="flex-1 rounded-2xl border border-white/20 px-3 py-1"
                  >
                    Mélanger
                  </button>
                  <button
                    type="button"
                    onClick={() => setPuzzleProgress(0)}
                    className="flex-1 rounded-2xl border border-white/20 px-3 py-1"
                  >
                    Assembler
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-3xl border border-white/15 bg-slate-950/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                    Coupe magnétique
                  </p>
                  <p className="text-xs text-slate-100/70">
                    Visualiser l’intérieur du modèle
                  </p>
                </div>
                <label className="text-sm text-slate-100/80">
                  <input
                    type="checkbox"
                    className="mr-2"
                    checked={sliceEnabled}
                    onChange={() => setSliceEnabled((prev) => !prev)}
                  />
                  Activer
                </label>
              </div>
              {sliceEnabled && (
                <>
                  <div className="mt-3 flex gap-2 text-xs">
                    {(["x", "y", "z"] as const).map((axis) => (
                      <button
                        key={axis}
                        type="button"
                        onClick={() => setSliceAxis(axis)}
                        className={`flex-1 rounded-2xl border px-2 py-1 ${
                          sliceAxis === axis
                            ? "border-sky-400 bg-sky-400/20"
                            : "border-white/10"
                        }`}
                      >
                        Axe {axis.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <input
                    type="range"
                    min={sliceBoundsRef.current.min}
                    max={sliceBoundsRef.current.max}
                    step={1}
                    value={sliceValue}
                    onChange={(event) =>
                      setSliceValue(Number(event.target.value))
                    }
                    className="mt-3 w-full accent-fuchsia-400"
                  />
                  <p className="mt-1 text-xs text-slate-100/60">
                    Position: {sliceValue.toFixed(1)} u
                  </p>
                </>
              )}
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <label className="rounded-3xl border border-white/15 bg-slate-950/20 p-3 text-sm text-slate-100/80">
                <input
                  type="checkbox"
                  checked={gridVisible}
                  onChange={() => setGridVisible((prev) => !prev)}
                  className="mr-2"
                />
                Grille
              </label>
              {(
                Object.entries(BACKGROUND_THEMES) as Array<
                  [BackgroundTheme, (typeof BACKGROUND_THEMES)[BackgroundTheme]]
                >
              ).map(([value, item]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setBackground(value)}
                  className={`rounded-3xl border px-3 py-2 text-sm ${
                    background === value
                      ? "border-sky-400 bg-white/80 text-slate-900"
                      : "border-white/10 bg-white/5 text-white"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <aside className="space-y-5">
            <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                    Analyse géométrique
                  </p>
                  <h2 className="text-xl font-semibold text-white">
                    {analysis ? analysis.filename : "En attente d'un STL"}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={downloadPdf}
                  className="rounded-2xl border border-white/30 px-3 py-2 text-sm text-white hover:border-white"
                >
                  ⬇️ PDF
                </button>
              </div>
              <div className="mt-4 grid gap-3 text-sm text-slate-100/80 sm:grid-cols-2">
                <div className="rounded-3xl border border-white/10 bg-slate-950/30 p-3">
                  <p className="text-xs uppercase tracking-widest text-slate-400">
                    Dimensions
                  </p>
                  <p className="text-lg font-semibold text-white">
                    {analysis
                      ? `${readableNumber(analysis.dimensions.width)} × ${readableNumber(
                          analysis.dimensions.depth
                        )} × ${readableNumber(analysis.dimensions.height)}`
                      : "—"}
                  </p>
                  <p className="text-xs text-slate-400">Unités STL</p>
                </div>
                <div className="rounded-3xl border border-white/10 bg-slate-950/30 p-3">
                  <p className="text-xs uppercase tracking-widest text-slate-400">
                    Maillage
                  </p>
                  <p className="text-lg font-semibold text-white">
                    {analysis
                      ? `${analysis.faces.toLocaleString("fr-FR")} faces`
                      : "—"}
                  </p>
                  <p className="text-xs text-slate-400">
                    {analysis
                      ? `${analysis.vertices.toLocaleString("fr-FR")} vertices`
                      : "Importe un STL"}
                  </p>
                </div>
                <div className="rounded-3xl border border-white/10 bg-slate-950/30 p-3">
                  <p className="text-xs uppercase tracking-widest text-slate-400">
                    Volume estimé
                  </p>
                  <p className="text-lg font-semibold text-white">
                    {analysis ? readableNumber(analysis.volume, "u³") : "—"}
                  </p>
                  <p className="text-xs text-slate-400">
                    Surface :{" "}
                    {analysis ? readableNumber(analysis.surfaceArea, "u²") : "—"}
                  </p>
                </div>
                <div className="rounded-3xl border border-white/10 bg-slate-950/30 p-3">
                  <p className="text-xs uppercase tracking-widest text-slate-400">
                    Orientation / densité
                  </p>
                  <p className="text-sm text-white">
                    {analysis ? analysis.orientation : "Analyse en attente"}
                  </p>
                  <p className="text-xs text-slate-400">
                    {analysis
                      ? `Forme estimée : ${analysis.shapeHint}`
                      : "Forme estimée disponible après chargement."}
                  </p>
                  <p className="text-xs text-slate-400">
                    {analysis
                      ? `${Math.round(analysis.fillRatio * 100)}% rempli · ${
                          analysis.complexity
                        }`
                      : "—"}
                  </p>
                </div>
              </div>
              <p className="mt-4 text-sm text-slate-200">{summaryText}</p>
              <p className="mt-2 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
                {analysis ? analysis.stabilityHint : "En attendant un STL, préparez vos fichiers jusqu'à 150k faces (≈80 Mo)."}
              </p>
            </div>

            {analysis && (
              <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                      AI Shape Interpreter
                    </p>
                    <p className="text-sm text-slate-100/80">
                      Description générative du modèle
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={refreshShapeNarrative}
                    className="rounded-2xl border border-white/20 px-3 py-1 text-xs"
                  >
                    ↻
                  </button>
                </div>
                <p className="mt-3 text-sm text-slate-100/90">
                  {aiDescriptionLoading
                    ? "L'IA analyse la morphologie..."
                    : aiShapeDescription ??
                      "Ajoute un STL pour recevoir une interprétation créative."}
                </p>
                {aiNicknames.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-100/70">
                    {aiNicknames.map((name) => (
                      <span
                        key={name}
                        className="rounded-full border border-white/20 px-3 py-1"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {classificationGuesses.length > 0 && (
              <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
                <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                  Classification heuristique
                </p>
                <ol className="mt-3 space-y-2 text-sm text-slate-100/80">
                  {classificationGuesses.map((guess) => (
                    <li
                      key={guess.label}
                      className="rounded-3xl border border-white/10 bg-slate-950/30 p-3"
                    >
                      <span className="font-semibold text-white">
                        {guess.label}
                      </span>{" "}
                      — {Math.round(guess.confidence * 100)}%
                      <p className="text-xs text-slate-400">{guess.rationale}</p>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {printability && (
              <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                      Printable quality
                    </p>
                    <p className="text-sm text-slate-100/80">
                      Score : {printability.score}/100
                    </p>
                  </div>
                </div>
                <ul className="mt-3 text-xs text-slate-400">
                  <li>
                    Épaisseur min : {printability.metrics.minThickness} u
                  </li>
                  <li>Surplombs moyens : {printability.metrics.avgOverhang}°</li>
                  <li>
                    Zones sensibles : {printability.metrics.riskyAreaRatio} %
                  </li>
                </ul>
                <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-100/80">
                  {printability.suggestions.map((suggestion) => (
                    <li key={suggestion}>{suggestion}</li>
                  ))}
                </ul>
              </div>
            )}

            {repairIssues.length > 0 && (
              <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
                <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                  Mesh repair scan
                </p>
                <ul className="mt-3 space-y-2 text-xs text-slate-100/80">
                  {repairIssues.map((issue) => (
                    <li
                      key={issue.id}
                      className={`rounded-3xl border px-3 py-2 ${
                        issue.severity === "critical"
                          ? "border-red-400/60 bg-red-500/10"
                          : issue.severity === "warning"
                            ? "border-amber-400/60 bg-amber-500/10"
                            : "border-white/15"
                      }`}
                    >
                      <span className="font-semibold text-white">
                        {issue.type}
                      </span>{" "}
                      — {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                    Object Story Mode
                  </p>
                  <p className="text-sm text-slate-100/80">
                    Caméra cinématique + lore généré
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStoryMode((prev) => !prev)}
                  className={`rounded-2xl border px-3 py-1 text-xs ${
                    storyMode
                      ? "border-emerald-300 bg-emerald-300/20"
                      : "border-white/30"
                  }`}
                >
                  {storyMode ? "Auto-rotate ON" : "Auto-rotate OFF"}
                </button>
              </div>
              <div className="mt-3 flex gap-2 text-xs">
                <button
                  type="button"
                  onClick={requestStoryLore}
                  className="flex-1 rounded-2xl border border-white/20 px-3 py-2"
                  disabled={storyLoading}
                >
                  {storyLoading ? "Création..." : "Générer un récit"}
                </button>
                <button
                  type="button"
                  onClick={generateBlueprintPdf}
                  className="rounded-2xl border border-white/20 px-3 py-2"
                  disabled={!analysis || blueprintLoading}
                >
                  {blueprintLoading ? "PDF..." : "Blueprint PDF"}
                </button>
              </div>
              {story && (
                <div className="mt-3 rounded-3xl border border-white/10 bg-slate-950/30 p-3 text-xs text-slate-100/80">
                  {story.title && (
                    <p className="font-semibold text-white">{story.title}</p>
                  )}
                  {story.beats && story.beats.length > 0 && (
                    <ul className="mt-2 list-disc space-y-1 pl-4">
                      {story.beats.map((beat) => (
                        <li key={beat}>{beat}</li>
                      ))}
                    </ul>
                  )}
                  {story.camera && story.camera.length > 0 && (
                    <p className="mt-2 text-[11px] text-slate-400">
                      Caméra : {story.camera.join(" · ")}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
              <div className="flex items-center justify-between text-sm">
                <div>
                  <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                    Heatmap
                  </p>
                  <p className="text-sm text-slate-100/80">
                    Distance au centre (convexe / concave)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMode("heatmap")}
                  className="rounded-2xl border border-white/30 px-3 py-1 text-xs"
                >
                  Activer
                </button>
              </div>
              <div className="mt-3 h-2 w-full rounded-full bg-gradient-to-r from-sky-400 via-amber-300 to-rose-500" />
              <div className="mt-3 grid grid-cols-5 gap-2 text-center text-xs text-slate-100/80">
                {heatmapLegend.length > 0
                  ? heatmapLegend.map((entry) => (
                      <div key={entry.label}>
                        <span className="block rounded-full border border-white/20 px-2 py-1">
                          {entry.label}
                        </span>
                      </div>
                    ))
                  : Array.from({ length: 5 }).map((_, index) => (
                      <div
                        key={`placeholder-${index}`}
                        className="rounded-full border border-white/10 px-2 py-1 text-slate-500"
                      >
                        —
                      </div>
                    ))}
              </div>
              {heatmapRange && (
                <p className="mt-2 text-xs text-slate-400">
                  Min {readableNumber(heatmapRange.min)} u · Max{" "}
                  {readableNumber(heatmapRange.max)} u
                </p>
              )}
            </div>

            <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                    Mode créatif
                  </p>
                  <p className="text-sm text-slate-100/80">
                    Peinture par vertex (désactive OrbitControls)
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={paintingEnabled}
                    onChange={() =>
                      setPaintingEnabled((prev) => !prev && mode !== "heatmap")
                    }
                  />
                  Peindre
                </label>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="text-sm text-slate-100/80">
                  Couleur
                  <input
                    type="color"
                    value={brushColor}
                    onChange={(event) => setBrushColor(event.target.value)}
                    className="mt-2 h-12 w-full rounded-2xl border border-white/20 bg-transparent"
                  />
                </label>
                <label className="text-sm text-slate-100/80">
                  Rayon du pinceau ({brushSize} u)
                  <input
                    type="range"
                    min={4}
                    max={60}
                    value={brushSize}
                    onChange={(event) =>
                      setBrushSize(Number(event.target.value))
                    }
                    className="mt-3 h-2 w-full rounded-full bg-white/20 accent-sky-400"
                  />
                </label>
              </div>
              <div className="mt-4 rounded-3xl border border-white/10 bg-slate-950/30 p-3">
                <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                  Palette générative
                </p>
                <div className="mt-2 flex gap-2 text-xs">
                  <input
                    type="text"
                    value={paletteTheme}
                    onChange={(event) => setPaletteTheme(event.target.value)}
                    className="flex-1 rounded-2xl border border-white/15 bg-transparent px-3 py-2 text-white"
                    placeholder="Ex : style cyberpunk"
                  />
                  <button
                    type="button"
                    onClick={requestPaletteSuggestion}
                    className="rounded-2xl border border-white/20 px-3 py-2"
                    disabled={paletteLoading}
                  >
                    {paletteLoading ? "..." : "IA"}
                  </button>
                </div>
                {aiPalette && (
                  <>
                    <p className="mt-2 text-xs text-slate-100/70">
                      {aiPalette.context}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {aiPalette.colors.map((color) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => setBrushColor(color)}
                          className="h-8 w-8 rounded-full border border-white/40"
                          style={{ backgroundColor: color }}
                          title={color}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
              <div className="mt-4 flex flex-wrap gap-2 text-sm">
                <button
                  type="button"
                  onClick={resetColors}
                  className="flex-1 rounded-2xl border border-white/20 px-3 py-2"
                >
                  Reset peinture
                </button>
                <button
                  type="button"
                  onClick={exportStl}
                  className="flex-1 rounded-2xl border border-white/20 px-3 py-2"
                >
                  Export STL coloré
                </button>
              </div>
            </div>

            <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                    Texture IA (triplanaire)
                  </p>
                  <p className="text-sm text-slate-100/80">
                    Génère un matériau procédural
                  </p>
                </div>
              </div>
              <div className="mt-3 flex gap-2 text-xs">
                <input
                  type="text"
                  value={texturePrompt}
                  onChange={(event) => setTexturePrompt(event.target.value)}
                  className="flex-1 rounded-2xl border border-white/15 bg-transparent px-3 py-2 text-white"
                  placeholder="Ex : fibre carbone irisée"
                />
                <button
                  type="button"
                  onClick={requestTextureStyle}
                  className="rounded-2xl border border-white/20 px-3 py-2"
                  disabled={textureLoading}
                >
                  {textureLoading ? "..." : "Suggérer"}
                </button>
              </div>
              {textureStyle && (
                <div className="mt-3 rounded-3xl border border-white/10 bg-slate-950/40 p-3 text-sm text-slate-100/80">
                  <p className="font-semibold text-white">
                    {textureStyle.styleName}
                  </p>
                  <p className="text-xs text-slate-300">
                    {textureStyle.description}
                  </p>
                  {textureStyle.palette && textureStyle.palette.length > 0 && (
                    <div className="mt-2 flex gap-2">
                      {textureStyle.palette.map((color) => (
                        <span
                          key={color}
                          className="h-6 flex-1 rounded-full border border-white/20"
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={applyTextureStyle}
                    className="mt-3 w-full rounded-2xl border border-white/20 px-3 py-2 text-xs"
                  >
                    Appliquer sur le mesh
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                    Physics playground
                  </p>
                  <p className="text-sm text-slate-100/80">
                    Lancer le modèle et observer les collisions
                  </p>
                </div>
              </div>
              <div className="mt-3 grid gap-3 text-sm text-slate-100/80 sm:grid-cols-2">
                <label className="flex items-center gap-2 rounded-3xl border border-white/15 bg-slate-950/30 px-3 py-2">
                  <input
                    type="checkbox"
                    checked={physicsEnabled}
                    onChange={() => setPhysicsEnabled((prev) => !prev)}
                  />
                  Physique temps réel
                </label>
                <label className="flex items-center gap-2 rounded-3xl border border-white/15 bg-slate-950/30 px-3 py-2">
                  <input
                    type="checkbox"
                    checked={proceduralAnimation}
                    onChange={() => setProceduralAnimation((prev) => !prev)}
                    disabled={physicsEnabled}
                  />
                  Animation procédurale
                </label>
              </div>
              <div className="mt-3 flex gap-2 text-xs">
                <button
                  type="button"
                  onClick={throwPhysicsImpulse}
                  disabled={!physicsEnabled}
                  className="flex-1 rounded-2xl border border-white/20 px-3 py-2"
                >
                  Impulsion magnétique
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPhysicsEnabled(false);
                    setProceduralAnimation(false);
                  }}
                  className="rounded-2xl border border-white/20 px-3 py-2"
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="rounded-4xl border border-white/10 bg-white/5 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                    Avatar mode
                  </p>
                  <p className="text-sm text-slate-100/80">
                    Superpose le STL à ta caméra frontale
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={avatarMode}
                    onChange={() => setAvatarMode((prev) => !prev)}
                  />
                  Activer
                </label>
              </div>
              <p className="mt-2 text-xs text-slate-400">
                L&rsquo;arrière-plan vidéo est uniquement local (aucune donnée envoyée).
              </p>
            </div>

            <div className="rounded-4xl border border-sky-500/30 bg-sky-500/10 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.4em] text-sky-200">
                    Mode AR (beta)
                  </p>
                  <p className="text-sm text-slate-100/80">
                    WebXR expérimental (mobile Chrome)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={launchAr}
                  className="rounded-2xl border border-white/40 px-3 py-1 text-xs text-white hover:border-white"
                >
                  Activer AR
                </button>
              </div>
              <p className="mt-3 text-xs text-sky-100/80">
                {arMessage ??
                  "Sur mobile ARCore : vise une surface plane, attends le réticule puis touche pour placer l&rsquo;objet."}
              </p>
            </div>
          </aside>
        </section>
      </main>
    </div>
  );
}

