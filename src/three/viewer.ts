import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/** Cena 3D que só desenha quando algo muda: não consome processador nem bateria parada. */
export class Viewer {
  scene = new THREE.Scene(); camera: THREE.PerspectiveCamera; controls: OrbitControls; root = new THREE.Group();
  onPick?: (object: THREE.Object3D | null, instance: number | undefined) => void;
  /** Escolha pelo ponto na tela, para marcadores de tamanho fixo. Devolve true quando encontrou. */
  pickAt?: (x: number, y: number) => boolean; onHover?: (x: number, y: number) => void;
  /** Faixa à esquerda coberta por painel, em pixels: a cena é centralizada no que sobra. */
  inset: () => number = () => 0;
  /** Último enquadramento, refeito quando a área muda, até a pessoa mover a câmera. */
  private last: [THREE.Box3, THREE.Vector3] | null = null;
  private renderer: THREE.WebGLRenderer; private queued = 0; private ro: ResizeObserver; private down = [0, 0];
  constructor(el: HTMLElement, wide = false) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, logarithmicDepthBuffer: wide });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene.background = new THREE.Color('#e9eef3');
    this.camera = new THREE.PerspectiveCamera(45, 1, wide ? 1 : 0.5, wide ? 3e6 : 60000);
    const sun = new THREE.DirectionalLight('#ffffff', 2.2); sun.position.set(60, 120, 80);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#93a1ad', 2), sun, this.root);
    const c = this.renderer.domElement; c.style.display = 'block'; c.style.touchAction = 'none'; el.append(c);
    this.controls = new OrbitControls(this.camera, c); this.controls.maxPolarAngle = Math.PI / 2 - 0.02; this.controls.addEventListener('change', this.draw); this.controls.addEventListener('start', () => { this.last = null; });
    c.addEventListener('pointerdown', (e) => { this.down = [e.clientX, e.clientY]; });
    c.addEventListener('pointerup', (e) => { if (Math.hypot(e.clientX - this.down[0], e.clientY - this.down[1]) < 5) this.pick(e); });
    c.addEventListener('pointermove', (e) => { if (!e.buttons && this.onHover) { const r = c.getBoundingClientRect(); this.onHover(e.clientX - r.left, e.clientY - r.top); } });
    this.ro = new ResizeObserver(() => { const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; this.renderer.setSize(w, h); this.camera.aspect = w / h; const x = this.inset(); if (x) this.camera.setViewOffset(w, h, -x / 2, 0, w, h); else this.camera.clearViewOffset(); this.camera.updateProjectionMatrix(); if (this.last) this.fit(...this.last); this.draw(); }); this.ro.observe(el);
  }
  draw = () => { if (!this.queued) this.queued = requestAnimationFrame(() => { this.queued = 0; this.renderer.render(this.scene, this.camera); }); };
  private pick(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect(); if (this.pickAt?.(e.clientX - r.left, e.clientY - r.top)) return; const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.intersectObjects(this.root.children, true).find((h) => h.object.userData.pick);
    this.onPick?.(hit?.object ?? null, hit?.instanceId);
  }
  /** Posição do ponto na tela, em pixels, ou null se está fora da vista. */
  screen(p: THREE.Vector3): [number, number] | null { const v = p.clone().project(this.camera); const c = this.renderer.domElement; return v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05 ? null : [((v.x + 1) / 2) * c.clientWidth, ((1 - v.y) / 2) * c.clientHeight]; }
  clear() { this.root.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); for (const x of [m.material].flat()) { (x as THREE.MeshBasicMaterial | undefined)?.map?.dispose(); x?.dispose(); } }); this.root.clear(); }
  /** Enquadra a caixa vista de cima e de lado. */
  fit(box: THREE.Box3, dir = new THREE.Vector3(0.7, 0.55, 1)) {
    this.last = [box.clone(), dir.clone()]; const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3()); const n = dir.clone().normalize(); const left = this.inset() / (this.renderer.domElement.clientWidth || 1);
    let d = Math.max(size.length() / 2, 5) / Math.sin((this.camera.fov * Math.PI) / 360);
    // Aproxima ou afasta até os cantos da caixa ocuparem a área livre, com folga.
    for (let k = 0; k < 6; k++) {
      this.camera.position.copy(c).addScaledVector(n, d); this.camera.lookAt(c); this.camera.updateMatrixWorld(); let m = 0;
      for (let q = 0; q < 8; q++) { const v = new THREE.Vector3(q & 1 ? box.max.x : box.min.x, q & 2 ? box.max.y : box.min.y, q & 4 ? box.max.z : box.min.z).project(this.camera); m = Math.max(m, Math.abs(v.x - left) / (1 - left), Math.abs(v.y)); if (v.z > 1 && d < size.length() / 2) m = 2; }
      d *= Math.min(2, Math.max(0.4, m / 0.86));
    }
    this.controls.target.copy(c); this.camera.position.copy(c).addScaledVector(n, d); this.controls.update(); this.draw();
  }
  dispose() { cancelAnimationFrame(this.queued); this.ro.disconnect(); this.controls.dispose(); this.clear(); this.renderer.dispose(); this.renderer.domElement.remove(); }
}

export function label(text: string, height: number, color = '#1a1f2e') {
  const c = document.createElement('canvas'), x = c.getContext('2d')!; const font = '600 44px system-ui, sans-serif'; x.font = font;
  c.width = Math.ceil(x.measureText(text).width) + 28; c.height = 64; x.font = font; x.fillStyle = 'rgba(255,255,255,.88)'; x.beginPath(); x.roundRect(0, 0, c.width, 64, 10); x.fill(); x.fillStyle = color; x.textBaseline = 'middle'; x.fillText(text, 14, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false })); s.scale.set((height * c.width) / 64, height, 1); s.renderOrder = 5; return s;
}
