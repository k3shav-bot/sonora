import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  Grid3X3,
  Layers,
  Move,
  Radio,
  RotateCcw,
  Sparkles,
  Volume2,
  Waves,
} from 'lucide-react';
import {
  CameraMode,
  ComputedSpeakerAcoustics,
  SAREState,
  SAREVizOptions,
  SeatCoord,
  SpeakerId,
  Vec3,
  VirtualSpeaker,
} from '../types/sare';
import { generate63Seats, LISTENING_MODES, WALL_MATERIALS } from '../data/sarePresets';
import { SpeakerLiveMeter } from '../audio/sareEngine';
import { PerformanceTierState } from '../audio/streamLock';

interface CinemaAuditorium3DProps {
  state: SAREState;
  acoustics: ComputedSpeakerAcoustics[];
  readMeters: () => SpeakerLiveMeter[];
  isPlaying: boolean;
  isEnhanced: boolean;
  compact?: boolean;
  pureAudioMode?: boolean;
  perfTier?: PerformanceTierState;
  forceShow3D?: boolean;
  onForceResume3D?: () => void;
  onTogglePureAudioMode?: () => void;
  onSelectSeat: (seatId: string) => void;
  onSelectSpeaker: (speakerId: SpeakerId) => void;
  onMoveSpeaker: (speakerId: SpeakerId, nextPos: Vec3) => void;
  onChangeCameraMode: (mode: CameraMode) => void;
  onToggleViz: (key: keyof SAREVizOptions) => void;
}

const CAMERA_MODES: Array<{ id: CameraMode; label: string; short: string }> = [
  { id: 'cutaway', label: 'Architectural Cutaway', short: 'Cutaway' },
  { id: 'isometric', label: 'Isometric 3D', short: 'Isometric' },
  { id: 'top', label: 'Top-Down Plan', short: 'Top-Down' },
  { id: 'first-person', label: 'First-Person Seat', short: 'Seated POV' },
];

const BAND_COLORS = {
  bass: new THREE.Color('#e87a48'),
  mid: new THREE.Color('#eed091'),
  high: new THREE.Color('#7ec8f2'),
};

const SEAT_COLOR_IDLE = new THREE.Color('#2a2026');
const SEAT_COLOR_HOVER = new THREE.Color('#5a4632');
const SEAT_COLOR_SELECTED = new THREE.Color('#d4af65');
const SEAT_BASE_COLOR = new THREE.Color('#141218');
const SEAT_GOLD_COLOR = new THREE.Color('#9a7b42');
const SEAT_GOLD_SELECTED = new THREE.Color('#f7df9d');

// Module-scope scratch math objects to keep the render loop zero-GC
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3(1, 1, 1);
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);
const _raycaster = new THREE.Raycaster();
const _pointerNdc = new THREE.Vector2();
const _dragPlane = new THREE.Plane();
const _dragHit = new THREE.Vector3();
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _tmpColor = new THREE.Color();
const _wbSpk = new THREE.Vector3();
const _wbEar = new THREE.Vector3();
const _wbCandL = new THREE.Vector3();
const _wbCandR = new THREE.Vector3();
const _wbCandC = new THREE.Vector3();
const _wbCandB = new THREE.Vector3();
const _wbBest = new THREE.Vector3();

const FIXED_WAVE_POOL_SIZE = 72;

interface WaveRingItem {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  speakerId: SpeakerId;
  age: number;
  maxAge: number;
  startPos: THREE.Vector3;
  quat: THREE.Quaternion;
  speed: number;
  baseScale: number;
}

interface SpeakerRig {
  id: SpeakerId;
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  coneMesh: THREE.Mesh;
  coneBaseZ: number;
  hitMesh: THREE.Mesh;
}

function aimToDirection(yawDeg: number, pitchDeg: number, out: THREE.Vector3): THREE.Vector3 {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const cp = Math.cos(pitch);
  return out.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp).normalize();
}

function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const str = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
      if (
        str.includes('swiftshader') ||
        str.includes('llvmpipe') ||
        str.includes('software') ||
        str.includes('mesa offscreen')
      ) {
        return true;
      }
    }
  } catch {
    // ignore
  }
  return false;
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m.dispose());
    } else if (mat) {
      mat.dispose();
    }
  });
}

function computeCameraPreset(
  mode: CameraMode,
  hallW: number,
  hallL: number,
  hallH: number,
  seat: SeatCoord,
  outPos: THREE.Vector3,
  outTarget: THREE.Vector3
): void {
  const centerZ = hallL * 0.5;
  if (mode === 'cutaway') {
    outPos.set(hallW * 0.96, hallH * 1.15, hallL * 0.92);
    outTarget.set(-hallW * 0.04, hallH * 0.24, hallL * 0.44);
  } else if (mode === 'isometric') {
    outPos.set(hallW * 1.08, hallH * 1.52, hallL * 1.18);
    outTarget.set(0, hallH * 0.16, centerZ * 0.92);
  } else if (mode === 'top') {
    outPos.set(0, Math.max(hallW, hallL) * 1.24, centerZ + 0.08);
    outTarget.set(0, 0.5, centerZ);
  } else {
    // First-person seated experience at exact ear coordinate facing curved screen
    outPos.set(seat.earPos.x, seat.earPos.y, seat.earPos.z);
    outTarget.set(seat.earPos.x * 0.15, Math.max(1.8, hallH * 0.44), 0.2);
  }
}

function nearestWallBouncePoint(
  spk: Vec3,
  ear: Vec3,
  hallW: number,
  hallL: number,
  hallH: number
): THREE.Vector3 {
  const halfW = hallW * 0.5;
  _wbSpk.set(spk.x, spk.y, spk.z);
  _wbEar.set(ear.x, ear.y, ear.z);
  let bestDist = Infinity;
  let found = false;

  // Left wall (x = -halfW)
  const mirrorL = -hallW - spk.x;
  const tL = (-halfW - mirrorL) / (ear.x - mirrorL || 1e-4);
  if (tL > 0 && tL < 1) {
    _wbCandL.set(
      -halfW + 0.05,
      THREE.MathUtils.clamp(spk.y + (ear.y - spk.y) * tL, 0.4, hallH - 0.3),
      THREE.MathUtils.clamp(spk.z + (ear.z - spk.z) * tL, 0.4, hallL - 0.4)
    );
    const d = _wbCandL.distanceTo(_wbSpk) + _wbCandL.distanceTo(_wbEar);
    if (d < bestDist) {
      bestDist = d;
      _wbBest.copy(_wbCandL);
      found = true;
    }
  }

  // Right wall (x = +halfW)
  const mirrorR = hallW - spk.x;
  const tR = (halfW - mirrorR) / (ear.x - mirrorR || 1e-4);
  if (tR > 0 && tR < 1) {
    _wbCandR.set(
      halfW - 0.05,
      THREE.MathUtils.clamp(spk.y + (ear.y - spk.y) * tR, 0.4, hallH - 0.3),
      THREE.MathUtils.clamp(spk.z + (ear.z - spk.z) * tR, 0.4, hallL - 0.4)
    );
    const d = _wbCandR.distanceTo(_wbSpk) + _wbCandR.distanceTo(_wbEar);
    if (d < bestDist) {
      bestDist = d;
      _wbBest.copy(_wbCandR);
      found = true;
    }
  }

  // Ceiling (y = hallH)
  const mirrorC = 2 * hallH - spk.y;
  const tC = (hallH - mirrorC) / (ear.y - mirrorC || 1e-4);
  if (tC > 0 && tC < 1) {
    _wbCandC.set(
      THREE.MathUtils.clamp(spk.x + (ear.x - spk.x) * tC, -halfW + 0.4, halfW - 0.4),
      hallH - 0.06,
      THREE.MathUtils.clamp(spk.z + (ear.z - spk.z) * tC, 0.4, hallL - 0.4)
    );
    const d = _wbCandC.distanceTo(_wbSpk) + _wbCandC.distanceTo(_wbEar);
    if (d < bestDist) {
      bestDist = d;
      _wbBest.copy(_wbCandC);
      found = true;
    }
  }

  // Rear wall (z = hallL)
  const mirrorB = 2 * hallL - spk.z;
  const tB = (hallL - mirrorB) / (ear.z - mirrorB || 1e-4);
  if (tB > 0 && tB < 1) {
    _wbCandB.set(
      THREE.MathUtils.clamp(spk.x + (ear.x - spk.x) * tB, -halfW + 0.4, halfW - 0.4),
      THREE.MathUtils.clamp(spk.y + (ear.y - spk.y) * tB, 0.4, hallH - 0.3),
      hallL - 0.06
    );
    const d = _wbCandB.distanceTo(_wbSpk) + _wbCandB.distanceTo(_wbEar);
    if (d < bestDist) {
      bestDist = d;
      _wbBest.copy(_wbCandB);
      found = true;
    }
  }

  if (!found) {
    return _wbBest.set((spk.x + ear.x) * 0.5, hallH - 0.1, (spk.z + ear.z) * 0.5);
  }
  return _wbBest;
}

export const CinemaAuditorium3D: React.FC<CinemaAuditorium3DProps> = ({
  state,
  acoustics,
  readMeters,
  isPlaying,
  isEnhanced,
  compact = false,
  pureAudioMode = false,
  perfTier,
  forceShow3D = false,
  onForceResume3D,
  onTogglePureAudioMode,
  onSelectSeat,
  onSelectSpeaker,
  onMoveSpeaker,
  onChangeCameraMode,
  onToggleViz,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockOpen, setDockOpen] = useState(true);
  const [hoveredInfo, setHoveredInfo] = useState<string | null>(null);
  const [draggingSpeakerCode, setDraggingSpeakerCode] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const seats = useMemo(() => generate63Seats(state.hall), [state.hall]);
  const selectedSeat = useMemo(
    () => seats.find((s) => s.id === state.selectedSeatId) || seats[31],
    [seats, state.selectedSeatId]
  );
  const activeModeProfile = useMemo(
    () => LISTENING_MODES.find((m) => m.id === state.activeMode) || LISTENING_MODES[0],
    [state.activeMode]
  );
  const activeSpeakerCount = useMemo(
    () => acoustics.filter((a) => a.isAudible).length,
    [acoustics]
  );

  // Latest mutable refs so Three.js render loop & pointer handlers never recreate WebGL context
  const stateRef = useRef(state);
  const seatsRef = useRef(seats);
  const acousticsRef = useRef(acoustics);
  const readMetersRef = useRef(readMeters);
  const isPlayingRef = useRef(isPlaying);
  const isEnhancedRef = useRef(isEnhanced);
  const onSelectSeatRef = useRef(onSelectSeat);
  const onSelectSpeakerRef = useRef(onSelectSpeaker);
  const onMoveSpeakerRef = useRef(onMoveSpeaker);

  const isAutoSuspended = Boolean(perfTier?.suspend3DAuditorium && !forceShow3D);
  const perfTierRef = useRef(perfTier);
  perfTierRef.current = perfTier;

  stateRef.current = state;
  seatsRef.current = seats;
  acousticsRef.current = acoustics;
  readMetersRef.current = readMeters;
  isPlayingRef.current = isPlaying;
  isEnhancedRef.current = isEnhanced;
  onSelectSeatRef.current = onSelectSeat;
  onSelectSpeakerRef.current = onSelectSpeaker;
  onMoveSpeakerRef.current = onMoveSpeaker;

  // Imperative scene-rebuild triggers exposed across React effects
  const sceneApiRef = useRef<{
    rebuildArchitecture: () => void;
    syncSpeakers: () => void;
    syncSeatsVisual: () => void;
    snapCameraToMode: (mode: CameraMode, instant?: boolean) => void;
    updateQuality: () => void;
  } | null>(null);

  // Track hall structural signature so architecture only rebuilds when dimensions/material/layout change
  const hallSig = `${state.hall.widthM.toFixed(2)}_${state.hall.lengthM.toFixed(2)}_${state.hall.heightM.toFixed(2)}_${state.hall.wallMaterial}_${state.hall.seatingLayout}`;

  useEffect(() => {
    if (pureAudioMode || isAutoSuspended) return;
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: stateRef.current.quality !== 'performance',
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setWebglError('WebGL rendering context is unavailable on this browser/device.');
      return;
    }

    const isSoftwareGl = detectSoftwareWebGL(renderer);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setClearColor(0x07070b, 1);

    let appliedScale = perfTierRef.current?.visualizerScale ?? 1;
    const applyRendererQuality = () => {
      const q = stateRef.current.quality;
      appliedScale = perfTierRef.current?.visualizerScale ?? 1;
      const baseDpr = isSoftwareGl ? 1 : q === 'ultra' ? 1.75 : q === 'studio' ? 1.25 : 1;
      const maxDpr = Math.max(0.6, baseDpr * appliedScale);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
      renderer.shadowMap.enabled = !isSoftwareGl && q === 'ultra' && appliedScale >= 0.9;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      renderer.setSize(w, h, false);
    };
    applyRendererQuality();

    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07070b);
    scene.fog = new THREE.FogExp2(0x07070b, 0.014);

    // Subtle procedural metallic reflection environment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.28;

    const camera = new THREE.PerspectiveCamera(
      46,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      140
    );

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxDistance = 68;
    controls.minDistance = 0.4;
    controls.maxPolarAngle = Math.PI * 0.495;

    let isCamTransitioning = false;
    let camTransitionTimer = 0;
    controls.addEventListener('start', () => {
      // Immediately cancel preset interpolation so user stays in full control
      isCamTransitioning = false;
    });

    // Dynamic Cinema Screen Canvas Texture
    const screenCanvas = document.createElement('canvas');
    screenCanvas.width = 512;
    screenCanvas.height = 224;
    const screenCtx = screenCanvas.getContext('2d');
    const screenTex = new THREE.CanvasTexture(screenCanvas);
    screenTex.colorSpace = THREE.SRGBColorSpace;
    screenTex.minFilter = THREE.LinearFilter;
    screenTex.magFilter = THREE.LinearFilter;

    // Scene Groups
    const archGroup = new THREE.Group();
    const seatsGroup = new THREE.Group();
    const speakersGroup = new THREE.Group();
    const vizGroup = new THREE.Group();
    const listenerGroup = new THREE.Group();
    scene.add(archGroup, seatsGroup, speakersGroup, vizGroup, listenerGroup);

    // Lighting rig (warm luxury champagne-gold theatrical key + screen bounce)
    const hemiLight = new THREE.HemisphereLight(0xf3dfb8, 0x111018, 0.48);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffe7c2, 1.05);
    keyLight.position.set(10, 18, 12);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 55;
      keyLight.shadow.camera.left = -18;
      keyLight.shadow.camera.right = 18;
      keyLight.shadow.camera.top = 22;
      keyLight.shadow.camera.bottom = -22;
      keyLight.shadow.bias = -0.0006;
    }
    scene.add(keyLight);

    const screenLight = new THREE.PointLight(0xeed29c, 2.6, 26, 1.5);
    screenLight.position.set(0, 3.6, 2.2);
    scene.add(screenLight);

    const warmLeftFill = new THREE.PointLight(0xd9a857, 1.2, 22, 1.8);
    const warmRightFill = new THREE.PointLight(0xd9a857, 1.2, 22, 1.8);
    scene.add(warmLeftFill, warmRightFill);

    // References to walls/ceiling toggled per camera mode
    let leftWallGrp: THREE.Group | null = null;
    let rightWallGrp: THREE.Group | null = null;
    let rearWallGrp: THREE.Group | null = null;
    let ceilingGrp: THREE.Group | null = null;

    // Seat InstancedMeshes (63 instances each)
    let seatPanMesh: THREE.InstancedMesh | null = null;
    let seatBackMesh: THREE.InstancedMesh | null = null;
    let seatHeadMesh: THREE.InstancedMesh | null = null;
    let seatBaseMesh: THREE.InstancedMesh | null = null;
    let seatArmLMesh: THREE.InstancedMesh | null = null;
    let seatArmRMesh: THREE.InstancedMesh | null = null;
    let seatTrimMesh: THREE.InstancedMesh | null = null;
    let intensityTileMesh: THREE.InstancedMesh | null = null;
    let hoverSeatIndex = -1;

    // Listener head / ear orientation marker
    const listenerMat = new THREE.MeshStandardMaterial({
      color: 0xf6de9c,
      emissive: 0xc89941,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.85,
    });
    const listenerHaloMat = new THREE.MeshBasicMaterial({
      color: 0xeed091,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const headSphere = new THREE.Mesh(new THREE.SphereGeometry(0.14, 18, 14), listenerMat);
    const earL = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.05, 10), listenerMat);
    earL.rotation.z = Math.PI / 2;
    earL.position.set(-0.15, 0, 0);
    const earR = earL.clone();
    earR.position.set(0.15, 0, 0);
    const noseCone = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.14, 10), listenerMat);
    noseCone.rotation.x = -Math.PI / 2;
    noseCone.position.set(0, 0, -0.19);
    const listenerHalo = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.34, 32), listenerHaloMat);
    listenerHalo.rotation.x = -Math.PI / 2;
    listenerHalo.position.set(0, -0.42, 0);
    listenerGroup.add(headSphere, earL, earR, noseCone, listenerHalo);

    // Selected speaker highlight ring
    const spkSelectRing = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.5, 28),
      new THREE.MeshBasicMaterial({
        color: 0xf7df9d,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    scene.add(spkSelectRing);

    // Speaker rigs map (16 independent virtual speakers)
    const speakerRigs = new Map<SpeakerId, SpeakerRig>();
    const speakerHitMeshes: THREE.Mesh[] = [];

    // Direct rays & early wall reflection lines (16 each)
    const rayLines = new Map<SpeakerId, { line: THREE.Line; mat: THREE.LineBasicMaterial; pos: Float32Array }>();
    const reflLines = new Map<SpeakerId, { line: THREE.Line; mat: THREE.LineBasicMaterial; pos: Float32Array }>();

    // Preallocated Sound propagation wave ring pool (72 reusable meshes/materials -> zero GC in tick)
    const waveRingGeo = new THREE.RingGeometry(0.84, 1.0, 28);
    const wavePool: WaveRingItem[] = [];
    for (let i = 0; i < FIXED_WAVE_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xeed091,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(waveRingGeo, mat);
      mesh.visible = false;
      vizGroup.add(mesh);
      wavePool.push({
        active: false,
        mesh,
        mat,
        speakerId: 'FL',
        age: 0,
        maxAge: 1.0,
        startPos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        speed: 5.0,
        baseScale: 0.3,
      });
    }
    const lastWaveSpawn = new Map<SpeakerId, number>();
    const tickAcMap = new Map<SpeakerId, ComputedSpeakerAcoustics>();
    const tickMeterMap = new Map<SpeakerId, SpeakerLiveMeter>();
    let vizFrameCounter = 0;

    const initSpeakerRigs = () => {
      disposeObjectTree(speakersGroup);
      speakersGroup.clear();
      speakerRigs.clear();
      speakerHitMeshes.length = 0;

      const list = stateRef.current.speakers;
      for (const spk of list) {
        const isLfe = spk.group === 'lfe';
        const isFront = spk.group === 'front';
        const isOverhead = spk.group === 'overhead';
        const w = isLfe ? 0.92 : isFront ? 0.54 : isOverhead ? 0.42 : 0.38;
        const h = isLfe ? 0.86 : isFront ? 0.78 : isOverhead ? 0.24 : 0.5;
        const d = isLfe ? 0.74 : isFront ? 0.44 : isOverhead ? 0.42 : 0.32;

        const grp = new THREE.Group();
        grp.userData.speakerId = spk.id;

        const bodyMat = new THREE.MeshStandardMaterial({
          color: isLfe ? 0x15141a : 0x1b1a22,
          roughness: 0.42,
          metalness: 0.55,
        });
        const trimMat = new THREE.MeshStandardMaterial({
          color: 0xc8a45c,
          roughness: 0.28,
          metalness: 0.88,
        });
        const coneMat = new THREE.MeshStandardMaterial({
          color: 0x2f2b36,
          roughness: 0.35,
          metalness: 0.42,
        });
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xeed091,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
        });

        // Main acoustic cabinet
        const cabinet = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bodyMat);
        cabinet.castShadow = !isSoftwareGl;
        cabinet.receiveShadow = !isSoftwareGl;
        grp.add(cabinet);

        // Brushed gold front bezel frame
        const bezel = new THREE.Mesh(new THREE.BoxGeometry(w * 1.04, h * 1.04, 0.03), trimMat);
        bezel.position.z = d * 0.5 - 0.01;
        grp.add(bezel);

        // Rear mounting yoke
        const yoke = new THREE.Mesh(new THREE.BoxGeometry(w * 0.36, h * 0.28, 0.14), trimMat);
        yoke.position.z = -d * 0.5 - 0.06;
        grp.add(yoke);

        // Woofer cone (animated bass excursion along +Z local axis)
        const coneR = Math.min(w, h) * (isLfe ? 0.38 : 0.3);
        const coneMesh = new THREE.Mesh(
          new THREE.ConeGeometry(coneR, coneR * 0.38, 20),
          coneMat
        );
        coneMesh.rotation.x = -Math.PI / 2;
        const coneBaseZ = d * 0.5 + 0.02;
        coneMesh.position.set(0, isLfe ? 0 : -h * 0.14, coneBaseZ);
        grp.add(coneMesh);

        // Tweeter waveguide horn for non-LFE
        if (!isLfe) {
          const horn = new THREE.Mesh(
            new THREE.CylinderGeometry(coneR * 0.42, coneR * 0.18, 0.04, 14),
            trimMat
          );
          horn.rotation.x = Math.PI / 2;
          horn.position.set(0, h * 0.22, d * 0.5 + 0.02);
          grp.add(horn);
        }

        // Front acoustic status ring
        const statusRing = new THREE.Mesh(
          new THREE.RingGeometry(coneR * 1.06, coneR * 1.24, 24),
          ringMat
        );
        statusRing.position.set(0, isLfe ? 0 : -h * 0.14, d * 0.5 + 0.026);
        grp.add(statusRing);

        // Generous invisible drag/click hit box
        const hitMesh = new THREE.Mesh(
          new THREE.BoxGeometry(Math.max(0.75, w * 1.4), Math.max(0.75, h * 1.4), Math.max(0.75, d * 1.5)),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        hitMesh.userData.speakerId = spk.id;
        grp.add(hitMesh);
        speakerHitMeshes.push(hitMesh);

        speakersGroup.add(grp);
        speakerRigs.set(spk.id, {
          id: spk.id,
          group: grp,
          bodyMat,
          ringMat,
          coneMesh,
          coneBaseZ,
          hitMesh,
        });

        // Direct sound ray line
        const rayPos = new Float32Array(6);
        const rayGeo = new THREE.BufferGeometry();
        rayGeo.setAttribute('position', new THREE.BufferAttribute(rayPos, 3));
        const rayMat = new THREE.LineBasicMaterial({
          color: 0xeed091,
          transparent: true,
          opacity: 0.25,
          depthWrite: false,
        });
        const rayLine = new THREE.Line(rayGeo, rayMat);
        rayLine.frustumCulled = false;
        vizGroup.add(rayLine);
        rayLines.set(spk.id, { line: rayLine, mat: rayMat, pos: rayPos });

        // Early reflection 2-segment line
        const reflPos = new Float32Array(9);
        const reflGeo = new THREE.BufferGeometry();
        reflGeo.setAttribute('position', new THREE.BufferAttribute(reflPos, 3));
        const reflMat = new THREE.LineBasicMaterial({
          color: 0x7ec8f2,
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
        });
        const reflLine = new THREE.Line(reflGeo, reflMat);
        reflLine.frustumCulled = false;
        vizGroup.add(reflLine);
        reflLines.set(spk.id, { line: reflLine, mat: reflMat, pos: reflPos });
      }
    };

    const rebuildArchitecture = () => {
      disposeObjectTree(archGroup);
      archGroup.clear();
      disposeObjectTree(seatsGroup);
      seatsGroup.clear();

      const hall = stateRef.current.hall;
      const matSpec = WALL_MATERIALS[hall.wallMaterial] || WALL_MATERIALS['velvet-acoustic'];
      const W = hall.widthM;
      const L = hall.lengthM;
      const H = hall.heightM;
      const halfW = W * 0.5;
      const currentSeats = seatsRef.current;

      // Update fill lights for current hall dimensions
      screenLight.position.set(0, Math.min(H * 0.52, 4.5), 2.4);
      screenLight.distance = Math.max(20, L * 1.4);
      warmLeftFill.position.set(-halfW + 1.6, H * 0.65, L * 0.55);
      warmRightFill.position.set(halfW - 1.6, H * 0.65, L * 0.55);
      keyLight.position.set(W * 0.72, H * 2.1, L * 0.6);

      // Materials
      const carpetMat = new THREE.MeshStandardMaterial({
        color: 0x100f15,
        roughness: 0.94,
        metalness: 0.04,
      });
      const riserMat = new THREE.MeshStandardMaterial({
        color: 0x14131a,
        roughness: 0.88,
        metalness: 0.08,
      });
      const wallMat = new THREE.MeshStandardMaterial({
        color: matSpec.wallColorHex,
        roughness: matSpec.roughness,
        metalness: matSpec.metalness,
      });
      const panelMat = new THREE.MeshStandardMaterial({
        color: matSpec.panelColorHex,
        roughness: Math.max(0.25, matSpec.roughness - 0.08),
        metalness: matSpec.metalness + 0.06,
      });
      const goldTrimMat = new THREE.MeshStandardMaterial({
        color: 0xd4af65,
        roughness: 0.28,
        metalness: 0.88,
      });
      const ledStripMat = new THREE.MeshBasicMaterial({
        color: 0xf4d38b,
      });
      const velvetFrameMat = new THREE.MeshStandardMaterial({
        color: 0x09080c,
        roughness: 0.96,
        metalness: 0.02,
      });

      // Outer studio stage floor apron
      const outerFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(W + 46, L + 46),
        new THREE.MeshStandardMaterial({ color: 0x06060a, roughness: 0.96, metalness: 0.02 })
      );
      outerFloor.rotation.x = -Math.PI / 2;
      outerFloor.position.set(0, -0.06, L * 0.5);
      archGroup.add(outerFloor);

      // Main auditorium floor
      const floor = new THREE.Mesh(new THREE.BoxGeometry(W, 0.12, L), carpetMat);
      floor.position.set(0, -0.06, L * 0.5);
      floor.receiveShadow = !isSoftwareGl;
      archGroup.add(floor);

      // Front proscenium stage platform
      const stageDepth = Math.max(1.8, L * 0.14);
      const stage = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, 0.34, stageDepth), riserMat);
      stage.position.set(0, 0.17, stageDepth * 0.5);
      stage.receiveShadow = !isSoftwareGl;
      archGroup.add(stage);

      // Gold illuminated stage edge
      const stageEdge = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.035, 0.06), ledStripMat);
      stageEdge.position.set(0, 0.34, stageDepth + 0.01);
      archGroup.add(stageEdge);

      // Front wall behind screen
      const frontWall = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.22), wallMat);
      frontWall.position.set(0, H * 0.5, -0.11);
      archGroup.add(frontWall);

      // Massive Curved Cinema Screen
      const scrW = Math.min(W * 0.78, 21);
      const scrH = Math.min(H * 0.64, scrW / 2.25);
      const scrY = Math.max(scrH * 0.5 + 0.65, H * 0.48);
      const curveSag = Math.min(1.15, scrW * 0.065);
      const segs = 28;
      const scrGeo = new THREE.PlaneGeometry(scrW, scrH, segs, 1);
      const posAttr = scrGeo.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const x = posAttr.getX(i);
        const nx = x / (scrW * 0.5);
        // Curve gently toward listener at edges
        posAttr.setZ(i, nx * nx * curveSag);
      }
      scrGeo.computeVertexNormals();

      const screenMat = new THREE.MeshStandardMaterial({
        map: screenTex,
        emissiveMap: screenTex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.78,
        roughness: 0.36,
        metalness: 0.04,
      });
      const screenMesh = new THREE.Mesh(scrGeo, screenMat);
      screenMesh.position.set(0, scrY, 0.36);
      archGroup.add(screenMesh);

      // Matte velvet masking border behind curved screen
      const maskGeo = new THREE.PlaneGeometry(scrW + 0.72, scrH + 0.56, segs, 1);
      const mPos = maskGeo.attributes.position;
      for (let i = 0; i < mPos.count; i++) {
        const x = mPos.getX(i);
        const nx = x / ((scrW + 0.72) * 0.5);
        mPos.setZ(i, nx * nx * (curveSag + 0.04));
      }
      maskGeo.computeVertexNormals();
      const maskMesh = new THREE.Mesh(maskGeo, velvetFrameMat);
      maskMesh.position.set(0, scrY, 0.28);
      archGroup.add(maskMesh);

      // Top & bottom champagne-gold proscenium trim rails
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(scrW + 0.9, 0.08, 0.14), goldTrimMat);
      topRail.position.set(0, scrY + scrH * 0.5 + 0.3, 0.34);
      const botRail = topRail.clone();
      botRail.position.set(0, scrY - scrH * 0.5 - 0.3, 0.34);
      archGroup.add(topRail, botRail);

      // 7 Elevated Seating Platforms + Dual Illuminated Staircases
      const rowMap = new Map<number, { z: number; floorY: number; minX: number; maxX: number }>();
      for (const s of currentSeats) {
        const prev = rowMap.get(s.rowIndex);
        if (!prev) {
          rowMap.set(s.rowIndex, {
            z: s.seatPos.z,
            floorY: s.floorY,
            minX: s.seatPos.x,
            maxX: s.seatPos.x,
          });
        } else {
          prev.minX = Math.min(prev.minX, s.seatPos.x);
          prev.maxX = Math.max(prev.maxX, s.seatPos.x);
        }
      }
      const rows = Array.from(rowMap.entries()).sort((a, b) => a[0] - b[0]);
      const rowStepZ = rows.length >= 2 ? Math.abs(rows[1][1].z - rows[0][1].z) : 1.45;
      const stairXOffset = Math.min(halfW - 0.62, Math.max(2.6, (rows[0]?.[1].maxX ?? W * 0.3) + 0.95));

      for (let i = 0; i < rows.length; i++) {
        const [, r] = rows[i];
        const platH = Math.max(0.08, r.floorY);
        const depth = i === rows.length - 1 ? Math.max(rowStepZ + 0.4, L - r.z + rowStepZ * 0.42) : rowStepZ + 0.06;
        const centerZ = i === rows.length - 1 ? r.z - rowStepZ * 0.42 + depth * 0.5 : r.z;

        const platform = new THREE.Mesh(new THREE.BoxGeometry(W - 0.16, platH, depth), riserMat);
        platform.position.set(0, platH * 0.5, centerZ);
        platform.receiveShadow = !isSoftwareGl;
        archGroup.add(platform);

        // Warm gold illuminated riser edge strip across the seating block
        const stripW = Math.max(3, (r.maxX - r.minX) + 1.1);
        const riserLed = new THREE.Mesh(new THREE.BoxGeometry(stripW, 0.025, 0.04), ledStripMat);
        riserLed.position.set(0, platH + 0.008, r.z - rowStepZ * 0.46);
        archGroup.add(riserLed);

        // Left & Right illuminated staircase step nosings (2 half-steps per row)
        const prevY = i === 0 ? 0 : rows[i - 1][1].floorY;
        const midY = (prevY + platH) * 0.5;
        const stairW = 0.72;
        for (const side of [-1, 1]) {
          const sx = side * stairXOffset;
          const stepHalf = new THREE.Mesh(
            new THREE.BoxGeometry(stairW, Math.max(0.05, midY), rowStepZ * 0.44),
            riserMat
          );
          stepHalf.position.set(sx, midY * 0.5, r.z - rowStepZ * 0.68);
          archGroup.add(stepHalf);

          const led1 = new THREE.Mesh(new THREE.BoxGeometry(stairW * 0.86, 0.026, 0.04), ledStripMat);
          led1.position.set(sx, midY + 0.012, r.z - rowStepZ * 0.89);
          const led2 = new THREE.Mesh(new THREE.BoxGeometry(stairW * 0.86, 0.026, 0.04), ledStripMat);
          led2.position.set(sx, platH + 0.012, r.z - rowStepZ * 0.46);
          archGroup.add(led1, led2);
        }
      }

      // Build Side Walls with Realistic Acoustic Panels & Champagne-Gold Cove Sconces
      const isOpenAir = hall.wallMaterial === 'open-air';
      const buildSideWall = (side: -1 | 1): THREE.Group => {
        const g = new THREE.Group();
        const wx = side * (halfW + 0.1);
        if (!isOpenAir) {
          const wall = new THREE.Mesh(new THREE.BoxGeometry(0.2, H, L), wallMat);
          wall.position.set(wx, H * 0.5, L * 0.5);
          wall.receiveShadow = !isSoftwareGl;
          g.add(wall);
        }

        const panelCount = Math.max(5, Math.min(10, Math.round(L / 2.2)));
        const usableL = L - 2.2;
        const slot = usableL / panelCount;
        const pW = slot * 0.72;
        const pH = isOpenAir ? H * 0.25 : H * 0.68;

        for (let i = 0; i < panelCount; i++) {
          const pz = 1.4 + slot * (i + 0.5);
          const innerX = side * (halfW - 0.07);
          const panel = new THREE.Mesh(new THREE.BoxGeometry(0.11, pH, pW), panelMat);
          panel.position.set(innerX, isOpenAir ? pH * 0.5 : H * 0.52, pz);
          g.add(panel);

          // Brushed gold frame rib & warm vertical cove light strip
          const rib = new THREE.Mesh(new THREE.BoxGeometry(0.05, pH + 0.12, 0.06), goldTrimMat);
          rib.position.set(side * (halfW - 0.11), isOpenAir ? pH * 0.5 : H * 0.52, pz - pW * 0.5 - 0.04);
          g.add(rib);

          const cove = new THREE.Mesh(
            new THREE.BoxGeometry(0.025, pH * 0.84, 0.03),
            ledStripMat
          );
          cove.position.set(side * (halfW - 0.13), isOpenAir ? pH * 0.5 : H * 0.52, pz - pW * 0.5 - 0.08);
          g.add(cove);
        }

        // Upper & lower baseboard gold trim rails
        const crown = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, L), goldTrimMat);
        crown.position.set(side * (halfW - 0.05), H - 0.08, L * 0.5);
        g.add(crown);
        return g;
      };

      leftWallGrp = buildSideWall(-1);
      rightWallGrp = buildSideWall(1);
      archGroup.add(leftWallGrp, rightWallGrp);

      // Rear Acoustic Diffuser Wall
      rearWallGrp = new THREE.Group();
      if (!isOpenAir) {
        const rear = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, H, 0.22), wallMat);
        rear.position.set(0, H * 0.5, L + 0.11);
        rearWallGrp.add(rear);

        const diffCount = Math.max(6, Math.min(12, Math.round(W / 1.5)));
        const slotW = (W - 1.4) / diffCount;
        for (let i = 0; i < diffCount; i++) {
          const dx = -(W - 1.4) * 0.5 + slotW * (i + 0.5);
          const diff = new THREE.Mesh(
            new THREE.BoxGeometry(slotW * 0.7, H * 0.58, 0.12 + ((i * 3) % 3) * 0.03),
            panelMat
          );
          diff.position.set(dx, H * 0.56, L - 0.06);
          rearWallGrp.add(diff);
        }
      }
      archGroup.add(rearWallGrp);

      // Ceiling Acoustic Baffles & Gold Ribs
      ceilingGrp = new THREE.Group();
      if (!isOpenAir) {
        const ceil = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, 0.18, L + 0.2), wallMat);
        ceil.position.set(0, H + 0.09, L * 0.5);
        ceilingGrp.add(ceil);

        const beamCount = Math.max(4, Math.min(8, Math.round(L / 2.8)));
        for (let i = 0; i < beamCount; i++) {
          const bz = (L / (beamCount + 1)) * (i + 1);
          const beam = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.14, 0.34), panelMat);
          beam.position.set(0, H - 0.08, bz);
          const beamLed = new THREE.Mesh(new THREE.BoxGeometry(W - 1.2, 0.025, 0.04), ledStripMat);
          beamLed.position.set(0, H - 0.155, bz);
          ceilingGrp.add(beam, beamLed);
        }
      }
      archGroup.add(ceilingGrp);

      // 63 Composite Premium Reclining Seats via InstancedMesh
      const count = currentSeats.length; // 63
      const leatherMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.54,
        metalness: 0.08,
      });
      const baseMetalMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.5,
        metalness: 0.55,
      });
      const seatGoldMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.28,
        metalness: 0.85,
      });

      seatBaseMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.56, 0.24, 0.68), baseMetalMat, count);
      seatPanMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.6, 0.15, 0.62), leatherMat, count);
      seatBackMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.58, 0.66, 0.15), leatherMat, count);
      seatHeadMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.48, 0.19, 0.16), leatherMat, count);
      seatArmLMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 0.26, 0.58), baseMetalMat, count);
      seatArmRMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 0.26, 0.58), baseMetalMat, count);
      seatTrimMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.035, 0.04), seatGoldMat, count);

      if (!isSoftwareGl) {
        seatPanMesh.castShadow = true;
        seatBackMesh.castShadow = true;
      }

      // Live approximate acoustic intensity map tile beneath each of the 63 seats
      const tileMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      intensityTileMesh = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(0.92, 0.96),
        tileMat,
        count
      );

      const backRecline = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.24, 0, 0));
      const headRecline = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.14, 0, 0));
      const flatQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      const identityQuat = new THREE.Quaternion();

      for (let i = 0; i < count; i++) {
        const s = currentSeats[i];
        const sx = s.seatPos.x;
        const sy = s.floorY;
        const sz = s.seatPos.z;

        _mat4.compose(_pos.set(sx, sy + 0.12, sz - 0.04), identityQuat, _scale);
        seatBaseMesh.setMatrixAt(i, _mat4);
        seatBaseMesh.setColorAt(i, SEAT_BASE_COLOR);

        _mat4.compose(_pos.set(sx, sy + 0.31, sz - 0.04), identityQuat, _scale);
        seatPanMesh.setMatrixAt(i, _mat4);

        _mat4.compose(_pos.set(sx, sy + 0.64, sz + 0.24), backRecline, _scale);
        seatBackMesh.setMatrixAt(i, _mat4);

        _mat4.compose(_pos.set(sx, sy + 1.0, sz + 0.31), headRecline, _scale);
        seatHeadMesh.setMatrixAt(i, _mat4);

        _mat4.compose(_pos.set(sx - 0.32, sy + 0.42, sz - 0.01), identityQuat, _scale);
        seatArmLMesh.setMatrixAt(i, _mat4);
        seatArmLMesh.setColorAt(i, SEAT_BASE_COLOR);

        _mat4.compose(_pos.set(sx + 0.32, sy + 0.42, sz - 0.01), identityQuat, _scale);
        seatArmRMesh.setMatrixAt(i, _mat4);
        seatArmRMesh.setColorAt(i, SEAT_BASE_COLOR);

        _mat4.compose(_pos.set(sx, sy + 1.09, sz + 0.32), identityQuat, _scale);
        seatTrimMesh.setMatrixAt(i, _mat4);

        _mat4.compose(_pos.set(sx, sy + 0.015, sz), flatQuat, _scale);
        intensityTileMesh.setMatrixAt(i, _mat4);
        intensityTileMesh.setColorAt(i, _tmpColor.setHex(0x282018));
      }

      seatsGroup.add(
        seatBaseMesh,
        seatPanMesh,
        seatBackMesh,
        seatHeadMesh,
        seatArmLMesh,
        seatArmRMesh,
        seatTrimMesh,
        intensityTileMesh
      );

      syncSeatsVisual();
      applyWallCutawayForMode(stateRef.current.cameraMode);
    };

    const applyWallCutawayForMode = (mode: CameraMode) => {
      if (mode === 'first-person') {
        if (leftWallGrp) leftWallGrp.visible = true;
        if (rightWallGrp) rightWallGrp.visible = true;
        if (rearWallGrp) rearWallGrp.visible = true;
        if (ceilingGrp) ceilingGrp.visible = true;
        listenerGroup.visible = false;
      } else if (mode === 'top') {
        if (leftWallGrp) leftWallGrp.visible = true;
        if (rightWallGrp) rightWallGrp.visible = true;
        if (rearWallGrp) rearWallGrp.visible = true;
        if (ceilingGrp) ceilingGrp.visible = false;
        listenerGroup.visible = true;
      } else {
        // Cutaway & Isometric reveal the luxury interior clearly
        if (leftWallGrp) leftWallGrp.visible = true;
        if (rightWallGrp) rightWallGrp.visible = false;
        if (rearWallGrp) rearWallGrp.visible = false;
        if (ceilingGrp) ceilingGrp.visible = false;
        listenerGroup.visible = true;
      }
    };

    const syncSeatsVisual = () => {
      if (!seatPanMesh || !seatBackMesh || !seatHeadMesh || !seatTrimMesh) return;
      const currentSeats = seatsRef.current;
      const selId = stateRef.current.selectedSeatId;

      for (let i = 0; i < currentSeats.length; i++) {
        const s = currentSeats[i];
        const isSel = s.id === selId;
        const isHov = i === hoverSeatIndex;
        const col = isSel ? SEAT_COLOR_SELECTED : isHov ? SEAT_COLOR_HOVER : SEAT_COLOR_IDLE;
        seatPanMesh.setColorAt(i, col);
        seatBackMesh.setColorAt(i, col);
        seatHeadMesh.setColorAt(i, col);
        seatTrimMesh.setColorAt(i, isSel ? SEAT_GOLD_SELECTED : SEAT_GOLD_COLOR);
      }
      if (seatPanMesh.instanceColor) seatPanMesh.instanceColor.needsUpdate = true;
      if (seatBackMesh.instanceColor) seatBackMesh.instanceColor.needsUpdate = true;
      if (seatHeadMesh.instanceColor) seatHeadMesh.instanceColor.needsUpdate = true;
      if (seatTrimMesh.instanceColor) seatTrimMesh.instanceColor.needsUpdate = true;

      const selSeat = currentSeats.find((s) => s.id === selId) || currentSeats[31];
      if (selSeat) {
        listenerGroup.position.set(selSeat.earPos.x, selSeat.earPos.y, selSeat.earPos.z);
        listenerGroup.rotation.set(
          ((stateRef.current.headPitchDeg || 0) * Math.PI) / 180,
          -((stateRef.current.headYawDeg || 0) * Math.PI) / 180,
          0,
          'YXZ'
        );
      }
    };

    const syncSpeakers = () => {
      const st = stateRef.current;
      const acMap = new Map(acousticsRef.current.map((a) => [a.id, a]));
      for (const spk of st.speakers) {
        const rig = speakerRigs.get(spk.id);
        if (!rig) continue;
        rig.group.position.set(spk.position.x, spk.position.y, spk.position.z);
        aimToDirection(spk.aimYawDeg, spk.aimPitchDeg, _dir);
        _quat.setFromUnitVectors(_zAxis, _dir);
        rig.group.quaternion.copy(_quat);

        const ac = acMap.get(spk.id);
        const audible = ac ? ac.isAudible : spk.power && !spk.mute;
        rig.bodyMat.color.setHex(audible ? (spk.group === 'lfe' ? 0x17151c : 0x1f1d26) : 0x0e0d12);
        rig.ringMat.color.setHex(
          spk.solo ? 0x7ec8f2 : audible ? (spk.group === 'lfe' ? 0xe87a48 : 0xeed091) : 0x433f4a
        );
        rig.ringMat.opacity = audible ? 0.85 : 0.22;

        if (spk.id === st.selectedSpeakerId) {
          spkSelectRing.position.copy(rig.group.position);
          spkSelectRing.quaternion.copy(rig.group.quaternion);
          spkSelectRing.position.addScaledVector(_dir, 0.36);
        }
      }
    };

    const snapCameraToMode = (mode: CameraMode, instant = false) => {
      const h = stateRef.current.hall;
      const curSeats = seatsRef.current;
      const sel = curSeats.find((s) => s.id === stateRef.current.selectedSeatId) || curSeats[31];
      applyWallCutawayForMode(mode);
      computeCameraPreset(mode, h.widthM, h.lengthM, h.heightM, sel, _camGoalPos, _camGoalTarget);

      controls.maxPolarAngle = mode === 'first-person' ? Math.PI * 0.82 : Math.PI * 0.495;
      controls.minDistance = mode === 'first-person' ? 0.08 : 2.2;

      if (instant) {
        camera.position.copy(_camGoalPos);
        controls.target.copy(_camGoalTarget);
        controls.update();
        isCamTransitioning = false;
      } else {
        isCamTransitioning = true;
        camTransitionTimer = 0;
      }
    };

    sceneApiRef.current = {
      rebuildArchitecture,
      syncSpeakers,
      syncSeatsVisual,
      snapCameraToMode,
      updateQuality: applyRendererQuality,
    };

    initSpeakerRigs();
    rebuildArchitecture();
    syncSpeakers();
    snapCameraToMode(stateRef.current.cameraMode, true);

    // Pointer interaction: select any of 63 seats OR click-and-drag any of 16 speakers
    let draggingSpeaker: VirtualSpeaker | null = null;
    let pointerDownPos = { x: 0, y: 0 };
    let didDrag = false;

    const updatePointerNdc = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _pointerNdc.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      _pointerNdc.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      updatePointerNdc(ev);
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
      didDrag = false;

      _raycaster.setFromCamera(_pointerNdc, camera);
      const spkHits = _raycaster.intersectObjects(speakerHitMeshes, false);
      if (spkHits.length > 0) {
        const spkId = spkHits[0].object.userData.speakerId as SpeakerId;
        const spk = stateRef.current.speakers.find((s) => s.id === spkId);
        if (spk) {
          onSelectSpeakerRef.current(spkId);
          draggingSpeaker = spk;
          controls.enabled = false;
          setDraggingSpeakerCode(spk.code);

          // Set intuitive constrained drag plane based on speaker group
          const p = new THREE.Vector3(spk.position.x, spk.position.y, spk.position.z);
          if (spk.group === 'overhead' || spk.group === 'lfe') {
            _dragPlane.setFromNormalAndCoplanarPoint(_up, p);
          } else if (spk.group === 'side') {
            _dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(1, 0, 0), p);
          } else {
            _dragPlane.setFromNormalAndCoplanarPoint(_zAxis, p);
          }
          renderer.domElement.setPointerCapture(ev.pointerId);
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      updatePointerNdc(ev);
      _raycaster.setFromCamera(_pointerNdc, camera);

      if (draggingSpeaker) {
        const distPx = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
        if (distPx > 3) didDrag = true;

        if (_raycaster.ray.intersectPlane(_dragPlane, _dragHit)) {
          const h = stateRef.current.hall;
          const halfW = h.widthM * 0.5 - 0.25;
          const nextPos: Vec3 = {
            x: Number(
              THREE.MathUtils.clamp(
                draggingSpeaker.group === 'side' ? draggingSpeaker.position.x : _dragHit.x,
                -halfW,
                halfW
              ).toFixed(2)
            ),
            y: Number(
              THREE.MathUtils.clamp(
                draggingSpeaker.group === 'overhead'
                  ? draggingSpeaker.position.y
                  : draggingSpeaker.group === 'lfe'
                    ? 0.45
                    : _dragHit.y,
                0.45,
                h.heightM - 0.25
              ).toFixed(2)
            ),
            z: Number(
              THREE.MathUtils.clamp(
                draggingSpeaker.group === 'front' || draggingSpeaker.group === 'rear'
                  ? draggingSpeaker.position.z
                  : _dragHit.z,
                0.35,
                h.lengthM - 0.35
              ).toFixed(2)
            ),
          };
          onMoveSpeakerRef.current(draggingSpeaker.id, nextPos);
        }
        return;
      }

      // Hover hit detection (speakers first, then 63 seats)
      const spkHits = _raycaster.intersectObjects(speakerHitMeshes, false);
      if (spkHits.length > 0) {
        const spkId = spkHits[0].object.userData.speakerId as SpeakerId;
        const spk = stateRef.current.speakers.find((s) => s.id === spkId);
        renderer.domElement.style.cursor = 'grab';
        setHoveredInfo(spk ? `${spk.code} · ${spk.name} (drag to move)` : null);
        if (hoverSeatIndex !== -1) {
          hoverSeatIndex = -1;
          syncSeatsVisual();
        }
        return;
      }

      if (seatPanMesh && seatBackMesh) {
        const sHits = _raycaster.intersectObjects([seatPanMesh, seatBackMesh], false);
        if (sHits.length > 0 && typeof sHits[0].instanceId === 'number') {
          const idx = sHits[0].instanceId;
          const seat = seatsRef.current[idx];
          renderer.domElement.style.cursor = 'pointer';
          setHoveredInfo(seat ? `Seat ${seat.id} · Row ${seat.row} (click to sit)` : null);
          if (hoverSeatIndex !== idx) {
            hoverSeatIndex = idx;
            syncSeatsVisual();
          }
          return;
        }
      }

      renderer.domElement.style.cursor = 'default';
      if (hoverSeatIndex !== -1) {
        hoverSeatIndex = -1;
        syncSeatsVisual();
      }
      setHoveredInfo(null);
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (draggingSpeaker) {
        try {
          renderer.domElement.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        draggingSpeaker = null;
        controls.enabled = true;
        setDraggingSpeakerCode(null);
        return;
      }

      if (ev.button !== 0 || didDrag) return;
      const distPx = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
      if (distPx > 6) return;

      updatePointerNdc(ev);
      _raycaster.setFromCamera(_pointerNdc, camera);
      if (seatPanMesh && seatBackMesh) {
        const sHits = _raycaster.intersectObjects([seatPanMesh, seatBackMesh], false);
        if (sHits.length > 0 && typeof sHits[0].instanceId === 'number') {
          const seat = seatsRef.current[sHits[0].instanceId];
          if (seat) {
            onSelectSeatRef.current(seat.id);
          }
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // ResizeObserver
    const ro = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    ro.observe(container);

    // Subtle animated procedural cinema screen drawing (lightweight 2D canvas)
    let lastScreenDraw = 0;
    const drawCinemaScreen = (tSec: number, avgRms: number, avgBass: number, activeCount: number) => {
      if (!screenCtx) return;
      const w = screenCanvas.width;
      const h = screenCanvas.height;

      const grad = screenCtx.createRadialGradient(
        w * 0.5,
        h * 0.48,
        12,
        w * 0.5,
        h * 0.5,
        w * 0.62
      );
      const glow = 0.24 + avgRms * 0.42;
      grad.addColorStop(0, `rgba(238, 208, 145, ${glow.toFixed(3)})`);
      grad.addColorStop(0.45, `rgba(116, 82, 42, ${(glow * 0.45).toFixed(3)})`);
      grad.addColorStop(1, '#08070d');
      screenCtx.fillStyle = grad;
      screenCtx.fillRect(0, 0, w, h);

      // Soft sweeping horizon ribbons scaled by real audio energy
      for (let b = 0; b < 3; b++) {
        screenCtx.beginPath();
        const amp = (8 + avgBass * 34) * (1 - b * 0.22);
        const freq = 0.011 + b * 0.004;
        for (let x = 0; x <= w; x += 12) {
          const y =
            h * 0.54 +
            Math.sin(x * freq + tSec * (0.9 + b * 0.35) + b * 1.4) * amp * Math.sin((x / w) * Math.PI);
          if (x === 0) screenCtx.moveTo(x, y);
          else screenCtx.lineTo(x, y);
        }
        screenCtx.strokeStyle =
          b === 0
            ? `rgba(246, 222, 156, ${(0.28 + avgRms * 0.55).toFixed(3)})`
            : b === 1
              ? `rgba(232, 122, 72, ${(0.18 + avgBass * 0.45).toFixed(3)})`
              : `rgba(126, 200, 242, ${(0.14 + avgRms * 0.35).toFixed(3)})`;
        screenCtx.lineWidth = 2.2 - b * 0.5;
        screenCtx.stroke();
      }

      // Crisp architectural title watermark
      screenCtx.textAlign = 'center';
      screenCtx.fillStyle = 'rgba(248, 232, 194, 0.88)';
      screenCtx.font = '600 28px Georgia, serif';
      screenCtx.fillText('S O N O R A', w * 0.5, h * 0.42);

      screenCtx.fillStyle = 'rgba(218, 189, 130, 0.68)';
      screenCtx.font = '500 11px monospace';
      screenCtx.fillText(
        activeCount === 0
          ? 'ALL 16 SPEAKERS OFF · SILENCED'
          : `ACOUSTIC REALITY ENGINE · SARE 1.0 · ${activeCount}/16 CH ACTIVE`,
        w * 0.5,
        h * 0.57
      );

      screenCtx.fillStyle = 'rgba(218, 189, 130, 0.42)';
      screenCtx.font = '400 10px monospace';
      screenCtx.fillText('SOUND BEYOND REALITY', w * 0.5, h * 0.72);

      screenTex.needsUpdate = true;
    };

    // Frame pacing & visibility suspension (zero wasted GPU work when tab/viewport hidden)
    let disposed = false;
    let rafId = 0;
    let lastTime = performance.now();
    let isInViewport = true;
    let isLoopSuspended = false;

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const vis = entries.some((e) => e.isIntersecting);
              isInViewport = vis;
              if (vis && !document.hidden && isLoopSuspended && !disposed) {
                isLoopSuspended = false;
                lastTime = performance.now();
                scheduleNext(tick);
              }
            },
            { threshold: 0.02 }
          )
        : null;
    io?.observe(container);

    const onVisibilityChange = () => {
      if (!document.hidden && isInViewport && isLoopSuspended && !disposed) {
        isLoopSuspended = false;
        lastTime = performance.now();
        scheduleNext(tick);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const scheduleNext = (cb: () => void) => {
      if (disposed) return;
      if (document.hidden || !isInViewport) {
        isLoopSuspended = true;
        return;
      }
      if (isSoftwareGl) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (typeof gl.fenceSync === 'function') {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const poll = () => {
            if (disposed) {
              if (sync) gl.deleteSync(sync);
              return;
            }
            if (!sync || gl.clientWaitSync(sync, 0, 0) !== gl.TIMEOUT_EXPIRED) {
              if (sync) gl.deleteSync(sync);
              rafId = requestAnimationFrame(cb);
            } else {
              setTimeout(poll, 12);
            }
          };
          setTimeout(poll, 16);
          return;
        }
      }
      rafId = requestAnimationFrame(cb);
    };

    const tick = () => {
      if (disposed) return;
      if (document.hidden || !isInViewport) {
        isLoopSuspended = true;
        return;
      }

      const tier = perfTierRef.current;
      const nextScale = tier?.visualizerScale ?? 1;
      if (Math.abs(nextScale - appliedScale) > 0.05) {
        applyRendererQuality();
      }
      vizFrameCounter += 1;
      const frameSkip = Math.max(1, tier?.visualizerFrameSkip ?? 1);
      if (vizFrameCounter % frameSkip !== 0 && !isCamTransitioning) {
        scheduleNext(tick);
        return;
      }

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const tSec = now * 0.001;

      // Smoothly damp camera preset transitions unless user grabbed controls
      if (isCamTransitioning) {
        camTransitionTimer += dt;
        const lambda = 7.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, lambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, lambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, lambda, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, lambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, lambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, lambda, dt);
        if (
          camera.position.distanceToSquared(_camGoalPos) < 0.0008 &&
          controls.target.distanceToSquared(_camGoalTarget) < 0.0008
        ) {
          isCamTransitioning = false;
        } else if (camTransitionTimer > 2.2) {
          isCamTransitioning = false;
        }
      }
      controls.update();

      const st = stateRef.current;
      const currentSeats = seatsRef.current;
      const selSeat = currentSeats.find((s) => s.id === st.selectedSeatId) || currentSeats[31];
      const ear = selSeat.earPos;

      tickAcMap.clear();
      const acList = acousticsRef.current;
      for (let i = 0; i < acList.length; i++) {
        tickAcMap.set(acList[i].id, acList[i]);
      }

      tickMeterMap.clear();
      const meters = readMetersRef.current();
      for (let i = 0; i < meters.length; i++) {
        tickMeterMap.set(meters[i].id, meters[i]);
      }

      let sumRms = 0;
      let sumBass = 0;
      let audibleCount = 0;
      const maxWaves = st.quality === 'ultra' ? 72 : st.quality === 'studio' ? 48 : 26;
      let activeWaves = 0;
      for (let i = 0; i < wavePool.length; i++) {
        if (wavePool[i].active) activeWaves += 1;
      }

      for (const spk of st.speakers) {
        const rig = speakerRigs.get(spk.id);
        const ac = tickAcMap.get(spk.id);
        const m = tickMeterMap.get(spk.id);
        const isAudible = Boolean(ac ? ac.isAudible : spk.power && !spk.mute);
        const sareActive = st.enabled && isEnhancedRef.current;
        const rms = isAudible && sareActive && m ? m.rms : 0;
        const bass = isAudible && sareActive && m ? m.bass : 0;
        const dominantBand = m?.dominantBand || (spk.group === 'lfe' ? 'bass' : 'mid');

        if (isAudible) audibleCount++;
        sumRms += rms;
        sumBass += bass;

        // 1. Bass-driven speaker cone excursion (zero when muted/off/silent)
        if (rig) {
          const exc = st.viz.showConeMotion && isAudible ? bass * (spk.group === 'lfe' ? 0.095 : 0.048) : 0;
          rig.coneMesh.position.z = rig.coneBaseZ + exc;
          if (isAudible && rms > 0.015) {
            rig.ringMat.color.copy(BAND_COLORS[dominantBand]);
            rig.ringMat.opacity = Math.min(1, 0.55 + rms * 0.45);
          } else {
            rig.ringMat.color.setHex(
              spk.solo ? 0x7ec8f2 : isAudible ? (spk.group === 'lfe' ? 0xe87a48 : 0xeed091) : 0x3b3842
            );
            rig.ringMat.opacity = isAudible ? 0.65 : 0.16;
          }
        }

        // 2. Spawn 3D sound propagation wave ONLY when speaker is audible AND carries real audio energy (zero GC)
        if (st.viz.showWaves && isAudible && sareActive && rms > 0.025 && activeWaves < maxWaves) {
          const prevSpawn = lastWaveSpawn.get(spk.id) || 0;
          const intervalMs = Math.max(190, 520 - rms * 300);
          if (now - prevSpawn > intervalMs) {
            let slot: WaveRingItem | null = null;
            for (let wi = 0; wi < wavePool.length; wi++) {
              if (!wavePool[wi].active) {
                slot = wavePool[wi];
                break;
              }
            }
            if (slot) {
              lastWaveSpawn.set(spk.id, now);
              aimToDirection(spk.aimYawDeg, spk.aimPitchDeg, _dir);
              _quat.setFromUnitVectors(_zAxis, _dir);
              slot.active = true;
              slot.speakerId = spk.id;
              slot.age = 0;
              slot.maxAge = spk.group === 'lfe' ? 1.35 : 1.05;
              slot.speed = spk.group === 'lfe' ? 4.4 : 5.4;
              slot.baseScale = spk.group === 'lfe' ? 0.48 : 0.28;
              slot.quat.copy(_quat);
              slot.startPos.set(spk.position.x, spk.position.y, spk.position.z).addScaledVector(_dir, 0.32);
              slot.mat.color.copy(BAND_COLORS[dominantBand]);
              slot.mat.opacity = Math.min(0.68, 0.18 + rms * 0.62);
              slot.mesh.position.copy(slot.startPos);
              slot.mesh.quaternion.copy(slot.quat);
              slot.mesh.scale.set(slot.baseScale, slot.baseScale, 1);
              slot.mesh.visible = true;
              activeWaves += 1;
            }
          }
        }

        // 3. Direct speaker-to-listener sound ray
        const ray = rayLines.get(spk.id);
        if (ray) {
          ray.line.visible = st.viz.showRays && isAudible;
          if (ray.line.visible) {
            ray.pos[0] = spk.position.x;
            ray.pos[1] = spk.position.y;
            ray.pos[2] = spk.position.z;
            ray.pos[3] = ear.x;
            ray.pos[4] = ear.y;
            ray.pos[5] = ear.z;
            ray.line.geometry.attributes.position.needsUpdate = true;
            ray.mat.color.copy(rms > 0.02 ? BAND_COLORS[dominantBand] : BAND_COLORS.mid);
            ray.mat.opacity = spk.id === st.selectedSpeakerId ? 0.72 : Math.min(0.62, 0.08 + rms * 0.68);
          }
        }

        // 4. Early wall reflection bounce path (zero-allocation nearest-surface image source)
        const refl = reflLines.get(spk.id);
        if (refl) {
          const showR =
            st.viz.showReflections &&
            isAudible &&
            spk.group !== 'lfe' &&
            st.hall.reflectionStrength > 0.03;
          refl.line.visible = showR;
          if (showR) {
            const bounce = nearestWallBouncePoint(
              spk.position,
              ear,
              st.hall.widthM,
              st.hall.lengthM,
              st.hall.heightM
            );
            refl.pos[0] = spk.position.x;
            refl.pos[1] = spk.position.y;
            refl.pos[2] = spk.position.z;
            refl.pos[3] = bounce.x;
            refl.pos[4] = bounce.y;
            refl.pos[5] = bounce.z;
            refl.pos[6] = ear.x;
            refl.pos[7] = ear.y;
            refl.pos[8] = ear.z;
            refl.line.geometry.attributes.position.needsUpdate = true;
            refl.mat.opacity = Math.min(
              0.42,
              (0.05 + rms * 0.36) * st.hall.reflectionStrength
            );
          }
        }
      }

      // Advance & deactivate pooled sound propagation wave rings (zero GC)
      for (let i = 0; i < wavePool.length; i++) {
        const w = wavePool[i];
        if (!w.active) continue;
        const ac = tickAcMap.get(w.speakerId);
        const stillAudible = Boolean(ac && ac.isAudible && st.enabled && isEnhancedRef.current);
        w.age += dt;
        if (!st.viz.showWaves || !stillAudible || w.age >= w.maxAge) {
          w.active = false;
          w.mesh.visible = false;
          continue;
        }
        const progress = w.age / w.maxAge;
        _dir.copy(_zAxis).applyQuaternion(w.quat);
        w.mesh.position.copy(w.startPos).addScaledVector(_dir, w.age * w.speed);
        const r = w.baseScale + w.age * (w.speed * 0.42);
        w.mesh.scale.set(r, r, 1);
        w.mat.opacity = (1 - progress) * (1 - progress) * 0.56;
      }

      // 5. Live approximate acoustic intensity map beneath the 63 seats
      if (intensityTileMesh) {
        intensityTileMesh.visible = st.viz.showIntensityMap;
        if (st.viz.showIntensityMap) {
          for (let i = 0; i < currentSeats.length; i++) {
            const seat = currentSeats[i];
            let energy = 0;
            for (const spk of st.speakers) {
              const ac = tickAcMap.get(spk.id);
              if (!ac || !ac.isAudible) continue;
              const m = tickMeterMap.get(spk.id);
              const sig = st.enabled && isEnhancedRef.current && m && m.rms > 0.01 ? m.rms : 0.14;
              const dx = spk.position.x - seat.earPos.x;
              const dy = spk.position.y - seat.earPos.y;
              const dz = spk.position.z - seat.earPos.z;
              const d2 = Math.max(1.8, dx * dx + dy * dy + dz * dz);
              energy += (sig * Math.max(0.15, ac.effectiveGainLinear * 2.4)) / d2;
            }
            const norm = Math.min(1, energy * 11.5);
            // Smooth dark-slate -> champagne-gold -> warm-amber intensity ramp
            if (audibleCount === 0) {
              _tmpColor.setRGB(0.06, 0.06, 0.08);
            } else if (norm < 0.55) {
              const k = norm / 0.55;
              _tmpColor.setRGB(0.1 + k * 0.72, 0.09 + k * 0.58, 0.14 + k * 0.25);
            } else {
              const k = (norm - 0.55) / 0.45;
              _tmpColor.setRGB(0.82 + k * 0.14, 0.67 - k * 0.12, 0.39 - k * 0.14);
            }
            intensityTileMesh.setColorAt(i, _tmpColor);
          }
          if (intensityTileMesh.instanceColor) {
            intensityTileMesh.instanceColor.needsUpdate = true;
          }
        }
      }

      // Update animated cinema screen canvas (~18 fps to stay super light on integrated GPUs)
      const avgRms = audibleCount > 0 ? sumRms / audibleCount : 0;
      const avgBass = audibleCount > 0 ? sumBass / audibleCount : 0;
      screenLight.intensity = 1.6 + avgRms * 3.8;
      if (now - lastScreenDraw > 55) {
        lastScreenDraw = now;
        drawCinemaScreen(tSec, avgRms, avgBass, audibleCount);
      }

      renderer.render(scene, camera);
      scheduleNext(tick);
    };

    drawCinemaScreen(0, 0, 0, stateRef.current.speakers.filter((s) => s.power && !s.mute).length);
    scheduleNext(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      for (const w of wavePool) {
        w.mat.dispose();
      }
      waveRingGeo.dispose();
      screenTex.dispose();
      envTex.dispose();
      pmrem.dispose();
      disposeObjectTree(scene);
      renderer.dispose();
      sceneApiRef.current = null;
    };
  }, [pureAudioMode, isAutoSuspended]);

  // Rebuild architecture when hall dimensions / material / seating layout change
  useEffect(() => {
    sceneApiRef.current?.rebuildArchitecture();
    sceneApiRef.current?.syncSpeakers();
  }, [hallSig]);

  // Sync speaker positions, aim, and power/mute/solo rings
  useEffect(() => {
    sceneApiRef.current?.syncSpeakers();
  }, [state.speakers, state.selectedSpeakerId, acoustics]);

  // Sync seat highlight, listener head orientation & smoothly move first-person camera when switching seats
  useEffect(() => {
    sceneApiRef.current?.syncSeatsVisual();
    if (state.cameraMode === 'first-person') {
      sceneApiRef.current?.snapCameraToMode('first-person', false);
    }
  }, [state.selectedSeatId, state.cameraMode, state.headYawDeg, state.headPitchDeg]);

  // Trigger camera preset transition on cameraMode change
  useEffect(() => {
    sceneApiRef.current?.snapCameraToMode(state.cameraMode, false);
  }, [state.cameraMode]);

  // Apply renderer quality changes live without rebuilding scene
  useEffect(() => {
    sceneApiRef.current?.updateQuality();
  }, [state.quality]);

  if (pureAudioMode) {
    return (
      <div className="rounded-2xl border border-[#e6c88a]/25 bg-[#09090e] px-6 py-8 text-center">
        <div className="inline-flex items-center gap-2 rounded-lg border border-[#e6c88a]/35 bg-[#d4af65]/12 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider text-[#eed091] uppercase">
          Pure Audio Mode · 0% GPU 3D Overhead
        </div>
        <p className="mt-2.5 text-sm font-medium text-[#f4e6c6]">
          SONORA HyperAcoustic 2.0 is running at full audio fidelity
        </p>
        <p className="mt-1 font-mono text-[11px] text-[#a79b85]">
          {activeModeProfile.name} · Seat {selectedSeat.id} · {activeSpeakerCount}/16 Virtual Speakers · 343 m/s
        </p>
        {onTogglePureAudioMode && (
          <button
            type="button"
            onClick={onTogglePureAudioMode}
            className="mt-4 rounded-xl border border-[#e6c88a]/40 bg-[#d4af65]/16 px-3.5 py-1.5 text-xs font-medium text-[#fae7b5] hover:bg-[#d4af65]/26"
          >
            Resume 3D Auditorium Viewport
          </button>
        )}
      </div>
    );
  }

  if (isAutoSuspended) {
    return (
      <div className="rounded-2xl border border-amber-400/30 bg-[#09090e] px-6 py-8 text-center">
        <div className="inline-flex items-center gap-2 rounded-lg border border-amber-400/35 bg-amber-500/12 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider text-amber-200 uppercase">
          Paused by StreamLock (Tier {perfTier?.tier}: {perfTier?.label})
        </div>
        <p className="mt-2.5 text-sm font-medium text-[#f4e6c6]">
          3D Cinema Viewport paused automatically to protect uninterrupted audio
        </p>
        <p className="mt-1 font-mono text-[11px] text-[#a79b85]">
          {perfTier?.userNotice ||
            `${activeModeProfile.name} · Seat ${selectedSeat.id} · ${activeSpeakerCount}/16 Virtual Speakers active`}
        </p>
        {onForceResume3D && (
          <button
            type="button"
            onClick={onForceResume3D}
            className="mt-4 rounded-xl border border-[#e6c88a]/40 bg-[#d4af65]/16 px-3.5 py-1.5 text-xs font-medium text-[#fae7b5] hover:bg-[#d4af65]/26"
          >
            Override &amp; Resume 3D Viewport
          </button>
        )}
      </div>
    );
  }

  if (webglError) {
    return (
      <div className="rounded-2xl border border-[#e6c88a]/25 bg-[#0b0a10] p-6 text-center text-sm text-[#e8dcc4]">
        <p className="font-medium text-[#eed091]">3D Cinema Viewport Unavailable</p>
        <p className="mt-1 text-xs text-[#b5a992]">{webglError}</p>
        <p className="mt-2 text-xs text-[#9c917d]">
          The 16-speaker HyperAcoustic 2.0 audio engine remains fully active via the control panel below.
        </p>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-[#e6c88a]/22 bg-[#07070b] select-none ${
        compact ? 'h-[360px] sm:h-[430px] lg:h-[470px]' : 'h-[420px] sm:h-[520px] lg:h-[590px]'
      }`}
    >
      {/* Dedicated empty Three.js WebGL mount isolated from React HUD overlays */}
      <div ref={mountRef} className="h-full w-full" />

      {/* Minimal Top-Left Status Strip (no backdrop-filter over WebGL) */}
      <div
        className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-2 rounded-xl border border-[#e6c88a]/25 px-3 py-1.5 text-[11px] text-[#f3e5c7]"
        style={{ backgroundColor: 'rgba(10, 10, 15, 0.86)' }}
      >
        <span className="font-mono font-semibold tracking-wider text-[#eed091]">SARE 1.0</span>
        <span className="text-[#6d6456]">|</span>
        <span className="font-medium">{activeModeProfile.shortName}</span>
        <span className="text-[#6d6456]">|</span>
        <span className="font-mono">
          Seat <strong className="text-[#f7df9d]">{selectedSeat.id}</strong>
        </span>
        <span className="text-[#6d6456]">|</span>
        <span className={`font-mono ${activeSpeakerCount === 0 ? 'text-[#e87a48]' : 'text-[#d8cfb8]'}`}>
          {activeSpeakerCount}/16 Spk
        </span>
        {!state.enabled && (
          <span className="rounded bg-[#3a281d] px-1.5 py-0.5 font-mono text-[10px] text-[#f2b382]">
            BYPASSED
          </span>
        )}
      </div>

      {/* Top-Right Compact Frequency Legend & Honesty Label */}
      <div
        className="pointer-events-none absolute top-3 right-3 hidden items-center gap-2.5 rounded-xl border border-[#e6c88a]/18 px-2.5 py-1.5 text-[10px] text-[#cbbda4] sm:flex"
        style={{ backgroundColor: 'rgba(10, 10, 15, 0.84)' }}
      >
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#e87a48]" /> Bass
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#eed091]" /> Mid
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#7ec8f2]" /> High
        </span>
        <span className="text-[#5e564a]">|</span>
        <span className="font-mono text-[#a69a84]">Approx. Model · 343 m/s</span>
      </div>

      {/* Transient Hover / Drag Readout */}
      {(draggingSpeakerCode || hoveredInfo) && (
        <div
          className="pointer-events-none absolute top-13 left-3 flex items-center gap-1.5 rounded-lg border border-[#eed091]/35 px-2.5 py-1 font-mono text-[11px] text-[#f7df9d]"
          style={{ backgroundColor: 'rgba(12, 11, 16, 0.9)' }}
        >
          <Move className="h-3 w-3 text-[#eed091]" />
          {draggingSpeakerCode ? `Moving speaker ${draggingSpeakerCode}…` : hoveredInfo}
        </div>
      )}

      {/* Collapsible Bottom Camera & Visualization Dock (zero backdrop-filter) */}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-col items-center">
        <div
          className="pointer-events-auto flex max-w-full flex-col gap-2 rounded-xl border border-[#e6c88a]/25 px-2.5 py-2 text-[11px] shadow-2xl"
          style={{ backgroundColor: 'rgba(10, 10, 15, 0.88)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* 4 Camera Modes */}
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 hidden items-center gap-1 font-mono text-[10px] tracking-wider text-[#a79b84] uppercase md:inline-flex">
                <Camera className="h-3 w-3 text-[#d8b467]" /> View
              </span>
              {CAMERA_MODES.map((m) => {
                const active = state.cameraMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onChangeCameraMode(m.id)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'border border-[#eed091]/70 bg-[#d4af65]/22 text-[#f9e5b1]'
                        : 'border border-transparent bg-[#191821] text-[#bfb39d] hover:border-[#e6c88a]/30 hover:text-[#f2e4c7]'
                    }`}
                  >
                    {m.short}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Reset camera angle"
                onClick={() => sceneApiRef.current?.snapCameraToMode(state.cameraMode, false)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#e6c88a]/20 bg-[#181720] px-2 py-1 text-[10px] text-[#cbbda4] hover:border-[#eed091]/45 hover:text-[#f7df9d]"
              >
                <RotateCcw className="h-3 w-3" />
                <span className="hidden sm:inline">Reset</span>
              </button>
              <button
                type="button"
                onClick={() => setDockOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#e6c88a]/20 bg-[#181720] px-2 py-1 text-[10px] text-[#cbbda4] hover:border-[#eed091]/45 hover:text-[#f7df9d]"
              >
                {dockOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
                <span>Layers</span>
              </button>
            </div>
          </div>

          {dockOpen && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[#e6c88a]/14 pt-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { key: 'showWaves', label: 'Waves', icon: Waves },
                    { key: 'showRays', label: 'Rays', icon: Compass },
                    { key: 'showReflections', label: 'Reflections', icon: Layers },
                    { key: 'showIntensityMap', label: 'Intensity Map', icon: Grid3X3 },
                    { key: 'showConeMotion', label: 'Cone Motion', icon: Radio },
                  ] as const
                ).map(({ key, label, icon: Icon }) => {
                  const on = state.viz[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onToggleViz(key)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] transition-colors ${
                        on
                          ? 'border border-[#eed091]/50 bg-[#eed091]/16 text-[#f5dfb0]'
                          : 'border border-transparent bg-[#15141c] text-[#8a7f6c] hover:text-[#cfc2a8]'
                      }`}
                    >
                      <Icon className="h-2.5 w-2.5" />
                      {label}
                    </button>
                  );
                })}
              </div>
              <span className="hidden items-center gap-1 font-mono text-[10px] text-[#8e826f] lg:inline-flex">
                <Eye className="h-2.5 w-2.5" /> Click seat · Drag speaker · Orbit/Zoom
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Silent / All-Off Notice */}
      {activeSpeakerCount === 0 && (
        <div
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[#e87a48]/50 px-4 py-2 text-center"
          style={{ backgroundColor: 'rgba(18, 11, 10, 0.9)' }}
        >
          <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-[#f4a47e]">
            <Volume2 className="h-3.5 w-3.5" /> All 16 Virtual Speakers Off
          </div>
          <p className="mt-0.5 text-[10px] text-[#cbb7a8]">
            Cinema output is silenced. Power on any speaker to restore playback.
          </p>
        </div>
      )}

      {/* Subtle idle cue when paused */}
      {!isPlaying && activeSpeakerCount > 0 && (
        <div
          className="pointer-events-none absolute right-3 bottom-24 hidden items-center gap-1.5 rounded-lg border border-[#e6c88a]/16 px-2.5 py-1 text-[10px] text-[#a79b84] md:flex"
          style={{ backgroundColor: 'rgba(10, 10, 15, 0.8)' }}
        >
          <Sparkles className="h-3 w-3 text-[#d4af65]" />
          Play any audio source to drive live acoustic waves
        </div>
      )}
    </div>
  );
};
