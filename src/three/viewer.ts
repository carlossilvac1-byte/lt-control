import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/** Cena 3D que só desenha quando algo muda: não consome processador nem bateria parada. */
export class Viewer {
  scene = new THREE.Scene(); camera: THREE.PerspectiveCamera; controls: OrbitControls; root = new THREE.Group();
  onPick?: (object: THREE.Object3D | null, instance: number | undefined) => void;
  private renderer: THREE.WebGLRenderer; private queued = 0; private ro: ResizeObserver; private down = [0, 0];
  constructor(el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene.background = new THREE.Color('#e9eef3');
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 60000);
    const sun = new THREE.DirectionalLight('#ffffff', 2.2); sun.position.set(60, 120, 80);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#93a1ad', 2), sun, this.root);
    const c = this.renderer.domElement; c.style.display = 'block'; c.style.touchAction = 'none'; el.append(c);
    this.controls = new OrbitControls(this.camera, c); this.controls.maxPolarAngle = Math.PI / 2 - 0.02; this.controls.addEventListener('change', this.draw);
    c.addEventListener('pointerdown', (e) => { this.down = [e.clientX, e.clientY]; });
    c.addEventListener('pointerup', (e) => { if (Math.hypot(e.clientX - this.down[0], e.clientY - this.down[1]) < 5) this.pick(e); });
    this.ro = new ResizeObserver(() => { const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.draw(); }); this.ro.observe(el);
  }
  draw = () => { if (!this.queued) this.queued = requestAnimationFrame(() => { this.queued = 0; this.renderer.render(this.scene, this.camera); }); };
  private pick(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect(); const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.intersectObjects(this.root.children, true).find((h) => h.object.userData.pick);
    this.onPick?.(hit?.object ?? null, hit?.instanceId);
  }
  clear() { this.root.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); for (const x of [m.material].flat()) { (x as THREE.MeshBasicMaterial | undefined)?.map?.dispose(); x?.dispose(); } }); this.root.clear(); }
  /** Enquadra a caixa vista de cima e de lado. */
  fit(box: THREE.Box3, dir = new THREE.Vector3(0.7, 0.55, 1)) {
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3()); const r = Math.max(size.length() / 2, 5);
    const d = r / Math.sin((this.camera.fov * Math.PI) / 360) / Math.min(1, this.camera.aspect);
    this.controls.target.copy(c); this.camera.position.copy(c).add(dir.normalize().multiplyScalar(d)); this.controls.update(); this.draw();
  }
  dispose() { cancelAnimationFrame(this.queued); this.ro.disconnect(); this.controls.dispose(); this.clear(); this.renderer.dispose(); this.renderer.domElement.remove(); }
}

export function label(text: string, height: number, color = '#1a1f2e') {
  const c = document.createElement('canvas'), x = c.getContext('2d')!; const font = '600 44px system-ui, sans-serif'; x.font = font;
  c.width = Math.ceil(x.measureText(text).width) + 28; c.height = 64; x.font = font; x.fillStyle = 'rgba(255,255,255,.88)'; x.beginPath(); x.roundRect(0, 0, c.width, 64, 10); x.fill(); x.fillStyle = color; x.textBaseline = 'middle'; x.fillText(text, 14, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false })); s.scale.set((height * c.width) / 64, height, 1); s.renderOrder = 5; return s;
}
