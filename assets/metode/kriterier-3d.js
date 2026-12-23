// Sølvmodellen ved "Tre kriterier. Ét mål." på /metode.
// Modellen (Time, Savings, Growth) løftes én gruppe ad gangen ved hover eller fokus.
// Indtil model og lys er klar, eller hvis WebGL mangler, vises metoder-silver.webp.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

const box = document.getElementById("crit-model");
const GROUPS = ["Time", "Savings", "Growth"];        // Spar tid, Spar penge, Øg omsætningen
const UP_MS = 240, DOWN_MS = 280;
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

if (box) {
  let started = false;
  const start = () => { if (!started) { started = true; load(); } };
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); start(); }
    }, { rootMargin: "400px 0px" });
    io.observe(box);
  } else {
    start();
  }
}

async function load() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch (e) {
    return; // Ingen WebGL: stillbilledet bliver stående
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.24;
  renderer.setClearColor(0x000000, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  let gltf, hdr;
  try {
    [gltf, hdr] = await Promise.all([
      new GLTFLoader().loadAsync("/assets/metode/metoder-silver.glb"),
      new HDRLoader().loadAsync("/assets/metode/vanta-studio.hdr"),
    ]);
  } catch (e) {
    renderer.dispose();
    return;
  }

  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const scene = new THREE.Scene();
  scene.add(gltf.scene);
  scene.environment = hdr;            // Sølvet spejler lyset, baggrunden forbliver sort
  const camera = gltf.cameras[0];
  gltf.scene.updateMatrixWorld(true);

  const state = GROUPS.map((name) => {
    const g = gltf.scene.getObjectByName(name);
    return g && { g, y0: g.position.y, lift: g.userData.hoverLift ?? 0.14, v: 0, from: 0, to: 0, t0: 0, dur: 0, ease: easeOut, target: 0 };
  });

  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  box.insertBefore(canvas, box.querySelector(".crit-model-zones"));

  const render = () => renderer.render(scene, camera);
  const resize = () => {
    const w = box.clientWidth;
    if (!w) return;
    renderer.setSize(w, Math.round((w * 15) / 43), false);
    render();
  };

  // ---------- Løft ----------
  let raf = 0;
  function tick(now) {
    raf = 0;
    let busy = false;
    for (const s of state) {
      if (!s || s.v === s.to) continue;
      const t = Math.min(1, (now - s.t0) / s.dur);
      s.v = s.from + (s.to - s.from) * s.ease(t);
      if (t >= 1) s.v = s.to; else busy = true;
      s.g.position.y = s.y0 + s.v * s.lift;
    }
    render();
    if (busy) raf = requestAnimationFrame(tick);
  }
  function go(i, up) {
    const s = state[i];
    if (!s || reduce.matches) return;
    const to = up ? 1 : 0;
    if (s.target === to) return;
    s.target = to;
    s.from = s.v;                      // Afbryd fra den aktuelle position
    s.to = to;
    s.t0 = performance.now();
    s.dur = up ? UP_MS : DOWN_MS;
    s.ease = up ? easeOut : easeInOut;
    if (!raf) raf = requestAnimationFrame(tick);
  }

  // Objektet er løftet, så længe dets kriterie er foldet ud (styres af scriptet i metode.html)
  document.addEventListener("crit-toggle", (e) => go(e.detail.i, e.detail.open));

  // Hover kun over selve objektet: stråler mod uret, mønterne og søjlerne.
  // Et løftet objekt testes i sin hvileposition, så det ikke blinker i kanten.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let hovered = -1, pointer = null, queued = false;
  function setHover(i) {
    if (i === hovered) return;
    if (hovered >= 0 && window.critHover) window.critHover(hovered, false);
    hovered = i;
    if (i >= 0 && window.critHover) window.critHover(i, true);
    box.style.cursor = i >= 0 ? "pointer" : "";
  }
  function pick() {
    queued = false;
    if (!pointer) return setHover(-1);
    const r = canvas.getBoundingClientRect();
    ndc.set(((pointer.x - r.left) / r.width) * 2 - 1, -((pointer.y - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    let hit = -1;
    state.forEach((s, i) => {
      if (!s || hit !== -1) return;
      const d = s.v * s.lift;
      ray.ray.origin.y += d;
      if (ray.intersectObject(s.g, true).length) hit = i;
      ray.ray.origin.y -= d;
    });
    setHover(hit);
  }
  box.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    pointer = { x: e.clientX, y: e.clientY };
    if (!queued) { queued = true; requestAnimationFrame(pick); }
  });
  box.addEventListener("pointerleave", () => { pointer = null; setHover(-1); });
  document.querySelectorAll("#kriterier .crit").forEach((c, i) => { if (c.classList.contains("open")) go(i, true); });

  // Første 3D-billede vises først, når lyset er på plads
  resize();
  requestAnimationFrame(() => box.classList.add("ready"));
  if ("ResizeObserver" in window) new ResizeObserver(resize).observe(box);
  else window.addEventListener("resize", resize);
}
