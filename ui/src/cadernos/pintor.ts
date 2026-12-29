import type { IpcError } from "../ipc-error";
import type { Camera } from "./camera";
import { type Folha, linhasDaFolha, PASSO_PAPEL } from "./paginas";
import { type Caixa, cruzam, POR_PONTO, type Traco } from "./traco";

/**
 * Desenho da tinta em WebGL2.
 *
 * Os pontos de todos os traços ficam na placa de vídeo e só vão para lá uma vez. Mover e dar zoom
 * muda apenas a transformação: nada é rasterizado de novo, e a borda sai nítida em qualquer escala
 * porque é calculada por pixel (distância até uma cápsula de dois raios).
 *
 * Cada instância é um segmento e lê o mesmo buffer quatro vezes: as duas pontas e os vizinhos de
 * cada lado, sem dado repetido. Com os vizinhos, cada pixel é pintado só pelo segmento mais próximo:
 * pintar duas vezes a borda suavizada deixaria um nó em cada emenda. Raio negativo marca "daqui não
 * sai segmento": o fim de um traço, ou um traço escondido.
 *
 * O buffer guarda posições relativas à origem do lote, e o deslocamento até a câmera é feito em 64
 * bits antes de virar uniforme: longe do centro do mundo a tinta não treme.
 */

const BYTES_PONTO = 16;
const PONTOS_LOTE = 8192;
/** Um ponto vazio antes do primeiro e um depois do último: os vizinhos das pontas do lote. */
const FOLGA = 2;
/** Distância máxima entre um traço e a origem do seu lote (precisão de 32 bits). */
const ALCANCE = 30_000;
const GRAO = 256;

const VERTICE = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_p;
layout(location=1) in vec4 a_cp;
layout(location=2) in vec3 a_q;
layout(location=3) in vec4 a_cq;
layout(location=4) in vec3 a_antes;
layout(location=5) in vec3 a_depois;
uniform vec2 u_tela;
uniform vec2 u_desloc;
uniform float u_escala;
uniform vec2 u_grao;
uniform float u_escuro;
flat out vec2 v_b;
flat out vec2 v_r;
flat out vec3 v_antes;
flat out vec3 v_depois;
flat out vec3 v_cor;
flat out float v_lapis;
out vec2 v_p;
out vec2 v_g;
out float v_a;
void main() {
  if (a_p.z < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 p = a_p.xy * u_escala + u_desloc;
  vec2 q = a_q.xy * u_escala + u_desloc;
  float rp = a_p.z * u_escala;
  float rq = abs(a_q.z) * u_escala;
  // linha mais fina que um pixel: mantém um pixel e clareia, em vez de sumir
  float fino = min(1.0, max(rp, rq) * 2.0);
  rp = max(rp, 0.5);
  rq = max(rq, 0.5);
  vec2 d = q - p;
  float l = length(d);
  vec2 u = l > 1e-4 ? d / l : vec2(1.0, 0.0);
  float s = float(gl_VertexID & 1);
  float lado = float(gl_VertexID >> 1) * 2.0 - 1.0;
  float e = max(rp, rq) + 1.0;
  vec2 pos = mix(p - u * e, q + u * e, s) + vec2(-u.y, u.x) * lado * e;
  v_b = d;
  v_r = vec2(rp, rq);
  v_p = pos - p;
  v_antes = vec3((a_antes.xy - a_p.xy) * u_escala, a_antes.z < 0.0 ? -1.0 : max(a_antes.z * u_escala, 0.5));
  v_depois = vec3((a_depois.xy - a_p.xy) * u_escala, a_q.z < 0.0 ? -1.0 : max(abs(a_depois.z) * u_escala, 0.5));
  v_g = (pos - u_desloc) / u_escala + u_grao;
  // tinta escura em papel escuro: clareia o que não apareceria
  vec3 c = a_cp.rgb;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  v_cor = mix(c, mix(c, vec3(1.0), clamp((0.5 - lum) * 2.6, 0.0, 1.0) * 0.88), u_escuro);
  // só o lápis tem opacidade menor que 1: os dois convivem no mesmo lote, na ordem em que foram feitos
  v_lapis = a_cp.a < 0.99 ? 1.0 : 0.0;
  v_a = mix(a_cp.a, a_cq.a, s) * fino;
  gl_Position = vec4(pos / u_tela * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;

const FRAGMENTO = `#version 300 es
precision highp float;
flat in vec2 v_b;
flat in vec2 v_r;
flat in vec3 v_antes;   // vizinhos: posição relativa a p e raio; raio negativo, não há
flat in vec3 v_depois;
flat in vec3 v_cor;
flat in float v_lapis;
in vec2 v_p;
in vec2 v_g;
in float v_a;
uniform int u_modo;   // 0 tinta e lápis, 1 marca no papel claro, 2 marca no escuro
uniform float u_escala;
out vec4 cor;
float capsula(vec2 p, vec2 b, float ra, float rb) {
  float h = dot(b, b);
  float br = ra - rb;
  if (h <= br * br + 1e-6) return ra > rb ? length(p) - ra : length(p - b) - rb;
  vec2 q = vec2(abs(dot(p, vec2(b.y, -b.x))), dot(p, b)) / h;
  vec2 c = vec2(sqrt(h - br * br), br);
  float k = c.x * q.y - c.y * q.x;
  float n = dot(q, q);
  if (k < 0.0) return sqrt(h * n) - ra;
  if (k > c.x) return sqrt(h * (n + 1.0 - 2.0 * q.y)) - rb;
  return dot(c, q) - ra;
}
float acaso(vec2 p) {
  p = fract(mod(p, ${GRAO}.0) * vec2(0.1031, 0.1130));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x * 57.0);
}
float textura_papel(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  return mix(mix(acaso(i), acaso(i + vec2(1, 0)), f.x), mix(acaso(i + vec2(0, 1)), acaso(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float d = capsula(v_p, v_b, v_r.x, v_r.y);
  float c = clamp(0.5 - d, 0.0, 1.0);
  if (c <= 0.0) discard;
  // o miolo opaco pode repetir; a borda e o grafite, não. No empate ganha o segmento de trás.
  if (c < 1.0 || v_lapis > 0.5) {
    if (v_antes.z > 0.0 && capsula(v_p - v_antes.xy, -v_antes.xy, v_antes.z, v_r.x) <= d + 0.01) discard;
    if (v_depois.z > 0.0 && capsula(v_p - v_b, v_depois.xy - v_b, v_r.y, v_depois.z) < d - 0.01) discard;
  }
  if (u_modo == 1) { cor = vec4(mix(vec3(1.0), mix(v_cor, vec3(1.0), 0.25), c), 1.0); return; }
  if (u_modo == 2) { cor = vec4(v_cor * 0.42 * c, 1.0); return; }
  float a = c * v_a;
  if (v_lapis > 0.5) {
    // grafite: o papel tem relevo, e a pressão diz até onde a ponta alcança. De longe vira média.
    float g = smoothstep(0.75 - v_a, 1.25 - v_a, textura_papel(v_g));
    a = c * mix(v_a * 0.8, g * 0.92, clamp(u_escala * 1.5 - 0.5, 0.0, 1.0));
  }
  cor = vec4(v_cor * a, a);
}`;

const VERTICE_FAIXA = `#version 300 es
precision highp float;
uniform vec2 u_tela;
uniform vec4 u_ret;
out vec2 v_px;
out vec2 v_uv;
void main() {
  v_uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  v_px = u_ret.xy + v_uv * u_ret.zw;
  gl_Position = vec4(v_px / u_tela * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;

const FRAGMENTO_PAPEL = `#version 300 es
precision highp float;
in vec2 v_px;
uniform vec3 u_fundo;
uniform vec3 u_linha;
uniform int u_papel;     // 0 liso, 1 pautado, 2 quadriculado, 3 pontilhado
uniform float u_passo;   // px
uniform vec2 u_fase;     // px
uniform float u_dpr;
out vec4 cor;
void main() {
  float f = 0.0;
  if (u_papel != 0) {
    vec2 d = abs(mod(v_px - u_fase + u_passo * 0.5, u_passo) - u_passo * 0.5);
    float meia = 0.5 * u_dpr;
    if (u_papel == 1) f = clamp(meia + 0.5 - d.y, 0.0, 1.0);
    else if (u_papel == 2) f = clamp(meia + 0.5 - min(d.x, d.y), 0.0, 1.0);
    else f = clamp(1.1 * u_dpr + 0.5 - length(d), 0.0, 1.0);
  }
  cor = vec4(mix(u_fundo, u_linha, f), 1.0);
}`;

const FRAGMENTO_IMAGEM = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_img;
uniform vec4 u_chapada;  // a > 0: cor lisa em vez da imagem
out vec4 cor;
void main() { cor = u_chapada.a > 0.0 ? vec4(u_chapada.rgb, 1.0) : vec4(texture(u_img, v_uv).rgb, 1.0); }`;

export type Cor = readonly [number, number, number];
export type TipoPapel = "liso" | "pautado" | "quadriculado" | "pontilhado";
const PAPEIS: readonly TipoPapel[] = ["liso", "pautado", "quadriculado", "pontilhado"];

/** Camada de desenho: o marca-texto fica sempre por baixo da tinta. */
type Grupo = "marca" | "tinta";
const grupoDe = (t: { caneta: Traco["caneta"] }): Grupo => (t.caneta === "marca" ? "marca" : "tinta");

interface Lote {
  grupo: Grupo;
  buffer: WebGLBuffer;
  vao: WebGLVertexArrayObject;
  capacidade: number;
  usados: number;
  ox: number;
  oy: number;
  caixa: [number, number, number, number];
}

interface Lugar {
  lote: Lote;
  inicio: number;
  pontos: number;
}

class Programa {
  readonly p: WebGLProgram;
  private readonly locais = new Map<string, WebGLUniformLocation | null>();
  constructor(
    private readonly gl: WebGL2RenderingContext,
    vs: string,
    fs: string,
  ) {
    const p = gl.createProgram();
    for (const [tipo, fonte] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(tipo);
      if (!s) throw new Error("WebGL2: shader não criado");
      gl.shaderSource(s, fonte);
      gl.compileShader(s);
      gl.attachShader(p, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost())
        throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(gl.getProgramInfoLog(p) ?? "programa");
    this.p = p;
  }
  em(nome: string): WebGLUniformLocation | null {
    let l = this.locais.get(nome);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.p, nome);
      this.locais.set(nome, l);
    }
    return l;
  }
}

/** Escreve os pontos de um traço no formato do buffer (x, y, raio, RGBA). */
function empacotar(pts: Float32Array, cor: number, dx: number, dy: number, visivel: boolean): ArrayBuffer {
  const n = pts.length / POR_PONTO;
  // um ponto só vira um segmento de comprimento zero: um disco
  const m = Math.max(2, n);
  const buf = new ArrayBuffer(m * BYTES_PONTO);
  const f = new Float32Array(buf);
  const u = new Uint8Array(buf);
  for (let i = 0; i < m; i++) {
    const p = Math.min(i, n - 1) * POR_PONTO;
    const r = Math.max(pts[p + 2], 0.01);
    f[i * 4] = pts[p] + dx;
    f[i * 4 + 1] = pts[p + 1] + dy;
    f[i * 4 + 2] = visivel && i < m - 1 ? r : -r;
    const b = i * BYTES_PONTO + 12;
    u[b] = (cor >> 16) & 255;
    u[b + 1] = (cor >> 8) & 255;
    u[b + 2] = cor & 255;
    u[b + 3] = Math.round(Math.min(1, pts[p + 3]) * 255);
  }
  return buf;
}

export interface Fundo {
  papel: TipoPapel;
  fundo: Cor;
  linha: Cor;
  escuro: boolean;
}

export class Pintor {
  readonly gl: WebGL2RenderingContext;
  private tinta!: Programa;
  private papel!: Programa;
  private imagem!: Programa;
  private vazio!: WebGLVertexArrayObject;
  /** Textura de 1 pixel para o programa da imagem quando ele pinta cor lisa: sem nenhuma presa à unidade 0 o
   * Android (ANGLE) avisa "no texture bound" a cada quadro e pinta lixo no lugar da mesa. */
  private branco!: WebGLTexture;
  private lotes: Lote[] = [];
  private lugares = new Map<number, Lugar>();
  private solto!: Lote;
  /** Tamanho em pixels físicos. */
  largura = 1;
  altura = 1;

  constructor(
    readonly canvas: HTMLCanvasElement,
    opcoes: WebGLContextAttributes,
  ) {
    const gl = canvas.getContext("webgl2", { antialias: false, depth: false, stencil: false, ...opcoes });
    if (!gl) throw { code: "no_webgl" } satisfies IpcError;
    this.gl = gl;
    this.iniciar();
  }

  /** Cria os recursos. Chame de novo depois de o contexto ser restaurado (os traços também). */
  iniciar(): void {
    const { gl } = this;
    this.tinta = new Programa(gl, VERTICE, FRAGMENTO);
    this.papel = new Programa(gl, VERTICE_FAIXA, FRAGMENTO_PAPEL);
    this.imagem = new Programa(gl, VERTICE_FAIXA, FRAGMENTO_IMAGEM);
    this.vazio = gl.createVertexArray();
    this.branco = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.branco);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.lotes = [];
    this.lugares.clear();
    this.solto = this.novoLote("tinta", 2048, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.enable(gl.BLEND);
  }

  medir(largura: number, altura: number): void {
    this.largura = this.canvas.width = Math.max(1, largura);
    this.altura = this.canvas.height = Math.max(1, altura);
  }

  private novoLote(grupo: Grupo, capacidade: number, ox: number, oy: number): Lote {
    const { gl } = this;
    const buffer = gl.createBuffer();
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, (capacidade + FOLGA) * BYTES_PONTO, gl.DYNAMIC_DRAW);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([0, 0, -1, 0]));
    // a instância i é o segmento do ponto i + 1 ao i + 2; os pontos i e i + 3 são os vizinhos
    const ler = (local: number, ponto: number, cor: boolean) => {
      gl.enableVertexAttribArray(local);
      if (cor) gl.vertexAttribPointer(local, 4, gl.UNSIGNED_BYTE, true, BYTES_PONTO, ponto * BYTES_PONTO + 12);
      else gl.vertexAttribPointer(local, 3, gl.FLOAT, false, BYTES_PONTO, ponto * BYTES_PONTO);
      gl.vertexAttribDivisor(local, 1);
    };
    ler(0, 1, false);
    ler(1, 1, true);
    ler(2, 2, false);
    ler(3, 2, true);
    ler(4, 0, false);
    ler(5, 3, false);
    gl.bindVertexArray(null);
    return { grupo, buffer, vao, capacidade, usados: 1, ox, oy, caixa: [Infinity, Infinity, -Infinity, -Infinity] };
  }

  limparTracos(): void {
    for (const l of this.lotes) {
      this.gl.deleteBuffer(l.buffer);
      this.gl.deleteVertexArray(l.vao);
    }
    this.lotes = [];
    this.lugares.clear();
  }

  /** Põe o traço na placa. Se a id já tem lugar (editado, desfeito), volta para o mesmo lugar. */
  por(t: Traco): void {
    const pontos = Math.max(2, t.pts.length / POR_PONTO);
    let lugar = this.lugares.get(t.id);
    const perto = (l: Lote) => Math.abs(t.ox - l.ox) < ALCANCE && Math.abs(t.oy - l.oy) < ALCANCE;
    if (lugar && (lugar.pontos !== pontos || !perto(lugar.lote))) {
      this.esconder(t.id);
      lugar = undefined;
    }
    if (!lugar) {
      const grupo = grupoDe(t);
      let lote: Lote | undefined;
      for (let i = this.lotes.length - 1; i >= 0 && !lote; i--) if (this.lotes[i].grupo === grupo) lote = this.lotes[i];
      if (!lote || lote.usados + pontos > lote.capacidade || !perto(lote)) {
        lote = this.novoLote(grupo, Math.max(PONTOS_LOTE, pontos + 1), t.ox, t.oy);
        this.lotes.push(lote);
      }
      lugar = { lote, inicio: lote.usados, pontos };
      lote.usados += pontos;
      this.lugares.set(t.id, lugar);
    }
    const { lote, inicio } = lugar;
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, lote.buffer);
    this.gl.bufferSubData(
      this.gl.ARRAY_BUFFER,
      inicio * BYTES_PONTO,
      empacotar(t.pts, t.cor, t.ox - lote.ox, t.oy - lote.oy, true),
    );
    const c = lote.caixa;
    lote.caixa = [
      Math.min(c[0], t.caixa[0]),
      Math.min(c[1], t.caixa[1]),
      Math.max(c[2], t.caixa[2]),
      Math.max(c[3], t.caixa[3]),
    ];
  }

  esconder(id: number): void {
    const l = this.lugares.get(id);
    if (!l) return;
    const nada = new Float32Array(l.pontos * 4).fill(-1);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, l.lote.buffer);
    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, l.inicio * BYTES_PONTO, nada);
  }

  /** Prepara a tela inteira para uma cena, com a cor de fundo. */
  comecarCena(cor: Cor): void {
    const { gl } = this;
    gl.viewport(0, 0, this.largura, this.altura);
    gl.clearColor(cor[0], cor[1], cor[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // só o `clear` não basta em alguns Android (visto num Galaxy Tab S7 FE): as áreas da tela onde
    // nada mais é desenhado ficam pretas, menos um retângulo de 320 x 368 px no canto. Um quadro
    // cheio da mesma cor, desenhado de verdade, não tem esse problema (a tela infinita, que
    // desenha o papel na tela toda, nunca teve o defeito).
    this.preencher(cor);
  }

  /** A tela inteira numa cor, desenhada como um retângulo (não como `clear`). */
  private preencher(cor: Cor): void {
    const { gl, imagem } = this;
    gl.disable(gl.SCISSOR_TEST);
    gl.blendFunc(gl.ONE, gl.ZERO);
    gl.blendEquation(gl.FUNC_ADD);
    gl.useProgram(imagem.p);
    gl.bindVertexArray(this.vazio);
    gl.uniform2f(imagem.em("u_tela"), this.largura, this.altura);
    gl.uniform4f(imagem.em("u_ret"), 0, 0, this.largura, this.altura);
    gl.uniform4f(imagem.em("u_chapada"), cor[0], cor[1], cor[2], 1);
    gl.bindTexture(gl.TEXTURE_2D, this.branco);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Só o que cair dentro do retângulo do mundo é pintado, até a próxima chamada. `null`: tudo. */
  recortar(c: Camera, dpr: number, r: Caixa | null): void {
    const { gl } = this;
    if (!r) {
      gl.disable(gl.SCISSOR_TEST);
      return;
    }
    const [x0, y0, x1, y1] = this.naTela(c, dpr, r);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x0, this.altura - y1, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
  }

  /** Cantos em pixel inteiro (blocos vizinhos não deixam fresta), sem passar muito da tela. */
  private naTela(c: Camera, dpr: number, r: Caixa): [number, number, number, number] {
    const e = c.escala * dpr;
    const px = (v: number, max: number) => Math.round(Math.min(max + 8, Math.max(-8, v * e)));
    return [
      px(r[0] - c.x, this.largura),
      px(r[1] - c.y, this.altura),
      px(r[2] - c.x, this.largura),
      px(r[3] - c.y, this.altura),
    ];
  }

  /** O papel na tela inteira ou, com `folha`, só nela. */
  pintarPapel(c: Camera, dpr: number, f: Fundo, folha?: Folha): void {
    const { gl, papel } = this;
    const linhas = folha ? linhasDaFolha(f.papel, folha) : { passo: PASSO_PAPEL[f.papel], x: 0, y: 0 };
    const passo = linhas.passo * c.escala * dpr;
    const [x0, y0, x1, y1] = folha
      ? this.naTela(c, dpr, [folha.x, folha.y, folha.x + folha.largura, folha.y + folha.altura])
      : [0, 0, this.largura, this.altura];
    // de longe as linhas virariam um borrão: somem aos poucos
    const forca = Math.max(0, Math.min(1, (passo / dpr - 5) / 7));
    const linha = f.linha.map((v, i) => f.fundo[i] + (v - f.fundo[i]) * forca);
    const fase = (o: number) => (((o * c.escala * dpr) % passo) + passo) % passo;
    gl.viewport(0, 0, this.largura, this.altura);
    gl.blendFunc(gl.ONE, gl.ZERO);
    gl.blendEquation(gl.FUNC_ADD);
    gl.useProgram(papel.p);
    gl.bindVertexArray(this.vazio);
    gl.uniform2f(papel.em("u_tela"), this.largura, this.altura);
    gl.uniform4f(papel.em("u_ret"), x0, y0, x1 - x0, y1 - y0);
    gl.uniform3f(papel.em("u_fundo"), ...f.fundo);
    gl.uniform3f(papel.em("u_linha"), linha[0], linha[1], linha[2]);
    gl.uniform1i(papel.em("u_papel"), forca > 0 ? PAPEIS.indexOf(f.papel) : 0);
    gl.uniform1f(papel.em("u_passo"), passo);
    gl.uniform2f(papel.em("u_fase"), fase(linhas.x - c.x), fase(linhas.y - c.y));
    gl.uniform1f(papel.em("u_dpr"), dpr);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Retângulo do mundo com uma imagem ou uma cor lisa. */
  pintarRetangulo(c: Camera, dpr: number, r: Caixa, conteudo: WebGLTexture | Cor): void {
    const { gl, imagem } = this;
    const e = c.escala * dpr;
    // a imagem não pode ser aparada, senão estica
    const [x0, y0, x1, y1] = Array.isArray(conteudo)
      ? this.naTela(c, dpr, r)
      : [(r[0] - c.x) * e, (r[1] - c.y) * e, (r[2] - c.x) * e, (r[3] - c.y) * e].map(Math.round);
    gl.blendFunc(gl.ONE, gl.ZERO);
    gl.blendEquation(gl.FUNC_ADD);
    gl.useProgram(imagem.p);
    gl.bindVertexArray(this.vazio);
    gl.uniform2f(imagem.em("u_tela"), this.largura, this.altura);
    gl.uniform4f(imagem.em("u_ret"), x0, y0, x1 - x0, y1 - y0);
    if (Array.isArray(conteudo)) {
      gl.uniform4f(imagem.em("u_chapada"), conteudo[0], conteudo[1], conteudo[2], 1);
      gl.bindTexture(gl.TEXTURE_2D, this.branco);
    } else {
      gl.uniform4f(imagem.em("u_chapada"), 0, 0, 0, 0);
      gl.bindTexture(gl.TEXTURE_2D, conteudo as WebGLTexture);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private preparar(grupo: Grupo, escuro: boolean, c: Camera, dpr: number, maximo: boolean): void {
    const { gl, tinta } = this;
    gl.useProgram(tinta.p);
    gl.uniform2f(tinta.em("u_tela"), this.largura, this.altura);
    gl.uniform1f(tinta.em("u_escala"), c.escala * dpr);
    // o marca-texto não escurece ao passar duas vezes: fica o menor valor (ou o maior, no escuro)
    const modo = grupo === "marca" ? (escuro ? 2 : 1) : 0;
    gl.uniform1i(tinta.em("u_modo"), modo);
    gl.uniform1f(tinta.em("u_escuro"), escuro && grupo !== "marca" ? 1 : 0);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.blendEquation(modo === 1 ? gl.MIN : modo === 2 || maximo ? gl.MAX : gl.FUNC_ADD);
  }

  private pintarLote(l: Lote, c: Camera, dpr: number): void {
    const { gl, tinta } = this;
    const e = c.escala * dpr;
    const resto = (v: number) => ((v % GRAO) + GRAO) % GRAO;
    gl.uniform2f(tinta.em("u_desloc"), (l.ox - c.x) * e, (l.oy - c.y) * e);
    gl.uniform2f(tinta.em("u_grao"), resto(l.ox), resto(l.oy));
    gl.bindVertexArray(l.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, l.usados - 2);
  }

  /** Todos os traços à vista. */
  pintarTracos(c: Camera, dpr: number, escuro: boolean): void {
    const e = c.escala * dpr;
    const janela: Caixa = [c.x, c.y, c.x + this.largura / e, c.y + this.altura / e];
    for (const passada of [true, false]) {
      let grupo: Grupo | null = null;
      for (const l of this.lotes) {
        if ((l.grupo === "marca") !== passada || !cruzam(l.caixa, janela)) continue;
        if (l.grupo !== grupo) {
          grupo = l.grupo;
          this.preparar(grupo, escuro, c, dpr, false);
        }
        this.pintarLote(l, c, dpr);
      }
    }
  }

  /**
   * Um traço fora dos lotes: o que está sendo escrito (parte pronta mais cauda) ou a seleção em
   * movimento. `sozinho`: a tela tem só ele, e o máximo evita reforçar a borda nas emendas.
   */
  pintarSolto(
    t: { caneta: Traco["caneta"]; cor: number; ox: number; oy: number },
    partes: readonly Float32Array[],
    c: Camera,
    dpr: number,
    escuro: boolean,
    sozinho: boolean,
  ): void {
    const { gl } = this;
    const total = partes.reduce((s, p) => s + p.length, 0);
    if (total === 0) return;
    const juntos = new Float32Array(total);
    let i = 0;
    for (const p of partes) {
      juntos.set(p, i);
      i += p.length;
    }
    const dados = empacotar(juntos, t.cor, 0, 0, true);
    const pontos = dados.byteLength / BYTES_PONTO;
    if (pontos + 1 > this.solto.capacidade) {
      gl.deleteBuffer(this.solto.buffer);
      gl.deleteVertexArray(this.solto.vao);
      this.solto = this.novoLote("tinta", pontos * 2, 0, 0);
    }
    const l = this.solto;
    gl.bindBuffer(gl.ARRAY_BUFFER, l.buffer);
    // descarta o conteúdo antigo: a placa pode ainda estar lendo o quadro anterior
    gl.bufferData(gl.ARRAY_BUFFER, (l.capacidade + FOLGA) * BYTES_PONTO, gl.DYNAMIC_DRAW);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([0, 0, -1, 0]));
    gl.bufferSubData(gl.ARRAY_BUFFER, BYTES_PONTO, dados);
    l.usados = pontos + 1;
    l.ox = t.ox;
    l.oy = t.oy;
    this.preparar(grupoDe(t), escuro, c, dpr, sozinho);
    this.pintarLote(l, c, dpr);
  }

  /** Limpa para transparente (a camada do traço ativo). */
  limpar(): void {
    const { gl } = this;
    gl.viewport(0, 0, this.largura, this.altura);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  novaTextura(img: ImageBitmap): WebGLTexture {
    const { gl } = this;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  /** Roda `desenhar` numa imagem fora da tela e devolve os pixels, de cima para baixo. */
  fotografar(w: number, h: number, desenhar: () => void): ImageData {
    const { gl } = this;
    const [antesW, antesH] = [this.largura, this.altura];
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    this.largura = w;
    this.altura = h;
    desenhar();
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    this.largura = antesW;
    this.altura = antesH;
    const out = new ImageData(w, h);
    for (let y = 0; y < h; y++) out.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    return out;
  }
}
