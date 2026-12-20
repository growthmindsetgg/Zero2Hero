import { useEffect, useRef } from 'react';
import { Mark } from './Logo.jsx';

// Full-screen S-tier celebration: a spinning, mirror-gold 3D "S" on a glossy deep-purple medallion with a
// purple metal rim, cyan and pink rings, orbiting purple / cyan / pink / gold lights and falling confetti in the
// same colours, over CSS light rays. three.js is loaded only
// when the first S hit lands, so the normal page stays light.

const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Points along a bold "S": top bowl, then bottom bowl, as one smooth curve. */
function sPoints(THREE) {
  const pts = [];
  const r = 0.52;
  // top bowl: centre (0, r), from upper right (25 deg) counter-clockwise to the bottom of the bowl (270 deg)
  for (let a = 25; a <= 270; a += 7) {
    const t = (a * Math.PI) / 180;
    pts.push(new THREE.Vector3(Math.cos(t) * r, r + Math.sin(t) * r, 0));
  }
  // bottom bowl: centre (0, -r), from its top (90 deg) clockwise to lower left (-155 deg)
  for (let a = 90 - 7; a >= -155; a -= 7) {
    const t = (a * Math.PI) / 180;
    pts.push(new THREE.Vector3(Math.cos(t) * r, -r + Math.sin(t) * r, 0));
  }
  return pts;
}

async function start(canvas, { onDone }) {
  const THREE = await import('three');
  const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js');

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  // Full-screen glossy materials are the expensive part. Above 1.5x the extra pixels are hard to see but
  // cost up to 78% more GPU work per frame (2x2 = 4 vs 1.5x1.5 = 2.25 pixels per CSS pixel).
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envTex = pmrem.fromScene(room, 0.03).texture;
  room.dispose(); // only needed to bake the reflections
  scene.environment = envTex;

  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 0, 6.6);

  const gold = new THREE.MeshPhysicalMaterial({ color: 0xffc23d, metalness: 1, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0x3a2200, emissiveIntensity: 0.25 });
  const darkGloss = new THREE.MeshPhysicalMaterial({ color: 0x200052, metalness: 0.4, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.04 });
  const purple = new THREE.MeshPhysicalMaterial({ color: 0x6e54ff, metalness: 1, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0x2a1080, emissiveIntensity: 0.35 });
  const cyan = new THREE.MeshPhysicalMaterial({ color: 0x85e6ff, metalness: 1, roughness: 0.16, clearcoat: 1, emissive: 0x0f5a70, emissiveIntensity: 0.5 });
  const pink = new THREE.MeshPhysicalMaterial({ color: 0xff8ee4, metalness: 1, roughness: 0.16, clearcoat: 1, emissive: 0x6a1050, emissiveIntensity: 0.5 });

  const hero = new THREE.Group();
  scene.add(hero);

  // the S
  const curve = new THREE.CatmullRomCurve3(sPoints(THREE));
  const sGeo = new THREE.TubeGeometry(curve, 240, 0.17, 40, false);
  const sMesh = new THREE.Mesh(sGeo, gold);
  sMesh.position.z = 0.32;
  hero.add(sMesh);
  const capGeo = new THREE.SphereGeometry(0.17, 40, 24);
  for (const u of [0, 1]) {
    const cap = new THREE.Mesh(capGeo, gold);
    cap.position.copy(curve.getPoint(u)).setZ(0.32);
    hero.add(cap);
  }

  // medallion behind it: glossy hexagon with a gold bevelled rim
  const medal = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, 0.28, 6, 1), darkGloss);
  medal.rotation.x = Math.PI / 2;
  medal.rotation.y = Math.PI / 6;
  hero.add(medal);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.11, 24, 6), purple);
  rim.rotation.z = Math.PI / 6 + Math.PI / 2;
  hero.add(rim);

  // big spinning ring around everything
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.35, 0.05, 16, 160), cyan);
  scene.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.025, 12, 160), pink);
  scene.add(ring2);

  // coloured orbiting lights make the gold flash
  const lights = [0xffae45, 0x6e54ff, 0x85e6ff, 0xff8ee4].map((c) => {
    const l = new THREE.PointLight(c, 30, 12, 1.6);
    scene.add(l);
    return l;
  });
  scene.add(new THREE.AmbientLight(0xffffff, 0.3));

  // confetti
  const COUNT = 420;
  const confetti = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.09, 0.05),
    new THREE.MeshStandardMaterial({ metalness: 0.9, roughness: 0.25, side: THREE.DoubleSide }),
    COUNT,
  );
  const palette = [0x6e54ff, 0x85e6ff, 0xff8ee4, 0xffae45, 0xddd7fe, 0xffffff].map((c) => new THREE.Color(c));
  const bits = Array.from({ length: COUNT }, (_, i) => {
    confetti.setColorAt(i, palette[i % palette.length]);
    return {
      p: new THREE.Vector3((Math.random() - 0.5) * 10, Math.random() * 8 + 3, (Math.random() - 0.5) * 4 - 0.5),
      v: new THREE.Vector3((Math.random() - 0.5) * 1.6, -(Math.random() * 1.2 + 0.8), 0),
      r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
      w: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6),
      delay: Math.random() * 1.5,
    };
  });
  scene.add(confetti);
  const dummy = new THREE.Object3D();

  const onResize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', onResize);

  const clock = new THREE.Clock();
  let raf = 0;
  let stopped = false;
  const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
  const back = (x) => {
    const c1 = 1.9;
    const c3 = c1 + 1;
    x = Math.min(1, Math.max(0, x));
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  };

  const frame = () => {
    if (stopped) return;
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;

    // fly in, slam, then a slow showcase spin with a wobble
    const s = back(t / 0.9) * (1 + 0.04 * Math.sin(t * 7) * Math.max(0, 1 - t / 3));
    hero.scale.setScalar(Math.max(0.001, s));
    hero.rotation.y = (1 - ease(t / 1.1)) * Math.PI * 4 + Math.sin(t * 1.3) * 0.45;
    hero.rotation.x = Math.sin(t * 0.9) * 0.15;
    hero.position.y = 0.55 + Math.sin(t * 1.6) * 0.08;

    ring.position.y = ring2.position.y = 0.55;
    ring.rotation.set(Math.PI / 2.4 + Math.sin(t) * 0.2, t * 0.8, 0);
    ring2.rotation.set(-Math.PI / 2.6, -t * 0.6, t * 0.3);
    const rs = ease((t - 0.3) / 0.8);
    ring.scale.setScalar(0.001 + rs);
    ring2.scale.setScalar(0.001 + rs);

    lights.forEach((l, i) => {
      const a = t * (1.4 + i * 0.35) + (i * Math.PI) / 2;
      l.position.set(Math.cos(a) * 3.2, Math.sin(a * 1.3) * 2.2, 2.2 + Math.sin(a) * 1.2);
    });

    bits.forEach((b, i) => {
      if (t > b.delay) {
        b.p.addScaledVector(b.v, dt);
        b.p.x += Math.sin(t * 2 + i) * 0.004;
        b.r.x += b.w.x * dt;
        b.r.y += b.w.y * dt;
        b.r.z += b.w.z * dt;
        if (b.p.y < -5) b.p.y = 5 + Math.random() * 2;
      }
      dummy.position.copy(b.p);
      dummy.rotation.copy(b.r);
      dummy.updateMatrix();
      confetti.setMatrixAt(i, dummy.matrix);
    });
    confetti.instanceMatrix.needsUpdate = true;

    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };
  frame();

  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
    scene.traverse((o) => {
      o.geometry?.dispose?.();
      if (o.material) [].concat(o.material).forEach((m) => m.dispose());
    });
    confetti.dispose();
    envTex.dispose();
    pmrem.dispose();
    renderer.dispose();
    // Give the GPU context back now instead of whenever the garbage collector gets to it. A lost context
    // can't be used again, so the component gives every show a fresh <canvas> (see `key` below).
    renderer.forceContextLoss();
    onDone?.();
  };
}

/**
 * Shows the celebration for `show` ({ token, score, seconds }), then calls onClose.
 * Click, Esc, or the timer closes it.
 */
export function STierCelebration({ show, onClose }) {
  const canvas = useRef(null);
  const still = reduceMotion();

  useEffect(() => {
    if (!show) return;
    let cleanup = null;
    let cancelled = false;
    if (!still && canvas.current) {
      start(canvas.current, {})
        .then((c) => (cancelled ? c() : (cleanup = c)))
        .catch((e) => console.warn('3D celebration unavailable', e));
    }
    const ms = Math.max(6, Math.min(14, show.seconds || 9)) * 1000;
    const timer = setTimeout(onClose, ms);
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
      cleanup?.();
    };
  }, [show, still, onClose]);

  if (!show) return null;
  const t = show.token;
  return (
    <div className={`stier ${still ? 'stier-still' : ''}`} role="alertdialog" aria-label={`S tier hit: ${t?.name ?? 'token'}`} onClick={onClose}>
      <div className="stier-rays" aria-hidden="true" />
      <div className="stier-flash" aria-hidden="true" />
      <canvas key={show.at} ref={canvas} className="stier-canvas" aria-hidden="true" />
      {still && <div className="stier-badge" aria-hidden="true">S</div>}
      <div className="stier-text">
        <p className="stier-brand">
          <Mark size={22} /> Zero2Hero
        </p>
        <p className="stier-kicker">S tier hit</p>
        <p className="stier-name">
          {t?.name ?? 'Token'} <span>${t?.symbol ?? '???'}</span>
        </p>
        <p className="stier-score">Score {show.score} of 100 · Zero to Hero</p>
        <p className="stier-hint">Click anywhere or press Esc to close</p>
      </div>
    </div>
  );
}
