import * as THREE from "three";
import { NVImage } from "@niivue/niivue";
import polySegLauncher from "@icr/polyseg-wasm/js";
import polySegWasmUrl from "@icr/polyseg-wasm/wasm?url";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { getLabelMapByModel, getColorMapByModel } from "../viewer/colorMaps.js";

type MatrixLayout = "row-major" | "column-major";
type Number3 = [number, number, number];
type SpatialMatrix3x4 = [[number, number, number, number], [number, number, number, number], [number, number, number, number]];

interface MeshRequestOptions {
    smoothShading?: boolean;
}

interface NrrdHeaderLike {
    dims?: ArrayLike<number> | null;
    pixDims?: ArrayLike<number> | null;
    affine?: unknown;
}

interface NrrdImageLike {
    img?: ArrayLike<number> | null;
    hdr?: NrrdHeaderLike | null;
    matRAS?: unknown;
}

interface BasicTransform {
    spacing: Number3;
    origin: Number3;
    direction: number[];
    determinant: number;
    source: string;
}

interface WorldTransform extends BasicTransform {
    matrix: THREE.Matrix4;
}

interface ExtractionTransform extends BasicTransform {}

interface SpatialMatrixNormalization {
    matrix: SpatialMatrix3x4;
    layout: MatrixLayout;
}

interface PolySegSurface {
    points?: ArrayLike<number> | null;
    polys?: ArrayLike<number> | null;
}

interface PolySegInstanceLike {
    convertLabelmapToSurface: (
        mask: Uint8Array,
        dims: Number3,
        spacing: Number3,
        origin: Number3,
        direction: number[],
        segmentLabel: number,
    ) => PolySegSurface | null;
}

let polySegInstancePromise: Promise<PolySegInstanceLike> | undefined;
const CONTOUR_OUTPUT_WINDING_SIGN = -1;

async function getPolySegInstance(): Promise<PolySegInstanceLike> {
    if (!polySegInstancePromise) {
        polySegInstancePromise = polySegLauncher({
            locateFile: (fileName) => {
                if (fileName.endsWith(".wasm")) {
                    return polySegWasmUrl;
                }
                return fileName;
            },
        }).catch((error) => {
            polySegInstancePromise = undefined;
            throw error;
        });
    }
    return polySegInstancePromise;
}

/**
 * Generate meshes on client with PolySeg WASM(Flying Edges).
 *
 * @param {Blob} nrrdBlob
 * @param {string} modelName
 * @param {{ smoothShading?: boolean }} options
 * @returns {Promise<THREE.Mesh[]>}
 */
export async function generateMeshFromNrrdBlob(
    nrrdBlob: Blob,
    modelName = "",
    options: MeshRequestOptions = {},
): Promise<THREE.Mesh[]> {
    const smoothShading = options.smoothShading ?? false;
    const start = performance.now();

    try {
        const meshes = await requestForMeshesFromNrrdUsingPolySegWasm(nrrdBlob, modelName);
        meshes.forEach((child) => {
            if (smoothShading) {
                applySmoothShading(child);
            } else if (!child.geometry.getAttribute("normal")) {
                child.geometry.computeVertexNormals();
                child.geometry.normalizeNormals();
            }
            initMaterialByModel(modelName, child.userData.label, child);
        });

        const elapsed = performance.now() - start;
        console.log(`PolySeg(FlyingEdges)-wasm mesh generation 완료: ${meshes.length} meshes, ${elapsed.toFixed(1)}ms`);
        return meshes;
    } catch (e) {
        console.error("❌ PolySeg(FlyingEdges)-wasm 메시 생성 실패:", e);
        throw e;
    }
}

async function requestForMeshesFromNrrdUsingPolySegWasm(nrrdBlob: Blob, modelName = ""): Promise<THREE.Mesh[]> {
    const nrrdArrayBuffer = await nrrdBlob.arrayBuffer();
    const nrrdImage = await NVImage.loadFromUrl({
        url: nrrdArrayBuffer,
        name: "inferred.nrrd",
    });

    const scalarData = nrrdImage?.img;
    if (!scalarData || scalarData.length === 0) {
        throw new Error("NRRD voxel data(img)가 비어 있습니다.");
    }

    const dims = getDimsFromNrrdImage(nrrdImage);
    const [nx, ny, nz] = dims;
    const voxelCount = nx * ny * nz;
    if (scalarData.length < voxelCount) {
        throw new Error(`NRRD voxel 수 부족: got=${scalarData.length}, expected=${voxelCount}`);
    }

    const labels = extractLabelsFromScalarData(scalarData, voxelCount);
    if (labels.length === 0) {
        console.warn("⚠️ NRRD에서 유효한 레이블(>0)을 찾지 못했습니다.");
        return [];
    }

    const extractionTransform = getIndexSpaceExtractionTransform();
    const worldTransform = extractWorldTransformFromNrrdImage(nrrdImage);
    console.log("NRRD 이미지에서 추출된 index->world 변환 정보:", extractionTransform);
    console.log("NRRD 이미지에서 추출된 worldTransform:", worldTransform);

    console.log("NRRD 이미지 변환 정보(후처리 적용):", {
        source: worldTransform.source,
        determinant: worldTransform.determinant,
        extractionTransform,
    });
    const meshLinearDeterminant = computeMatrix4LinearDeterminant(worldTransform.matrix);
    const shouldFlipWinding = Number.isFinite(meshLinearDeterminant)
        && CONTOUR_OUTPUT_WINDING_SIGN * meshLinearDeterminant < 0;
    console.log("NRRD mesh winding 기준:", {
        worldDeterminant: computeMatrix4LinearDeterminant(worldTransform.matrix),
        contourOutputWindingSign: CONTOUR_OUTPUT_WINDING_SIGN,
        meshLinearDeterminant,
        shouldFlipWinding,
    });
    // logNrrdTransformDiagnostics(
    //     nrrdImage,
    //     worldTransform.spacing,
    //     worldTransform.origin,
    //     worldTransform.direction,
    //     worldTransform.determinant,
    //     worldTransform.source,
    // );
    const labelMap = getLabelMapByModel(modelName);
    const polySegInstance = await getPolySegInstance();
    const meshes: THREE.Mesh[] = [];

    for (const label of labels) {
        const binaryMask = buildBinaryMaskByLabel(scalarData, voxelCount, label);
        const geometry = buildGeometryFromLabelMaskByFlyingEdges(
            binaryMask,
            dims,
            extractionTransform.spacing,
            extractionTransform.origin,
            extractionTransform.direction,
            polySegInstance,
            shouldFlipWinding,
        );

        if (!geometry || geometry.getAttribute("position").count === 0) {
            throw new Error(`Label ${label} 표면 생성 실패(FlyingEdges 결과 없음)`);
        }

        // Contour in index space first, then map once to world(RAS/LPS) space.
        geometry.applyMatrix4(worldTransform.matrix);
        geometry.computeVertexNormals();
        geometry.normalizeNormals();

        const mesh = new THREE.Mesh(geometry);
        mesh.userData.label = label;
        mesh.userData.name = labelMap[label] || `Label ${label}`;
        mesh.name = mesh.userData.name;
        meshes.push(mesh);
    }

    return meshes;
}

function getDimsFromNrrdImage(nrrdImage: NrrdImageLike): Number3 {
    const dims = nrrdImage?.hdr?.dims;
    if (!dims || dims.length < 4) {
        throw new Error("NRRD header의 dims가 유효하지 않습니다.");
    }

    const nx = Number(dims[1]);
    const ny = Number(dims[2]);
    const nz = Number(dims[3]);
    if (![nx, ny, nz].every((v) => Number.isFinite(v) && v > 0)) {
        throw new Error(`NRRD 3D dims가 유효하지 않습니다: ${JSON.stringify([nx, ny, nz])}`);
    }

    const frameCount = Number(dims[4] ?? 1);
    if (Number.isFinite(frameCount) && frameCount > 1) {
        throw new Error(`4D NRRD는 지원하지 않습니다. frame count=${frameCount}`);
    }

    return [nx, ny, nz];
}

function extractLabelsFromScalarData(scalarData: ArrayLike<number>, voxelCount: number): number[] {
    const labels = new Set();
    for (let i = 0; i < voxelCount; i += 1) {
        const value = Number(scalarData[i]);
        if (!Number.isFinite(value)) {
            continue;
        }
        const label = Math.round(value);
        if (label <= 0) {
            continue;
        }
        if (Math.abs(value - label) > 1e-3) {
            continue;
        }
        labels.add(label);
    }
    return Array.from(labels).sort((a, b) => a - b);
}

function buildBinaryMaskByLabel(scalarData: ArrayLike<number>, voxelCount: number, label: number): Uint8Array {
    const mask = new Uint8Array(voxelCount);
    for (let i = 0; i < voxelCount; i += 1) {
        const value = Number(scalarData[i]);
        if (Math.round(value) === label) {
            mask[i] = 1;
        }
    }
    return mask;
}

function getIndexSpaceExtractionTransform(): ExtractionTransform {
    const identityDirection: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    return {
        spacing: [1, 1, 1],
        origin: [0, 0, 0],
        direction: identityDirection,
        determinant: computeDirectionDeterminant(identityDirection),
        source: "index-space(identity)",
    };
}

function extractWorldTransformFromNrrdImage(nrrdImage: NrrdImageLike): WorldTransform {
    const pixDims = nrrdImage?.hdr?.pixDims ?? [];
    const spacingFromPixDims = [
        Math.abs(Number(pixDims[1])) || 1,
        Math.abs(Number(pixDims[2])) || 1,
        Math.abs(Number(pixDims[3])) || 1,
    ];

    const affineMatrix = normalizeSpatialMatrixFromAffine(nrrdImage?.hdr?.affine);
    if (affineMatrix) {
        console.log("use affineMatrix from hdr.affine for native voxel -> world transform.");
        return buildWorldTransformFromSpatialMatrix(affineMatrix, spacingFromPixDims, "hdr.affine(native)");
    }

    const matRASRaw = nrrdImage?.matRAS;
    const matRAS = matRASRaw instanceof Float32Array ? matRASRaw : null;
    if (matRASRaw != null && !matRAS) {
        console.warn("⚠️ [NRRD Transform] matRAS type is not Float32Array. Falling back to pixDims diagonal.");
    }

    console.log("NRRD 이미지에서 추출된 matRAS 원본:", matRAS);

    const matRASNormalized = normalizeSpatialMatrixFromMatRAS(matRAS)
    if (matRASNormalized) {
        console.warn("⚠️ hdr.affine이 없어 matRAS를 fallback으로 사용합니다. native voxel order와 불일치할 수 있습니다.", matRASNormalized, `layout=${matRASNormalized.layout}`);
        return buildWorldTransformFromSpatialMatrix(
            matRASNormalized.matrix,
            spacingFromPixDims,
            `matRAS-fallback(${matRASNormalized.layout})`,
        );
    }

    if (nrrdImage?.matRAS != null) {
        console.warn("⚠️ [NRRD Transform] matRAS exists but could not be normalized. Falling back to pixDims diagonal.");
    }

    const fallbackMatrix = [
        [spacingFromPixDims[0], 0, 0, 0],
        [0, spacingFromPixDims[1], 0, 0],
        [0, 0, spacingFromPixDims[2], 0],
    ];
    return buildWorldTransformFromSpatialMatrix(fallbackMatrix, spacingFromPixDims, "fallback(pixDims-diag)");
}

function normalizeSpatialMatrixFromMatRAS(matRAS?: Float32Array): SpatialMatrixNormalization | null {
    if (!matRAS) {
        return null;
    }

    if (matRAS.length < 12) {
        return null;
    }

    // Accept both 3x4 and 4x4 matrices, row-major or column-major.
    // Niivue matRAS is typically row-major, but some toolchains hand out column-major.
    const matrixFromRowMajor = buildSpatialMatrixFromFlatValues(Array.from(matRAS), "row-major");
    const matrixFromColumnMajor = buildSpatialMatrixFromFlatValues(Array.from(matRAS), "column-major");

    if (!matrixFromRowMajor && !matrixFromColumnMajor) {
        return null;
    }
    if (matrixFromRowMajor && !matrixFromColumnMajor) {
        return { matrix: matrixFromRowMajor, layout: "row-major" };
    }
    if (!matrixFromRowMajor && matrixFromColumnMajor) {
        return { matrix: matrixFromColumnMajor, layout: "column-major" };
    }

    // Heuristic for 4x4: prefer the layout where translation lands in expected slots.
    if (matRAS.length >= 16) {
        const rowTranslationMagnitude = Math.abs(Number(matRAS[3])) + Math.abs(Number(matRAS[7])) + Math.abs(Number(matRAS[11]));
        const colTranslationMagnitude = Math.abs(Number(matRAS[12])) + Math.abs(Number(matRAS[13])) + Math.abs(Number(matRAS[14]));
        if (rowTranslationMagnitude >= colTranslationMagnitude) {
            return { matrix: matrixFromRowMajor, layout: "row-major" };
        }
        return { matrix: matrixFromColumnMajor, layout: "column-major" };
    }

    return { matrix: matrixFromRowMajor, layout: "row-major" };
}

function flattenSpatialValues(matrixLike: unknown): number[] | null {
    if (matrixLike == null) {
        return null;
    }

    if (ArrayBuffer.isView(matrixLike)) {
        return Array.from(matrixLike);
    }

    if (Array.isArray(matrixLike)) {
        if (Array.isArray(matrixLike[0])) {
            // 3x4 / 4x4 nested arrays.
            return matrixLike.flat().map((v) => Number(v));
        }
        return matrixLike.map((v) => Number(v));
    }

    // Three.js Matrix4-like shape.
    if (ArrayBuffer.isView(matrixLike.elements)) {
        return Array.from(matrixLike.elements);
    }
    if (Array.isArray(matrixLike.elements)) {
        return matrixLike.elements.map((v) => Number(v));
    }

    // Generic wrapped typed array shape.
    if (ArrayBuffer.isView(matrixLike.data)) {
        return Array.from(matrixLike.data);
    }
    if (Array.isArray(matrixLike.data)) {
        return matrixLike.data.map((v) => Number(v));
    }

    return null;
}

function buildSpatialMatrixFromFlatValues(values: number[], layout: MatrixLayout): SpatialMatrix3x4 | null {
    if (!Array.isArray(values) || values.length < 12) {
        return null;
    }

    if (values.length === 12) {
        // 3x4 flat is assumed row-major.
        return [
            [Number(values[0]), Number(values[1]), Number(values[2]), Number(values[3])],
            [Number(values[4]), Number(values[5]), Number(values[6]), Number(values[7])],
            [Number(values[8]), Number(values[9]), Number(values[10]), Number(values[11])],
        ];
    }

    if (layout === "column-major") {
        return [
            [Number(values[0]), Number(values[4]), Number(values[8]), Number(values[12])],
            [Number(values[1]), Number(values[5]), Number(values[9]), Number(values[13])],
            [Number(values[2]), Number(values[6]), Number(values[10]), Number(values[14])],
        ];
    }

    // row-major (default)
    return [
        [Number(values[0]), Number(values[1]), Number(values[2]), Number(values[3])],
        [Number(values[4]), Number(values[5]), Number(values[6]), Number(values[7])],
        [Number(values[8]), Number(values[9]), Number(values[10]), Number(values[11])],
    ];
}

function normalizeSpatialMatrixFromAffine(affine: unknown): SpatialMatrix3x4 | null {
    if (!Array.isArray(affine) || affine.length < 3) {
        return null;
    }

    // NVImage hdr.affine is typically a 3x4 nested array.
    if (Array.isArray(affine[0])) {
        return [
            [Number(affine[0][0]), Number(affine[0][1]), Number(affine[0][2]), Number(affine[0][3])],
            [Number(affine[1][0]), Number(affine[1][1]), Number(affine[1][2]), Number(affine[1][3])],
            [Number(affine[2][0]), Number(affine[2][1]), Number(affine[2][2]), Number(affine[2][3])],
        ];
    }

    // Fallback: flat 12/16-length array.
    if (affine.length >= 12) {
        return [
            [Number(affine[0]), Number(affine[1]), Number(affine[2]), Number(affine[3])],
            [Number(affine[4]), Number(affine[5]), Number(affine[6]), Number(affine[7])],
            [Number(affine[8]), Number(affine[9]), Number(affine[10]), Number(affine[11])],
        ];
    }
    return null;
}

function buildTransformFromSpatialMatrix(matrix3x4: SpatialMatrix3x4, spacingFallback: Number3, source = "unknown"): BasicTransform {
    const col0 = [Number(matrix3x4[0][0]), Number(matrix3x4[1][0]), Number(matrix3x4[2][0])];
    const col1 = [Number(matrix3x4[0][1]), Number(matrix3x4[1][1]), Number(matrix3x4[2][1])];
    const col2 = [Number(matrix3x4[0][2]), Number(matrix3x4[1][2]), Number(matrix3x4[2][2])];

    const len0 = Math.hypot(...col0) || spacingFallback[0];
    const len1 = Math.hypot(...col1) || spacingFallback[1];
    const len2 = Math.hypot(...col2) || spacingFallback[2];

    const direction = [
        col0[0] / len0,
        col0[1] / len0,
        col0[2] / len0,
        col1[0] / len1,
        col1[1] / len1,
        col1[2] / len1,
        col2[0] / len2,
        col2[1] / len2,
        col2[2] / len2,
    ];

    const origin = [
        Number(matrix3x4[0][3]) || 0,
        Number(matrix3x4[1][3]) || 0,
        Number(matrix3x4[2][3]) || 0,
    ];

    return {
        spacing: [len0, len1, len2],
        origin,
        direction,
        determinant: computeDirectionDeterminant(direction),
        source,
    };
}

function buildWorldTransformFromSpatialMatrix(matrix3x4: SpatialMatrix3x4, spacingFallback: Number3, source = "unknown"): WorldTransform {
    const transform = buildTransformFromSpatialMatrix(matrix3x4, spacingFallback, source);
    const matrix = new THREE.Matrix4();
    matrix.set(
        Number(matrix3x4[0][0]), Number(matrix3x4[0][1]), Number(matrix3x4[0][2]), Number(matrix3x4[0][3]),
        Number(matrix3x4[1][0]), Number(matrix3x4[1][1]), Number(matrix3x4[1][2]), Number(matrix3x4[1][3]),
        Number(matrix3x4[2][0]), Number(matrix3x4[2][1]), Number(matrix3x4[2][2]), Number(matrix3x4[2][3]),
        0, 0, 0, 1,
    );
    return {
        ...transform,
        matrix,
    };
}

function computeDirectionDeterminant(direction: number[]): number {
    if (!Array.isArray(direction) || direction.length !== 9) {
        return NaN;
    }

    const m0 = Number(direction[0]);
    const m1 = Number(direction[1]);
    const m2 = Number(direction[2]);
    const m3 = Number(direction[3]);
    const m4 = Number(direction[4]);
    const m5 = Number(direction[5]);
    const m6 = Number(direction[6]);
    const m7 = Number(direction[7]);
    const m8 = Number(direction[8]);

    // Direction is stored as column vectors [c0, c1, c2].
    return m0 * (m4 * m8 - m7 * m5) - m3 * (m1 * m8 - m7 * m2) + m6 * (m1 * m5 - m4 * m2);
}

function computeMatrix4LinearDeterminant(matrix: THREE.Matrix4): number {
    if (!(matrix instanceof THREE.Matrix4)) {
        return NaN;
    }

    const e = matrix.elements;
    const n11 = Number(e[0]);
    const n12 = Number(e[4]);
    const n13 = Number(e[8]);
    const n21 = Number(e[1]);
    const n22 = Number(e[5]);
    const n23 = Number(e[9]);
    const n31 = Number(e[2]);
    const n32 = Number(e[6]);
    const n33 = Number(e[10]);

    return n11 * (n22 * n33 - n23 * n32)
        - n12 * (n21 * n33 - n23 * n31)
        + n13 * (n21 * n32 - n22 * n31);
}

//
// @dims: 
function buildGeometryFromLabelMaskByFlyingEdges(
    mask: Uint8Array,
    dims: Number3,
    spacing: Number3,
    origin: Number3,
    direction: number[],
    polySegInstance: PolySegInstanceLike,
    shouldFlipWinding = false,
): THREE.BufferGeometry | null {
    const surface = polySegInstance.convertLabelmapToSurface(mask, dims, spacing, origin, direction, 1);
    return convertPolySegSurfaceToThreeGeometry(surface, shouldFlipWinding);
}

function convertPolySegSurfaceToThreeGeometry(surface: PolySegSurface | null, shouldFlipWinding = false): THREE.BufferGeometry | null {
    const rawPoints = surface?.points;
    const rawPolys = surface?.polys;
    if (!rawPoints || rawPoints.length === 0 || !rawPolys || rawPolys.length === 0) {
        return null;
    }

    const points = rawPoints instanceof Float32Array ? new Float32Array(rawPoints) : Float32Array.from(rawPoints);
    const polys = rawPolys instanceof Uint32Array ? new Uint32Array(rawPolys) : Uint32Array.from(rawPolys);

    // Surface points stay in extraction/index space here.
    // World orientation is applied once via worldTransform.matrix after contouring.

    const indices: number[] = [];
    for (let i = 0; i < polys.length; ) {
        const pointCount = Number(polys[i]);
        i += 1;
        if (!Number.isFinite(pointCount) || pointCount < 3 || i + pointCount > polys.length) {
            throw new Error("FlyingEdges polys 형식이 올바르지 않습니다.");
        }

        const p0 = Number(polys[i]);
        for (let t = 1; t < pointCount - 1; t += 1) {
            const p1 = Number(polys[i + t]);
            const p2 = Number(polys[i + t + 1]);
            if (shouldFlipWinding) {
                indices.push(p0, p2, p1);
            } else {
                indices.push(p0, p1, p2);
            }
        }
        i += pointCount;
    }

    if (indices.length === 0) {
        return null;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.normalizeNormals();

    return geometry;
}

function initMaterialByModel(modelName: string, currentLabel: number, child: THREE.Mesh): void {
    const colorMap = getColorMapByModel(modelName);
    const rgb = colorMap[currentLabel] || [255, 255, 255];
    const colorHex = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];

    const initialOpacity = child.name === "HV" || child.name === "PV" ? 1.0 : 0.3;
    const isTransparent = initialOpacity < 0.999;
    child.material = new THREE.MeshPhysicalMaterial({
        color: colorHex,
        transparent: isTransparent,
        opacity: initialOpacity,
        side: THREE.FrontSide,
        roughness: 0.55,
        metalness: 0.0,
        clearcoat: 0.2,
        clearcoatRoughness: 0.2,
        flatShading: false,
        depthWrite: false,
        depthTest: true,
        forceSinglePass: false,
        blending: THREE.NormalBlending,
    });

    if (child.name === "HV" || child.name === "PV") {
        child.material.opacity = 1.0;
        child.material.transparent = false;
        child.material.depthWrite = true;
    }
}

// Build smooth normals from welded positions so per-pixel lighting
// has continuous shading across triangulated OBJ surfaces.
function applySmoothShading(child: THREE.Mesh): void {
    const smoothSource = child.geometry.clone();
    smoothSource.deleteAttribute("normal");
    if (smoothSource.getAttribute("uv")) {
        smoothSource.deleteAttribute("uv");
    }
    // optimisze vertices for smooth normals
    const mergedGeometry = mergeVertices(smoothSource);
    mergedGeometry.computeVertexNormals();
    mergedGeometry.normalizeNormals();
    child.geometry.dispose();
    child.geometry = mergedGeometry;
}

/**
 * Request labeled meshes from a segmentation NRRD blob URL.
 *
 * Coordinate contract is identical to `generateMeshFromNrrdBlob`:
 * - Contouring runs in native voxel/index space.
 * - `hdr.affine` is applied exactly once to move geometry into world space.
 * - Triangle winding is flipped only when the final world linear transform is mirrored.
 *
 * @param {string} nrrdBlobUrl - Blob URL that resolves to a segmentation labelmap NRRD.
 * @param {{ smoothShading?: boolean }} [options]
 * @returns {Promise<THREE.Mesh[]>} Labeled meshes in shared world coordinates.
 */
export async function requestMeshesFromSegmentationNrrdUrl(
    nrrdBlobUrl: string,
    modelName: string,
    options: MeshRequestOptions = {},
): Promise<THREE.Mesh[]> {
    const nrrdBlob = await getNrrdBlobFromUrl(nrrdBlobUrl);
    const smoothShading = options.smoothShading ?? true;
    return await generateMeshFromNrrdBlob(nrrdBlob, modelName, { smoothShading });
}

async function getNrrdBlobFromUrl(nrrdBlobUrl: string): Promise<Blob> {
    try {
        const response = await fetch(nrrdBlobUrl);
        console.log("✅ fetch 응답 상태:", response.status);
        const nrrdBlob = await response.blob();
        console.log("✅ Blob 변환 완료 (size):", nrrdBlob.size);
        return nrrdBlob;
    } catch (e) {
        console.error("❌ Blob URL fetch 실패:", e);
        throw e;
    }
}
