import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import worldBorders from './worldBordersLite.json';

/**
 * shared/three/HeroTelemetryGlobe.jsx
 * REAL 3D Earth Telemetry Globe powered by our repo's simplified world coastlines
 * (`worldBordersLite.json`: 17.4 KB gzipped, 165 country/continent borders + high-detail
 * IN, US, GB, AU, AE outlines). Full-bleed viewport canvas — zero edge clipping!
 */

const MARKET_COORDS = {
  IN: { lat: 20.59, lng: 78.96, color: 0xfbbf24 },
  US: { lat: 37.09, lng: -95.71, color: 0x38bdf8 },
  GB: { lat: 54.0, lng: -2.5, color: 0x34d399 },
  AU: { lat: -25.27, lng: 133.77, color: 0x2dd4bf },
  AE: { lat: 23.8, lng: 54.3, color: 0xf59e0b },
  CA: { lat: 56.13, lng: -106.35, color: 0x38bdf8 },
  DE: { lat: 51.17, lng: 10.45, color: 0xfbbf24 },
  FR: { lat: 46.23, lng: 2.21, color: 0x34d399 },
  IE: { lat: 53.41, lng: -8.24, color: 0x10b981 },
  NZ: { lat: -40.90, lng: 174.89, color: 0x2dd4bf },
  SG: { lat: 1.35, lng: 103.82, color: 0xfbbf24 }
};

const ARCS = [
  ['IN', 'AE', 0xfbbf24],
  ['IN', 'SG', 0xfbbf24],
  ['IN', 'GB', 0x34d399],
  ['IN', 'AU', 0x2dd4bf],
  ['SG', 'AU', 0x2dd4bf],
  ['AU', 'NZ', 0x34d399],
  ['IN', 'US', 0x38bdf8],
  ['US', 'CA', 0x38bdf8],
  ['US', 'GB', 0x38bdf8],
  ['GB', 'IE', 0x10b981],
  ['GB', 'DE', 0xfbbf24],
  ['FR', 'DE', 0x34d399],
  ['GB', 'AE', 0xf59e0b]
];

function latLngToVec3(lat, lng, r) {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  return new THREE.Vector3(
    -r * Math.sin(phi) * Math.cos(theta),
    r * Math.cos(phi),
    r * Math.sin(phi) * Math.sin(theta)
  );
}

// Compute globe rotation Y so (lng) faces straight toward the camera (+Z)
function targetRotYForLng(lng) {
  const p = latLngToVec3(0, lng, 1);
  return -Math.atan2(p.x, p.z);
}

function buildLineSegmentsFromRings(rings, r) {
  const verts = [];
  for (let i = 0; i < rings.length; i += 1) {
    const flat = rings[i];
    if (!flat || flat.length < 4) continue;
    for (let j = 0; j < flat.length - 2; j += 2) {
      const a = latLngToVec3(flat[j + 1], flat[j], r);
      const b = latLngToVec3(flat[j + 3], flat[j + 2], r);
      verts.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

const ATMOS_VERT = `
  varying vec3 vNormal;
  varying vec3 vViewPos;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const ATMOS_FRAG = `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  void main() {
    vec3 viewDir = normalize(vViewPos);
    float rim = 1.0 - max(dot(vNormal, viewDir), 0.0);
    float intensity = pow(rim, 4.4);
    float mixT = clamp(vNormal.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = mix(uColorB, uColorA, mixT);
    gl_FragColor = vec4(col, intensity * 0.48);
  }
`;

export default function HeroTelemetryGlobe({ activeCountry = 'IN' }) {
  const hostRef = useRef(null);
  const activeRef = useRef(String(activeCountry || 'IN').toUpperCase());
  const targetRotYRef = useRef(targetRotYForLng(MARKET_COORDS.IN.lng));
  const targetRotXRef = useRef(0.32);
  const pointerRef = useRef({ x: 0, y: 0 });
  const hiMatsRef = useRef({});
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const cc = String(activeCountry || 'IN').toUpperCase();
    activeRef.current = cc;
    const m = MARKET_COORDS[cc] || MARKET_COORDS.IN;
    targetRotYRef.current = targetRotYForLng(m.lng);
    // Keep the full northern crown (incl. J&K / Ladakh up to 37.06°N) prominently framed
    targetRotXRef.current = THREE.MathUtils.clamp(((m.lat * Math.PI) / 180) * 0.78, -0.45, 0.56);
    Object.entries(hiMatsRef.current).forEach(([k, mat]) => {
      mat.opacity = k === cc ? 1.0 : 0.72;
    });
  }, [activeCountry]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || failed) return undefined;
    const reduced = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer;
    let frameId = 0;
    let observer = null;
    const disposables = [];

    try {
      const w = host.clientWidth || window.innerWidth || 1280;
      const h = host.clientHeight || window.innerHeight || 800;
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, w / Math.max(h, 1), 0.1, 100);
      camera.position.set(0, 0, 7.6);

      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h);
      host.replaceChildren(renderer.domElement);

      // Subtle background starfield
      const starCount = 240;
      const starPos = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i += 1) {
        starPos[i * 3] = (Math.random() - 0.5) * 18;
        starPos[i * 3 + 1] = (Math.random() - 0.5) * 11;
        starPos[i * 3 + 2] = (Math.random() - 0.5) * 6 - 2;
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      const starMat = new THREE.PointsMaterial({ color: 0xe2e8f0, size: 0.025, transparent: true, opacity: 0.42, depthWrite: false });
      const stars = new THREE.Points(starGeo, starMat);
      scene.add(stars);
      disposables.push(starGeo, starMat);

      const rig = new THREE.Group();
      // Keep the entire glowing globe centered with India's J&K crown visible
      rig.position.set(0, 0.15, 0);
      scene.add(rig);

      const globe = new THREE.Group();
      globe.rotation.x = targetRotXRef.current;
      globe.rotation.y = targetRotYRef.current;
      rig.add(globe);

      const radius = 1.98;

      // Dark obsidian-sapphire ocean sphere
      const oceanGeo = new THREE.SphereGeometry(radius * 0.992, 56, 40);
      const oceanMat = new THREE.MeshBasicMaterial({
        color: 0x060d1c,
        transparent: true,
        opacity: 0.86
      });
      globe.add(new THREE.Mesh(oceanGeo, oceanMat));
      disposables.push(oceanGeo, oceanMat);

      // Subtle latitude/longitude graticule (real map grid lines)
      const gratGeo = new THREE.SphereGeometry(radius * 0.995, 24, 12);
      const gratMat = new THREE.MeshBasicMaterial({
        color: 0x1e3a5f,
        wireframe: true,
        transparent: true,
        opacity: 0.22
      });
      globe.add(new THREE.Mesh(gratGeo, gratMat));
      disposables.push(gratGeo, gratMat);

      // Crisp delicate Fresnel atmospheric rim glow
      const atmosGeo = new THREE.SphereGeometry(radius * 1.012, 48, 32);
      const atmosMat = new THREE.ShaderMaterial({
        vertexShader: ATMOS_VERT,
        fragmentShader: ATMOS_FRAG,
        uniforms: {
          uColorA: { value: new THREE.Color(0x38bdf8) },
          uColorB: { value: new THREE.Color(0x10b981) }
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      globe.add(new THREE.Mesh(atmosGeo, atmosMat));
      disposables.push(atmosGeo, atmosMat);

      // REAL world continent & country borders from our repo's GeoJSON!
      const worldGeo = buildLineSegmentsFromRings(worldBorders.w || [], radius * 1.003);
      const worldMat = new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.62 });
      globe.add(new THREE.LineSegments(worldGeo, worldMat));
      disposables.push(worldGeo, worldMat);

      // Highlighted 5 flagship markets (IN, US, GB, AU, AE)
      // India gets a proud double-layered glowing sovereign outline (full J&K, Ladakh, Aksai Chin, Arunachal & islands)
      const nextHiMats = {};
      Object.entries(worldBorders.h || {}).forEach(([iso2, rings]) => {
        const col = MARKET_COORDS[iso2]?.color || 0xfbbf24;
        const geo = buildLineSegmentsFromRings(rings, radius * (iso2 === 'IN' ? 1.011 : 1.008));
        const mat = new THREE.LineBasicMaterial({
          color: col,
          transparent: true,
          opacity: iso2 === activeRef.current ? 1.0 : 0.78
        });
        globe.add(new THREE.LineSegments(geo, mat));
        nextHiMats[iso2] = mat;
        disposables.push(geo, mat);

        if (iso2 === 'IN') {
          // Subtle inner emerald/saffron sovereign sheen ring so India stands out proudly on the dark globe
          const inCrownGeo = buildLineSegmentsFromRings(rings, radius * 1.014);
          const inCrownMat = new THREE.LineBasicMaterial({ color: 0xfef3c7, transparent: true, opacity: 0.75 });
          globe.add(new THREE.LineSegments(inCrownGeo, inCrownMat));
          disposables.push(inCrownGeo, inCrownMat);
        }
      });
      hiMatsRef.current = nextHiMats;

      // Dual counter-tilted orbital telemetry rings
      const orbitGeo = new THREE.RingGeometry(radius * 1.18, radius * 1.186, 128);
      const orbitMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.28
      });
      const orbitRing = new THREE.Mesh(orbitGeo, orbitMat);
      orbitRing.rotation.x = Math.PI / 2.25;
      orbitRing.rotation.y = 0.2;
      globe.add(orbitRing);
      const orbitGeo2 = new THREE.RingGeometry(radius * 1.26, radius * 1.265, 128);
      const orbitMat2 = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.19
      });
      const orbitRing2 = new THREE.Mesh(orbitGeo2, orbitMat2);
      orbitRing2.rotation.x = Math.PI / 2.6;
      orbitRing2.rotation.y = -0.45;
      globe.add(orbitRing2);
      disposables.push(orbitGeo, orbitMat, orbitGeo2, orbitMat2);

      // Tiny crisp 3D sculptural Location Pins bobbing on the 5 flagship hubs + major cities
      const pinCities = [
        { lat: 20.59, lng: 78.96, color: 0xfbbf24, scale: 1.05 }, // India hub
        { lat: 17.38, lng: 78.48, color: 0xf59e0b, scale: 0.72 }, // Hyderabad
        { lat: 19.07, lng: 72.87, color: 0xfde68a, scale: 0.68 }, // Mumbai
        { lat: 28.61, lng: 77.21, color: 0xf59e0b, scale: 0.68 }, // Delhi
        { lat: 37.09, lng: -95.71, color: 0x38bdf8, scale: 1.0 }, // US hub
        { lat: 40.71, lng: -74.01, color: 0x7dd3fc, scale: 0.7 }, // New York
        { lat: 32.78, lng: -96.8, color: 0x38bdf8, scale: 0.66 }, // Dallas
        { lat: 54.0, lng: -2.5, color: 0x34d399, scale: 0.98 }, // UK hub
        { lat: 51.51, lng: -0.12, color: 0x6ee7b7, scale: 0.68 }, // London
        { lat: -25.27, lng: 133.77, color: 0x2dd4bf, scale: 0.95 }, // AU hub
        { lat: -33.86, lng: 151.21, color: 0x5eead4, scale: 0.68 }, // Sydney
        { lat: 23.8, lng: 54.3, color: 0xf59e0b, scale: 0.95 }, // UAE hub
        { lat: 25.2, lng: 55.27, color: 0xfde68a, scale: 0.72 } // Dubai
      ];
      const pinStemGeo = new THREE.ConeGeometry(0.022, 0.13, 10);
      pinStemGeo.rotateX(Math.PI);
      pinStemGeo.translate(0, 0.065, 0);
      const pinHeadGeo = new THREE.SphereGeometry(0.036, 12, 12);
      pinHeadGeo.translate(0, 0.145, 0);
      const haloGeo = new THREE.RingGeometry(0.044, 0.064, 24);
      const sparkGeo = new THREE.SphereGeometry(0.026, 10, 10);
      disposables.push(pinStemGeo, pinHeadGeo, haloGeo, sparkGeo);
      const halos = [];
      const pinGroups = [];
      const travelers = [];
      const upVec = new THREE.Vector3(0, 1, 0);

      pinCities.forEach((info, idx) => {
        const pos = latLngToVec3(info.lat, info.lng, radius * 1.012);
        const normal = pos.clone().normalize();
        const pinGrp = new THREE.Group();
        pinGrp.position.copy(pos);
        pinGrp.quaternion.setFromUnitVectors(upVec, normal);
        pinGrp.scale.setScalar(info.scale);

        const pMat = new THREE.MeshBasicMaterial({ color: info.color });
        const stem = new THREE.Mesh(pinStemGeo, pMat);
        const head = new THREE.Mesh(pinHeadGeo, pMat);
        pinGrp.add(stem, head);
        globe.add(pinGrp);
        pinGroups.push({ grp: pinGrp, basePos: pos, normal, phase: idx * 0.65 });

        const hMat = new THREE.MeshBasicMaterial({ color: info.color, side: THREE.DoubleSide, transparent: true, opacity: 0.55 });
        const halo = new THREE.Mesh(haloGeo, hMat);
        halo.position.copy(pos);
        halo.lookAt(pos.clone().multiplyScalar(2));
        globe.add(halo);
        halos.push({ mesh: halo, mat: hMat });
        disposables.push(pMat, hMat);
      });

      // Intercontinental curved flight arcs + white sparks
      ARCS.forEach(([a, b, hex], idx) => {
        const pA = latLngToVec3(MARKET_COORDS[a].lat, MARKET_COORDS[a].lng, radius * 1.015);
        const pB = latLngToVec3(MARKET_COORDS[b].lat, MARKET_COORDS[b].lng, radius * 1.015);
        const dist = pA.distanceTo(pB);
        const mid = pA.clone().add(pB).multiplyScalar(0.5).normalize().multiplyScalar(radius + dist * 0.24);
        const curve = new THREE.QuadraticBezierCurve3(pA, mid, pB);
        const arcGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(48));
        const arcMat = new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.42 });
        globe.add(new THREE.Line(arcGeo, arcMat));
        disposables.push(arcGeo, arcMat);

        const sMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const head = new THREE.Mesh(sparkGeo, sMat);
        const tailMat = new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.78 });
        const tail = new THREE.Mesh(sparkGeo, tailMat);
        tail.scale.setScalar(0.68);
        globe.add(head, tail);
        disposables.push(sMat, tailMat);
        travelers.push({ head, tail, curve, offset: idx * 0.19, speed: 0.22 + (idx % 3) * 0.065 });
      });

      const onPointer = (e) => {
        pointerRef.current.x = (e.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
        pointerRef.current.y = (e.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
      };
      const onResize = () => {
        if (!host || !renderer) return;
        const nw = host.clientWidth || window.innerWidth || 1280;
        const nh = host.clientHeight || window.innerHeight || 800;
        camera.aspect = nw / Math.max(nh, 1);
        camera.position.z = nw < 640 ? 10.2 : (nw < 1024 ? 8.8 : 7.85);
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      };
      onResize();
      window.addEventListener('pointermove', onPointer, { passive: true });
      window.addEventListener('resize', onResize, { passive: true });

      let visible = true;
      if (typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver((entries) => {
          visible = entries.some((e) => e.isIntersecting);
        }, { threshold: 0.04 });
        observer.observe(host);
      }

      const start = performance.now();
      const renderFrame = (now) => {
        if (visible) {
          const t = (now - start) * 0.001;
          const px = reduced ? 0 : pointerRef.current.x;
          const py = reduced ? 0 : pointerRef.current.y;

          rig.rotation.y += (px * 0.12 - rig.rotation.y) * 0.04;
          rig.rotation.x += (py * 0.07 - rig.rotation.x) * 0.04;

          const sway = reduced ? 0 : Math.sin(t * 0.16) * 0.22;
          globe.rotation.y += (targetRotYRef.current + sway - globe.rotation.y) * 0.035;
          globe.rotation.x += (targetRotXRef.current - globe.rotation.x) * 0.035;

          stars.rotation.y = reduced ? 0 : t * 0.012;
          orbitRing.rotation.z = reduced ? 0 : t * 0.12;
          orbitRing2.rotation.z = reduced ? 0 : -t * 0.085;

          halos.forEach(({ mesh, mat }, idx) => {
            const p = reduced ? 0.2 : ((t * 0.74 + idx * 0.17) % 1);
            const s = 0.85 + p * 1.45;
            mesh.scale.set(s, s, 1);
            mat.opacity = (1 - p) * 0.62;
          });
          pinGroups.forEach(({ grp, basePos, normal, phase }) => {
            const bob = reduced ? 0 : Math.sin(t * 2.4 + phase) * 0.05;
            grp.position.copy(basePos).addScaledVector(normal, bob);
          });
          travelers.forEach(({ head, tail, curve, offset, speed }) => {
            const u = reduced ? 0.5 : (t * speed + offset) % 1;
            const uTail = (u + 0.96) % 1;
            head.position.copy(curve.getPointAt(u));
            if (tail) tail.position.copy(curve.getPointAt(uTail));
          });

          renderer.render(scene, camera);
        }
        if (!reduced) frameId = window.requestAnimationFrame(renderFrame);
      };
      frameId = window.requestAnimationFrame(renderFrame);

      return () => {
        window.cancelAnimationFrame(frameId);
        window.removeEventListener('pointermove', onPointer);
        window.removeEventListener('resize', onResize);
        observer?.disconnect();
        disposables.forEach((d) => { try { d.dispose(); } catch (_) { /* ignore */ } });
        renderer?.dispose();
      };
    } catch (_) {
      setFailed(true);
      return undefined;
    }
  }, [failed]);

  if (failed) return null;
  return (
    <div className="hero-3d-globe-wrap" aria-hidden="true">
      <div className="hero-3d-globe-halo" />
      <div ref={hostRef} className="hero-3d-globe-canvas" />
    </div>
  );
}
