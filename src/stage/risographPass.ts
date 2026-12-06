/**
 * Fast 1-pass GPU WebGL Risograph filter:
 * Applies the exact Figma 32:555 Bayer 16x16 ordered color dithering (pixelSize=2, levels=3)
 * and +-2px lateral RGB chromatic shift across the entire composed hero globe + animated snow + snowdrift.
 */

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_bayer;
uniform vec2 u_res;
varying vec2 v_uv;

void main() {
  vec2 px = 1.0 / u_res;
  vec2 snapUv = (floor(v_uv * u_res / 2.0) * 2.0 + 1.0) * px;

  float a = texture2D(u_tex, v_uv).a;
  if (a < 0.004) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec4 cR = texture2D(u_tex, vec2(min(1.0 - px.x, snapUv.x + 2.0 * px.x), snapUv.y));
  vec4 cG = texture2D(u_tex, snapUv);
  vec4 cB = texture2D(u_tex, vec2(max(px.x, snapUv.x - 2.0 * px.x), snapUv.y));

  float rRaw = cR.a > 0.08 ? cR.r : cG.r;
  float gRaw = cG.g;
  float bRaw = cB.a > 0.08 ? cB.b : cG.b;

  vec2 bayerUv = floor(v_uv * u_res / 2.0) / 16.0;
  float threshold = texture2D(u_bayer, bayerUv).r - 0.5;

  vec3 raw = vec3(rRaw, gRaw, bRaw);
  vec3 dithered = clamp(floor((raw + threshold * 0.92 / 3.0) * 3.0 + 0.5) / 3.0, 0.0, 1.0);
  gl_FragColor = vec4(dithered, a);
}
`;

function createBayerData(): Uint8Array {
  let m = [
    [0, 2],
    [3, 1],
  ];
  for (let size = 2; size < 16; size *= 2) {
    const next: number[][] = Array.from({ length: size * 2 }, () => new Array(size * 2).fill(0));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = m[y][x] * 4;
        next[y][x] = v;
        next[y][x + size] = v + 2;
        next[y + size][x] = v + 3;
        next[y + size][x + size] = v + 1;
      }
    }
    m = next;
  }
  const bytes = new Uint8Array(256 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const val = Math.round(((m[y][x] + 0.5) / 256) * 255);
      const idx = (y * 16 + x) * 4;
      bytes[idx] = val;
      bytes[idx + 1] = val;
      bytes[idx + 2] = val;
      bytes[idx + 3] = 255;
    }
  }
  return bytes;
}

export class RisographPass {
  private canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private tex: WebGLTexture | null = null;
  private bayerTex: WebGLTexture | null = null;
  private uTex: WebGLUniformLocation | null = null;
  private uBayer: WebGLUniformLocation | null = null;
  private uRes: WebGLUniformLocation | null = null;

  constructor() {
    this.canvas = document.createElement('canvas');
    const gl = this.canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) return;

    const vs = this.compile(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = this.compile(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    // Upload 16x16 Bayer threshold texture once
    const bTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, bTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, createBayerData());

    // Reusable source texture
    const sTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, sTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.gl = gl;
    this.program = prog;
    this.tex = sTex;
    this.bayerTex = bTex;
    this.uTex = gl.getUniformLocation(prog, 'u_tex');
    this.uBayer = gl.getUniformLocation(prog, 'u_bayer');
    this.uRes = gl.getUniformLocation(prog, 'u_res');
  }

  private compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  public render(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement {
    const gl = this.gl;
    if (!gl || !this.program || !this.tex || !this.bayerTex) {
      return sourceCanvas;
    }

    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
    gl.uniform1i(this.uTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bayerTex);
    gl.uniform1i(this.uBayer, 1);

    gl.uniform2f(this.uRes, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    return this.canvas;
  }
}
