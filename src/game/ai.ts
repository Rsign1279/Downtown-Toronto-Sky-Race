import type { DriveInput } from "../sim/types";
import { emptyInput } from "../sim/types";
import type { Difficulty } from "./storage";
import { linePoints, wrapAngle, type TrackPoint } from "./track";
import type { CityCircuit } from "../world/cityData";

const lineCache = new Map<string, TrackPoint[]>();

function cachedLine(circuit: CityCircuit): TrackPoint[] {
  const cached = lineCache.get(circuit.id);
  if (cached) return cached;
  const points = linePoints(circuit);
  lineCache.set(circuit.id, points);
  return points;
}

export interface AiView {
  x: number;
  z: number;
  yaw: number;
  speedKmh: number;
  hint: number;
}

export interface AiSkill {
  speedScale: number;
  throttleScale: number;
  steerGain: number;
  mistake: number;
  overtake: number;
  followGap: number;
}

export const AI_SKILL: Record<Difficulty, AiSkill> = {
  easy: { speedScale: 0.76, throttleScale: 0.82, steerGain: 1.45, mistake: 0.07, overtake: 0.15, followGap: 15 },
  medium: { speedScale: 0.9, throttleScale: 0.94, steerGain: 1.7, mistake: 0.025, overtake: 0.55, followGap: 12 },
  hard: { speedScale: 1, throttleScale: 1, steerGain: 1.8, mistake: 0, overtake: 0.95, followGap: 9 },
};

export function nearestForward(points: TrackPoint[], x: number, z: number, hint: number): number {
  const count = points.length;
  const start = ((hint % count) + count) % count;
  let best = start;
  let bestDist = Infinity;
  for (let look = 0; look < 18; look++) {
    const candidate = (start + look) % count;
    const point = points[candidate]!;
    const dist = Math.hypot(point.x - x, point.z - z);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  if (best !== start) {
    const advance = (best - start + count) % count;
    if (advance >= 12) return start;
  }
  if (bestDist > 22) {
    for (let index = 0; index < count; index++) {
      const point = points[index]!;
      const dist = Math.hypot(point.x - x, point.z - z);
      if (dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    }
  }
  return best;
}

export function driveAi(
  circuit: CityCircuit,
  self: AiView,
  others: AiView[],
  difficulty: Difficulty,
  mistakeRoll: number,
  laneBias = 0,
  gripScale = 1,
): DriveInput {
  const skill = AI_SKILL[difficulty];
  const points = cachedLine(circuit);
  const count = points.length;
  const index = nearestForward(points, self.x, self.z, self.hint);
  const turnSoon = headingChangeAhead(points, index, 28);
  const turnBrake = headingChangeAhead(points, index, 72);
  const lookAhead = turnSoon > 0.55 ? 2 : 4;
  const targetBase = points[(index + lookAhead) % count]!;

  let offset = 0;
  let blocker: AiView | null = null;
  let blockerGap = Infinity;
  const forwardX = Math.sin(self.yaw);
  const forwardZ = Math.cos(self.yaw);
  const rightX = Math.cos(self.yaw);
  const rightZ = -Math.sin(self.yaw);

  for (const other of others) {
    const dx = other.x - self.x;
    const dz = other.z - self.z;
    const forward = dx * forwardX + dz * forwardZ;
    const lateral = dx * rightX + dz * rightZ;
    const dist = Math.hypot(dx, dz);
    if (forward > 0.8 && forward < skill.followGap + 5 && Math.abs(lateral) < 2.5 && forward < blockerGap) {
      blocker = other;
      blockerGap = forward;
    }
    if (self.speedKmh > 18 && dist > 0.2 && dist < 5.4) offset += lateral >= 0 ? -0.7 : 0.7;
  }

  let targetSpeedBase = 68;
  if (turnBrake > 1.0) targetSpeedBase = 30;
  else if (turnBrake > 0.55) targetSpeedBase = 44;
  if (turnSoon > 1.0) targetSpeedBase = Math.min(targetSpeedBase, 26);
  else if (turnSoon > 0.55) targetSpeedBase = Math.min(targetSpeedBase, 36);
  if (others.length > 0 && turnSoon > 0.7) targetSpeedBase = Math.min(targetSpeedBase, 24);
  let targetSpeed = targetSpeedBase * skill.speedScale * Math.max(0.55, Math.min(1, gripScale));

  if (blocker) {
    const slower = blocker.speedKmh + 3 < self.speedKmh;
    const gapTight = blockerGap < (self.speedKmh < 25 ? 7.5 : skill.followGap);
    if (self.speedKmh > 28 && skill.overtake >= 0.5 && slower && blockerGap < skill.followGap + 2) {
      offset += (Math.abs(offset) < 0.2 ? (mistakeRoll > 0.5 ? 1 : -1) : Math.sign(offset) || 1) * 2.1 * skill.overtake;
    } else if (gapTight && (slower || blocker.speedKmh < 12)) {
      targetSpeed = Math.min(targetSpeed, Math.max(0, blocker.speedKmh - 1));
      if (blockerGap < 5.2) {
        const input = emptyInput();
        input.brake = blockerGap < 4.2 ? 0.7 : 0.35;
        input.throttle = 0;
        input.steer = Math.max(-1, Math.min(1, wrapAngle(Math.atan2(targetBase.x - self.x, targetBase.z - self.z) - self.yaw) * skill.steerGain));
        return input;
      }
    }
  }

  const corner = turnSoon > 0.38;
  offset += corner ? 0 : laneBias;
  offset = Math.max(-2.5, Math.min(2.5, offset));
  const target = { x: targetBase.x + rightX * offset, z: targetBase.z + rightZ * offset };
  const desired = Math.atan2(target.x - self.x, target.z - self.z);
  let error = wrapAngle(desired - self.yaw);
  if (mistakeRoll < skill.mistake) error += mistakeRoll > skill.mistake * 0.5 ? 0.14 : -0.14;

  const input = emptyInput();
  const overspeed = self.speedKmh - targetSpeed;
  input.steer = Math.max(-1, Math.min(1, error * skill.steerGain));
  input.throttle = overspeed > 1 ? 0 : (self.speedKmh < targetSpeed ? 0.72 : 0.16) * skill.throttleScale;
  if (overspeed > 3) input.brake = Math.min(0.92, 0.28 + overspeed / 36);
  else if (Math.abs(error) > 0.75 && self.speedKmh > 18) input.brake = 0.42;
  else input.brake = 0;
  return input;
}

function headingChangeAhead(points: TrackPoint[], index: number, meters: number): number {
  const count = points.length;
  let traveled = 0;
  let change = 0;
  let cursor = ((index % count) + count) % count;
  while (traveled < meters) {
    const a = points[cursor]!;
    const b = points[(cursor + 1) % count]!;
    const c = points[(cursor + 2) % count]!;
    const step = Math.hypot(b.x - a.x, b.z - a.z);
    const h1 = Math.atan2(b.x - a.x, b.z - a.z);
    const h2 = Math.atan2(c.x - b.x, c.z - b.z);
    change += Math.abs(wrapAngle(h2 - h1));
    traveled += step;
    cursor = (cursor + 1) % count;
    if (cursor === index) break;
  }
  return change;
}
