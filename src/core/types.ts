import type * as THREE from 'three';
import type { EventBus } from './events.ts';
import type { InputController } from './input.ts';

export type QualityTier = 'low' | 'high';

export interface QualityConfig {
  tier: QualityTier;
  drawDist: number;
  chunkRadius: number;
  shadowMapSize: number;
  shadows: boolean;
  trafficCap: number;
  pedCap: number;
  pixelRatioCap: number;
  emissiveGlow: boolean;
}

export type CameraMode = 'chase' | 'firstperson' | 'photo';
export type GameMode = 'title' | 'ride' | 'foot' | 'bengkel' | 'map' | 'album';
export type DistrictId =
  | 'bukit_bintang'
  | 'jalan_alor'
  | 'klcc'
  | 'trx'
  | 'kampung_baru'
  | 'heritage'
  | 'city';
export type Lang = 'en' | 'bm';
export type SurfaceType = 'road' | 'sidewalk' | 'grass' | 'water';
export type SignalColor = 'green' | 'amber' | 'red';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type Poly2D = [number, number][];

export interface Bounds2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface PushHit {
  nx: number;
  nz: number;
  depth: number;
  kind: 'building' | 'water' | 'bounds' | 'prop';
}

export interface RoadNode {
  id: number;
  x: number;
  z: number;
  y: number;
  junction: boolean;
  signal?: boolean;
}

export interface RoadEdge {
  id: number;
  a: number;
  b: number;
  pts: [number, number, number][];
  lanesF: number;
  lanesB: number;
  width: number;
  speed: number;
  oneway: boolean;
  cls: string;
  name: string;
  elevated: boolean;
  sa?: number;
  sb?: number;
}

export interface EdgeMatch {
  edge: RoadEdge;
  s: number;
  dist: number;
  lane: number;
  dir: 1 | -1;
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
}

export interface SignalGroup {
  nodeId: number;
  cycle: number;
  offset: number;
  green: number;
  amber: number;
  axes: number[];
}

export interface ZebraCrossing {
  nodeId: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  axisHeading: number;
  roadHeading: number;
  width: number;
}

export interface CameraTrap {
  id: string;
  x: number;
  z: number;
  heading: number;
  speed: number;
  edgeId?: number;
  name?: string;
}

export interface LandmarkAnchor {
  id: string;
  name: string;
  nameBm?: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  district: DistrictId;
  photoPoints?: number;
}

export interface HubSpot {
  id: string;
  kind: 'mamak' | 'bengkel' | 'sprint' | 'tapau' | 'landmark';
  name: string;
  x: number;
  z: number;
  y?: number;
  heading?: number;
  district?: DistrictId;
}

export interface RouteDef {
  id: string;
  kind: 'sprint' | 'tapau';
  name: string;
  pts: [number, number][];
  distance?: number;
  reward?: number;
  parSeconds?: number;
}

export interface CityData {
  origin: { lat: number; lon: number };
  bounds: Bounds2D;
  nodes: RoadNode[];
  edges: RoadEdge[];
  signals: SignalGroup[];
  monorail: [number, number, number][];
  cameras: CameraTrap[];
  landmarks: LandmarkAnchor[];
  hubs: HubSpot[];
  routes: RouteDef[];
  heroColliders?: Array<{ id: string; pts: Poly2D; h: number }>;
  busStops?: PropSpot[];
  stations?: PropSpot[];
}

export interface BuildingFootprint {
  pts: Poly2D;
  h: number;
  minH?: number;
  district: DistrictId;
  style: string;
  name?: string;
  color?: string;
  material?: string;
  roofShape?: string;
  hasShops?: boolean;
  heroTag?: 'lot10' | 'pavilion' | 'suria_klcc';
}

export interface RoadSegment {
  edgeId: number;
  pts: [number, number, number][];
  width: number;
  lanesF: number;
  lanesB: number;
  oneway: boolean;
  cls: string;
  elevated: boolean;
  sa?: number;
  sb?: number;
  signalA?: boolean;
  signalB?: boolean;
}

export interface ParkPoly {
  pts: Poly2D;
  name?: string;
}

export interface PropSpot {
  kind: string;
  x: number;
  z: number;
  y?: number;
  heading?: number;
  scale?: number;
  name?: string;
}

export interface ChunkData {
  key: string;
  cx: number;
  cz: number;
  roads: RoadSegment[];
  sidewalks: Poly2D[];
  buildings: BuildingFootprint[];
  parks: ParkPoly[];
  water: Poly2D[];
  props: PropSpot[];
}

export interface KapcaiStyle {
  paint: number;
  rim: number;
  sticker: 'none' | 'racing' | 'stripe' | 'flame';
  exhaust: 'stock' | 'open' | 'racing';
}

export interface BikeState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  speed: number;
  kmh: number;
  rpm: number;
  gear: 1 | 2 | 3 | 4 | 5;
  steer: number;
  lean: number;
  wheeliePitch: number;
  wheelie: boolean;
  superman: boolean;
  wheelSpin: number;
  throttle: number;
  brake: number;
  indicator: -1 | 0 | 1;
  crashed: boolean;
  crashTimer: number;
  comboPoints: number;
  comboTimer: number;
  boostTimer: number;
  grounded: boolean;
  onElevated: boolean;
}

export interface TrafficCar {
  id: number;
  kind:
    | 'myvi'
    | 'saga'
    | 'kapcai'
    | 'delivery'
    | 'bus'
    | 'taxi'
    | 'van'
    | 'polis_bike'
    | 'polis_mpv';
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  speed: number;
  targetSpeed: number;
  edgeId: number;
  s: number;
  lane: number;
  dir: 1 | -1;
  halfW: number;
  halfL: number;
  color: number;
  honkCooldown: number;
}

export interface SamanCardData {
  speed: number;
  limit: number;
  fine: number;
  street: string;
}

export interface SubtitleData {
  speaker: string;
  text: string;
  en: string;
}

export interface HudState {
  mode: GameMode;
  cameraMode: CameraMode;
  kmh: number;
  speedLimit: number;
  gear: number;
  rpm: number;
  heat: 0 | 1 | 2 | 3;
  cash: number;
  fines: number;
  comboPoints: number;
  comboLabel: string;
  boostTimer: number;
  hour: number;
  rain: number;
  lang: Lang;
  showGloss: boolean;
  district: DistrictId;
  streetName: string;
  jobLabel: string;
  jobTimer: number;
  jobDistance: number;
  nearestPrompt: string;
  samanFlash: number;
  samanCard: SamanCardData | null;
  subtitle: SubtitleData | null;
  radioStation: string;
  muted: boolean;
}

export interface PhotoEntry {
  id: string;
  landmarkId: string;
  title: string;
  stars: 1 | 2 | 3;
  timestamp: number;
  dataUrl?: string;
}

export interface SaveState {
  version: number;
  cash: number;
  finesPaid: number;
  style: KapcaiStyle;
  ownedPaints: number[];
  ownedRims: number[];
  ownedStickers: KapcaiStyle['sticker'][];
  ownedExhausts: KapcaiStyle['exhaust'][];
  album: PhotoEntry[];
  bestSprintMs: number | null;
  deliveriesDone: number;
  lang: Lang;
  showGloss: boolean;
  quality: QualityTier;
}

export interface WorldApi {
  city: CityData;
  bounds: Bounds2D;
  crossings?: readonly ZebraCrossing[];
  groundY(x: number, z: number, curY?: number): number;
  surface(x: number, z: number, y?: number): SurfaceType;
  pushOut(x: number, z: number, y: number, r: number, out: PushHit): boolean;
  nearestEdge(x: number, z: number, maxDist?: number, y?: number): EdgeMatch | null;
  lanePoint(edge: RoadEdge, s: number, lane: number, dir: 1 | -1, out: Vec3): void;
  signalState(nodeId: number, heading: number, time: number): SignalColor;
  crossingsNear?(x: number, z: number, radius: number): ZebraCrossing[];
  registerChunkColliders(
    key: string,
    buildings: BuildingFootprint[],
    water: Poly2D[],
    parks?: Poly2D[],
  ): void;
  unregisterChunkColliders?(key: string): void;
}

export interface Game {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  world: WorldApi;
  events: EventBus;
  input: InputController;
  quality: QualityConfig;
  save: SaveState;
  mode: GameMode;
  time: number;
  hour: number;
  rain: number;
  playerPos: Vec3;
  bike?: BikeState;
}
