// A small WebGL2 stand in for running the real three renderer in unit tests.
// It records cascade uniform uploads and accepts every other call.

export interface CascadeUpload {
  name: string;
  cascades: number;
  value: number | number[];
}

interface MockProgram {
  shaders: MockShader[];
  uniforms?: Array<{ name: string; type: number; size: number }>;
  cascades: number;
}

interface MockShader {
  source: string;
}

const ENUMS: Record<string, number> = {
  ACTIVE_UNIFORMS: 0x8b86,
  ACTIVE_ATTRIBUTES: 0x8b89,
  FLOAT_VEC2: 0x8b50,
  FLOAT: 0x1406,
  VERSION: 0x1f02,
  SHADING_LANGUAGE_VERSION: 0x8b8c,
  SCISSOR_BOX: 0x0c10,
  VIEWPORT: 0x0ba2,
  FRAMEBUFFER_COMPLETE: 0x8cd5,
};

export function mockCanvas(uploads: CascadeUpload[] = []): HTMLCanvasElement {
  const uniformsOf = (program: MockProgram) => {
    if (program.uniforms) return program.uniforms;
    const source = program.shaders.map((shader) => shader.source).join("\n");
    program.cascades = Number(/#define CSM_CASCADES (\d+)/.exec(source)?.[1] ?? 0);
    program.uniforms = program.cascades
      ? [
          { name: "CSM_cascades[0]", type: ENUMS.FLOAT_VEC2!, size: program.cascades },
          { name: "cameraNear", type: ENUMS.FLOAT!, size: 1 },
          { name: "shadowFar", type: ENUMS.FLOAT!, size: 1 },
        ]
      : [];
    return program.uniforms;
  };
  type Location = { program: MockProgram; name: string };
  const upload = (at: Location, value: number | ArrayLike<number>): void => {
    uploads.push({
      name: at.name,
      cascades: at.program.cascades,
      value: typeof value === "number" ? value : Array.from(value),
    });
  };
  const calls: Record<string, unknown> = {
    drawingBufferWidth: 800,
    drawingBufferHeight: 450,
    getContextAttributes: () => ({ alpha: true, depth: true, stencil: false, antialias: false }),
    getExtension: (name: string) => (name === "KHR_parallel_shader_compile" ? null : {}),
    getSupportedExtensions: () => [],
    isContextLost: () => false,
    getParameter: (key: number) => {
      if (key === ENUMS.VERSION) return "WebGL 2.0";
      if (key === ENUMS.SHADING_LANGUAGE_VERSION) return "WebGL GLSL ES 3.00";
      if (key === ENUMS.SCISSOR_BOX || key === ENUMS.VIEWPORT) return [0, 0, 800, 450];
      return 16;
    },
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    createProgram: (): MockProgram => ({ shaders: [], cascades: 0 }),
    createShader: (): MockShader => ({ source: "" }),
    shaderSource: (shader: MockShader, source: string) => {
      shader.source = source;
    },
    attachShader: (program: MockProgram, shader: MockShader) => program.shaders.push(shader),
    getShaderParameter: () => true,
    getShaderInfoLog: () => "",
    getProgramInfoLog: () => "",
    getProgramParameter: (program: MockProgram, key: number) => {
      if (key === ENUMS.ACTIVE_UNIFORMS) return uniformsOf(program).length;
      return key === ENUMS.ACTIVE_ATTRIBUTES ? 0 : true;
    },
    getActiveUniform: (program: MockProgram, index: number) => uniformsOf(program)[index],
    getUniformLocation: (program: MockProgram, name: string): Location => ({ program, name }),
    getAttribLocation: () => -1,
    getUniformBlockIndex: () => 0,
    checkFramebufferStatus: () => ENUMS.FRAMEBUFFER_COMPLETE,
    getError: () => 0,
    uniform1f: upload,
    uniform2fv: upload,
  };
  const names = new Map<string, number>();
  const gl = new Proxy(calls, {
    get(target, key) {
      if (typeof key !== "string") return undefined;
      if (key in target) return target[key];
      if (key in ENUMS) return ENUMS[key];
      if (/^[A-Z0-9_]+$/.test(key)) {
        if (!names.has(key)) names.set(key, 0x20000 + names.size);
        return names.get(key);
      }
      return key.startsWith("create") ? () => ({}) : () => undefined;
    },
  });
  return {
    width: 800,
    height: 450,
    style: {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getContext: () => gl,
  } as unknown as HTMLCanvasElement;
}
