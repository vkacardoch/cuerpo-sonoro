// Pasadas de GPU: perspectiva, malla, licuado, ajustes de color y desenfoque.
// Todo se dibuja por baldosas, así que el resultado final conserva la resolución completa.
import { canvas, cx } from './util.js';
import { ver } from './versions.js';

const TILE = 2048;
let G = null;

const VS_MESH = `#version 300 es
in vec3 a; in vec2 b; uniform vec4 tile; out vec2 uv;
void main(){ uv=b; vec2 o=(a.xy-tile.xy*a.z)/tile.zw; gl_Position=vec4(o.x*2.-a.z, a.z-o.y*2., 0., a.z); }`;
const HEAD = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D img;`;
const FS_COPY = HEAD + `void main(){ o=texture(img,uv); }`;
const FS_LIQ = HEAD + `uniform sampler2D field; void main(){ o=texture(img,uv+texture(field,uv).rg); }`;
const FS_ADJ = HEAD + `
uniform vec2 px; uniform float noise,grain,ncol,sharp,bloom,vig,chroma,pix; uniform float expo,con,sat,temp,sha,hig,blur,edge;
vec4 tap(vec2 p,float l){ vec4 c=textureLod(img,p,l); if(edge>.5){ vec2 q=step(vec2(0),p)*step(p,vec2(1)); c*=q.x*q.y; } return c; }
float h1(uvec3 v){ v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; return float(v.z>>8u)/16777215.; }
float gr(vec2 p,uint s){ vec2 i=floor(p),f=p-i; f=f*f*(3.-2.*f); uvec2 a=uvec2(i+8.);
  float n=mix(mix(h1(uvec3(a,s)),h1(uvec3(a+uvec2(1,0),s)),f.x),mix(h1(uvec3(a+uvec2(0,1),s)),h1(uvec3(a+uvec2(1,1),s)),f.x),f.y);
  return n+h1(uvec3(uvec2(floor(p*1.7)+8.),s+9u))-1.; }
vec3 col(vec2 p,float l,vec3 d){ vec4 c=textureLod(img,p,l); return c.a>.02?c.rgb/c.a:d; }
void main(){
  vec2 full=1./px; float side=max(full.x,full.y);
  vec4 c; vec2 uv0=uv; vec2 uv=uv0; float lp=0.;
  if(pix>0.){ vec2 q=px*max(1.,pix*side); uv=(floor(uv0/q)+.5)*q; lp=log2(max(1.,pix*side)); }
  if(blur>.3){
    float l=max(0.,log2(blur/5.)); float w=0.; c=vec4(0);
    for(int i=0;i<64;i++){ float r=sqrt((float(i)+.5)/64.)*2.2, a=float(i)*2.39996323; float g=exp(-r*r*.5);
      c+=tap(uv+vec2(cos(a),sin(a))*r*blur*px,l)*g; w+=g; }
    c/=w;
  } else c=pix>0.?textureLod(img,min(uv,vec2(1)),lp):texture(img,uv);
  if(edge>.5){ o=c*clamp((c.a-.5)*2.,0.,1.)/max(c.a,1e-4); return; }
  if(c.a<=0.){ o=vec4(0); return; }
  vec3 k=c.rgb/c.a;
  if(chroma>0.){ vec2 d=vec2(chroma*side,0)*px; k.r=col(uv+d,lp,k).r; k.b=col(uv-d,lp,k).b; }
  if(sharp>0.){ float r=max(1.,side/1600.); vec3 m=vec3(0); for(int i=0;i<8;i++){ float a=float(i)*.785398; m+=col(uv+vec2(cos(a),sin(a))*r*px,max(0.,log2(r)),k); } k+=(k-m/8.)*sharp*2.5; }
  if(bloom>0.){ float R=side*.035, l=max(0.,log2(R/5.)), w=0.; vec3 m=vec3(0);
    for(int i=0;i<48;i++){ float r=sqrt((float(i)+.5)/48.)*2.2,a=float(i)*2.39996323,g=exp(-r*r*.5); vec3 t=textureLod(img,uv+vec2(cos(a),sin(a))*r*R*px,l).rgb; m+=t*smoothstep(.35,.95,max(t.r,max(t.g,t.b)))*g; w+=g; }
    k=1.-(1.-clamp(k,0.,1.))*(1.-clamp(m/w*bloom*1.3,0.,1.)); }
  k=max(k,0.);
  k=pow(pow(k,vec3(2.2))*exp2(expo*1.6),vec3(1./2.2));
  float y=clamp(dot(k,vec3(.2126,.7152,.0722)),0.,1.);
  k*=1.+sha*.9*pow(1.-y,3.)+hig*.45*y*y;
  k*=vec3(1.+.18*temp,1.+.02*temp,1.-.18*temp);
  k=(k-.5)*(con>0.?1.+con*.9:1.+con*.7)+.5;
  y=dot(k,vec3(.2126,.7152,.0722));
  k=mix(vec3(y),k,sat>0.?1.+sat*1.2:1.+sat);
  if(vig>0.) k*=1.-vig*smoothstep(.25,.78,length(uv0-.5));
  if(noise>0.){ vec2 p=uv0*full/max(1.,grain*side); float n=gr(p,1u); vec3 z=vec3(n); if(ncol>.5) z=vec3(n,gr(p,2u),gr(p,3u)); y=clamp(dot(k,vec3(.2126,.7152,.0722)),0.,1.); k+=z*noise*.55*(.45+2.2*y*(1.-y)); }
  o=vec4(clamp(k,0.,1.)*c.a,c.a);
}`;

function setup() {
  const c = document.createElement('canvas'); c.width = c.height = 16;
  const gl = c.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: false });
  if (!gl) throw new Error('Este navegador no permite WebGL2, necesario para deformar y ajustar.');
  const prog = (fs) => {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VS_MESH], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.bindAttribLocation(p, 0, 'a'); gl.bindAttribLocation(p, 1, 'b'); gl.linkProgram(p);
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  };
  const g = { gl, c, copy: prog(FS_COPY), liq: prog(FS_LIQ), adj: prog(FS_ADJ), vb: gl.createBuffer(), ib: gl.createBuffer(), tex: [], field: null };
  gl.bindBuffer(gl.ARRAY_BUFFER, g.vb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.ib);
  gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return g;
}
function get() { if (!G || G.gl.isContextLost()) G = setup(); return G; }
export const maxTexture = () => { try { const { gl } = get(); return gl.getParameter(gl.MAX_TEXTURE_SIZE); } catch { return 4096; } };

function texture(g, src) {
  const { gl } = g, v = ver(src);
  let t = g.tex.find((e) => e.src === src);
  if (t) { g.tex.splice(g.tex.indexOf(t), 1); g.tex.push(t); }
  gl.activeTexture(gl.TEXTURE0);
  if (!t) {
    while (g.tex.length >= 2) gl.deleteTexture(g.tex.shift().id);
    t = { src, id: gl.createTexture(), v: -1 }; g.tex.push(t);
  }
  gl.bindTexture(gl.TEXTURE_2D, t.id);
  if (t.v !== v) {
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const an = gl.getExtension('EXT_texture_filter_anisotropic');
    if (an) gl.texParameteri(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    t.v = v;
  }
}
/** Libera las texturas cuando se cierra una herramienta: en un móvil pesan mucho. */
export function freeTextures() { if (G && !G.gl.isContextLost()) { for (const t of G.tex) G.gl.deleteTexture(t.id); G.tex = []; } }

function run(g, prog, w, h, verts, idx) {
  const { gl, c } = g, out = canvas(w, h), oc = cx(out);
  w = out.width; h = out.height;
  const tw = Math.min(TILE, w), th = Math.min(TILE, h);
  if (c.width !== tw || c.height !== th) { c.width = tw; c.height = th; }
  gl.viewport(0, 0, tw, th);
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STREAM_DRAW);
  for (let y = 0; y < h; y += th) for (let x = 0; x < w; x += tw) {
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform4f(prog.u.tile, x, y, tw, th);
    gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0);
    oc.drawImage(c, x, y);
  }
  return out;
}
const QI = new Uint32Array([0, 1, 2, 0, 2, 3]);
const quad = (w, h) => new Float32Array([0, 0, 1, 0, 0, w, 0, 1, 1, 0, w, h, 1, 1, 1, 0, h, 1, 0, 1]);

/** H: homografía de uv a píxeles de salida. */
export function warpPerspective(src, H, w, h) {
  const g = get(); g.gl.useProgram(g.copy.p); texture(g, src);
  const v = [];
  for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) v.push(H[0] * a + H[1] * b + H[2], H[3] * a + H[4] * b + H[5], H[6] * a + H[7] * b + H[8], a, b);
  return run(g, g.copy, w, h, new Float32Array(v), QI);
}

/** grid: (seg+1)² puntos en píxeles de salida. */
export function warpMesh(src, grid, seg, w, h) {
  const g = get(); g.gl.useProgram(g.copy.p); texture(g, src);
  const v = new Float32Array(grid.length * 5), idx = new Uint32Array(seg * seg * 6); let k = 0;
  grid.forEach(([x, y], i) => v.set([x, y, 1, (i % (seg + 1)) / seg, ((i / (seg + 1)) | 0) / seg], i * 5));
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + seg + 1; idx.set([a, a + 1, b + 1, a, b + 1, b], k); k += 6; }
  return run(g, g.copy, w, h, v, idx);
}

/** field: { data: Float32Array rg (desplazamiento en uv), w, h } */
export function warpField(src, field, w, h) {
  const g = get(), { gl } = g; gl.useProgram(g.liq.p); texture(g, src);
  g.field ??= gl.createTexture();
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, g.field);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, field.w, field.h, 0, gl.RG, gl.FLOAT, field.data);
  for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
  gl.uniform1i(g.liq.u.img, 0); gl.uniform1i(g.liq.u.field, 1);
  return run(g, g.liq, w, h, quad(w, h), QI);
}

/** adj en -1..1; blur en fracción del lado mayor. edge: suaviza el borde del alfa hacia dentro. */
export function adjust(src, adj, w = src.width, h = src.height, edge = false) {
  const g = get(), { gl } = g, u = g.adj.u; gl.useProgram(g.adj.p); texture(g, src);
  const side = Math.max(src.width, src.height);
  gl.uniform2f(u.px, 1 / src.width, 1 / src.height); gl.uniform1f(u.blur, (adj.blur || 0) * side); gl.uniform1f(u.edge, edge ? 1 : 0);
  for (const k of ['expo', 'con', 'sat', 'temp', 'sha', 'hig', 'noise', 'grain', 'ncol', 'sharp', 'bloom', 'vig', 'chroma', 'pix']) gl.uniform1f(u[k], adj[k] || 0);
  return run(g, g.adj, w, h, quad(w, h), QI);
}
