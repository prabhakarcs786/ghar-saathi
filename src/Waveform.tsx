import { useEffect, useRef } from 'react'
import * as THREE from 'three'

const strands = 98
const segments = 240
const tau = Math.PI * 2

function heightAt(along: number, strand: number, time: number) {
  const envelope = Math.pow(Math.max(0, Math.sin(Math.PI * along)), 0.82)
  const motion = 0.19 * Math.sin(time * 0.31)
  const spine = Math.sin(along * tau * 1.55 - 1.34 + motion + strand * 0.84)
  const fold = Math.sin(along * tau * 2.65 + 1.34 - motion - strand * 1.13)
  return envelope * (spine * 0.39 + fold * 0.23 + strand * 0.21 * Math.cos(along * 8 + time * 0.13))
}

function fallback(canvas: HTMLCanvasElement, active: React.RefObject<boolean>) {
  const context = canvas.getContext('2d')
  if (!context) return () => {}
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0, last = -100, time = 0
  function paint(timestamp: number) {
    if (!context) return
    if (timestamp - last >= 32 || reduced.matches) {
      time += active.current ? 0.095 : 0.043
      last = timestamp
      const width = canvas.clientWidth, height = canvas.clientHeight
      const ratio = Math.min(devicePixelRatio || 1, 1.5)
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio)
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, width, height)
      const gradient = context.createLinearGradient(0, 0, width, height * 0.3)
      gradient.addColorStop(0, 'rgba(33,199,142,.16)'); gradient.addColorStop(0.29, 'rgba(131,255,171,.83)'); gradient.addColorStop(0.59, 'rgba(59,239,193,.7)'); gradient.addColorStop(0.81, 'rgba(130,235,255,.85)'); gradient.addColorStop(1, 'rgba(41,184,186,.22)')
      context.strokeStyle = gradient; context.lineWidth = 0.75
      for (let row = 0; row <= strands; row++) {
        const strand = row / strands * 2 - 1
        context.beginPath()
        for (let column = 0; column <= segments; column++) {
          const along = column / segments
          const pointX = (along * 1.06 - 0.03) * width
          const pointY = (0.5 - heightAt(along, strand, time) * 0.63) * height
          if (column === 0) context.moveTo(pointX, pointY); else context.lineTo(pointX, pointY)
        }
        context.stroke()
      }
    }
    if (!reduced.matches) frame = requestAnimationFrame(paint)
  }
  const redraw = () => { cancelAnimationFrame(frame); paint(performance.now()) }
  const observer = new ResizeObserver(redraw)
  observer.observe(canvas); reduced.addEventListener('change', redraw); redraw()
  return () => { observer.disconnect(); reduced.removeEventListener('change', redraw); cancelAnimationFrame(frame) }
}

export function Waveform({ active, paused = false }: { active: boolean; paused?: boolean }) {
  const mount = useRef<HTMLDivElement>(null)
  const activity = useRef(active)
  const hold = useRef(paused)
  const wake = useRef<() => void>(() => {})
  useEffect(() => { activity.current = active }, [active])
  useEffect(() => { hold.current = paused; wake.current() }, [paused])
  useEffect(() => {
    const holder = mount.current
    if (!holder) return
    const canvas = document.createElement('canvas')
    holder.append(canvas)
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' }) }
    catch {
      canvas.remove()
      const alternate = document.createElement('canvas'); holder.append(alternate)
      const stop = fallback(alternate, activity)
      return () => { stop(); alternate.remove() }
    }
    renderer.setClearColor(0x000000, 0)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
    camera.position.z = 2
    const points: number[] = []
    for (let row = 0; row <= strands; row++) {
      const strand = row / strands * 2 - 1
      for (let col = 0; col < segments; col++) points.push(col / segments, strand, 0, (col + 1) / segments, strand, 0)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    const material = new THREE.ShaderMaterial({
      uniforms: { elapsed: { value: 0 } }, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform float elapsed; varying float along; varying float strand;
        void main(){ along=position.x; strand=position.y;
          float env=pow(max(0.0,sin(3.14159*along)),0.82);
          float motion=0.19*sin(elapsed*0.31);
          float spine=sin(along*9.7389-1.34+motion+strand*0.84);
          float fold=sin(along*16.6504+1.34-motion-strand*1.13);
          float wave=env*(spine*0.39+fold*0.23+strand*0.21*cos(along*8.0+elapsed*0.13));
          gl_Position=projectionMatrix*modelViewMatrix*vec4(along*2.12-1.06,wave*1.26,strand*0.08,1.0);
        }`,
      fragmentShader: `varying float along; varying float strand;
        void main(){
          vec3 green=mix(vec3(0.06,0.70,0.39),vec3(0.58,1.0,0.56),smoothstep(0.05,0.34,along));
          vec3 color=mix(green,vec3(0.15,0.95,0.72),smoothstep(0.34,0.56,along));
          color=mix(color,vec3(0.37,0.86,1.0),smoothstep(0.58,0.84,along));
          float edge=0.45+0.55*pow(max(0.0,sin(3.14159*along)),0.65);
          float grain=0.61+0.21*sin(strand*53.0)+0.13*cos(strand*13.0+along*13.0);
          gl_FragColor=vec4(color,edge*grain*0.84);
        }`,
    })
    const mesh = new THREE.LineSegments(geometry, material); mesh.frustumCulled = false; scene.add(mesh)
    let frame = 0, last = -100, visible = true
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const draw = (stamp: number) => {
      if (stamp - last >= 31 && visible) {
        material.uniforms.elapsed.value += activity.current ? 0.095 : 0.043
        renderer.render(scene, camera); last = stamp
      }
      if (visible && !reduced.matches && !hold.current) frame = requestAnimationFrame(draw)
    }
    const restart = () => { cancelAnimationFrame(frame); last = -100; if (visible) draw(performance.now()) }
    wake.current = restart
    const resize = new ResizeObserver(() => { renderer.setSize(holder.clientWidth, holder.clientHeight, false); restart() })
    const intersection = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; restart() })
    resize.observe(holder); intersection.observe(holder); reduced.addEventListener('change', restart)
    return () => {
      wake.current = () => {}
      resize.disconnect(); intersection.disconnect(); reduced.removeEventListener('change', restart); cancelAnimationFrame(frame)
      geometry.dispose(); material.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove()
    }
  }, [])
  return <div className="waveform" aria-hidden="true" ref={mount} />
}