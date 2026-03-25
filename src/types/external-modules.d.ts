declare module "@icr/polyseg-wasm/js" {
  export interface PolySegSurface {
    points?: ArrayLike<number> | null;
    polys?: ArrayLike<number> | null;
  }

  export interface PolySegInstance {
    convertLabelmapToSurface(
      mask: Uint8Array,
      dims: [number, number, number],
      spacing: [number, number, number],
      origin: [number, number, number],
      direction: number[],
      segmentLabel: number
    ): PolySegSurface | null;
  }

  export interface PolySegLauncherOptions {
    locateFile?: (fileName: string) => string;
  }

  export default function polySegLauncher(options?: PolySegLauncherOptions): Promise<PolySegInstance>;
}

declare module "@icr/polyseg-wasm/wasm?url" {
  const wasmUrl: string;
  export default wasmUrl;
}

declare module "@kitware/vtk-wasm/vtk" {
  export interface VtkWasmNamespace {
    [factoryName: string]: (...args: unknown[]) => unknown;
  }

  export interface VtkWasmConfig {
    exec?: "sync" | "async";
    rendering?: "webgl" | "webgpu";
    [key: string]: unknown;
  }

  export function createNamespace(baseUrl?: string, config?: VtkWasmConfig, baseName?: string): Promise<VtkWasmNamespace>;
}
