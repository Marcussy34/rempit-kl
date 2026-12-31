import * as THREE from 'three';
import type { Bounds2D, QualityConfig, QualityTier } from './types.ts';

// Bukit Bintang crossing (Jalan Bukit Bintang x Jalan Sultan Ismail) as world (0, 0).
export const ORIGIN = { lat: 3.1466, lon: 101.7113 } as const;

// Playable KL core (~3.7 km east-west x 3.5 km north-south), offset northwest of origin.
export const BOUNDS_GEO = {
  minLon: 101.689,
  maxLon: 101.7225,
  minLat: 3.136,
  maxLat: 3.1675,
} as const;

export const CHUNK_SIZE = 300;
export const DEG_LAT_M = 110574;
export const DEG_LON_M = Math.cos((ORIGIN.lat * Math.PI) / 180) * 111320;

// Equirectangular projection: +x east, +z south, +y up (1 unit = 1 metre).
export function toX(lon: number): number {
  return (lon - ORIGIN.lon) * DEG_LON_M;
}

export function toZ(lat: number): number {
  return (ORIGIN.lat - lat) * DEG_LAT_M;
}

export function toLon(x: number): number {
  return ORIGIN.lon + x / DEG_LON_M;
}

export function toLat(z: number): number {
  return ORIGIN.lat - z / DEG_LAT_M;
}

// Since +z points south, maxLat maps to minZ and minLat maps to maxZ.
export const BOUNDS_M: Bounds2D = {
  minX: toX(BOUNDS_GEO.minLon),
  maxX: toX(BOUNDS_GEO.maxLon),
  minZ: toZ(BOUNDS_GEO.maxLat),
  maxZ: toZ(BOUNDS_GEO.minLat),
};

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Frame-rate independent exponential smoothing toward target b.
export function damp(a: number, b: number, lambda: number, dt: number): number {
  return a + (b - a) * (1 - Math.exp(-lambda * dt));
}

// Wraps an angle in radians into [-Math.PI, Math.PI].
export function wrapAngle(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

// Shared shader uniforms updated every frame so materials react together to time and weather.
export const G = {
  uTime: { value: 0 },
  uWet: { value: 0 },
  uRain: { value: 0 },
  uNight: { value: 0.35 },
  uWind: { value: 0.2 },
  uSunDir: { value: new THREE.Vector3(-0.62, 0.22, -0.75).normalize() },
};

// Low tier targets mobile 30+ fps (<=180 draw calls); high tier targets desktop 60 fps (<=450).
export const QUALITY: Record<QualityTier, QualityConfig> = {
  low: {
    tier: 'low',
    drawDist: 750,
    chunkRadius: 2,
    shadowMapSize: 1024,
    shadows: true,
    trafficCap: 28,
    pedCap: 32,
    pixelRatioCap: 1.5,
    emissiveGlow: false,
  },
  high: {
    tier: 'high',
    drawDist: 2200,
    chunkRadius: 4,
    shadowMapSize: 2048,
    shadows: true,
    trafficCap: 90,
    pedCap: 110,
    pixelRatioCap: 2,
    emissiveGlow: true,
  },
};
