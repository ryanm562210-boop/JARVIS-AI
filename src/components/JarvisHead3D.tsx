import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { JarvisStatus } from "../types/jarvis";
import { ArcReactor } from "./ArcReactor";

interface JarvisHead3DProps {
  status: JarvisStatus;
  micActive: boolean;
  headActive: boolean;
  micAnalyser: AnalyserNode | null;
  outputAnalyser: AnalyserNode | null;
  onPrimaryClick: () => void;
}

const STATUS_LABELS: Record<JarvisStatus, string> = {
  offline: "Core Dormant",
  connecting: "Initializing Holo-Link",
  standby: "Standby · Mic Muted",
  listening: "Listening",
  thinking: "Processing",
  speaking: "Speaking",
  error: "Link Fault",
};

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    if (!gl) return true;
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "") : "";
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(renderer);
  } catch {
    return true;
  }
}

function createSoftParticleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(224, 242, 254, 1)");
    grad.addColorStop(0.35, "rgba(56, 189, 248, 0.85)");
    grad.addColorStop(0.75, "rgba(6, 182, 212, 0.2)");
    grad.addColorStop(1, "rgba(6, 182, 212, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function sculptCraniumGeometry(radius: number, widthSeg: number, heightSeg: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(radius, widthSeg, heightSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = y / radius; // -1..1
    const nz = z / radius;
    const nx = x / radius;

    // Elongate head slightly & taper lower half toward jaw/cheek
    y *= 1.18;
    const lowerTaper = ny < 0 ? 1 + ny * 0.28 : 1 - ny * 0.08;
    x *= 0.84 * lowerTaper;
    z *= 1.04;

    // Flatten side temples above ear line
    if (Math.abs(nx) > 0.62 && ny > -0.2 && ny < 0.55) {
      x *= 0.92;
    }

    // Subtle brow overhang & face plane flattening
    if (nz > 0.35) {
      if (ny > 0.08 && ny < 0.38) {
        z += 0.055 * (1 - Math.abs(nx) * 0.65);
      } else if (ny <= 0.08 && ny > -0.45) {
        z *= 0.96;
      }
    }

    // Trim very bottom so neck conduit blends cleanly
    if (y < -radius * 0.86) {
      y = -radius * 0.86;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

export function JarvisHead3D({
  status,
  micActive,
  headActive,
  micAnalyser,
  outputAnalyser,
  onPrimaryClick,
}: JarvisHead3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  // Mutable state refs read inside WebGL animation loop without re-creating scene
  const statusRef = useRef<JarvisStatus>(status);
  const micActiveRef = useRef<boolean>(micActive);
  const headActiveRef = useRef<boolean>(headActive);
  const micAnalyserRef = useRef<AnalyserNode | null>(micAnalyser);
  const outputAnalyserRef = useRef<AnalyserNode | null>(outputAnalyser);
  const onPrimaryClickRef = useRef(onPrimaryClick);

  statusRef.current = status;
  micActiveRef.current = micActive;
  headActiveRef.current = headActive;
  micAnalyserRef.current = micAnalyser;
  outputAnalyserRef.current = outputAnalyser;
  onPrimaryClickRef.current = onPrimaryClick;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = Math.max(container.clientWidth, 260);
    const height = Math.max(container.clientHeight, 260);

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.setClearColor(0x000000, 0);

    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x04070d, 0.055);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 40);
    camera.position.set(0, 0.22, 4.35);
    camera.lookAt(0, 0.06, 0);

    // Environment map via RoomEnvironment + PMREMGenerator
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmrem.dispose();

    // 3-point holographic studio lighting
    const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x050b18, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xe0f2fe, 1.45);
    keyLight.position.set(2.8, 3.4, 3.6);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x06b6d4, 1.85);
    rimLight.position.set(-3.2, 1.5, -2.5);
    scene.add(rimLight);

    const corePointLight = new THREE.PointLight(0x22d3ee, 2.2, 7.5, 1.6);
    corePointLight.position.set(0, -0.35, 0.45);
    scene.add(corePointLight);

    // Track disposables cleanly
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];

    const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const regMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    // Shared dynamic materials
    const armorMat = regMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x0a1c36,
        emissive: 0x041d33,
        emissiveIntensity: 0.55,
        metalness: 0.78,
        roughness: 0.22,
        clearcoat: 1.0,
        clearcoatRoughness: 0.14,
        transparent: true,
        opacity: 0.86,
      })
    );

    const innerPlateMat = regMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x0f2d4d,
        emissive: 0x083b5e,
        emissiveIntensity: 0.45,
        metalness: 0.85,
        roughness: 0.18,
        clearcoat: 0.8,
        transparent: true,
        opacity: 0.9,
      })
    );

    const wireMat = regMat(
      new THREE.LineBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    const accentWireMat = regMat(
      new THREE.LineBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    const eyeGlowMat = regMat(
      new THREE.MeshStandardMaterial({
        color: 0xe0f2fe,
        emissive: 0x38bdf8,
        emissiveIntensity: 2.4,
        roughness: 0.1,
        metalness: 0.1,
      })
    );

    const energyRingMat = regMat(
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );

    // Holographic scanline shader material for inner aura + projection cone
    const holoShaderMat = regMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(0x22d3ee) },
          uEnergy: { value: 0 },
          uOpacity: { value: 0.42 },
        },
        vertexShader: `
          varying vec3 vNormalView;
          varying vec3 vWorldPos;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vNormalView = normalize(normalMatrix * normal);
            vec4 worldPos = modelMatrix * vec4(position, 1.0);
            vWorldPos = worldPos.xyz;
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform vec3 uColor;
          uniform float uEnergy;
          uniform float uOpacity;
          varying vec3 vNormalView;
          varying vec3 vWorldPos;
          varying vec2 vUv;
          void main() {
            vec3 viewDir = normalize(cameraPosition - vWorldPos);
            float fresnel = pow(1.0 - abs(dot(viewDir, normalize(vNormalView))), 2.2);
            float scan = 0.72 + 0.28 * sin(vWorldPos.y * 54.0 - uTime * 5.0);
            float alpha = (0.14 + fresnel * 0.78) * scan * (uOpacity + uEnergy * 0.35);
            gl_FragColor = vec4(uColor * (1.1 + uEnergy * 0.75), clamp(alpha, 0.0, 0.95));
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );

    const beamShaderMat = regMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(0x06b6d4) },
          uActive: { value: 0 },
          uEnergy: { value: 0 },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormalView;
          void main() {
            vUv = uv;
            vNormalView = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform vec3 uColor;
          uniform float uActive;
          uniform float uEnergy;
          varying vec2 vUv;
          varying vec3 vNormalView;
          void main() {
            float verticalFade = pow(1.0 - vUv.y, 1.45) * smoothstep(0.0, 0.14, vUv.y);
            float scan = 0.75 + 0.25 * sin(vUv.y * 46.0 - uTime * 4.2);
            float edge = 0.55 + 0.45 * abs(vNormalView.z);
            float alpha = verticalFade * scan * edge * uActive * (0.28 + uEnergy * 0.22);
            gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 0.55));
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );

    // =========================================================================
    // 1. 3D ARC REACTOR EMITTER PEDESTAL (Always present; tilts flat when active)
    // =========================================================================
    const pedestalGroup = new THREE.Group();
    pedestalGroup.position.set(0, -0.05, 0);
    pedestalGroup.rotation.x = 0.42;
    scene.add(pedestalGroup);

    const outerBezel = new THREE.Mesh(
      regGeo(new THREE.TorusGeometry(0.86, 0.032, 14, 64)),
      innerPlateMat
    );
    pedestalGroup.add(outerBezel);

    const outerGlowRing = new THREE.Mesh(
      regGeo(new THREE.TorusGeometry(0.8, 0.012, 10, 64)),
      energyRingMat
    );
    outerGlowRing.position.z = 0.025;
    pedestalGroup.add(outerGlowRing);

    // Instanced 12 electromagnetic capacitor fins
    const coilCount = 12;
    const coilGeo = regGeo(new THREE.BoxGeometry(0.075, 0.22, 0.045));
    const coilMesh = new THREE.InstancedMesh(coilGeo, eyeGlowMat, coilCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < coilCount; i++) {
      const a = (i / coilCount) * Math.PI * 2;
      dummy.position.set(Math.cos(a) * 0.65, Math.sin(a) * 0.65, 0.015);
      dummy.rotation.set(0, 0, a + Math.PI / 2);
      dummy.updateMatrix();
      coilMesh.setMatrixAt(i, dummy.matrix);
    }
    coilMesh.instanceMatrix.needsUpdate = true;
    pedestalGroup.add(coilMesh);

    const statorRing = new THREE.Mesh(
      regGeo(new THREE.RingGeometry(0.42, 0.49, 48, 1)),
      energyRingMat
    );
    statorRing.position.z = 0.02;
    pedestalGroup.add(statorRing);

    const reactorCore = new THREE.Mesh(
      regGeo(new THREE.CircleGeometry(0.35, 48)),
      holoShaderMat
    );
    reactorCore.position.z = 0.01;
    pedestalGroup.add(reactorCore);

    const emitterRingMesh = new THREE.Mesh(
      regGeo(new THREE.TorusGeometry(0.36, 0.018, 10, 48)),
      eyeGlowMat
    );
    emitterRingMesh.position.z = 0.02;
    pedestalGroup.add(emitterRingMesh);

    // Volumetric projection cone rising above pedestal
    const projectionCone = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(1.15, 0.38, 2.05, 40, 1, true)),
      beamShaderMat
    );
    projectionCone.position.set(0, -0.02, 0);
    scene.add(projectionCone);

    // =========================================================================
    // 2. FLOATING 3D HOLOGRAPHIC JARVIS HEAD (Materializes when active)
    // =========================================================================
    const headStageGroup = new THREE.Group();
    headStageGroup.position.set(0, 0.26, 0);
    scene.add(headStageGroup);

    const headPivotGroup = new THREE.Group();
    headStageGroup.add(headPivotGroup);

    // A. Sculpted Cranium + Holographic Wireframe Cage
    const craniumGeo = regGeo(sculptCraniumGeometry(0.49, 28, 22));
    const craniumMesh = new THREE.Mesh(craniumGeo, armorMat);
    headPivotGroup.add(craniumMesh);

    const cageGeo = regGeo(sculptCraniumGeometry(0.506, 16, 12));
    const craniumWire = new THREE.LineSegments(regGeo(new THREE.EdgesGeometry(cageGeo, 8)), wireMat);
    headPivotGroup.add(craniumWire);

    const innerAuraMesh = new THREE.Mesh(
      regGeo(sculptCraniumGeometry(0.475, 22, 16)),
      holoShaderMat
    );
    headPivotGroup.add(innerAuraMesh);

    // B. Forehead Crest & Central Neural Node
    const crestShape = new THREE.Shape();
    crestShape.moveTo(0, 0.28);
    crestShape.lineTo(0.11, 0.18);
    crestShape.lineTo(0.045, -0.02);
    crestShape.lineTo(0, -0.08);
    crestShape.lineTo(-0.045, -0.02);
    crestShape.lineTo(-0.11, 0.18);
    crestShape.closePath();

    const crestGeo = regGeo(
      new THREE.ExtrudeGeometry(crestShape, {
        depth: 0.055,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.012,
        bevelSegments: 2,
      })
    );
    const crestMesh = new THREE.Mesh(crestGeo, innerPlateMat);
    crestMesh.position.set(0, 0.17, 0.415);
    crestMesh.rotation.x = -0.22;
    headPivotGroup.add(crestMesh);

    const crestEdges = new THREE.LineSegments(regGeo(new THREE.EdgesGeometry(crestGeo, 18)), accentWireMat);
    crestMesh.add(crestEdges);

    // Nose Bridge Ridge
    const noseRidge = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.018, 0.042, 0.24, 6)),
      innerPlateMat
    );
    noseRidge.position.set(0, 0.01, 0.475);
    noseRidge.rotation.x = -0.14;
    headPivotGroup.add(noseRidge);

    // C. Left & Right Cheekbone & Brow Visor Plates
    const cheekShape = new THREE.Shape();
    cheekShape.moveTo(0, 0.1);
    cheekShape.lineTo(0.24, 0.04);
    cheekShape.lineTo(0.28, -0.15);
    cheekShape.lineTo(0.08, -0.22);
    cheekShape.lineTo(-0.02, -0.04);
    cheekShape.closePath();

    const cheekGeo = regGeo(
      new THREE.ExtrudeGeometry(cheekShape, {
        depth: 0.05,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.01,
        bevelSegments: 2,
      })
    );

    const leftCheek = new THREE.Mesh(cheekGeo, innerPlateMat);
    leftCheek.position.set(-0.37, -0.03, 0.27);
    leftCheek.rotation.set(0.08, -0.58, -0.06);
    leftCheek.add(new THREE.LineSegments(regGeo(new THREE.EdgesGeometry(cheekGeo, 20)), wireMat));
    headPivotGroup.add(leftCheek);

    const rightCheek = new THREE.Mesh(cheekGeo, innerPlateMat);
    rightCheek.scale.x = -1;
    rightCheek.position.set(0.37, -0.03, 0.27);
    rightCheek.rotation.set(0.08, 0.58, 0.06);
    rightCheek.add(new THREE.LineSegments(regGeo(new THREE.EdgesGeometry(cheekGeo, 20)), wireMat));
    headPivotGroup.add(rightCheek);

    // D. Luminous Angled Holographic Eyes + Ocular Reticles
    const eyeShape = new THREE.Shape();
    eyeShape.moveTo(-0.09, 0.022);
    eyeShape.lineTo(0.085, 0.042);
    eyeShape.lineTo(0.095, -0.015);
    eyeShape.lineTo(-0.075, -0.025);
    eyeShape.closePath();

    const eyeGeo = regGeo(
      new THREE.ExtrudeGeometry(eyeShape, {
        depth: 0.02,
        bevelEnabled: true,
        bevelThickness: 0.005,
        bevelSize: 0.004,
        bevelSegments: 1,
      })
    );

    const leftEye = new THREE.Mesh(eyeGeo, eyeGlowMat);
    leftEye.position.set(-0.17, 0.085, 0.455);
    leftEye.rotation.set(0, -0.22, -0.1);
    headPivotGroup.add(leftEye);

    const rightEye = new THREE.Mesh(eyeGeo, eyeGlowMat);
    rightEye.scale.x = -1;
    rightEye.position.set(0.17, 0.085, 0.455);
    rightEye.rotation.set(0, 0.22, 0.1);
    headPivotGroup.add(rightEye);

    const ocularRingGeo = regGeo(new THREE.RingGeometry(0.062, 0.072, 24, 1, 0, Math.PI * 1.45));
    const eyeHudL = new THREE.Mesh(ocularRingGeo, energyRingMat);
    eyeHudL.position.set(-0.175, 0.085, 0.505);
    eyeHudL.rotation.y = -0.2;
    headPivotGroup.add(eyeHudL);

    const eyeHudR = new THREE.Mesh(ocularRingGeo, energyRingMat);
    eyeHudR.position.set(0.175, 0.085, 0.505);
    eyeHudR.rotation.y = 0.2;
    headPivotGroup.add(eyeHudR);

    // E. Articulated Lower Jaw / Mandible (opens cleanly with voice output)
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, -0.15, -0.04);
    headPivotGroup.add(jawPivot);

    const jawShape = new THREE.Shape();
    jawShape.moveTo(-0.27, 0.03);
    jawShape.lineTo(-0.18, -0.23);
    jawShape.lineTo(-0.07, -0.30);
    jawShape.lineTo(0.07, -0.30);
    jawShape.lineTo(0.18, -0.23);
    jawShape.lineTo(0.27, 0.03);
    jawShape.lineTo(0.14, -0.09);
    jawShape.lineTo(-0.14, -0.09);
    jawShape.closePath();

    const jawGeo = regGeo(
      new THREE.ExtrudeGeometry(jawShape, {
        depth: 0.18,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.012,
        bevelSegments: 2,
      })
    );
    const jawMesh = new THREE.Mesh(jawGeo, innerPlateMat);
    jawMesh.position.set(0, -0.04, 0.28);
    jawMesh.rotation.x = 0.18;
    jawMesh.add(new THREE.LineSegments(regGeo(new THREE.EdgesGeometry(jawGeo, 18)), accentWireMat));
    jawPivot.add(jawMesh);

    // Acoustic voice bars nested inside mouth/chin grille
    const voiceBarGeo = regGeo(new THREE.BoxGeometry(0.18, 0.014, 0.018));
    const voiceBarMat = regMat(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
      })
    );
    const voiceBars: THREE.Mesh[] = [];
    for (let b = 0; b < 3; b++) {
      const bar = new THREE.Mesh(voiceBarGeo, voiceBarMat);
      bar.position.set(0, -0.09 - b * 0.032, 0.47 - b * 0.012);
      bar.scale.x = 1 - b * 0.22;
      jawPivot.add(bar);
      voiceBars.push(bar);
    }

    // F. Temporal Ear Transducers
    const earDiscGeo = regGeo(new THREE.CylinderGeometry(0.13, 0.13, 0.05, 24));
    const earRingGeo = regGeo(new THREE.TorusGeometry(0.145, 0.01, 10, 28));

    const leftEar = new THREE.Group();
    leftEar.position.set(-0.425, 0.02, -0.02);
    leftEar.rotation.z = Math.PI / 2;
    leftEar.add(new THREE.Mesh(earDiscGeo, innerPlateMat));
    const leftEarRing = new THREE.Mesh(earRingGeo, eyeGlowMat);
    leftEarRing.rotation.x = Math.PI / 2;
    leftEarRing.position.y = 0.022;
    leftEar.add(leftEarRing);
    headPivotGroup.add(leftEar);

    const rightEar = new THREE.Group();
    rightEar.position.set(0.425, 0.02, -0.02);
    rightEar.rotation.z = -Math.PI / 2;
    rightEar.add(new THREE.Mesh(earDiscGeo, innerPlateMat));
    const rightEarRing = new THREE.Mesh(earRingGeo, eyeGlowMat);
    rightEarRing.rotation.x = Math.PI / 2;
    rightEarRing.position.y = 0.022;
    rightEar.add(rightEarRing);
    headPivotGroup.add(rightEar);

    // G. Cybernetic Neck Collar Ribs
    const neckGroup = new THREE.Group();
    neckGroup.position.set(0, -0.46, -0.05);
    headPivotGroup.add(neckGroup);

    for (let r = 0; r < 3; r++) {
      const collar = new THREE.Mesh(
        regGeo(new THREE.TorusGeometry(0.24 - r * 0.035, 0.016, 10, 32)),
        r === 1 ? eyeGlowMat : innerPlateMat
      );
      collar.rotation.x = Math.PI / 2;
      collar.position.y = -r * 0.085;
      neckGroup.add(collar);
    }

    // =========================================================================
    // 3. ORBITAL HOLOGRAPHIC HUD RINGS & RISING PARTICLE CLOUD
    // =========================================================================
    const gimbalGroup = new THREE.Group();
    headStageGroup.add(gimbalGroup);

    const ring1 = new THREE.Mesh(
      regGeo(new THREE.TorusGeometry(0.95, 0.008, 8, 72)),
      energyRingMat
    );
    ring1.rotation.set(Math.PI / 2.25, 0.28, 0);
    gimbalGroup.add(ring1);

    const ring2 = new THREE.Mesh(
      regGeo(new THREE.TorusGeometry(1.12, 0.006, 8, 72, Math.PI * 1.35)),
      energyRingMat
    );
    ring2.rotation.set(-Math.PI / 3.2, -0.45, 0.4);
    gimbalGroup.add(ring2);

    const ring3 = new THREE.Mesh(
      regGeo(new THREE.RingGeometry(1.24, 1.265, 64, 1, 0, Math.PI * 1.1)),
      energyRingMat
    );
    ring3.rotation.set(Math.PI / 2.05, 0.1, 0.6);
    gimbalGroup.add(ring3);

    // Floating holographic particles rising inside the beam
    const particleCount = isSoftwareGl ? 85 : 160;
    const particlePositions = new Float32Array(particleCount * 3);
    const particleSpeeds = new Float32Array(particleCount);
    for (let i = 0; i < particleCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 0.25 + Math.random() * 0.92;
      particlePositions[i * 3] = Math.cos(angle) * radius;
      particlePositions[i * 3 + 1] = -1.2 + Math.random() * 2.25;
      particlePositions[i * 3 + 2] = Math.sin(angle) * radius;
      particleSpeeds[i] = 0.22 + Math.random() * 0.35;
    }
    const particleGeo = regGeo(new THREE.BufferGeometry());
    particleGeo.setAttribute("position", new THREE.BufferAttribute(particlePositions, 3));
    const particleTex = createSoftParticleTexture();
    textures.push(particleTex);
    const particleMat = regMat(
      new THREE.PointsMaterial({
        size: 0.055,
        map: particleTex,
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const particleCloud = new THREE.Points(particleGeo, particleMat);
    scene.add(particleCloud);

    // =========================================================================
    // 4. INTERACTION (Hover Parallax, Drag-to-Orbit, Click to Connect/Mute/Interrupt)
    // =========================================================================
    let isDragging = false;
    let dragDistance = 0;
    let lastPtrX = 0;
    let lastPtrY = 0;
    let orbitYaw = 0;
    let orbitPitch = 0;
    let hoverX = 0;
    let hoverY = 0;

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      dragDistance = 0;
      lastPtrX = e.clientX;
      lastPtrY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        hoverX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
        hoverY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      }
      if (!isDragging) return;
      const dx = e.clientX - lastPtrX;
      const dy = e.clientY - lastPtrY;
      dragDistance += Math.hypot(dx, dy);
      orbitYaw = THREE.MathUtils.clamp(orbitYaw + dx * 0.0085, -1.15, 1.15);
      orbitPitch = THREE.MathUtils.clamp(orbitPitch + dy * 0.006, -0.45, 0.45);
      lastPtrX = e.clientX;
      lastPtrY = e.clientY;
    };

    const onPointerUp = () => {
      if (isDragging && dragDistance < 6) {
        onPrimaryClickRef.current();
      }
      isDragging = false;
    };

    const onPointerLeave = () => {
      isDragging = false;
      hoverX = 0;
      hoverY = 0;
    };

    const domEl = renderer.domElement;
    domEl.addEventListener("pointerdown", onPointerDown);
    domEl.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    domEl.addEventListener("pointerleave", onPointerLeave);

    // ResizeObserver for crisp Chromebook viewport adaptation
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 160);
        const h = Math.max(entry.contentRect.height, 160);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    // WebGL context loss safety
    let contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
    };
    domEl.addEventListener("webglcontextlost", onContextLost);
    domEl.addEventListener("webglcontextrestored", onContextRestored);

    // =========================================================================
    // 5. ANIMATION LOOP (Zero GC, Smooth Damp, Audio FFT Sync, Software GL Pacing)
    // =========================================================================
    const freqBuffer = new Uint8Array(64);
    const currentAccentColor = new THREE.Color(0x22d3ee);
    const targetAccentColor = new THREE.Color(0x22d3ee);
    const cyanListening = new THREE.Color(0x22d3ee);
    const skySpeaking = new THREE.Color(0x7dd3fc);
    const amberThinking = new THREE.Color(0x38bdf8);
    const roseError = new THREE.Color(0xf87171);
    const dormantBlue = new THREE.Color(0x0ea5e9);

    let activeAmount = headActiveRef.current ? 1 : 0;
    let smoothedEnergy = 0;
    let elapsed = 0;
    let lastNow = performance.now();
    let rafId = 0;
    let timerId = 0;
    let disposed = false;

    const webglCtx = renderer.getContext();
    const isWebGL2 =
      typeof WebGL2RenderingContext !== "undefined" && webglCtx instanceof WebGL2RenderingContext;

    const afterDraw = (cb: () => void) => {
      if (!isSoftwareGl) {
        rafId = requestAnimationFrame(cb);
        return;
      }
      if (isWebGL2) {
        const gl2 = webglCtx as WebGL2RenderingContext;
        const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (sync) {
          gl2.flush();
          const poll = () => {
            if (disposed) {
              gl2.deleteSync(sync);
              return;
            }
            const res = gl2.getSyncParameter(sync, gl2.SYNC_STATUS);
            if (res === gl2.SIGNALED || res === gl2.WAIT_FAILED) {
              gl2.deleteSync(sync);
              timerId = window.setTimeout(() => {
                if (!disposed) rafId = requestAnimationFrame(cb);
              }, 32);
            } else {
              timerId = window.setTimeout(poll, 16);
            }
          };
          poll();
          return;
        }
      }
      timerId = window.setTimeout(() => {
        if (!disposed) rafId = requestAnimationFrame(cb);
      }, 80);
    };

    const tick = () => {
      if (disposed) return;
      if (contextLost) {
        afterDraw(tick);
        return;
      }

      const now = performance.now();
      const dt = Math.min((now - lastNow) / 1000, 0.1);
      lastNow = now;
      if (!prefersReducedMotion) {
        elapsed += dt;
      }

      const currentStatus = statusRef.current;
      const isHeadVisibleTarget = headActiveRef.current;

      // Measure real audio amplitude from output (speaking) or mic (listening)
      let rawEnergy = 0;
      const activeAnalyser =
        currentStatus === "speaking" && outputAnalyserRef.current
          ? outputAnalyserRef.current
          : micActiveRef.current && micAnalyserRef.current
            ? micAnalyserRef.current
            : null;

      if (activeAnalyser) {
        activeAnalyser.getByteFrequencyData(freqBuffer);
        let sum = 0;
        const bins = Math.min(28, freqBuffer.length);
        for (let i = 0; i < bins; i++) {
          sum += freqBuffer[i];
        }
        rawEnergy = Math.min(1, sum / (bins * 135));
      }

      smoothedEnergy = THREE.MathUtils.damp(smoothedEnergy, rawEnergy, 14, dt);
      activeAmount = THREE.MathUtils.damp(activeAmount, isHeadVisibleTarget ? 1 : 0, 5.2, dt);

      // Slowly return manual drag orbit toward operator look direction when released
      if (!isDragging) {
        orbitYaw = THREE.MathUtils.damp(orbitYaw, 0, 3.2, dt);
        orbitPitch = THREE.MathUtils.damp(orbitPitch, 0, 3.2, dt);
      }

      // Target color by real system state
      if (currentStatus === "error") {
        targetAccentColor.copy(roseError);
      } else if (currentStatus === "speaking") {
        targetAccentColor.copy(skySpeaking);
      } else if (currentStatus === "thinking" || currentStatus === "connecting") {
        targetAccentColor.copy(amberThinking);
      } else if (currentStatus === "listening") {
        targetAccentColor.copy(cyanListening);
      } else {
        targetAccentColor.copy(dormantBlue);
      }
      currentAccentColor.lerp(targetAccentColor, Math.min(1, dt * 6));

      // Apply state colors cleanly
      wireMat.color.copy(currentAccentColor);
      accentWireMat.color.copy(currentAccentColor);
      eyeGlowMat.emissive.copy(currentAccentColor);
      eyeGlowMat.emissiveIntensity =
        currentStatus === "offline"
          ? 0.9
          : currentStatus === "speaking"
            ? 2.2 + smoothedEnergy * 2.2
            : 1.6 + smoothedEnergy * 1.4;
      energyRingMat.color.copy(currentAccentColor);
      rimLight.color.copy(currentAccentColor);
      corePointLight.color.copy(currentAccentColor);
      corePointLight.intensity = 1.4 + activeAmount * 1.4 + smoothedEnergy * 2.2;
      particleMat.color.copy(currentAccentColor);
      particleMat.opacity = activeAmount * (0.45 + smoothedEnergy * 0.45);

      holoShaderMat.uniforms.uTime.value = elapsed;
      holoShaderMat.uniforms.uColor.value.copy(currentAccentColor);
      holoShaderMat.uniforms.uEnergy.value = smoothedEnergy;
      holoShaderMat.uniforms.uOpacity.value = 0.34 + activeAmount * 0.24;

      beamShaderMat.uniforms.uTime.value = elapsed;
      beamShaderMat.uniforms.uColor.value.copy(currentAccentColor);
      beamShaderMat.uniforms.uActive.value = activeAmount;
      beamShaderMat.uniforms.uEnergy.value = smoothedEnergy;

      // Pedestal smoothly morphs from hero tilted Arc Reactor (offline) -> horizontal holo-table emitter (active)
      pedestalGroup.position.y = THREE.MathUtils.lerp(-0.04, -1.08, activeAmount);
      pedestalGroup.rotation.x = THREE.MathUtils.lerp(0.32, 1.24, activeAmount);
      const pedestalScale = THREE.MathUtils.lerp(1.16, 0.92, activeAmount) + smoothedEnergy * 0.04;
      pedestalGroup.scale.setScalar(pedestalScale);

      const ringSpeedMult =
        currentStatus === "thinking" || currentStatus === "connecting"
          ? 2.4
          : currentStatus === "speaking"
            ? 1.6 + smoothedEnergy
            : isHeadVisibleTarget
              ? 0.75
              : 0.22;

      coilMesh.rotation.z += dt * 0.32 * ringSpeedMult;
      statorRing.rotation.z -= dt * 0.52 * ringSpeedMult;
      outerGlowRing.rotation.z += dt * 0.18 * ringSpeedMult;

      // Floating 3D Head Emergence, Zero-G Levitation & Articulated Voice Jaw
      headStageGroup.visible = activeAmount > 0.015;
      if (headStageGroup.visible) {
        const floatY = prefersReducedMotion ? 0 : Math.sin(elapsed * 1.65) * 0.055;
        headStageGroup.position.y = THREE.MathUtils.lerp(-0.72, 0.26, activeAmount) + floatY;
        const headScale = THREE.MathUtils.lerp(0.2, 1.0, activeAmount);
        headPivotGroup.scale.setScalar(headScale);

        const targetHeadYaw =
          orbitYaw +
          hoverX * 0.22 +
          (prefersReducedMotion ? 0 : Math.sin(elapsed * 0.75) * 0.08);
        const targetHeadPitch =
          orbitPitch +
          hoverY * 0.14 +
          (prefersReducedMotion ? 0 : Math.cos(elapsed * 0.95) * 0.035);

        headPivotGroup.rotation.y = THREE.MathUtils.damp(
          headPivotGroup.rotation.y,
          targetHeadYaw,
          6.5,
          dt
        );
        headPivotGroup.rotation.x = THREE.MathUtils.damp(
          headPivotGroup.rotation.x,
          targetHeadPitch,
          6.5,
          dt
        );

        // Articulated jaw opens smoothly with speech output (and subtle breathing on mic)
        const targetJawOpen =
          currentStatus === "speaking"
            ? 0.02 + smoothedEnergy * 0.22
            : currentStatus === "listening"
              ? smoothedEnergy * 0.06
              : 0;
        jawPivot.rotation.x = THREE.MathUtils.damp(jawPivot.rotation.x, targetJawOpen, 18, dt);
        voiceBarMat.opacity =
          currentStatus === "speaking" ? 0.55 + smoothedEnergy * 0.45 : 0.38 + activeAmount * 0.25;
        for (let b = 0; b < voiceBars.length; b++) {
          const barWave =
            currentStatus === "speaking" ? 0.85 + smoothedEnergy * (0.45 + b * 0.12) : 1;
          voiceBars[b].scale.y = barWave;
        }

        // Ocular reticles & orbital gimbal HUD rings
        eyeHudL.rotation.z += dt * 1.4 * ringSpeedMult;
        eyeHudR.rotation.z -= dt * 1.4 * ringSpeedMult;

        gimbalGroup.scale.setScalar(THREE.MathUtils.lerp(0.35, 1, activeAmount));
        ring1.rotation.z += dt * 0.55 * ringSpeedMult;
        ring2.rotation.z -= dt * 0.42 * ringSpeedMult;
        ring2.rotation.y += dt * 0.24 * ringSpeedMult;
        ring3.rotation.z += dt * 0.32 * ringSpeedMult;
      }

      // Rising holographic particles
      if (!prefersReducedMotion && activeAmount > 0.02) {
        const posAttr = particleGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < particleCount; i++) {
          let py = posAttr.getY(i) + dt * particleSpeeds[i] * (0.8 + smoothedEnergy * 1.8);
          if (py > 1.15) py = -1.15;
          posAttr.setY(i, py);
        }
        posAttr.needsUpdate = true;
        particleCloud.rotation.y += dt * 0.16 * ringSpeedMult;
      }

      renderer.render(scene, camera);
      afterDraw(tick);
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      resizeObserver.disconnect();

      domEl.removeEventListener("pointerdown", onPointerDown);
      domEl.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      domEl.removeEventListener("pointerleave", onPointerLeave);
      domEl.removeEventListener("webglcontextlost", onContextLost);
      domEl.removeEventListener("webglcontextrestored", onContextRestored);

      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      envRT.dispose();
      renderer.dispose();
      if (domEl.parentNode === container) {
        container.removeChild(domEl);
      }
    };
  }, []);

  if (webglUnavailable) {
    return (
      <ArcReactor
        status={status}
        micActive={micActive}
        micAnalyser={micAnalyser}
        outputAnalyser={outputAnalyser}
        onPrimaryClick={onPrimaryClick}
      />
    );
  }

  const isError = status === "error";
  const isSpeaking = status === "speaking";
  const isListening = status === "listening";

  return (
    <div className="relative w-full h-full min-h-[260px] flex flex-col items-center justify-center select-none">
      {/* Three.js WebGL Mount Target (strictly empty container) */}
      <div
        ref={mountRef}
        className="w-full h-full min-h-[260px] cursor-grab active:cursor-grabbing"
        role="button"
        tabIndex={0}
        aria-label={
          status === "speaking"
            ? "Interrupt J.A.R.V.I.S."
            : status === "offline"
              ? "Connect J.A.R.V.I.S. Live Voice"
              : micActive
                ? "Mute Microphone"
                : "Activate Microphone"
        }
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onPrimaryClick();
          }
        }}
      />

      {/* Crisp non-blur HUD state readout anchored cleanly at bottom edge of 3D stage */}
      <div className="pointer-events-none absolute bottom-1 inset-x-0 flex flex-col items-center justify-end gap-1 text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-[#050B18]/90 border border-cyan-500/30">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isError
                ? "bg-rose-400"
                : isSpeaking
                  ? "bg-sky-300"
                  : isListening
                    ? "bg-cyan-400"
                    : headActive
                      ? "bg-cyan-500/80"
                      : "bg-slate-600"
            }`}
          />
          <span
            className={`text-[11px] font-mono uppercase tracking-[0.14em] ${
              isError
                ? "text-rose-300"
                : isSpeaking
                  ? "text-sky-200"
                  : isListening
                    ? "text-cyan-200"
                    : "text-cyan-300/85"
            }`}
          >
            {STATUS_LABELS[status]}
          </span>
        </div>
        <span className="text-[10px] font-mono text-slate-400/90">
          {status === "speaking"
            ? "Drag to orbit · Click head to interrupt"
            : status === "offline"
              ? headActive
                ? "Holo preview active · Click core to connect"
                : "Click core to initialize J.A.R.V.I.S."
              : micActive
                ? "Drag to orbit · Click head to mute"
                : "Drag to orbit · Click head to unmute"}
        </span>
      </div>
    </div>
  );
}
