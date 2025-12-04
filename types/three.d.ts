declare module 'three/examples/jsm/controls/OrbitControls.js' {
  import { Camera, EventDispatcher } from 'three';
  export class OrbitControls extends EventDispatcher {
    constructor(camera: Camera, domElement?: HTMLElement);
    enabled: boolean;
    enableDamping: boolean;
    dampingFactor: number;
    autoRotate: boolean;
    autoRotateSpeed: number;
    target: { set: (x: number, y: number, z: number) => void };
    update(): void;
    dispose(): void;
  }
}

declare module 'three/examples/jsm/loaders/STLLoader.js' {
  import { BufferGeometry, Loader } from 'three';
  export class STLLoader extends Loader {
    load(
      url: string,
      onLoad?: (geometry: BufferGeometry) => void,
      onProgress?: (event: ProgressEvent) => void,
      onError?: (event: ErrorEvent) => void
    ): void;
    parse(data: ArrayBuffer | string): BufferGeometry;
  }
}

declare module 'three/examples/jsm/exporters/STLExporter.js' {
  import { Mesh, Scene } from 'three';
  export class STLExporter {
    parse(scene: Scene | Mesh, options?: { binary?: boolean }): string | DataView;
  }
}

// Types WebXR
interface XRHitTestSource {
  cancel: () => void;
}

interface XRReferenceSpace {}

interface XRFrame {
  getHitTestResults(hitTestSource: XRHitTestSource): XRHitTestResult[];
}

interface XRHitTestResult {
  getPose(baseSpace: XRReferenceSpace): XRPose | null;
}

interface XRPose {
  transform: {
    position: {
      x: number;
      y: number;
      z: number;
    };
  };
}

interface Navigator {
  xr?: {
    isSessionSupported(mode: string): Promise<boolean>;
    requestSession(mode: string, options?: any): Promise<XRSession>;
  };
}

interface XRSession {
  addEventListener(type: string, listener: EventListener): void;
  requestReferenceSpace(type: string): Promise<XRReferenceSpace>;
  requestHitTestSource(options: any): Promise<XRHitTestSource | undefined>;
  end(): Promise<void>;
}

