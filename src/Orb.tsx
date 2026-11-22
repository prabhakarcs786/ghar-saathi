import { useEffect, useRef } from 'react'
import * as THREE from 'three'

// 3D simplex noise by Ashima Arts / Stefan Gustavson (MIT).
const noise = `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);
  const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));
  vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);
  vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy);
  vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;
  vec3 x2=x0-i2+C.yyy;
  vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;
  vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);
  vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;
  vec4 y=y_*ns.x+ns.yyyy;
  vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);
  vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;
  vec4 s1=floor(b1)*2.0+1.0;
  vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;
  vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);
  vec3 p1=vec3(a0.zw,h.y);
  vec3 p2=vec3(a1.xy,h.z);
  vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);
  m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`

const sphereVertex = `
uniform float uTime; uniform float uAmp; uniform vec2 uPointer;
varying vec3 vNormal; varying vec3 vView; varying float vNoise;
${noise}
float displace(vec3 p){
  float n = snoise(p*0.72 + vec3(uTime*0.14, uTime*0.10, -uTime*0.08));
  float d = snoise(p*1.6 - vec3(uTime*0.18));
  float pull = max(dot(normalize(p).xy, uPointer), 0.0) * 0.08;
  return n*uAmp + d*uAmp*0.18 + pull;
}
void main(){
  vec3 n = normalize(position);
  vec3 t = normalize(abs(n.y) > 0.98 ? cross(n, vec3(1.0,0.0,0.0)) : cross(n, vec3(0.0,1.0,0.0)));
  vec3 b = normalize(cross(n, t));
  float r = length(position);
  vec3 p0 = position + n*displace(position);
  vec3 q1 = normalize(position + t*0.012)*r; vec3 p1 = q1 + normalize(q1)*displace(q1);
  vec3 q2 = normalize(position + b*0.012)*r; vec3 p2 = q2 + normalize(q2)*displace(q2);
  vNormal = normalize(normalMatrix * normalize(cross(p1 - p0, p2 - p0)));
  vNoise = snoise(position*0.72 + vec3(uTime*0.14, uTime*0.10, -uTime*0.08));
  vec4 mv = modelViewMatrix * vec4(p0, 1.0);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`

const sphereFragment = `
uniform float uTime;
varying vec3 vNormal; varying vec3 vView; varying float vNoise;
void main(){
  vec3 n = normalize(vNormal); vec3 v = normalize(vView);
  float facing = max(dot(n, v), 0.0);
  float fres = pow(1.0 - facing, 2.6);
  vec3 deep = vec3(0.02, 0.20, 0.17);
  vec3 emerald = vec3(0.06, 0.62, 0.46);
  vec3 mint = vec3(0.62, 1.0, 0.80);
  vec3 cyan = vec3(0.36, 0.86, 1.0);
  float t = clamp(vNoise*0.5 + 0.5, 0.0, 1.0);
  vec3 color = mix(deep, emerald, smoothstep(0.1, 0.9, t) * 0.75 + n.y * 0.15 + 0.1);
  color += emerald * pow(facing, 3.0) * 0.35;
  vec3 iris = 0.5 + 0.5*cos(6.2831*(vec3(0.0, 0.12, 0.26) + fres*0.8 + vNoise*0.25 + uTime*0.03));
  color = mix(color, mix(mint, cyan, iris.b) * (0.8 + iris.g*0.3), fres*0.85);
  vec3 light = normalize(vec3(-0.5, 0.7, 0.6));
  float diffuse = max(dot(n, light), 0.0);
  vec3 h = normalize(light + v);
  float spec = pow(max(dot(n, h), 0.0), 90.0);
  color *= 0.72 + diffuse*0.42;
  color += vec3(0.85, 1.0, 0.95) * spec * 0.55 + fres*0.22*cyan;
  gl_FragColor = vec4(color, 1.0);
}`

const dustVertex = `
attribute float aSeed;
uniform float uTime; uniform float uPixel;
varying float vAlpha;
void main(){
  vec3 p = position;
  float a = uTime*0.06*(0.5 + aSeed);
  p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = (1.1 + aSeed*2.4) * uPixel * (7.0 / -mv.z);
  vAlpha = 0.3 + 0.7*abs(sin(uTime*0.9 + aSeed*37.0));
  gl_Position = projectionMatrix * mv;
}`

const dustFragment = `
varying float vAlpha;
void main(){
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float glow = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(mix(vec3(0.55, 1.0, 0.8), vec3(0.5, 0.9, 1.0), vAlpha) * glow, glow * vAlpha * 0.85);
}`

export function Orb({ energy = 0, paused = false, className = '' }: { energy?: number; paused?: boolean; className?: string }) {
  const mount = useRef<HTMLDivElement>(null)
  const level = useRef(energy)
  const hold = useRef(paused)
  const wake = useRef<() => void>(() => {})
  useEffect(() => { level.current = energy }, [energy])
  useEffect(() => { hold.current = paused; wake.current() }, [paused])
  useEffect(() => {
    const holder = mount.current
    if (!holder) return
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' }) }
    catch { holder.classList.add('orb-fallback'); return }
    holder.append(renderer.domElement)
    const ratio = Math.min(window.devicePixelRatio || 1, 1.75)
    renderer.setPixelRatio(ratio); renderer.setClearColor(0x000000, 0)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50)
    camera.position.z = 7
    const shared = { uTime: { value: 0 } }
    const sphereUniforms = { ...shared, uAmp: { value: 0.2 }, uPointer: { value: new THREE.Vector2() } }
    const sphereGeometry = new THREE.IcosahedronGeometry(1.3, 36)
    const sphereMaterial = new THREE.ShaderMaterial({ uniforms: sphereUniforms, vertexShader: sphereVertex, fragmentShader: sphereFragment })
    const sphere = new THREE.Mesh(sphereGeometry, sphereMaterial)

    const count = 1600
    const positions = new Float32Array(count * 3)
    const seeds = new Float32Array(count)
    for (let index = 0; index < count; index++) {
      const ring = index < count * 0.72
      const angle = Math.random() * Math.PI * 2
      const radius = ring ? 1.85 + Math.pow(Math.random(), 1.6) * 0.95 : 1.6 + Math.random() * 1.6
      const lift = ring ? (Math.random() - 0.5) * 0.12 : (Math.random() - 0.5) * 3.2
      positions.set([Math.cos(angle) * radius, lift, Math.sin(angle) * radius], index * 3)
      seeds[index] = Math.random()
    }
    const dustGeometry = new THREE.BufferGeometry()
    dustGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    dustGeometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    const dustMaterial = new THREE.ShaderMaterial({ uniforms: { ...shared, uPixel: { value: ratio } }, vertexShader: dustVertex, fragmentShader: dustFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
    const dust = new THREE.Points(dustGeometry, dustMaterial)
    dust.rotation.set(1.18, 0, 0.32)

    const group = new THREE.Group()
    group.add(sphere, dust); scene.add(group)

    const pointer = new THREE.Vector2(), target = new THREE.Vector2()
    const move = (event: PointerEvent) => {
      const box = holder.getBoundingClientRect()
      target.set(Math.max(-1, Math.min(1, (event.clientX - box.left) / box.width * 2 - 1)), Math.max(-1, Math.min(1, -((event.clientY - box.top) / box.height * 2 - 1))))
    }
    window.addEventListener('pointermove', move, { passive: true })

    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, visible = true, last = performance.now()
    const render = (now: number) => {
      const delta = Math.min((now - last) / 1000, 0.05); last = now
      const still = reduced.matches || hold.current
      const motion = still ? 0 : 1
      shared.uTime.value += delta * (0.9 + level.current * 1.4) * motion
      pointer.lerp(target, 0.05)
      sphereUniforms.uPointer.value.copy(pointer)
      sphereUniforms.uAmp.value = 0.13 + level.current * 0.1 + Math.sin(shared.uTime.value * 1.3) * 0.015
      group.rotation.y += (pointer.x * 0.35 - group.rotation.y) * 0.04 + 0.0015 * motion
      group.rotation.x += (-pointer.y * 0.22 - group.rotation.x) * 0.04
      renderer.render(scene, camera)
      if (visible && !still) frame = requestAnimationFrame(render)
    }
    const restart = () => { cancelAnimationFrame(frame); last = performance.now(); if (visible) frame = requestAnimationFrame(render) }
    wake.current = restart
    const resize = new ResizeObserver(() => {
      const width = holder.clientWidth, height = holder.clientHeight
      if (!width || !height) return
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.position.z = width / height < 1 ? 7 / Math.max(width / height, 0.62) : 7
      camera.updateProjectionMatrix(); restart()
    })
    const intersection = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; restart() })
    resize.observe(holder); intersection.observe(holder); reduced.addEventListener('change', restart)
    return () => {
      wake.current = () => {}
      cancelAnimationFrame(frame); resize.disconnect(); intersection.disconnect(); reduced.removeEventListener('change', restart)
      window.removeEventListener('pointermove', move)
      sphereGeometry.dispose(); sphereMaterial.dispose(); dustGeometry.dispose(); dustMaterial.dispose()
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()
    }
  }, [])
  return <div className={'orb ' + className} aria-hidden="true" ref={mount} />
}
