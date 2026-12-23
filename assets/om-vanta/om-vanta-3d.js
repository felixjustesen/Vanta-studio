// Om Vanta: sølvskulpturen står fast i midten bag indholdet. Mens man scroller ned ad hele siden,
// følger kameraet (Vanta_Camera) klippet Vanta_Orbit, så bladet og ringen samles til Vantas logo.
// Pladsholder: om-vanta-start.webp. Ved reduceret bevægelse eller fejl: om-vanta-logo.webp.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

const bg = document.querySelector(".ov-bg");
const still = bg && bg.querySelector("img");
const LOGO = "/assets/om-vanta/om-vanta-logo.webp";
const END = 0.94; // logoet er færdigt lidt før bunden og står det sidste stykke ned mod footeren
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

function showLogo() {
  bg.classList.remove("ready");
  still.src = LOGO;
}

// Fremdrift 0 til 1 lineært over hele sidens scrollhøjde
let maxScroll = 1;
function measure() {
  maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
}
function progress() {
  return THREE.MathUtils.clamp(window.scrollY / (maxScroll * END), 0, 1);
}

async function start() {
  measure();
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch (e) {
    return showLogo();
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.24;
  renderer.setClearColor(0x000000, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  let gltf, hdr;
  try {
    [gltf, hdr] = await Promise.all([
      new GLTFLoader().loadAsync("/assets/om-vanta/om-vanta.glb"),
      new HDRLoader().loadAsync("/assets/om-vanta/om-vanta.hdr"),
    ]);
  } catch (e) {
    renderer.dispose();
    return showLogo();
  }

  const scene = new THREE.Scene();
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = hdr; // Om-Vanta.hdr giver sølvet dets spejlinger
  scene.add(gltf.scene);

  const camera = gltf.scene.getObjectByName("Vanta_Camera");
  const clip = THREE.AnimationClip.findByName(gltf.animations, "Vanta_Orbit");
  if (!camera || !clip) { renderer.dispose(); return showLogo(); }
  const mixer = new THREE.AnimationMixer(gltf.scene);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  action.paused = true;

  let shown = -1;
  function vis(p) {
    shown = p;
    action.time = clip.duration * THREE.MathUtils.clamp(p, 0, 1);
    mixer.update(0);
    renderer.render(scene, camera);
  }
  function size() {
    const w = bg.clientWidth;
    if (w) renderer.setSize(w, w, false);
  }

  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  bg.appendChild(canvas);
  size();
  vis(progress());
  // Skift først til canvas, når den rigtige frame er tegnet med lys
  requestAnimationFrame(() => bg.classList.add("ready"));

  let queued = false;
  window.addEventListener("scroll", () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const p = progress();
      if (p !== shown) vis(p);
    });
  }, { passive: true });

  let resizeQueued = false;
  const onResize = () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => { resizeQueued = false; measure(); size(); vis(progress()); });
  };
  window.addEventListener("resize", onResize);
  // Sidens højde kan ændre sig efter indlæsning (skrifter, billeder): mål igen
  if ("ResizeObserver" in window) new ResizeObserver(onResize).observe(document.body);

  if (reduce.addEventListener) {
    reduce.addEventListener("change", (e) => { if (e.matches) { renderer.dispose(); canvas.remove(); showLogo(); } });
  }
}

if (bg) {
  if (reduce.matches) showLogo();
  else start();
}
