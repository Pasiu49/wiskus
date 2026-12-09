import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const CONFIG = {
  containerId: 'mascot-widget',
  modelUrl: './str_wiskus.glb',
  desiredHeight: 1.8,
  maxYawLeftDeg: 52,
  maxYawRightDeg: 35,
  maxPitchDeg: 28,
  smoothness: 0.08,
  invertYaw: false,
  invertPitch: false,
  trackingRadiusPx: 650,

  // Telefon: pozycja i rozmiar (gdy szerokość ekranu <= mobileBreakpointPx)
  mobileBreakpointPx: 768,
  mobileSizePx: 72,             // Rozmiar maskotki na telefonie (px)
  mobileOffsetPx: -10,           // Odstęp od lewej i górnej krawędzi ekranu (px)
  mobileZIndex: 1000,

  // Obracanie palcem (telefon / tablet)
  touchDragEnabled: true,
  touchDegPerPx: 0.7,           // Ile stopni obrotu na 1 px przesunięcia palca
  touchMaxPitchDeg: 35,         // Maksymalne pochylenie góra/dół palcem
  touchInertia: true,           // Po "rzucie" palcem głowa kręci się dalej i wyhamowuje
  touchFriction: 3.5,           // Jak szybko wytraca rozpęd (większe = szybciej staje)
  touchReturnOnRelease: true,   // Po zatrzymaniu głowa wraca przodem do ekranu
  touchTapMaxMovePx: 10,        // Maks. ruch palca uznawany za tap (animacja rózgi)
  touchTapMaxMs: 350,           // Maks. czas dotyku uznawany za tap

  // Pełny obrót 360° przy przejściu między sekcjami
  spinOnSectionChange: true,
  spinDurationSec: 0.9,
  spinDirection: 1,
  continuousScrollSpins: 0,

  // Dwuczęściowa rózga kuchenna: dokładne dopasowanie nazw ("raczka" i "rozga")
  handleNameMatches: ['raczka'],
  wireNameMatches: ['rozga'],
  hornAnimDurationSec: 0.7,
  hornSwingDeg: 34,
  hornWiggles: 3
};

// Style wstrzykiwane przez skrypt, żeby nie trzeba było ruszać CSS strony.
// !important nadpisuje istniejące style kontenera tylko na telefonie.
function injectStyles() {
  const styleId = `${CONFIG.containerId}-styles`;
  if (document.getElementById(styleId)) return;

  const sel = `#${CONFIG.containerId}`;
  const style = document.createElement('style');
  style.id = styleId;
  style.textContent = `
    ${sel} canvas {
      display: block;
      cursor: pointer;
      pointer-events: auto;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
      -webkit-tap-highlight-color: transparent;
    }
    @media (max-width: ${CONFIG.mobileBreakpointPx}px) {
      ${sel} {
        position: fixed !important;
        top: calc(env(safe-area-inset-top, 0px) + ${CONFIG.mobileOffsetPx}px) !important;
        left: calc(env(safe-area-inset-left, 0px) + ${CONFIG.mobileOffsetPx}px) !important;
        right: auto !important;
        bottom: auto !important;
        width: ${CONFIG.mobileSizePx}px !important;
        height: ${CONFIG.mobileSizePx}px !important;
        margin: 0 !important;
        transform: none !important;
        z-index: ${CONFIG.mobileZIndex} !important;
      }
    }
  `;
  document.head.appendChild(style);
}

function initMascotWidget() {
  const container = document.getElementById(CONFIG.containerId);
  if (!container) {
    console.warn(`Nie znaleziono kontenera #${CONFIG.containerId}`);
    return;
  }

  injectStyles();

  const scene = new THREE.Scene();

  const isMobileViewport = () => window.innerWidth <= CONFIG.mobileBreakpointPx;

  const getSize = () => ({
    width: container.clientWidth || (isMobileViewport() ? CONFIG.mobileSizePx : 220),
    height: container.clientHeight || (isMobileViewport() ? CONFIG.mobileSizePx : 220)
  });

  const initialSize = getSize();
  const camera = new THREE.PerspectiveCamera(
    35,
    initialSize.width / initialSize.height,
    0.05,
    500
  );
  camera.position.set(0, 0.1, 4.2);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(initialSize.width, initialSize.height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  container.appendChild(renderer.domElement);
  const canvas = renderer.domElement;

  scene.add(new THREE.AmbientLight(0xffffff, 1.4));

  const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
  keyLight.position.set(2.5, 4, 4);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0x9bb8ff, 0.8);
  fillLight.position.set(-3, 1, 2);
  scene.add(fillLight);

  const pivot = new THREE.Group();
  pivot.rotation.order = 'YXZ';
  scene.add(pivot);

  const TWO_PI = Math.PI * 2;
  const degToRad = THREE.MathUtils.degToRad;
  const clamp = THREE.MathUtils.clamp;

  const maxYawLeft = degToRad(CONFIG.maxYawLeftDeg);
  const maxYawRight = degToRad(CONFIG.maxYawRightDeg);
  const maxPitch = degToRad(CONFIG.maxPitchDeg);
  const touchMaxPitch = degToRad(CONFIG.touchMaxPitchDeg);
  const touchRadPerPx = degToRad(CONFIG.touchDegPerPx);
  const hornMaxAngle = degToRad(CONFIG.hornSwingDeg);
  const yawSign = CONFIG.invertYaw ? -1 : 1;
  const pitchSign = CONFIG.invertPitch ? -1 : 1;

  // Wygładzanie niezależne od liczby klatek (60 vs 120 Hz daje ten sam efekt)
  const damp = (from, to, factor, dt) =>
    THREE.MathUtils.lerp(from, to, 1 - Math.pow(1 - factor, dt * 60));

  const pointer = { x: 0, y: 0 };
  const current = { yaw: 0, pitch: 0 };

  const touch = {
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    startTime: 0,
    moved: 0,
    yaw: 0,
    pitch: 0,
    targetPitch: 0,
    velocity: 0
  };

  let scrollProgress = 0;

  let whiskPivot = null;
  const whiskBaseQuat = new THREE.Quaternion();
  const whiskSwingQuat = new THREE.Quaternion();
  const whiskTempQuat = new THREE.Quaternion();
  const whiskAxisZ = new THREE.Vector3(0, 0, 1);
  const whiskAxisX = new THREE.Vector3(1, 0, 0);

  const hornAnim = { active: false, elapsed: 0 };

  const triggerHornAnim = () => {
    if (!whiskPivot) return;
    hornAnim.active = true;
    hornAnim.elapsed = 0;
  };

  const spinState = {
    active: false,
    elapsed: 0,
    startAngle: 0,
    deltaAngle: 0,
    totalOffset: 0
  };

  const trigger360Spin = (directionSign = 1) => {
    if (!CONFIG.spinOnSectionChange) return;
    spinState.active = true;
    spinState.elapsed = 0;
    spinState.startAngle = spinState.totalOffset;
    spinState.deltaAngle = TWO_PI * CONFIG.spinDirection * directionSign;
  };

  const updateScrollProgress = () => {
    const maxScroll = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      1
    );
    scrollProgress = clamp(window.scrollY / maxScroll, 0, 1);
  };

  const resetPointer = () => {
    pointer.x = 0;
    pointer.y = 0;
  };

  const getWidgetCenter = () => {
    const rect = container.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  // Zmiana sekcji: aktywna jest ta, która przecina środek ekranu.
  // Działa też dla sekcji wyższych niż ekran (częste na telefonie).
  const sections = Array.from(document.querySelectorAll('main > section'));
  if (sections.length > 0 && 'IntersectionObserver' in window) {
    let activeIndex = null;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const nextIndex = sections.indexOf(entry.target);
          if (nextIndex === -1) return;
          if (activeIndex !== null && nextIndex !== activeIndex) {
            trigger360Spin(nextIndex > activeIndex ? 1 : -1);
          }
          activeIndex = nextIndex;
        });
      },
      { rootMargin: '-49% 0px -50% 0px', threshold: 0 }
    );

    sections.forEach((sec) => observer.observe(sec));
  }

  const loader = new GLTFLoader();
  loader.load(
    CONFIG.modelUrl,
    (gltf) => {
      const model = gltf.scene;

      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const referenceDim = size.y > 0.0001 ? size.y : Math.max(size.x, size.z, 1);
      model.scale.setScalar(CONFIG.desiredHeight / referenceDim);

      const scaledBox = new THREE.Box3().setFromObject(model);
      const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
      model.position.sub(scaledCenter);

      pivot.add(model);
      model.updateMatrixWorld(true);

      const handleParts = [];
      const wireParts = [];
      const foundNames = [];

      model.traverse((obj) => {
        if (obj.name) foundNames.push(`${obj.type}:${obj.name}`);
        if (!obj.isMesh) return;

        const lower = (obj.name || '').trim().toLowerCase();
        if (CONFIG.handleNameMatches.some((k) => lower === k.toLowerCase())) {
          handleParts.push(obj);
        } else if (CONFIG.wireNameMatches.some((k) => lower === k.toLowerCase())) {
          wireParts.push(obj);
        }
      });

      const allWhiskParts = [...handleParts, ...wireParts];

      if (allWhiskParts.length > 0) {
        const anchorSource = handleParts.length > 0 ? handleParts : allWhiskParts;
        const anchorBox = new THREE.Box3();
        anchorSource.forEach((part) => anchorBox.expandByObject(part));

        const worldAnchor = anchorBox.getCenter(new THREE.Vector3());
        const localAnchor = pivot.worldToLocal(worldAnchor.clone());

        whiskPivot = new THREE.Group();
        whiskPivot.position.copy(localAnchor);
        pivot.add(whiskPivot);
        whiskPivot.updateMatrixWorld(true);

        allWhiskParts.forEach((part) => whiskPivot.attach(part));
        whiskBaseQuat.copy(whiskPivot.quaternion);
      } else {
        console.warn(
          'Nie dopasowano rączki ani metalowej części rózgi. Wszystkie nazwy w glowa.glb:',
          foundNames
        );
      }
    },
    undefined,
    (err) => {
      console.error('Błąd ładowania pliku .glb:', err);
    }
  );

  // ---------- Komputer: głowa śledzi kursor ----------
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;

    const center = getWidgetCenter();
    pointer.x = clamp((e.clientX - center.x) / CONFIG.trackingRadiusPx, -1, 1);
    pointer.y = clamp(-(e.clientY - center.y) / CONFIG.trackingRadiusPx, -1, 1);
  });

  document.addEventListener('mouseleave', resetPointer);
  window.addEventListener('mouseout', (e) => {
    if (!e.relatedTarget) resetPointer();
  });
  window.addEventListener('blur', resetPointer);

  // ---------- Kliknięcie (komputer) i dotyk (telefon) na samej maskotce ----------
  canvas.addEventListener('pointerdown', (e) => {
    // Myszka: klik = animacja rózgi
    if (e.pointerType === 'mouse') {
      if (e.button === 0) triggerHornAnim();
      return;
    }

    // Palec / rysik: start przeciągania (drugi palec ignorujemy)
    if (touch.active) return;
    const now = performance.now();
    touch.active = true;
    touch.pointerId = e.pointerId;
    touch.startX = touch.lastX = e.clientX;
    touch.startY = e.clientY;
    touch.startTime = touch.lastTime = now;
    touch.moved = 0;
    touch.velocity = 0;

    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {
      /* starsze przeglądarki */
    }
    e.preventDefault();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!touch.active || e.pointerId !== touch.pointerId) return;

    const now = performance.now();
    const dt = Math.max((now - touch.lastTime) / 1000, 0.001);
    const dx = e.clientX - touch.lastX;

    touch.moved = Math.max(
      touch.moved,
      Math.hypot(e.clientX - touch.startX, e.clientY - touch.startY)
    );

    if (CONFIG.touchDragEnabled) {
      // Palec w prawo -> twarz w prawo; palec w dół -> twarz w dół ("łapiesz" za twarz)
      const step = dx * touchRadPerPx * yawSign;
      touch.yaw += step;
      touch.velocity = clamp(
        THREE.MathUtils.lerp(touch.velocity, step / dt, 0.35),
        -TWO_PI * 3,
        TWO_PI * 3
      );
      touch.targetPitch = clamp(
        (e.clientY - touch.startY) * touchRadPerPx * pitchSign,
        -touchMaxPitch,
        touchMaxPitch
      );
    }

    touch.lastX = e.clientX;
    touch.lastTime = now;
  });

  const endTouch = (e) => {
    if (!touch.active || e.pointerId !== touch.pointerId) return;

    const now = performance.now();
    const isTap =
      e.type === 'pointerup' &&
      touch.moved <= CONFIG.touchTapMaxMovePx &&
      now - touch.startTime <= CONFIG.touchTapMaxMs;

    // Palec zatrzymał się przed puszczeniem albo to był tap -> bez rozpędu
    if (isTap || !CONFIG.touchInertia || now - touch.lastTime > 80) {
      touch.velocity = 0;
    }

    touch.active = false;
    touch.pointerId = null;
    if (CONFIG.touchReturnOnRelease) touch.targetPitch = 0;

    if (isTap) triggerHornAnim();
  };

  canvas.addEventListener('pointerup', endTouch);
  canvas.addEventListener('pointercancel', endTouch);
  canvas.addEventListener('lostpointercapture', endTouch);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------- Rozmiar ----------
  const handleResize = () => {
    const next = getSize();
    if (!next.width || !next.height) return;
    camera.aspect = next.width / next.height;
    camera.updateProjectionMatrix();
    renderer.setSize(next.width, next.height);
  };

  if ('ResizeObserver' in window) {
    new ResizeObserver(handleResize).observe(container);
  }

  window.addEventListener('resize', () => {
    handleResize();
    updateScrollProgress();
  });

  window.addEventListener('scroll', updateScrollProgress, { passive: true });
  updateScrollProgress();

  // ---------- Pętla animacji ----------
  const clock = new THREE.Clock();

  function animate() {
    requestAnimationFrame(animate);
    const delta = Math.min(clock.getDelta(), 0.1);

    if (spinState.active) {
      spinState.elapsed += delta;
      const t = Math.min(spinState.elapsed / CONFIG.spinDurationSec, 1);
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      spinState.totalOffset = spinState.startAngle + spinState.deltaAngle * ease;

      if (t >= 1) {
        spinState.active = false;
        // Sprowadzamy kąt do zakresu 0..2π (wizualnie to samo), żeby nie rósł w nieskończoność
        const end = spinState.startAngle + spinState.deltaAngle;
        spinState.totalOffset = ((end % TWO_PI) + TWO_PI) % TWO_PI;
      }
    }

    if (whiskPivot && hornAnim.active) {
      hornAnim.elapsed += delta;
      const t = Math.min(hornAnim.elapsed / CONFIG.hornAnimDurationSec, 1);
      const decay = 1 - t;
      const wave = Math.sin(t * Math.PI * 2 * CONFIG.hornWiggles) * decay;

      whiskSwingQuat.setFromAxisAngle(whiskAxisZ, wave * hornMaxAngle);
      whiskTempQuat.setFromAxisAngle(whiskAxisX, wave * hornMaxAngle * 0.5);
      whiskSwingQuat.multiply(whiskTempQuat);

      whiskPivot.quaternion.copy(whiskBaseQuat).multiply(whiskSwingQuat);

      if (t >= 1) {
        hornAnim.active = false;
        whiskPivot.quaternion.copy(whiskBaseQuat);
      }
    }

    // Kursor (komputer)
    const rawYaw = pointer.x * yawSign;
    const yawLimit = rawYaw < 0 ? maxYawLeft : maxYawRight;
    const targetYaw = clamp(rawYaw * yawLimit, -maxYawLeft, maxYawRight);
    const targetPitch = clamp(-pointer.y * maxPitch * pitchSign, -maxPitch, maxPitch);

    current.yaw = damp(current.yaw, targetYaw, CONFIG.smoothness, delta);
    current.pitch = damp(current.pitch, targetPitch, CONFIG.smoothness, delta);

    // Palec (telefon): rozpęd po puszczeniu, potem powrót przodem do ekranu
    if (!touch.active) {
      if (Math.abs(touch.velocity) > 0.05) {
        touch.yaw += touch.velocity * delta;
        touch.velocity *= Math.exp(-CONFIG.touchFriction * delta);
      } else {
        touch.velocity = 0;
        if (CONFIG.touchReturnOnRelease) {
          const home = Math.round(touch.yaw / TWO_PI) * TWO_PI;
          touch.yaw = damp(touch.yaw, home, 0.1, delta);
          if (Math.abs(touch.yaw - home) < 0.0005) touch.yaw = 0;
        }
      }
    }
    touch.pitch = damp(touch.pitch, touch.targetPitch, touch.active ? 0.3 : 0.1, delta);

    const continuousScrollAngle = scrollProgress * TWO_PI * CONFIG.continuousScrollSpins;
    pivot.rotation.y =
      current.yaw + spinState.totalOffset + continuousScrollAngle + touch.yaw;
    pivot.rotation.x = current.pitch + touch.pitch;

    renderer.render(scene, camera);
  }

  animate();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initMascotWidget);
} else {
  initMascotWidget();
}
