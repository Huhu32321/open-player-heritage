/**
 * Low-poly Long Room: oak stacks (books only in the first bays, as during the current
 * redevelopment), a barrel-vaulted ceiling with a gallery rail, marble busts, display cases,
 * a hanging globe, and glowing clue markers. First-person camera at eye height.
 */
import * as THREE from "three";
import { CLUES, HALL, OBSTACLES, type Clue } from "./world.ts";

const EYE = 1.6;

function bookTexture(filled: boolean, seed: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const g = c.getContext("2d")!;
  g.fillStyle = "#4a2f1c";
  g.fillRect(0, 0, 256, 512);
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const shelves = 9;
  for (let i = 0; i < shelves; i++) {
    const y0 = (i * 512) / shelves;
    g.fillStyle = "#2c1a0f";
    g.fillRect(0, y0 + 512 / shelves - 6, 256, 6);
    if (!filled && r() > 0.12) continue;
    let x = 4;
    while (x < 250) {
      const w = 5 + r() * 9;
      const h = 512 / shelves - 10 - r() * 14;
      const tone = [
        [92, 48, 30], [118, 84, 52], [70, 40, 28], [140, 110, 70], [60, 52, 40], [104, 30, 24],
      ][Math.floor(r() * 6)];
      g.fillStyle = `rgb(${tone.map((t) => Math.round(t * (0.8 + r() * 0.4))).join(",")})`;
      g.fillRect(x, y0 + 512 / shelves - 6 - h, w - 1, h);
      x += w;
      if (!filled && r() > 0.7) break;
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function globeTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#1d4f8a";
  g.fillRect(0, 0, 512, 256);
  let s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) {
    g.fillStyle = r() > 0.25 ? "#3f7d4a" : "#b9a36a";
    g.beginPath();
    g.ellipse(r() * 512, 40 + r() * 176, 8 + r() * 40, 6 + r() * 22, r() * 3, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = "rgba(255,255,255,0.55)";
  for (let i = 0; i < 40; i++) g.fillRect(r() * 512, r() * 256, 20 + r() * 60, 3 + r() * 5);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Scene3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly floor: THREE.Mesh;
  readonly markers = new Map<number, THREE.Mesh>();
  private clickables: THREE.Object3D[] = [];
  private globe!: THREE.Mesh;
  pitch = -0.05;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.append(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.1, 120);
    this.scene.background = new THREE.Color("#1b130d");
    this.scene.fog = new THREE.Fog("#1b130d", 18, 70);

    this.scene.add(new THREE.HemisphereLight("#fff1dc", "#3a2616", 1.1));
    const sun = new THREE.DirectionalLight("#ffe2b8", 1.1);
    sun.position.set(20, 30, 10);
    this.scene.add(sun);
    for (let x = 8; x < 64; x += 16) {
      const p = new THREE.PointLight("#ffd29a", 18, 26, 1.6);
      p.position.set(x, 6, 0);
      this.scene.add(p);
    }

    const L = HALL.x1 - HALL.x0, W = HALL.z1 - HALL.z0;
    const wood = new THREE.MeshStandardMaterial({ color: "#6b4a2f", roughness: 0.8 });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(L, W), new THREE.MeshStandardMaterial({ color: "#8a6a4a", roughness: 0.9 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.set(L / 2, 0, 0);
    this.scene.add(this.floor);
    // carpet runner down the aisle
    const run = new THREE.Mesh(new THREE.PlaneGeometry(L - 2, 2.2), new THREE.MeshStandardMaterial({ color: "#5a2a22", roughness: 1 }));
    run.rotation.x = -Math.PI / 2;
    run.position.set(L / 2, 0.01, 0);
    this.scene.add(run);

    // side walls and end walls
    const wallMat = new THREE.MeshStandardMaterial({ color: "#3e2a1b", roughness: 0.9 });
    for (const z of [HALL.z0, HALL.z1]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(L, 9), wallMat);
      w.position.set(L / 2, 4.5, z);
      w.rotation.y = z < 0 ? 0 : Math.PI;
      this.scene.add(w);
    }
    for (const x of [HALL.x0, HALL.x1]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(W, 15), wallMat);
      w.position.set(x, 7.5, 0);
      w.rotation.y = x === 0 ? Math.PI / 2 : -Math.PI / 2;
      this.scene.add(w);
    }
    // barrel vault (half cylinder along x) + ribs
    const vault = new THREE.Mesh(
      new THREE.CylinderGeometry(W / 2, W / 2, L, 32, 1, true, 0, Math.PI),
      new THREE.MeshStandardMaterial({ color: "#8c6a48", roughness: 0.85, side: THREE.BackSide }),
    );
    vault.rotation.z = Math.PI / 2;
    vault.position.set(L / 2, 9, 0);
    this.scene.add(vault);
    const ribMat = new THREE.MeshStandardMaterial({ color: "#4b311f" });
    for (let x = 4; x < L; x += 4) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(W / 2 - 0.05, 0.08, 6, 24, Math.PI), ribMat);
      rib.rotation.y = Math.PI / 2;
      rib.position.set(x, 9, 0);
      this.scene.add(rib);
    }
    // gallery rail
    for (const s of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(L, 0.12, 0.12), ribMat);
      rail.position.set(L / 2, 8.4, s * 2.95);
      this.scene.add(rail);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(L, 0.15, 3), wood);
      deck.position.set(L / 2, 7.6, s * 4.5);
      this.scene.add(deck);
    }

    // stacks, busts, cases
    const marble = new THREE.MeshStandardMaterial({ color: "#e9e4da", roughness: 0.45 });
    const stone = new THREE.MeshStandardMaterial({ color: "#7c7266", roughness: 0.7 });
    let n = 0;
    for (const b of OBSTACLES) {
      const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
      if (b.kind === "stack") {
        const filled = cx < 13;
        const mats = [wood, wood, wood, wood, wood, wood].map((m, i) => (i === 0 || i === 1 ? new THREE.MeshStandardMaterial({ map: bookTexture(filled, ++n * 97), roughness: 0.9 }) : m));
        const m = new THREE.Mesh(new THREE.BoxGeometry(b.x1 - b.x0, b.h, b.z1 - b.z0), mats);
        m.position.set(cx, b.h / 2, cz);
        this.scene.add(m);
        // book faces also along the bay walls
        const back = new THREE.Mesh(new THREE.PlaneGeometry(3.4, b.h), new THREE.MeshStandardMaterial({ map: bookTexture(filled, ++n * 131), roughness: 0.9 }));
        back.position.set(cx + 2, b.h / 2, Math.sign(cz) * 5.98);
        back.rotation.y = cz < 0 ? 0 : Math.PI;
        if (cx + 2 < HALL.x1) this.scene.add(back);
      } else if (b.kind === "pedestal") {
        const ped = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 0.6), stone);
        ped.position.set(cx, 0.6, cz);
        const shoulders = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.32, 0.35, 12), marble);
        shoulders.position.set(cx, 1.38, cz);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), marble);
        head.position.set(cx, 1.72, cz);
        head.scale.set(1, 1.2, 1);
        this.scene.add(ped, shoulders, head);
      } else if (b.kind === "case") {
        const table = new THREE.Mesh(new THREE.BoxGeometry(b.x1 - b.x0, 0.9, b.z1 - b.z0), wood);
        table.position.set(cx, 0.45, cz);
        const glass = new THREE.Mesh(
          new THREE.BoxGeometry(b.x1 - b.x0, 0.6, b.z1 - b.z0),
          new THREE.MeshStandardMaterial({ color: "#cfe6ff", transparent: true, opacity: 0.25, roughness: 0.1 }),
        );
        glass.position.set(cx, 1.2, cz);
        this.scene.add(table, glass);
      }
    }
    // the harp inside the far case
    const harp = CLUES.find((c) => c.id === 10)!;
    const brass = new THREE.MeshStandardMaterial({ color: "#a07a3c", metalness: 0.5, roughness: 0.4 });
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.5), brass);
    pillar.position.set(harp.x - 0.1, 1.2, harp.z);
    const neck = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.025, 6, 12, Math.PI * 0.8), brass);
    neck.position.set(harp.x, 1.38, harp.z);
    this.scene.add(pillar, neck);

    // the globe
    this.globe = new THREE.Mesh(
      new THREE.SphereGeometry(2.6, 48, 32),
      new THREE.MeshStandardMaterial({ map: globeTexture(), emissive: "#33507a", emissiveIntensity: 0.6, roughness: 0.6 }),
    );
    this.globe.position.set(31.5, 6.2, 0);
    this.scene.add(this.globe);

    // clue markers
    for (const c of CLUES) this.addMarker(c);

    this.resize();
    new ResizeObserver(() => this.resize()).observe(host);
  }

  private addMarker(c: Clue) {
    const y = c.kind === "bust" ? 2.35 : c.kind === "case" ? 1.9 : 1.4;
    if (c.kind === "plaque") {
      const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 1.0), new THREE.MeshStandardMaterial({ color: "#2c1a0f" }));
      stand.position.set(c.x, 0.5, c.z);
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 0.04), new THREE.MeshStandardMaterial({ color: "#d9c79d" }));
      board.position.set(c.x, 1.05, c.z);
      board.rotation.x = -0.5;
      board.lookAt(c.x - (Math.abs(c.z) > 1 ? 0 : 1), 1.05, Math.abs(c.z) > 1 ? 0 : c.z);
      board.userData.clue = c.id;
      this.scene.add(stand, board);
      this.clickables.push(board);
    }
    const m = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.16),
      new THREE.MeshStandardMaterial({ color: "#ffc857", emissive: "#ff9f1c", emissiveIntensity: 1.4 }),
    );
    m.position.set(c.x, y, c.z);
    m.userData.clue = c.id;
    m.userData.baseY = y;
    // larger invisible hit area
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.55), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData.clue = c.id;
    m.add(hit);
    this.scene.add(m);
    this.markers.set(c.id, m);
    this.clickables.push(m, hit);
  }

  setFound(id: number) {
    const m = this.markers.get(id);
    if (!m) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    mat.color.set("#9fe3b5");
    mat.emissive.set("#1f8a5b");
    mat.emissiveIntensity = 0.5;
  }

  resetMarkers() {
    for (const [, m] of this.markers) {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.color.set("#ffc857");
      mat.emissive.set("#ff9f1c");
      mat.emissiveIntensity = 1.4;
    }
  }

  setPose(x: number, z: number, yaw: number) {
    this.camera.position.set(x, EYE, z);
    const d = new THREE.Vector3(Math.cos(yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.sin(yaw) * Math.cos(this.pitch));
    this.camera.lookAt(this.camera.position.clone().add(d));
  }

  /** What is under a screen point: a clue id, a floor point, or nothing. */
  pick(clientX: number, clientY: number): { clue?: number; floor?: { x: number; z: number } } {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObjects([...this.clickables, this.floor], false);
    for (const h of hits) {
      if (h.object.userData.clue) return { clue: h.object.userData.clue };
      if (h.object === this.floor) return { floor: { x: h.point.x, z: h.point.z } };
    }
    return {};
  }

  render(time: number) {
    for (const [, m] of this.markers) {
      m.position.y = m.userData.baseY + Math.sin(time * 2 + m.position.x) * 0.06;
      m.rotation.y = time;
    }
    this.globe.rotation.y = time * 0.05;
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
