'use client'
import * as React from 'react'
function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v))
}
function hexToRgb(hex, fallback) {
  if (typeof hex !== 'string') return fallback
  const s = hex.trim()
  let m = s.match(/^#?([0-9a-f]{3})$/i)
  if (m) {
    const [r, g, b] = m[1].split('').map((c) => parseInt(c + c, 16) / 255)
    return [r, g, b]
  }
  m = s.match(/^#?([0-9a-f]{6})([0-9a-f]{2})?$/i)
  if (m) {
    const n = parseInt(m[1], 16)
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (m) return [+m[1] / 255, +m[2] / 255, +m[3] / 255]
  return fallback
}
const NOISE = `
float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); vec2 u=f*f*f*(f*(f*6.0-15.0)+10.0);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),u.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),u.x), u.y); }
vec2 ambientField(vec2 uv, float t){
  vec2 q = uv*vec2(3.2,1.7);
  vec2 a = vec2(vnoise(q+vec2(t*0.11,0.0))-0.5, vnoise(q+vec2(5.2,t*0.08)+3.1)-0.5);
  vec2 q2 = uv*vec2(7.5,4.0) + vec2(-t*0.19, t*0.13);
  vec2 b = vec2(vnoise(q2+1.7)-0.5, vnoise(q2+9.3)-0.5);
  return a + b*0.45;
}
`
const ENERGY = `
float energyAt(vec2 rectPx, vec2 mouse, float radius, float presence, float wakeEnergy){
  vec2 d = rectPx - mouse;
  float f = exp(-dot(d,d)/(radius*radius))*presence;
  return smoothstep(0.06, 0.5, f*1.15 + wakeEnergy*1.7);
}
`
const QUAD_VS = `#version 300 es
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }
`
const FLOW_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uPrev;
uniform vec2 uTexel;
uniform vec2 uMouse;
uniform vec2 uVel;
uniform vec2 uSize;
uniform float uRadius;
uniform float uPresence;
uniform float uDecay;
vec2 decV(vec4 c){ return (c.rg*255.0-128.0)/127.0; }
void main(){
  vec2 v0 = decV(texture(uPrev, vUv));
  vec2 uv = vUv - v0*uTexel*2.5;
  vec4 c = texture(uPrev, uv)*0.52
    + 0.12*(texture(uPrev, uv+vec2(uTexel.x,0.0)) + texture(uPrev, uv-vec2(uTexel.x,0.0))
          + texture(uPrev, uv+vec2(0.0,uTexel.y)) + texture(uPrev, uv-vec2(0.0,uTexel.y)));
  vec2 v = decV(c);
  float p = c.b;
  vec2 d = (vUv-uMouse)*uSize;
  float f = exp(-dot(d,d)/(uRadius*uRadius))*uPresence;
  float sp = clamp(length(uVel)*2.5, 0.0, 1.0);
  v += uVel*f*0.22;
  p = max(p, f*sp);
  v *= uDecay;
  p *= uDecay;
  v = sign(v)*max(abs(v)-1.2/127.0, 0.0);
  p = max(p-1.2/255.0, 0.0);
  v = clamp(v, -1.0, 1.0);
  o = vec4((v*127.0+128.0)/255.0, p, 1.0);
}
`
const SIM_FS = `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uState;
uniform sampler2D uHome;
uniform sampler2D uFlow;
uniform vec2 uSize;
uniform vec2 uMouse;
uniform float uRadius;
uniform float uPresence;
uniform float uStrength;
uniform float uSpread;
uniform float uTurb;
uniform float uReturn;
uniform float uTime;
uniform float uDt;
uniform float uIntro;
${NOISE}
vec2 curl(vec2 p){
  const float e = 0.35;
  float a = vnoise(p+vec2(0.0,e)) - vnoise(p-vec2(0.0,e));
  float b = vnoise(p+vec2(e,0.0)) - vnoise(p-vec2(e,0.0));
  return vec2(a, -b)/(2.0*e);
}
void main(){
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec4 hm = texelFetch(uHome, ij, 0);
  if(hm.w <= 0.0){ o = vec4(0.0); return; }
  vec4 st = texelFetch(uState, ij, 0);
  vec2 off = st.xy;
  vec2 vel = st.zw;
  float sd = hm.z;
  float light = 0.45 + sd*1.1;
  vec2 p = hm.xy*uSize + off;
  vec4 fl = texture(uFlow, clamp(p/uSize, 0.0, 1.0));
  vec2 wake = (fl.rg*255.0-128.0)/127.0;
  float pr = fl.b;
  vec2 toM = p - uMouse;
  float r2 = dot(toM,toM);
  float f = exp(-r2/(uRadius*uRadius))*uPresence;
  vec2 n = toM*inversesqrt(r2+1.0);
  float e = clamp(pr*2.0 + f, 0.0, 1.0);
  vec2 acc = vec2(0.0);
  acc += n*f*1.25*uStrength*uSpread*light;
  acc += vec2(-n.y, n.x)*f*1.45*uStrength*uSpread*(0.4+sd);
  acc += (wake*42.0*uSpread*light - vel)*e*0.08;
  vec2 q = p*0.0095 + vec2(uTime*0.35, -uTime*0.2);
  vec2 c = curl(q) + 0.5*curl(q*2.3 + 7.1);
  acc += c*(e*1.2*uSpread + uIntro*1.5)*uTurb*light;
  float k = (0.006 + 0.02*uReturn)*(0.65+sd*0.7)*(1.0 - uIntro*0.75);
  acc -= off*k;
  vel += acc*uDt;
  vel *= pow(mix(0.93, 0.955, e), uDt);
  off += vel*uDt;
  if(dot(off,off) < 0.0004 && dot(vel,vel) < 0.0004){ off = vec2(0.0); vel = vec2(0.0); }
  o = vec4(off, vel);
}
`
const PART_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aCorner;
uniform sampler2D uState;
uniform sampler2D uHome;
uniform sampler2D uCol;
uniform sampler2D uFlow;
uniform int uTexW;
uniform vec4 uRect;
uniform vec2 uRes;
uniform vec2 uMouse;
uniform float uRadius;
uniform float uPresence;
uniform float uDot;
uniform float uTime;
uniform float uAmbient;
uniform float uStreak;
uniform float uIntroVis;
uniform float uRest;
uniform vec3 uTint;
out vec2 vLocal;
out float vHalfLen;
out float vR;
out vec3 vCol;
out float vA;
${NOISE}
${ENERGY}
void main(){
  int id = gl_InstanceID;
  ivec2 ij = ivec2(id % uTexW, id / uTexW);
  vec4 hm = texelFetch(uHome, ij, 0);
  vec4 st = texelFetch(uState, ij, 0);
  vec4 cl = texelFetch(uCol, ij, 0);
  float wakeE = texture(uFlow, hm.xy).b;
  float E = energyAt(hm.xy*uRect.zw, uMouse, uRadius, uPresence, wakeE);
  float lift = smoothstep(0.35, 2.5, length(st.xy));
  float a = max(max(E, lift), max(uRest, 1.0-uIntroVis));
  if(a < 0.01 || hm.w <= 0.0){ gl_Position = vec4(2.0,2.0,2.0,1.0); return; }
  vec2 base = uRect.xy + hm.xy*uRect.zw + st.xy;
  base -= ambientField(hm.xy, uTime)*10.0*uAmbient;
  vec2 v = st.zw;
  float sp = length(v);
  vec2 dir = sp > 0.001 ? v/sp : vec2(1.0,0.0);
  float r = uDot*hm.w*0.5;
  float len = min(sp*1.25, 18.0)*uStreak;
  vec2 lc = aCorner*vec2(r + len*0.5 + 1.0, r + 1.0);
  vec2 center = base - dir*len*0.5;
  vec2 world = center + dir*lc.x + vec2(-dir.y, dir.x)*lc.y;
  vec2 clip = world/uRes*2.0-1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  vLocal = lc;
  vHalfLen = len*0.5;
  vR = r;
  vec3 col = cl.rgb*uTint;
  float glint = smoothstep(2.0, 16.0, sp);
  col = mix(col, min(col*1.18 + vec3(0.07,0.075,0.085), vec3(1.0)), glint*0.75);
  vCol = col;
  vA = a;
}
`
const PART_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in float vHalfLen;
in float vR;
in vec3 vCol;
in float vA;
uniform float uDpr;
out vec4 o;
void main(){
  vec2 q = vec2(max(abs(vLocal.x)-vHalfLen, 0.0), vLocal.y);
  float d = length(q) - vR;
  float a = clamp(0.5 - d*uDpr, 0.0, 1.0);
  float tail = vHalfLen > 0.0 ? clamp(0.5 - vLocal.x/(2.0*(vHalfLen+vR)), 0.0, 1.0) : 0.0;
  a *= 1.0 - tail*0.55;
  a *= vA;
  if(a < 0.004) discard;
  o = vec4(vCol*a, a);
}
`
const IMAGE_FS = `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uImg;
uniform sampler2D uFlow;
uniform vec2 uRes;
uniform float uDpr;
uniform vec4 uRect;
uniform vec3 uBg;
uniform vec3 uImgBg;
uniform vec2 uMouse;
uniform float uPresence;
uniform float uRadius;
uniform float uStrength;
uniform float uTime;
uniform float uAmbient;
uniform float uIntroVis;
uniform float uRest;
uniform float uAlphaMode;
${NOISE}
${ENERGY}
void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y*uDpr - gl_FragCoord.y)/uDpr;
  vec2 size = uRect.zw;
  vec2 uv = (px-uRect.xy)/size;
  if(uv.x < -0.05 || uv.x > 1.05 || uv.y < -0.12 || uv.y > 1.12){ o = vec4(0.0); return; }
  vec4 fl = texture(uFlow, clamp(uv,0.0,1.0));
  vec2 vel = (fl.rg*255.0-128.0)/127.0;
  vec2 rp = uv*size;
  vec2 toM = rp - uMouse;
  float fall = exp(-dot(toM,toM)/(uRadius*uRadius))*uPresence;
  vec2 disp = -toM*0.22*uStrength*fall - vel*10.0*uStrength;
  disp += ambientField(uv, uTime)*10.0*uAmbient;
  vec2 suv = uv + disp/size;
  vec4 tx = texture(uImg, suv);
  vec3 col = tx.rgb;
  vec2 e = smoothstep(vec2(0.0), vec2(0.004,0.01), suv) * smoothstep(vec2(1.0), vec2(0.996,0.99), suv);
  float key = uAlphaMode > 0.5 ? tx.a : smoothstep(0.012, 0.05, length(col-uImgBg));
  float k = key*e.x*e.y;
  float E = energyAt(rp, uMouse, uRadius, uPresence, fl.b);
  vec3 tintRatio = clamp(uBg/max(uImgBg, vec3(0.001)), vec3(0.2), vec3(2.0));
  vec3 mat = uAlphaMode > 0.5 ? col : col*tintRatio;
  float show = (1.0 - max(E, uRest))*uIntroVis;
  float A = k*show;
  o = vec4(mat*A, A);
}
`
function compileProgram(gl, vs, fs) {
  const make = (type, src) => {
    const sh = gl.createShader(type)
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh)
      gl.deleteShader(sh)
      throw new Error('Shader: ' + log)
    }
    return sh
  }
  const p = gl.createProgram()
  const v = make(gl.VERTEX_SHADER, vs)
  const f = make(gl.FRAGMENT_SHADER, fs)
  gl.attachShader(p, v)
  gl.attachShader(p, f)
  gl.bindAttribLocation(p, 0, 'aPos')
  gl.linkProgram(p)
  gl.deleteShader(v)
  gl.deleteShader(f)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Link: ' + gl.getProgramInfoLog(p))
  const u = {}
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i)
    if (info) u[info.name] = gl.getUniformLocation(p, info.name)
  }
  return { p, u }
}
const TEX_W = 1024
const SETTLE_FRAMES = 270
class LiquidEngine {
  constructor(canvas, opts, onFail) {
    this.lastImage = null
    this.onFirstFrame = null
    this.lowPower = false
    this.stateFormat = { internal: 0, type: 0 }
    this.imgTex = null
    this.flowTex = []
    this.flowFb = []
    this.flowW = 256
    this.flowH = 104
    this.flowIdx = 0
    this.flowDirty = false
    this.homeTex = null
    this.colTex = null
    this.stateTex = []
    this.stateFb = []
    this.stateIdx = 0
    this.texH = 1
    this.n = 0
    this.gridW = 1
    this.stateDirty = false
    this.alphaMode = false
    this.imgBg = [0.918, 0.914, 0.906]
    this.flowing = 0
    this.aspect = 2.5
    this.rect = { x: 0, y: 0, w: 1, h: 1 }
    this.cssW = 1
    this.cssH = 1
    this.target = { x: -9999, y: -9999 }
    this.mouse = { x: -9999, y: -9999 }
    this.prevMouse = { x: -9999, y: -9999 }
    this.mvel = { x: 0, y: 0 }
    this.presence = 0
    this.presenceTarget = 0
    this.burst = 0
    this.lastInput = -1e9
    this.settle = 1e9
    this.touchRelease = 0
    this.time = 0
    this.introT = 1
    this.raf = 0
    this.running = false
    this.last = 0
    this.skip = 0
    this.visible = true
    this.ready = false
    this.destroyed = false
    this.lost = false
    this.homeData = null
    this.onLost = (e) => {
      e.preventDefault()
      this.lost = true
      this.stop()
      this.onFail()
    }
    this.frame = (now) => {
      if (!this.running) return
      const rawMs = now - this.last
      const dt = clamp(rawMs / 16.6667, 0.25, 3)
      this.last = now
      const o = this.opts
      const ambientOn = o.ambient && !o.reducedMotion
      if (this.touchRelease && now > this.touchRelease) {
        this.presenceTarget = 0
        this.touchRelease = 0
      }
      const ease = 1 - Math.pow(1 - 0.22, dt)
      this.mouse.x += (this.target.x - this.mouse.x) * ease
      this.mouse.y += (this.target.y - this.mouse.y) * ease
      const vx = (this.mouse.x - this.prevMouse.x) / dt
      const vy = (this.mouse.y - this.prevMouse.y) / dt
      this.prevMouse.x = this.mouse.x
      this.prevMouse.y = this.mouse.y
      this.mvel.x += (clamp(vx, -60, 60) - this.mvel.x) * 0.5
      this.mvel.y += (clamp(vy, -60, 60) - this.mvel.y) * 0.5
      const pk = this.presenceTarget > this.presence ? 0.1 : 0.035
      this.presence += (this.presenceTarget - this.presence) * (1 - Math.pow(1 - pk, dt))
      if (this.presence < 0.001 && this.presenceTarget === 0) this.presence = 0
      const fk = this.presenceTarget > this.flowing ? 0.05 : 0.018
      this.flowing += (this.presenceTarget - this.flowing) * (1 - Math.pow(1 - fk, dt))
      if (this.flowing < 0.002 && this.presenceTarget === 0) this.flowing = 0
      if (this.introT < 1) this.introT = Math.min(1, this.introT + Math.min(rawMs, 100) / 3200)
      const interacting = this.presence > 0.001 || this.burst > 0
      this.settle = interacting ? 0 : this.settle + dt
      const active = interacting || this.settle < SETTLE_FRAMES || this.introT < 1
      if (!active) {
        if (this.flowDirty) this.clearFlow()
        if (this.stateDirty) this.clearState()
        if (!ambientOn) {
          this.draw()
          this.firstFrame()
          this.stop()
          return
        }
        this.raf = requestAnimationFrame(this.frame)
        if (this.skip++ % 2) return
        this.time += (dt * 2 * o.speed) / 60
        this.draw()
        this.firstFrame()
        return
      }
      this.raf = requestAnimationFrame(this.frame)
      this.time += (dt * o.speed * (1 + this.flowing * 1.6)) / 60
      this.stepFlow(dt)
      this.stepSim(dt)
      this.burst = Math.max(0, this.burst - 0.1 * dt)
      this.draw()
      this.firstFrame()
    }
    this.canvas = canvas
    this.opts = opts
    this.onFail = onFail
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    })
    if (!gl) throw new Error('WebGL2 unavailable')
    this.gl = gl
    const nav = navigator
    this.lowPower =
      (nav.hardwareConcurrency || 8) <= 4 ||
      (nav.deviceMemory || 8) <= 4 ||
      window.matchMedia('(pointer: coarse)').matches
    this.initGL()
    canvas.addEventListener('webglcontextlost', this.onLost, false)
  }
  initGL() {
    const gl = this.gl
    const full = gl.getExtension('EXT_color_buffer_float')
    if (!full) throw new Error('EXT_color_buffer_float not supported')
    this.stateFormat = { internal: gl.RGBA32F, type: gl.FLOAT }
    this.pFlow = compileProgram(gl, QUAD_VS, FLOW_FS)
    this.pSim = compileProgram(gl, QUAD_VS, SIM_FS)
    this.pPart = compileProgram(gl, PART_VS, PART_FS)
    this.pImg = compileProgram(gl, QUAD_VS, IMAGE_FS)
    this.vao = gl.createVertexArray()
    gl.bindVertexArray(this.vao)
    this.quad = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    for (let i = 0; i < 2; i++) {
      const t = this.makeTex(gl.RGBA8, this.flowW, this.flowH, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.LINEAR)
      const fb = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
      this.flowTex.push(t)
      this.flowFb.push(fb)
    }
    this.clearFlow()
  }
  makeTex(internal, w, h, format, type, data, filter) {
    const gl = this.gl
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }
  clearFlow() {
    const gl = this.gl
    for (const fb of this.flowFb) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.viewport(0, 0, this.flowW, this.flowH)
      gl.clearColor(128 / 255, 128 / 255, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.flowDirty = false
  }
  clearState() {
    const gl = this.gl
    for (const fb of this.stateFb) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.viewport(0, 0, TEX_W, this.texH)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.stateDirty = false
  }
  setImage(img) {
    if (this.destroyed || this.lost) return
    const gl = this.gl
    this.lastImage = img
    this.aspect = img.naturalWidth / img.naturalHeight || 2.5
    this.flowH = Math.max(32, Math.round(this.flowW / this.aspect))
    for (const t of this.flowTex) {
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.flowW, this.flowH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    }
    this.clearFlow()
    if (this.imgTex) gl.deleteTexture(this.imgTex)
    this.imgTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.imgTex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.buildParticles(img)
    this.ready = true
    if (this.opts.intro && !this.opts.reducedMotion) this.startIntro()
    this.wake()
  }
  buildParticles(img) {
    const gl = this.gl
    const baseGrid = this.lowPower ? 640 : 1000
    const gw = Math.round(baseGrid * Math.sqrt(clamp(this.opts.density, 0.15, 2)))
    const gh = Math.max(1, Math.round(gw / this.aspect))
    this.gridW = gw
    let data
    try {
      const c = document.createElement('canvas')
      c.width = gw
      c.height = gh
      const ctx = c.getContext('2d', { willReadFrequently: true })
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, 0, 0, gw, gh)
      data = ctx.getImageData(0, 0, gw, gh).data
    } catch {
      throw new Error('Image is not CORS-readable')
    }
    let transparent = 0
    for (let i = 3; i < data.length; i += 4 * 7) if (data[i] < 250) transparent++
    this.alphaMode = transparent > data.length / (4 * 7) / 20
    if (this.opts.imgBg) this.imgBg = this.opts.imgBg
    else if (!this.alphaMode) {
      let r = 0, g = 0, b = 0, n = 0
      const pw = Math.max(2, Math.round(gw * 0.012))
      for (const [cx, cy] of [[0, 0], [gw - pw, 0], [0, gh - pw], [gw - pw, gh - pw]]) {
        for (let y = cy; y < cy + pw; y++)
          for (let x = cx; x < cx + pw; x++) {
            const i = (y * gw + x) * 4
            r += data[i]; g += data[i + 1]; b += data[i + 2]; n++
          }
      }
      this.imgBg = [r / n / 255, g / n / 255, b / n / 255]
    }
    const home = []
    const col = []
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = (y * gw + x) * 4
        const r = data[i] / 255
        const g = data[i + 1] / 255
        const b = data[i + 2] / 255
        if (this.alphaMode) {
          const a = data[i + 3] / 255
          if (a < 0.12) continue
          if (a < 0.5 && Math.random() > a * 2) continue
        } else {
          const dev = Math.hypot(r - this.imgBg[0], g - this.imgBg[1], b - this.imgBg[2])
          if (dev < 0.03) continue
          if (dev < 0.07 && Math.random() > (dev - 0.03) / 0.04) continue
        }
        const jx = (Math.random() - 0.5) * 0.6
        const jy = (Math.random() - 0.5) * 0.6
        home.push((x + 0.5 + jx) / gw, (y + 0.5 + jy) / gh, Math.random(), 0.85 + Math.random() * 0.3)
        col.push(data[i], data[i + 1], data[i + 2], 255)
      }
    }
    const n = home.length / 4
    this.n = n
    this.texH = Math.max(1, Math.ceil(n / TEX_W))
    const total = TEX_W * this.texH
    const homeArr = new Float32Array(total * 4)
    homeArr.set(home)
    const colArr = new Uint8Array(total * 4)
    colArr.set(col)
    for (const t of [this.homeTex, this.colTex, ...this.stateTex]) if (t) gl.deleteTexture(t)
    for (const f of this.stateFb) gl.deleteFramebuffer(f)
    this.stateTex = []
    this.stateFb = []
    this.homeTex = this.makeTex(gl.RGBA32F, TEX_W, this.texH, gl.RGBA, gl.FLOAT, homeArr, gl.NEAREST)
    this.colTex = this.makeTex(gl.RGBA8, TEX_W, this.texH, gl.RGBA, gl.UNSIGNED_BYTE, colArr, gl.NEAREST)
    for (let i = 0; i < 2; i++) {
      const t = this.makeTex(this.stateFormat.internal, TEX_W, this.texH, gl.RGBA, this.stateFormat.type, null, gl.NEAREST)
      const fb = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Float FBO incomplete')
      this.stateTex.push(t)
      this.stateFb.push(fb)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.homeData = homeArr
    this.clearState()
  }
  startIntro() {
    const gl = this.gl
    const home = this.homeData
    if (!home) return
    const w = this.rect.w > 10 ? this.rect.w : 1300
    const total = TEX_W * this.texH
    const st = new Float32Array(total * 4)
    for (let i = 0; i < this.n; i++) {
      const hx = home[i * 4] - 0.5
      const hy = home[i * 4 + 1] - 0.5
      const sd = home[i * 4 + 2]
      const ang = (Math.random() - 0.5) * 0.9 + (hx > 0 ? 0 : Math.PI)
      const dist = w * (0.04 + Math.random() * 0.14) * (0.5 + Math.abs(hx) * 1.4)
      st[i * 4] = Math.cos(ang) * dist + hx * w * 0.25 * sd
      st[i * 4 + 1] = Math.sin(ang) * dist * 0.55 + hy * 120 * (Math.random() - 0.5)
    }
    gl.bindTexture(gl.TEXTURE_2D, this.stateTex[this.stateIdx])
    gl.texImage2D(gl.TEXTURE_2D, 0, this.stateFormat.internal, TEX_W, this.texH, 0, gl.RGBA, gl.FLOAT, st)
    this.introT = 0
    this.stateDirty = true
  }
  setOptions(o) {
    const rebuild =
      (o.density !== undefined && o.density !== this.opts.density) ||
      (o.imgBg !== undefined && String(o.imgBg) !== String(this.opts.imgBg))
    this.opts = { ...this.opts, ...o }
    if (rebuild && this.ready && this.lastImage) {
      try { this.buildParticles(this.lastImage) } catch { this.onFail() }
    }
    this.wake()
  }
  resize(cssW, cssH, rect) {
    this.cssW = Math.max(1, cssW)
    this.cssH = Math.max(1, cssH)
    this.rect = rect
    let dpr = Math.min(window.devicePixelRatio || 1, this.lowPower ? 1.5 : 2)
    const px = this.cssW * this.cssH * dpr * dpr
    if (px > 4.5e6) dpr = Math.max(1, Math.sqrt(4.5e6 / (this.cssW * this.cssH)))
    const w = Math.round(this.cssW * dpr)
    const h = Math.round(this.cssH * dpr)
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    this.draw()
  }
  setVisible(v) {
    this.visible = v
    if (v) this.wake()
    else this.stop()
  }
  pointer(type, x, y, touch) {
    if (!this.opts.interactive || this.lost) return
    const now = performance.now()
    if (type === 'leave' || type === 'up') {
      if (touch) this.touchRelease = now + 260
      else this.presenceTarget = 0
      this.wake()
      return
    }
    if (this.mouse.x < -9000 || type === 'down') {
      this.mouse.x = this.prevMouse.x = x
      this.mouse.y = this.prevMouse.y = y
    }
    this.target.x = x
    this.target.y = y
    this.presenceTarget = 1
    this.lastInput = now
    this.settle = 0
    if (type === 'down') {
      this.burst = 1
      this.touchRelease = 0
    }
    this.wake()
  }
  wake() {
    if (!this.ready || this.running || !this.visible || this.destroyed || this.lost) {
      if (this.ready && !this.running) this.draw()
      return
    }
    this.running = true
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.frame)
  }
  stop() {
    this.running = false
    cancelAnimationFrame(this.raf)
  }
  radiusPx() {
    return this.opts.radius * clamp(this.rect.w / 1400, 0.6, 1.25)
  }
  strength() {
    return this.opts.strength * (this.opts.reducedMotion ? 0.5 : 1)
  }
  firstFrame() {
    if (this.onFirstFrame) {
      const cb = this.onFirstFrame
      this.onFirstFrame = null
      requestAnimationFrame(() => cb())
    }
  }
  stepFlow(dt) {
    const gl = this.gl
    const P = this.pFlow
    const dst = 1 - this.flowIdx
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.flowFb[dst])
    gl.viewport(0, 0, this.flowW, this.flowH)
    gl.disable(gl.BLEND)
    gl.useProgram(P.p)
    gl.bindVertexArray(this.vao)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.flowTex[this.flowIdx])
    gl.uniform1i(P.u.uPrev, 0)
    gl.uniform2f(P.u.uTexel, 1 / this.flowW, 1 / this.flowH)
    const r = this.rect
    gl.uniform2f(P.u.uMouse, (this.mouse.x - r.x) / r.w, (this.mouse.y - r.y) / r.h)
    gl.uniform2f(P.u.uVel, clamp(this.mvel.x / 40, -1, 1), clamp(this.mvel.y / 40, -1, 1))
    gl.uniform2f(P.u.uSize, r.w, r.h)
    gl.uniform1f(P.u.uRadius, this.radiusPx())
    gl.uniform1f(P.u.uPresence, Math.max(this.presence, this.burst))
    gl.uniform1f(P.u.uDecay, Math.pow(0.968, dt))
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    this.flowIdx = dst
    this.flowDirty = true
  }
  stepSim(dt) {
    if (!this.n) return
    const gl = this.gl
    const P = this.pSim
    const o = this.opts
    const r = this.rect
    const dst = 1 - this.stateIdx
    const intro = o.reducedMotion || !o.intro ? 0 : Math.pow(1 - this.introT, 2)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.stateFb[dst])
    gl.viewport(0, 0, TEX_W, this.texH)
    gl.disable(gl.BLEND)
    gl.useProgram(P.p)
    gl.bindVertexArray(this.vao)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.stateTex[this.stateIdx])
    gl.uniform1i(P.u.uState, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.homeTex)
    gl.uniform1i(P.u.uHome, 1)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.flowTex[this.flowIdx])
    gl.uniform1i(P.u.uFlow, 2)
    gl.uniform2f(P.u.uSize, r.w, r.h)
    gl.uniform2f(P.u.uMouse, this.mouse.x - r.x, this.mouse.y - r.y)
    gl.uniform1f(P.u.uRadius, this.radiusPx())
    gl.uniform1f(P.u.uPresence, Math.max(this.presence, this.burst))
    gl.uniform1f(P.u.uStrength, this.strength() * (1 + this.burst * 1.5))
    gl.uniform1f(P.u.uSpread, clamp(o.spread, 0, 2))
    gl.uniform1f(P.u.uTurb, clamp(o.turbulence, 0, 2) * (o.reducedMotion ? 0.3 : 1))
    gl.uniform1f(P.u.uReturn, clamp(o.returnSpeed, 0, 2))
    gl.uniform1f(P.u.uTime, this.time)
    gl.uniform1f(P.u.uDt, dt)
    gl.uniform1f(P.u.uIntro, intro)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    this.stateIdx = dst
    this.stateDirty = true
  }
  draw() {
    if (!this.ready || this.lost || this.destroyed) return
    const gl = this.gl
    const o = this.opts
    const r = this.rect
    const rm = o.reducedMotion
    const introVis = rm || !o.intro ? 1 : Math.pow(this.introT, 2.2)
    const base = o.ambient && !rm ? clamp(o.ambientIntensity, 0, 2) : 0
    const amb = base + this.flowing * 0.85 * clamp(o.liquid, 0, 2) * (rm ? 0.3 : 1)
    const rest = o.restStyle === 'particles' ? 1 : 0
    const [br, bg, bb] = o.bg
    const [ir, ig, ib] = this.imgBg
    const dpr = this.canvas.width / this.cssW
    const pres = Math.max(this.presence, this.burst)
    const mx = this.mouse.x - r.x
    const my = this.mouse.y - r.y
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.bindVertexArray(this.vao)
    gl.disable(gl.BLEND)
    const I = this.pImg
    gl.useProgram(I.p)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.imgTex)
    gl.uniform1i(I.u.uImg, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.flowTex[this.flowIdx])
    gl.uniform1i(I.u.uFlow, 1)
    gl.uniform2f(I.u.uRes, this.cssW, this.cssH)
    gl.uniform1f(I.u.uDpr, dpr)
    gl.uniform4f(I.u.uRect, r.x, r.y, r.w, r.h)
    gl.uniform3f(I.u.uBg, br, bg, bb)
    gl.uniform3f(I.u.uImgBg, ir, ig, ib)
    gl.uniform2f(I.u.uMouse, mx, my)
    gl.uniform1f(I.u.uPresence, pres)
    gl.uniform1f(I.u.uRadius, this.radiusPx())
    gl.uniform1f(I.u.uStrength, this.strength())
    gl.uniform1f(I.u.uTime, this.time)
    gl.uniform1f(I.u.uAmbient, amb)
    gl.uniform1f(I.u.uIntroVis, introVis)
    gl.uniform1f(I.u.uRest, rest)
    gl.uniform1f(I.u.uAlphaMode, this.alphaMode ? 1 : 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    if (!this.n || (!this.stateDirty && rest === 0 && introVis >= 1)) return
    const P = this.pPart
    gl.useProgram(P.p)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.stateTex[this.stateIdx])
    gl.uniform1i(P.u.uState, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.homeTex)
    gl.uniform1i(P.u.uHome, 1)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.colTex)
    gl.uniform1i(P.u.uCol, 2)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.flowTex[this.flowIdx])
    gl.uniform1i(P.u.uFlow, 3)
    gl.uniform1i(P.u.uTexW, TEX_W)
    gl.uniform4f(P.u.uRect, r.x, r.y, r.w, r.h)
    gl.uniform2f(P.u.uRes, this.cssW, this.cssH)
    gl.uniform2f(P.u.uMouse, mx, my)
    gl.uniform1f(P.u.uRadius, this.radiusPx())
    gl.uniform1f(P.u.uPresence, pres)
    const spacing = r.w / this.gridW
    gl.uniform1f(P.u.uDot, spacing * 1.45 * clamp(o.dotSize, 0.2, 3))
    gl.uniform1f(P.u.uTime, this.time)
    gl.uniform1f(P.u.uAmbient, amb)
    gl.uniform1f(P.u.uStreak, (o.streaks ? 1 : 0) * (0.45 + 0.55 * introVis))
    gl.uniform1f(P.u.uIntroVis, introVis)
    gl.uniform1f(P.u.uRest, rest)
    gl.uniform1f(P.u.uDpr, dpr)
    if (this.alphaMode) gl.uniform3f(P.u.uTint, 1, 1, 1)
    else {
      const tr = clamp(br / Math.max(ir, 0.001), 0.2, 2)
      const tg = clamp(bg / Math.max(ig, 0.001), 0.2, 2)
      const tb = clamp(bb / Math.max(ib, 0.001), 0.2, 2)
      gl.uniform3f(P.u.uTint, tr, tg, tb)
    }
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n)
    gl.disable(gl.BLEND)
  }
  destroy() {
    this.destroyed = true
    this.stop()
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    const gl = this.gl
    if (!this.lost) {
      gl.deleteBuffer(this.quad)
      gl.deleteVertexArray(this.vao)
      for (const t of [...this.flowTex, ...this.stateTex, this.imgTex, this.homeTex, this.colTex]) if (t) gl.deleteTexture(t)
      for (const f of [...this.flowFb, ...this.stateFb]) gl.deleteFramebuffer(f)
      for (const prog of [this.pFlow, this.pSim, this.pPart, this.pImg]) if (prog) gl.deleteProgram(prog.p)
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
const STAGE_ANGLE = 26.6
const STAGE_ANGLE_RAD = STAGE_ANGLE * Math.PI / 180
const STAGE_COS = Math.cos(STAGE_ANGLE_RAD)
const STAGE_SIN = Math.sin(STAGE_ANGLE_RAD)
const STAGE_SCALE = 1.25
function inverseRotatePoint(x, y, cx, cy) {
  const dx = x - cx
  const dy = y - cy
  const rx = dx * STAGE_COS + dy * STAGE_SIN
  const ry = -dx * STAGE_SIN + dy * STAGE_COS
  return [cx + rx / STAGE_SCALE, cy + ry / STAGE_SCALE]
}
function computeRect(w, h, aspect, band, p) {
  const scale = w >= 640 ? p.scale : p.mobileScale
  const rw = w * scale
  const rh = rw / aspect
  const cx = w / 2
  const cy = h / 2
  return { x: cx - rw / 2, y: cy - rh / 2, w: rw, h: rh }
}
const CSS = `
.sh-root{position:relative;width:100%;height:var(--sh-h);overflow:hidden;isolation:isolate;container-type:size;transition:background-color .6s ease,color .6s ease;background:var(--sh-bg);color:var(--sh-fg);font-family:var(--sh-body);-webkit-font-smoothing:antialiased;touch-action:pan-y;display:flex;flex-direction:column;box-sizing:border-box}
.sh-root *,.sh-root *::before,.sh-root *::after{box-sizing:border-box}
.sh-stage{position:absolute;inset:0;z-index:0;pointer-events:none;transform:rotate(26.6deg) scale(1.25);transform-origin:center center}
.sh-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;opacity:0;transition:opacity .5s ease}
.sh-fallback{position:absolute;display:block;max-width:none;user-select:none;-webkit-user-drag:none;transition:opacity .5s ease}
.sh-root[data-gl="on"] .sh-canvas{opacity:1}
.sh-root[data-gl="on"] .sh-fallback{opacity:0}
.sh-root[data-swap="1"] .sh-canvas{opacity:0;transition-duration:.25s}
.sh-root[data-swap="1"] .sh-fallback{opacity:0;transition-duration:.25s}
.sh-backdrop{position:absolute;left:50%;z-index:0;transform:translate(-50%,-50%);width:100%;text-align:center;white-space:nowrap;pointer-events:none;user-select:none;font-family:var(--sh-head);font-weight:900;letter-spacing:-.03em;line-height:.8;color:color-mix(in srgb,var(--sh-fg) 4%,transparent)}
.sh-nav{position:relative;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:24px;padding:26px clamp(20px,3.2cqw,48px) 0}
.sh-brand{display:inline-flex;align-items:center;color:inherit;text-decoration:none}
.sh-brand-logo{display:block;width:auto;height:32px;max-width:150px;object-fit:contain}
.sh-links{display:flex;align-items:center;gap:clamp(18px,2.4cqw,36px);list-style:none;margin:0;padding:0}
.sh-link{color:inherit;text-decoration:none;font-size:13.5px;letter-spacing:-.005em;opacity:.72;transition:opacity .2s}
.sh-link:hover{opacity:1}
.sh-theme{display:inline-grid;place-items:center;width:34px;height:34px;padding:0;border-radius:50%;cursor:pointer;color:inherit;background:transparent;border:1px solid color-mix(in srgb,var(--sh-fg) 22%,transparent);transition:background .25s,color .25s}
.sh-theme:hover{background:var(--sh-fg);color:var(--sh-bg)}
.sh-theme:focus-visible{outline:2px solid var(--sh-fg);outline-offset:4px}
.sh-navcta{color:inherit;text-decoration:none;font-size:13.5px;padding:8px 14px;border:1px solid color-mix(in srgb,var(--sh-fg) 22%,transparent);border-radius:999px;transition:background .25s,color .25s}
.sh-navcta:hover{background:var(--sh-fg);color:var(--sh-bg)}
.sh-mobile-menu{display:none}
.sh-menu-toggle{display:inline-grid;place-items:center;width:40px;height:40px;padding:0;border:1px solid color-mix(in srgb,var(--sh-fg) 22%,transparent);border-radius:50%;color:inherit;background:transparent;cursor:pointer}
.sh-menu-toggle svg{width:18px;height:18px}
.sh-menu-toggle:focus-visible,.sh-drawer-close:focus-visible{outline:2px solid var(--sh-fg);outline-offset:4px}
.sh-drawer-layer{position:absolute;inset:0;z-index:10;pointer-events:none}
.sh-drawer-layer[data-open="true"]{pointer-events:auto}
.sh-drawer-scrim{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;background:rgba(9,9,11,.3);opacity:0;visibility:hidden;transition:opacity .28s ease,visibility 0s linear .28s}
.sh-drawer-layer[data-open="true"] .sh-drawer-scrim{opacity:1;visibility:visible;transition:opacity .28s ease}
.sh-drawer{position:absolute;z-index:2;top:0;right:0;display:flex;flex-direction:column;width:min(88%,380px);height:100%;padding:clamp(24px,6vw,36px);background:var(--sh-bg);color:var(--sh-fg);box-shadow:-18px 0 50px rgba(0,0,0,.12);transform:translateX(101%);visibility:hidden;transition:transform .36s cubic-bezier(.2,.7,.2,1),visibility 0s linear .36s;will-change:transform}
.sh-drawer-layer[data-open="true"] .sh-drawer{transform:translateX(0);visibility:visible;transition:transform .36s cubic-bezier(.2,.7,.2,1),visibility 0s}
.sh-drawer-head{display:flex;align-items:center;justify-content:space-between;gap:20px;padding-bottom:24px;border-bottom:1px solid color-mix(in srgb,var(--sh-fg) 12%,transparent)}
.sh-drawer-title{margin:0;font-size:12px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;opacity:.55}
.sh-drawer-close{display:inline-grid;place-items:center;width:38px;height:38px;padding:0;border:1px solid color-mix(in srgb,var(--sh-fg) 22%,transparent);border-radius:50%;color:inherit;background:transparent;cursor:pointer}
.sh-drawer-close svg{width:17px;height:17px}
.sh-drawer-links{display:flex;flex-direction:column;gap:0;margin:12px 0 0;padding:0;list-style:none}
.sh-drawer-link{display:block;padding:18px 0;border-bottom:1px solid color-mix(in srgb,var(--sh-fg) 10%,transparent);color:inherit;text-decoration:none;font-size:clamp(20px,5vw,26px);letter-spacing:-.035em;transition:opacity .2s}
.sh-drawer-link:hover{opacity:.6}
.sh-hint{position:absolute;z-index:1;transform:translate(-50%,0);display:flex;align-items:center;gap:10px;white-space:nowrap;font-size:11px;letter-spacing:.14em;text-transform:uppercase;opacity:.5;pointer-events:none;transition:opacity .8s ease}
.sh-hint::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor;animation:sh-pulse 2.4s ease-in-out infinite}
.sh-root[data-touched="1"] .sh-hint{opacity:0}
@keyframes sh-pulse{0%,100%{transform:scale(.6);opacity:.45}50%{transform:scale(1);opacity:1}}
.sh-spacer{flex:1 1 auto;min-height:0}
.sh-content{position:relative;z-index:2;display:grid;grid-template-columns:minmax(0,1.7fr) minmax(0,1fr);align-items:end;gap:clamp(24px,4cqw,72px);padding:0 clamp(20px,3.2cqw,48px) clamp(28px,3.4cqw,52px)}
.sh-eyebrow{font-size:12px;letter-spacing:.12em;text-transform:uppercase;opacity:.62;margin:0 0 clamp(14px,1.6cqw,22px);display:flex;align-items:center;gap:12px}
.sh-eyebrow::before{content:"";width:28px;height:1px;background:currentColor;opacity:.7}
.sh-h1{font-family:var(--sh-head);font-weight:500;font-size:clamp(40px,min(6.6cqw,11.5cqh),124px);line-height:.92;letter-spacing:-.045em;margin:0;text-wrap:balance}
.sh-h1 .sh-line{display:block}
.sh-accent{font-family:var(--sh-accent);font-style:italic;font-weight:400;letter-spacing:-.02em;color:var(--sh-acc)}
.sh-aside{max-width:400px;justify-self:end;padding-bottom:.6em}
.sh-body{font-size:clamp(15px,1.1cqw,17px);line-height:1.5;letter-spacing:-.01em;margin:0 0 26px;opacity:.78;text-wrap:pretty}
.sh-ctas{display:flex;flex-wrap:wrap;align-items:center;gap:22px}
.sh-btn{display:inline-flex;align-items:center;gap:10px;height:46px;padding:0 22px;border-radius:999px;background:var(--sh-fg);color:var(--sh-bg);text-decoration:none;font-size:14.5px;font-weight:500;letter-spacing:-.01em;transition:transform .3s cubic-bezier(.2,.7,.2,1),opacity .2s}
.sh-btn:hover{transform:translateY(-1px)}
.sh-btn svg,.sh-txt svg{transition:transform .3s cubic-bezier(.2,.7,.2,1)}
.sh-btn:hover svg,.sh-txt:hover svg{transform:translateX(3px)}
.sh-txt{display:inline-flex;align-items:center;gap:8px;color:inherit;text-decoration:none;font-size:14.5px;font-weight:500;letter-spacing:-.01em;padding:4px 0;border-bottom:1px solid color-mix(in srgb,var(--sh-fg) 30%,transparent)}
.sh-root a:focus-visible{outline:2px solid var(--sh-fg);outline-offset:4px}
.sh-credit{position:absolute;z-index:2;right:clamp(20px,3.2cqw,48px);bottom:10px;font-size:10px;letter-spacing:.06em;color:inherit;opacity:.38;text-decoration:none}
.sh-credit:hover{opacity:.8}
@container (max-width:1023px){.sh-content{grid-template-columns:1fr;gap:28px}.sh-aside{justify-self:start;max-width:520px;padding-bottom:0}.sh-h1{font-size:clamp(40px,min(9.5cqw,9cqh),96px)}}
@container (max-width:767px){.sh-links li:not(.sh-keep){display:none}.sh-mobile-menu{display:flex}}
@container (max-width:639px){.sh-nav{padding-top:20px}.sh-stage{transform:translate(-3%,-25%) rotate(26.6deg) scale(1.25)}.sh-h1{font-size:clamp(34px,min(11.5cqw,6.2cqh),52px);line-height:.92}.sh-eyebrow{display:none}.sh-body{font-size:14px;line-height:1.42;margin-bottom:12px}.sh-ctas{gap:14px}.sh-btn{height:44px}.sh-content{padding-bottom:16px;transform:translateY(-15svh)}.sh-credit{right:auto;left:50%;transform:translateX(-50%)}}
@media (prefers-reduced-motion:reduce){.sh-hint::before{animation:none}.sh-canvas,.sh-fallback,.sh-btn,.sh-btn svg,.sh-txt svg{transition:none}.sh-drawer-scrim,.sh-drawer{transition:none}}
`
const SunIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.3" />
    <path d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M3.2 12.8l1.1-1.1M11.7 4.3l1.1-1.1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
)
const MoonIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M13.6 10.1A5.9 5.9 0 0 1 5.9 2.4a5.9 5.9 0 1 0 7.7 7.7Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
)
const Arrow = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
    <path d="M2 7h10M8 3l4 4-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
let fontsInjected = false
function injectFonts() {
  if (fontsInjected || typeof document === 'undefined') return
  fontsInjected = true
  const id = 'sh-fonts'
  if (document.getElementById(id)) return
  const l = document.createElement('link')
  l.id = id
  l.rel = 'stylesheet'
  l.href = 'https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Instrument+Serif:ital@0;1&display=swap'
  document.head.appendChild(l)
}
function renderHeadline(text, accent) {
  const lines = text.split('\n')
  return lines.map((line, li) => {
    let content = line
    const a = accent && accent.trim()
    if (a) {
      const idx = line.indexOf(a)
      if (idx >= 0) {
        content = (
          <>
            {line.slice(0, idx)}
            <span className="sh-accent">{a}</span>
            {line.slice(idx + a.length)}
          </>
        )
      }
    }
    return (
      <span className="sh-line" key={li}>{content}</span>
    )
  })
}
const DEFAULTS = {
  imageAlt: 'Parakh Forensic Neural Verification System',
  imageBackground: '#ffffff',
  brand: 'Parakh',
  navLinks: [
    { label: 'About', href: '#about' },
    { label: 'Services', href: '#services' },
    { label: 'Capabilities', href: '#capabilities' },
    { label: 'Team', href: '#mnm' },
  ],
  navCta: { label: 'Log In', href: '#login' },
  eyebrow: 'Forensic Neural Verification — MnM Developers',
  headline: 'Detecting Synthetic Realities.\nRestoring Digital Trust.',
  headlineAccent: 'Restoring Digital Trust.',
  body: 'Forensic-grade neural verification engineered to expose deepfakes and facial manipulation in real time — safeguarding visual authenticity.',
  primaryCta: { label: 'Run Analysis', href: '#services' },
  secondaryCta: { label: 'Learn more', href: '#capabilities' },
  hint: 'Move across the image',
  hintTouch: 'Touch the image',
  background: '#ffffff',
  darkBackground: '#09090b',
  textColor: '#09090b',
  accentColor: '#09090b',
  headingFont: "'Plus Jakarta Sans', 'Helvetica Neue', Arial, sans-serif",
  accentFont: "'Instrument Serif', 'Times New Roman', serif",
  bodyFont: "'Plus Jakarta Sans', 'Helvetica Neue', Arial, sans-serif",
}
export default function SculptureHero(props) {
  const {
    src,
    darkSrc,
    mobileSrc,
    mobileDarkSrc,
    imageAlt = DEFAULTS.imageAlt,
    imageBackground = DEFAULTS.imageBackground,
    brand = DEFAULTS.brand,
    navLinks = DEFAULTS.navLinks,
    navCta = DEFAULTS.navCta,
    showNav = true,
    eyebrow = DEFAULTS.eyebrow,
    headline = DEFAULTS.headline,
    headlineAccent = DEFAULTS.headlineAccent,
    body = DEFAULTS.body,
    primaryCta = DEFAULTS.primaryCta,
    secondaryCta = DEFAULTS.secondaryCta,
    hint = DEFAULTS.hint,
    hintTouch = DEFAULTS.hintTouch,
    background: lightBackground = DEFAULTS.background,
    darkBackground = DEFAULTS.darkBackground,
    theme = 'light',
    themeToggle = false,
    textColor = DEFAULTS.textColor,
    accentColor = DEFAULTS.accentColor,
    headingFont = DEFAULTS.headingFont,
    accentFont = DEFAULTS.accentFont,
    bodyFont = DEFAULTS.bodyFont,
    loadFonts = true,
    sculptureScale = 1,
    mobileSculptureScale = 1,
    sculptureX = 0,
    sculptureY = 0,
    interactive = true,
    strength = 1,
    radius = 220,
    particleDensity = 1,
    particleSpread = 1,
    dotSize = 1,
    turbulence = 1,
    liquid = 1,
    streaks = true,
    restStyle = 'image',
    returnSpeed = 1,
    ambient = false,
    ambientIntensity = 1,
    speed = 1,
    intro = true,
    height = '100svh',
    backdropText = '',
    backdropScale = 1,
    showCredit = false,
    className,
    style,
  } = props
  const activeLightSrc = src || '/9a82cb59be1bfde59855b79d7a565e487155a89f4d52eac74dcc10e267b2b6d1.webp'
  const activeDarkSrc = darkSrc || activeLightSrc
  const rootRef = React.useRef(null)
  const stageRef = React.useRef(null)
  const imgRef = React.useRef(null)
  const hintRef = React.useRef(null)
  const navRef = React.useRef(null)
  const contentRef = React.useRef(null)
  const backdropRef = React.useRef(null)
  const engineRef = React.useRef(null)
  const aspectRef = React.useRef(1)
  const [isTouch, setIsTouch] = React.useState(false)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const menuButtonRef = React.useRef(null)
  const menuCloseRef = React.useRef(null)
  const menuPanelRef = React.useRef(null)
  const closeMenu = React.useCallback(() => {
    setMenuOpen(false)
    menuButtonRef.current?.focus({ preventScroll: true })
  }, [])
  const layout = React.useRef({ scale: sculptureScale, mobileScale: mobileSculptureScale, x: sculptureX, y: sculptureY, backdropScale })
  layout.current = {
    scale: clamp(sculptureScale, 0.3, 3),
    mobileScale: clamp(mobileSculptureScale, 0.3, 3),
    x: sculptureX,
    y: sculptureY,
    backdropScale: clamp(backdropScale, 0.3, 3),
  }
  const [mode, setMode] = React.useState(theme)
  React.useEffect(() => setMode(theme), [theme])
  const background = mode === 'dark' ? darkBackground : lightBackground
  const bgRgb = React.useMemo(() => hexToRgb(background, [1, 1, 1]), [background])
  const darkBg = bgRgb[0] * 0.2126 + bgRgb[1] * 0.7152 + bgRgb[2] * 0.0722 < 0.45
  const fg = textColor || (darkBg ? '#F1EFEA' : DEFAULTS.textColor)
  const acc = accentColor || fg
  const imgBgRgb = React.useMemo(
    () => (imageBackground ? hexToRgb(imageBackground, [1, 1, 1]) : null),
    [imageBackground]
  )
  const [isMobile, setIsMobile] = React.useState(false)
  const mobileRef = React.useRef(false)
  const activeSrc =
    (isMobile && mode === 'dark' && (mobileDarkSrc || activeDarkSrc)) ||
    (isMobile && mode === 'light' && (mobileSrc || activeLightSrc)) ||
    (mode === 'dark' && activeDarkSrc) ||
    activeLightSrc
  React.useEffect(() => {
    if (!menuOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    menuCloseRef.current?.focus({ preventScroll: true })
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMenu()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = menuPanelRef.current?.querySelectorAll('a[href],button:not([disabled])')
      if (!focusable?.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen, closeMenu])
  const engineOpts = (rm) => ({
    interactive,
    strength: clamp(strength, 0, 2),
    radius: clamp(radius, 40, 600),
    density: clamp(particleDensity, 0.15, 2),
    dotSize: clamp(dotSize, 0.2, 3),
    spread: clamp(particleSpread, 0, 2),
    turbulence: clamp(turbulence, 0, 2),
    liquid: clamp(liquid, 0, 2),
    streaks,
    restStyle,
    returnSpeed: clamp(returnSpeed, 0, 2),
    ambient,
    ambientIntensity: clamp(ambientIntensity, 0, 2),
    speed: clamp(speed, 0.25, 3),
    intro,
    reducedMotion: rm,
    bg: bgRgb,
    imgBg: imgBgRgb,
  })
  const optsRef = React.useRef(engineOpts)
  optsRef.current = engineOpts
  React.useEffect(() => { if (loadFonts) injectFonts() }, [loadFonts])
  const relayout = React.useCallback(() => {
    const root = rootRef.current
    if (!root) return
    const w = root.clientWidth
    const h = root.clientHeight
    const mob = w < 640
    if (mob !== mobileRef.current) {
      mobileRef.current = mob
      setIsMobile(mob)
    }
    const nav = navRef.current
    const content = contentRef.current
    const band = {
      top: nav ? nav.offsetTop + nav.offsetHeight + 8 : 16,
      bottom: content ? content.offsetTop - 8 : h,
    }
    if (mob && aspectRef.current < 1.3 && content) band.bottom += content.offsetHeight * 0.3
    const rect = computeRect(w, h, aspectRef.current, band, layout.current)
    const bd = backdropRef.current
    if (bd) {
      const chars = Math.max(1, (bd.textContent || '').length)
      const bScale = layout.current.backdropScale || 1
      bd.style.fontSize = Math.max(28, (w * (mob ? 0.84 : 0.98) * bScale) / (chars * 0.58)) + 'px'
      bd.style.top = (band.top + band.bottom) / 2 - (mob ? h * 0.12 : 0) + 'px'
    }
    const img = imgRef.current
    if (img) {
      img.style.left = rect.x + 'px'
      img.style.top = rect.y + 'px'
      img.style.width = rect.w + 'px'
      img.style.height = rect.h + 'px'
    }
    const hintEl = hintRef.current
    if (hintEl) {
      hintEl.style.display = mob && aspectRef.current < 1.3 ? 'none' : ''
      hintEl.style.left = clamp(rect.x + rect.w / 2, 80, w - 80) + 'px'
      hintEl.style.top = Math.min(rect.y + rect.h * 0.95, band.bottom - 20) + 'px'
    }
    engineRef.current?.resize(w, h, rect)
  }, [])
  React.useEffect(() => {
    const root = rootRef.current
    const stage = stageRef.current
    if (!root || !stage) return
    const canvas = document.createElement('canvas')
    canvas.className = 'sh-canvas'
    stage.appendChild(canvas)
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const coarse = window.matchMedia('(hover: none), (pointer: coarse)')
    setIsTouch(coarse.matches)
    let engine = null
    const fail = () => { root.dataset.gl = 'off' }
    try {
      engine = new LiquidEngine(canvas, optsRef.current(mq.matches), fail)
      engineRef.current = engine
    } catch (err) {
      console.warn('[SculptureHero] WebGL init failed:', err?.message)
      fail()
    }
    const ro = new ResizeObserver(() => relayout())
    ro.observe(root)
    if (navRef.current) ro.observe(navRef.current)
    if (contentRef.current) ro.observe(contentRef.current)
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) engine?.setVisible(e.isIntersecting && !document.hidden)
    })
    io.observe(root)
    const onVis = () => engine?.setVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVis)
    const onMq = () => engine?.setOptions({ reducedMotion: mq.matches })
    mq.addEventListener?.('change', onMq)
    const pos = (e) => {
      const b = root.getBoundingClientRect()
      const rawX = e.clientX - b.left
      const rawY = e.clientY - b.top
      return inverseRotatePoint(rawX, rawY, b.width / 2, b.height / 2)
    }
    let touched = false
    const markTouched = () => {
      if (!touched) { touched = true; root.dataset.touched = '1' }
    }
    const onMove = (e) => {
      const [x, y] = pos(e)
      const touch = e.pointerType === 'touch'
      if (touch && e.buttons === 0 && e.pressure === 0) return
      engine?.pointer('move', x, y, touch)
      markTouched()
    }
    const onDown = (e) => {
      const [x, y] = pos(e)
      engine?.pointer('down', x, y, e.pointerType === 'touch')
      markTouched()
    }
    const onUp = (e) => {
      const [x, y] = pos(e)
      engine?.pointer('up', x, y, e.pointerType === 'touch')
    }
    const onLeave = (e) => {
      const [x, y] = pos(e)
      engine?.pointer('leave', x, y, e.pointerType === 'touch')
    }
    root.addEventListener('pointermove', onMove, { passive: true })
    root.addEventListener('pointerdown', onDown, { passive: true })
    root.addEventListener('pointerup', onUp, { passive: true })
    root.addEventListener('pointercancel', onUp, { passive: true })
    root.addEventListener('pointerleave', onLeave, { passive: true })
    return () => {
      ro.disconnect()
      io.disconnect()
      document.removeEventListener('visibilitychange', onVis)
      mq.removeEventListener?.('change', onMq)
      root.removeEventListener('pointermove', onMove)
      root.removeEventListener('pointerdown', onDown)
      root.removeEventListener('pointerup', onUp)
      root.removeEventListener('pointercancel', onUp)
      root.removeEventListener('pointerleave', onLeave)
      engine?.destroy()
      engineRef.current = null
      canvas.remove()
      delete root.dataset.gl
    }
  }, [relayout])
  React.useEffect(() => {
    const root = rootRef.current
    const engine = engineRef.current
    if (!root) return
    let cancelled = false
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.decoding = 'async'
    const swapping = root.dataset.gl === 'on'
    if (swapping) root.dataset.swap = '1'
    image.onload = () => {
      if (cancelled) return
      aspectRef.current = image.naturalWidth / image.naturalHeight || aspectRef.current
      relayout()
      if (engine && root.dataset.gl !== 'off') {
        try {
          engine.onFirstFrame = () => {
            if (cancelled) return
            root.dataset.gl = 'on'
            delete root.dataset.swap
          }
          engine.setImage(image)
          relayout()
        } catch (err) {
          console.warn('[SculptureHero] setImage failed:', err?.message)
          root.dataset.gl = 'off'
        }
      } else delete root.dataset.swap
    }
    image.onerror = () => { delete root.dataset.swap }
    const t = window.setTimeout(() => (image.src = activeSrc), swapping ? 280 : 0)
    return () => {
      cancelled = true
      window.clearTimeout(t)
      image.onload = null
      image.onerror = null
    }
  }, [activeSrc, relayout])
  React.useEffect(() => {
    const e = engineRef.current
    if (!e) return
    const rm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    e.setOptions(optsRef.current(rm))
  }, [interactive, strength, radius, particleDensity, dotSize, particleSpread, turbulence, liquid, streaks, restStyle, returnSpeed, ambient, ambientIntensity, speed, intro, bgRgb, imgBgRgb])
  React.useEffect(() => { relayout() }, [sculptureScale, mobileSculptureScale, sculptureX, sculptureY, backdropScale, relayout])
  const vars = {
    '--sh-bg': background,
    '--sh-fg': fg,
    '--sh-acc': acc,
    '--sh-head': headingFont,
    '--sh-accent': accentFont,
    '--sh-body': bodyFont,
    '--sh-h': height,
  }
  const hintText = isTouch ? hintTouch : hint
  return (
    <section ref={rootRef} className={'sh-root' + (className ? ' ' + className : '')} style={{ ...vars, ...style }}>
      <style>{CSS}</style>
      {backdropText ? (
        <div ref={backdropRef} className="sh-backdrop" aria-hidden="true">{backdropText}</div>
      ) : null}
      <div ref={stageRef} className="sh-stage" aria-hidden="true">
        <img ref={imgRef} className="sh-fallback" src={activeSrc} alt="" crossOrigin="anonymous" draggable={false} />
      </div>
      <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{imageAlt}</span>
      {showNav && (
        <>
          <nav ref={navRef} className="sh-nav" aria-label="Primary">
            <a className="sh-brand" href="#" aria-label={brand}>
              <img className="sh-brand-logo" src="/assets/brand-logo.png" alt={brand} />
            </a>
            <ul className="sh-links">
              {navLinks.map((l, i) => (
                <li key={i}><a className="sh-link" href={l.href}>{l.label}</a></li>
              ))}
              {themeToggle && (
                <li className="sh-keep">
                  <button type="button" className="sh-theme" aria-label={mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} onClick={() => setMode((m) => (m === 'dark' ? 'light' : 'dark'))}>
                    {mode === 'dark' ? <SunIcon /> : <MoonIcon />}
                  </button>
                </li>
              )}
              {navCta && navCta.label && (
                <li className="sh-keep">
                  <a className="sh-navcta" href={navCta.href}>{navCta.label}</a>
                </li>
              )}
              <li className="sh-keep sh-mobile-menu">
                <button
                  ref={menuButtonRef}
                  type="button"
                  className="sh-menu-toggle"
                  aria-label="Open navigation menu"
                  aria-expanded={menuOpen}
                  aria-hidden={menuOpen || undefined}
                  tabIndex={menuOpen ? -1 : 0}
                  aria-controls="sh-navigation-drawer"
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    {menuOpen ? <><path d="m6 6 12 12" /><path d="M18 6 6 18" /></> : <><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></>}
                  </svg>
                </button>
              </li>
            </ul>
          </nav>
          <div className="sh-drawer-layer" data-open={menuOpen ? 'true' : 'false'}>
            <button
              type="button"
              className="sh-drawer-scrim"
              aria-label="Close navigation menu"
              aria-hidden={!menuOpen}
              tabIndex={menuOpen ? 0 : -1}
              onClick={closeMenu}
            />
            <aside
              ref={menuPanelRef}
              id="sh-navigation-drawer"
              className="sh-drawer"
              role="dialog"
              aria-modal={menuOpen || undefined}
              aria-hidden={!menuOpen}
              aria-label="Website navigation"
              inert={!menuOpen}
            >
              <div className="sh-drawer-head">
                <p className="sh-drawer-title">Navigation</p>
                <button
                  ref={menuCloseRef}
                  type="button"
                  className="sh-drawer-close"
                  aria-label="Close navigation menu"
                  onClick={closeMenu}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="m6 6 12 12" />
                    <path d="M18 6 6 18" />
                  </svg>
                </button>
              </div>
              <ul className="sh-drawer-links">
                {navLinks.map((link, index) => (
                  <li key={`${link.href}-${index}`}>
                    <a className="sh-drawer-link" href={link.href} onClick={() => setMenuOpen(false)}>
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </aside>
          </div>
        </>
      )}
      {interactive && hintText ? (
        <div ref={hintRef} className="sh-hint" aria-hidden="true">{hintText}</div>
      ) : null}
      <div className="sh-spacer" />
      <div ref={contentRef} className="sh-content">
        <div>
          {eyebrow ? <p className="sh-eyebrow">{eyebrow}</p> : null}
          <h1 className="sh-h1">{renderHeadline(headline, headlineAccent)}</h1>
        </div>
        <div className="sh-aside">
          {body ? <p className="sh-body">{body}</p> : null}
          <div className="sh-ctas">
            {primaryCta && primaryCta.label ? (
              <a className="sh-btn" href={primaryCta.href}>{primaryCta.label}<Arrow /></a>
            ) : null}
            {secondaryCta && secondaryCta.label ? (
              <a className="sh-txt" href={secondaryCta.href}>{secondaryCta.label}<Arrow /></a>
            ) : null}
          </div>
        </div>
      </div>
      {showCredit && (
        <a className="sh-credit" href="https://guglielmogiannattasio.it" target="_blank" rel="noopener">by guglielmogiannattasio.it</a>
      )}
    </section>
  )
}
