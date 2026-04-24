'use client';

import { useEffect, useRef } from 'react';
import * as THREE from 'three';

const POINT_COUNT = 600;
const SPHERE_RADIUS = 1.0;
// Base warm orange (0xc96442) and hot highlight (near-white warm)
const BASE_RGB: [number, number, number] = [0.788, 0.392, 0.259];
const HOT_RGB: [number, number, number] = [1.0, 0.933, 0.733];
const HOP_DURATION_MS = 320;

export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface Pulse {
  from: number;
  to: number;
  startTime: number;
  hopsLeft: number;
}

const SPIKE_RATE: Record<OrbState, number> = {
  idle: 0.25,
  listening: 1.6,
  thinking: 3.2,
  speaking: 5.0,
};

function fibonacciSphere(n: number, radius: number): Float32Array {
  const positions = new Float32Array(n * 3);
  const golden = (1 + Math.sqrt(5)) / 2;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const inclination = Math.acos(1 - 2 * t);
    const azimuth = (2 * Math.PI * i) / golden;
    positions[i * 3] = radius * Math.sin(inclination) * Math.cos(azimuth);
    positions[i * 3 + 1] = radius * Math.sin(inclination) * Math.sin(azimuth);
    positions[i * 3 + 2] = radius * Math.cos(inclination);
  }
  return positions;
}

function makeSoftCircleTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.Texture();
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.55, 'rgba(255,255,255,1)');
  g.addColorStop(0.78, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

interface Props {
  state: OrbState;
  pulse: number;
}

export default function PersonaOrb({ state, pulse }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<OrbState>(state);
  const pulseRef = useRef(pulse);

  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { pulseRef.current = pulse; }, [pulse]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const fibo = fibonacciSphere(POINT_COUNT, SPHERE_RADIUS);

    // Neighbour pairs (6 nearest) + flat neighbour index
    const pairs: number[] = [];
    const neighbours: number[][] = Array.from({ length: POINT_COUNT }, () => []);
    for (let i = 0; i < POINT_COUNT; i++) {
      const dists: { idx: number; d: number }[] = [];
      for (let j = 0; j < POINT_COUNT; j++) {
        if (i === j) continue;
        const dx = fibo[i * 3]! - fibo[j * 3]!;
        const dy = fibo[i * 3 + 1]! - fibo[j * 3 + 1]!;
        const dz = fibo[i * 3 + 2]! - fibo[j * 3 + 2]!;
        dists.push({ idx: j, d: dx * dx + dy * dy + dz * dz });
      }
      dists.sort((a, b) => a.d - b.d);
      for (let k = 0; k < 6; k++) {
        const j = dists[k]!.idx;
        neighbours[i]!.push(j);
        if (j > i) pairs.push(i, j);
      }
    }
    const indices = new Uint16Array(pairs);

    // Scene
    const width = Math.max(mount.clientWidth, 1);
    const height = Math.max(mount.clientHeight, 1);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
    camera.position.set(0, 0, 4.0);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    mount.appendChild(renderer.domElement);
    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';

    const texture = makeSoftCircleTexture();

    // Shared position + color attributes between points and lines
    const posAttr = new THREE.BufferAttribute(fibo, 3);

    const colorArr = new Float32Array(POINT_COUNT * 3);
    for (let i = 0; i < POINT_COUNT; i++) {
      colorArr[i * 3] = BASE_RGB[0];
      colorArr[i * 3 + 1] = BASE_RGB[1];
      colorArr[i * 3 + 2] = BASE_RGB[2];
    }
    const colorAttr = new THREE.BufferAttribute(colorArr, 3).setUsage(THREE.DynamicDrawUsage);

    const pGeom = new THREE.BufferGeometry();
    pGeom.setAttribute('position', posAttr);
    pGeom.setAttribute('color', colorAttr);
    const pMat = new THREE.PointsMaterial({
      map: texture,
      size: 0.042,
      sizeAttenuation: true,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(pGeom, pMat);

    const lGeom = new THREE.BufferGeometry();
    lGeom.setAttribute('position', posAttr);
    lGeom.setAttribute('color', colorAttr);
    lGeom.setIndex(new THREE.BufferAttribute(indices, 1));
    const lMat = new THREE.LineBasicMaterial({
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      vertexColors: true,
    });
    const lines = new THREE.LineSegments(lGeom, lMat);

    const group = new THREE.Group();
    group.add(points);
    group.add(lines);
    scene.add(group);

    // Neural state
    const activation = new Float32Array(POINT_COUNT);
    const pulses: Pulse[] = [];
    let processedPulse = pulseRef.current;

    const fireSpike = (seed: number, hopsLeft: number, now: number, fanProb = 0.55) => {
      activation[seed] = 1;
      const ns = neighbours[seed]!;
      for (const n of ns) {
        if (Math.random() < fanProb) {
          pulses.push({ from: seed, to: n, startTime: now, hopsLeft });
        }
      }
    };

    // Render loop
    let currentRotY = 0;
    let currentScale = 1;
    let currentLineOpacity = 0.12;
    let currentSize = 0.04;
    const startTime = performance.now();
    let lastFrame = startTime;
    let raf = 0;

    const render = () => {
      const now = performance.now();
      const t = (now - startTime) / 1000;
      const dt = Math.min(0.05, (now - lastFrame) / 1000);
      lastFrame = now;

      const s = stateRef.current;

      // 1. External pulses (TTS boundary events)
      while (pulseRef.current > processedPulse) {
        processedPulse++;
        const seed = Math.floor(Math.random() * POINT_COUNT);
        fireSpike(seed, 3, now, 0.65);
      }

      // 2. Spontaneous spikes based on state
      const rate = SPIKE_RATE[s];
      if (Math.random() < rate * dt) {
        const seed = Math.floor(Math.random() * POINT_COUNT);
        const hops = s === 'speaking' ? 3 : s === 'thinking' ? 2 : 1;
        fireSpike(seed, hops, now, 0.45);
      }

      // 3. Advance in-flight pulses
      for (let i = pulses.length - 1; i >= 0; i--) {
        const p = pulses[i]!;
        if (now - p.startTime >= HOP_DURATION_MS) {
          activation[p.to] = 1;
          if (p.hopsLeft > 0) {
            const ns = neighbours[p.to]!;
            for (const n of ns) {
              if (n === p.from) continue;
              if (Math.random() < 0.3) {
                pulses.push({ from: p.to, to: n, startTime: now, hopsLeft: p.hopsLeft - 1 });
              }
            }
          }
          pulses.splice(i, 1);
        }
      }

      // 4. Decay activation (per-second decay rate; adjust by dt)
      const decay = Math.exp(-3.2 * dt); // half-life ~0.22s
      for (let i = 0; i < POINT_COUNT; i++) {
        activation[i] *= decay;
      }

      // 5. Write colors
      for (let i = 0; i < POINT_COUNT; i++) {
        const a = activation[i]!;
        colorArr[i * 3] = BASE_RGB[0] + (HOT_RGB[0] - BASE_RGB[0]) * a;
        colorArr[i * 3 + 1] = BASE_RGB[1] + (HOT_RGB[1] - BASE_RGB[1]) * a;
        colorArr[i * 3 + 2] = BASE_RGB[2] + (HOT_RGB[2] - BASE_RGB[2]) * a;
      }
      colorAttr.needsUpdate = true;

      // 6. State-driven global motion
      let targetRotSpeed = 0.08;
      let targetScale = 1;
      let targetLineOp = 0.15;
      let targetSize = 0.042;

      if (s === 'listening') {
        targetRotSpeed = 0.15;
        targetScale = 1.06;
        targetLineOp = 0.25;
        targetSize = 0.046;
      } else if (s === 'thinking') {
        targetRotSpeed = 0.05;
        targetScale = 1 + Math.sin(t * 1.4) * 0.035;
        targetLineOp = 0.3;
        targetSize = 0.042;
      } else if (s === 'speaking') {
        targetRotSpeed = 0.17;
        targetScale = 1.04 + Math.sin(t * 4) * 0.025;
        targetLineOp = 0.36;
        targetSize = 0.05;
      }

      const easing = 0.08;
      currentRotY += targetRotSpeed * dt;
      currentScale += (targetScale - currentScale) * easing;
      currentLineOpacity += (targetLineOp - currentLineOpacity) * easing;
      currentSize += (targetSize - currentSize) * easing;

      group.rotation.y = currentRotY;
      group.rotation.x = Math.sin(t * 0.12) * 0.12;
      group.scale.setScalar(currentScale);
      lMat.opacity = currentLineOpacity;
      pMat.size = currentSize;

      renderer.render(scene, camera);
      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);

    const resize = () => {
      const w = Math.max(mount.clientWidth, 1);
      const h = Math.max(mount.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      pGeom.dispose();
      lGeom.dispose();
      pMat.dispose();
      lMat.dispose();
      texture.dispose();
      renderer.dispose();
      if (canvas.parentNode === mount) mount.removeChild(canvas);
    };
  }, []);

  return <div ref={mountRef} style={{ width: '100%', height: '100%' }} />;
}
