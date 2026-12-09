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

  // Sterowanie palcem na telefonie / tablecie
  mobileBreakpointPx: 768,
  touchDragEnabled: true,
  touchDragRadiusPx: 140,       // Zasięg złapania dotyku wokół środka widgetu
  touchMaxYawDeg: 75,           // Maksymalny obrót lewo/prawo palcem
  touchMaxPitchDeg: 40,         // Maksymalne pochylenie góra/dół palcem
  touchSensitivityPx: 95,       // Ile pikseli przesunięcia palca daje pełny wychył
  touchReturnOnRelease: true,   // Po puszczeniu palca głowa wraca płynnie na środek
  touchTapMaxMovePx: 14,        // Maksymalny ruch palca uznawany za zwykły "tap" na rózgę

  // Pełny obrót 360° przy przejściu między sekcjami (#home <-> #contact)
  spinOnSectionChange: true,
  spinDurationSec: 0.9,
  spinDirection: 1,
  continuousScrollSpins: 0,

  // Dwuczęściowa rózga kuchenna: dokładne dopasowanie nazw ("raczka" i "rozga")
  handleNameMatches: ['raczka'],
  wireNameMatches: ['rozga'],
  hornTapRadiusPx: 130,
  hornAnimDurationSec: 0.7,
  hornSwingDeg: 34,
  hornWiggles: 3
};

function initMascotWidget() {
  const container = document.getElementById(CONFIG.containerId);
  if (!container) {
    console.warn(`Nie znaleziono kontenera #${CONFIG.containerId}`);
    return;
  }

  const scene = new THREE.Scene();

  const isMobileViewport = () => window.innerWidth <= CONFIG.mobileBreakpointPx;

  const getSize = () => ({
    width: container.clientWidth || (isMobileViewport() ? 140 : 220),
    height: container.clientHeight || (isMobileViewport() ? 140 : 220)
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

  const maxYawLeft = THREE.MathUtils.degToRad(CONFIG.maxYawLeftDeg);
  const maxYawRight = THREE.MathUtils.degToRad(CONFIG.maxYawRightDeg);
  const maxPitch = THREE.MathUtils.degToRad(CONFIG.maxPitchDeg);
  const touchMaxYaw = THREE.MathUtils.degToRad(CONFIG.touchMaxYawDeg);
  const touchMaxPitch = THREE.MathUtils.degToRad(CONFIG.touchMaxPitchDeg);
  const hornMaxAngle = THREE.MathUtils.degToRad(CONFIG.hornSwingDeg);

  const pointer = { x: 0, y: 0 };
  const current = { yaw: 0, pitch: 0 };

  const touchState = {
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    movedDistance: 0,
    targetYaw: 0,
    targetPitch: 0,
    currentYaw: 0,
    currentPitch: 0
  };

  let scrollProgress = 0;

  let whiskPivot = null;
  const whiskBaseQuat = new THREE.Quaternion();
  const whiskSwingQuat = new THREE.Quaternion();
  const whiskTempQuat = new THREE.Quaternion();
  const whiskAxisZ = new THREE.Vector3(0, 0, 1);
  const whiskAxisX = new THREE.Vector3(1, 0, 0);

  const hornAnim = {
    active: false,
    elapsed: 0
  };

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
    spinState.deltaAngle = Math.PI * 2 * CONFIG.spinDirection * directionSign;
  };

  const updateScrollProgress = () => {
    const maxScroll = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      1
    );
    scrollProgress = THREE.MathUtils.clamp(window.scrollY / maxScroll, 0, 1);
  };

  const resetPointer = () => {
    pointer.x = 0;
    pointer.y = 0;
  };

  const getWidgetCenter = () => {
    const rect = container.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      radius: Math.max(rect.width, rect.height) * 0.75
    };
  };

  const sections = document.querySelectorAll('main > section');
  if (sections.length > 0 && 'IntersectionObserver' in window) {
    let activeIndex = null;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);

        if (visible[0]) {
          const nextIndex = Array.from(sections).indexOf(visible[0].target);
          if (activeIndex !== null && nextIndex !== -1 && nextIndex !== activeIndex) {
            const dir = nextIndex > activeIndex ? 1 : -1;
            trigger360Spin(dir);
          }
          activeIndex = nextIndex;
        }
      },
      { threshold: [0.45, 0.7] }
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

  const handleTouchMove = (clientX, clientY, pointerId = null) => {
    if (!touchState.active) return;
    if (pointerId !== null && touchState.pointerId !== null && pointerId !== touchState.pointerId) {
      return;
    }

    const dx = clientX - touchState.startX;
    const dy = clientY - touchState.startY;
    touchState.movedDistance = Math.hypot(dx, dy);

    const yawSign = CONFIG.invertYaw ? -1 : 1;
    const pitchSign = CONFIG.invertPitch ? -1 : 1;

    const normX = THREE.MathUtils.clamp(dx / CONFIG.touchSensitivityPx, -1.5, 1.5);
    const normY = THREE.MathUtils.clamp(dy / CONFIG.touchSensitivityPx, -1.5, 1.5);

    // Przesunięcie palca w lewo (dx < 0) -> obrót w lewo; w górę (dy < 0) -> pochylenie w górę
    touchState.targetYaw = THREE.MathUtils.clamp(
      normX * touchMaxYaw * yawSign,
      -touchMaxYaw,
      touchMaxYaw
    );
    touchState.targetPitch = THREE.MathUtils.clamp(
      normY * touchMaxPitch * pitchSign,
      -touchMaxPitch,
      touchMaxPitch
    );
  };

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      handleTouchMove(e.clientX, e.clientY, e.pointerId);
      return;
    }

    const center = getWidgetCenter();
    const dx = e.clientX - center.x;
    const dy = e.clientY - center.y;

    pointer.x = THREE.MathUtils.clamp(dx / CONFIG.trackingRadiusPx, -1, 1);
    pointer.y = THREE.MathUtils.clamp(-dy / CONFIG.trackingRadiusPx, -1, 1);
  });

  // Zapewnia płynny ruch palcem nawet gdy przeglądarka emuluje touchmove
  window.addEventListener(
    'touchmove',
    (e) => {
      if (!touchState.active || !e.touches || e.touches.length === 0) return;
      const t = e.touches[0];
      handleTouchMove(t.clientX, t.clientY, null);
    },
    { passive: true }
  );

  window.addEventListener('pointerdown', (e) => {
    const center = getWidgetCenter();
    const dist = Math.hypot(e.clientX - center.x, e.clientY - center.y);
    const hitRadius = Math.max(CONFIG.touchDragRadiusPx, center.radius);

    if (e.pointerType === 'touch') {
      if (CONFIG.touchDragEnabled && dist <= hitRadius) {
        touchState.active = true;
        touchState.pointerId = e.pointerId;
        touchState.startX = e.clientX;
        touchState.startY = e.clientY;
        touchState.movedDistance = 0;
      }
      return;
    }

    if (dist <= Math.max(CONFIG.hornTapRadiusPx, center.radius)) {
      triggerHornAnim();
    }
  });

  const finishTouchInteraction = (clientX, clientY, pointerId = null) => {
    if (!touchState.active) return;
    if (pointerId !== null && touchState.pointerId !== null && pointerId !== touchState.pointerId) {
      return;
    }

    const center = getWidgetCenter();
    const dist = Math.hypot(clientX - center.x, clientY - center.y);
    const tapRadius = Math.max(CONFIG.hornTapRadiusPx, center.radius);

    if (touchState.movedDistance <= CONFIG.touchTapMaxMovePx && dist <= tapRadius) {
      triggerHornAnim();
    }

    touchState.active = false;
    touchState.pointerId = null;

    if (CONFIG.touchReturnOnRelease) {
      touchState.targetYaw = 0;
      touchState.targetPitch = 0;
    }
  };

  window.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') {
      finishTouchInteraction(e.clientX, e.clientY, e.pointerId);
    }
  });

  window.addEventListener('pointercancel', (e) => {
    if (e.pointerType === 'touch') {
      finishTouchInteraction(e.clientX, e.clientY, e.pointerId);
    }
  });

  window.addEventListener(
    'touchend',
    (e) => {
      if (!touchState.active) return;
      const t = (e.changedTouches && e.changedTouches[0]) || null;
      if (t) {
        finishTouchInteraction(t.clientX, t.clientY, null);
      } else {
        touchState.active = false;
        if (CONFIG.touchReturnOnRelease) {
          touchState.targetYaw = 0;
          touchState.targetPitch = 0;
        }
      }
    },
    { passive: true }
  );

  window.addEventListener('scroll', updateScrollProgress, { passive: true });
  updateScrollProgress();

  document.addEventListener('mouseleave', resetPointer);
  window.addEventListener('mouseout', (e) => {
    if (!e.relatedTarget) {
      resetPointer();
    }
  });
  window.addEventListener('blur', resetPointer);

  window.addEventListener('resize', () => {
    const next = getSize();
    camera.aspect = next.width / next.height;
    camera.updateProjectionMatrix();
    renderer.setSize(next.width, next.height);
    updateScrollProgress();
  });

  const clock = new THREE.Clock();

  function animate() {
    requestAnimationFrame(animate);
    const delta = clock.getDelta();

    if (spinState.active) {
      spinState.elapsed += delta;
      const t = Math.min(spinState.elapsed / CONFIG.spinDurationSec, 1);
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      spinState.totalOffset = spinState.startAngle + spinState.deltaAngle * ease;

      if (t >= 1) {
        spinState.active = false;
        spinState.totalOffset = spinState.startAngle + spinState.deltaAngle;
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

    const yawSign = CONFIG.invertYaw ? -1 : 1;
    const pitchSign = CONFIG.invertPitch ? -1 : 1;

    const rawYaw = pointer.x * yawSign;
    const yawLimit = rawYaw < 0 ? maxYawLeft : maxYawRight;
    const targetYaw = THREE.MathUtils.clamp(
      rawYaw * yawLimit,
      -maxYawLeft,
      maxYawRight
    );

    const targetPitch = THREE.MathUtils.clamp(
      -pointer.y * maxPitch * pitchSign,
      -maxPitch,
      maxPitch
    );

    current.yaw = THREE.MathUtils.lerp(current.yaw, targetYaw, CONFIG.smoothness);
    current.pitch = THREE.MathUtils.lerp(current.pitch, targetPitch, CONFIG.smoothness);

    touchState.currentYaw = THREE.MathUtils.lerp(
      touchState.currentYaw,
      touchState.targetYaw,
      0.14
    );
    touchState.currentPitch = THREE.MathUtils.lerp(
      touchState.currentPitch,
      touchState.targetPitch,
      0.14
    );

    const continuousScrollAngle = scrollProgress * Math.PI * 2 * CONFIG.continuousScrollSpins;
    pivot.rotation.y =
      current.yaw + spinState.totalOffset + continuousScrollAngle + touchState.currentYaw;
    pivot.rotation.x = current.pitch + touchState.currentPitch;

    renderer.render(scene, camera);
  }

  animate();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initMascotWidget);
} else {
  initMascotWidget();
}
