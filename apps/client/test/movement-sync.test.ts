// Prediction, reconciliation and interpolation (lot 2.5), against a simulated server and network: the
// player's character never visibly corrects itself when the server applies every input, a refused input
// is corrected smoothly, and other players move smoothly in the recent past.
import { loadContent, placementCatalog } from '@cozy/content';
import {
  type Body,
  createCollisionMap,
  createIslandDocument,
  MOVEMENT,
  type MoveInput,
  type MoveMessage,
  stepMovement,
  SUBPIXELS,
} from '@cozy/shared';
import { describe, expect, it } from 'vitest';
import { DelayLine } from '../src/net/net-conditions.ts';
import { LocalPlayer } from '../src/world/local-player.ts';
import { INTERPOLATION_MS, PATCH_MS, RemotePlayer } from '../src/world/remote-player.ts';

const content = loadContent();
const start = content.modules.get('module.start');
if (!start) throw new Error('content lacks module.start');
let n = 0;
const island = createIslandDocument(start, content.contentVersion, () => `id-${++n}`);
const map = createCollisionMap(island, placementCatalog(content));
const spawn: Body = {
  x: (island.spawn.x * 16 + 8) * SUBPIXELS,
  y: (island.spawn.y * 16 + 14) * SUBPIXELS,
  facing: 'down',
};
const FRAME_MS = 1000 / 60;

/** A server one way-latency away: applies inputs in order (or drops some), acknowledges them with its state. */
function simulate(options: {
  latencySteps: number;
  drop?: (seq: number) => boolean;
  inputs: (step: number) => MoveInput;
  steps: number;
}) {
  let server: Body = spawn;
  const toServer: { due: number; message: MoveMessage }[] = [];
  const toClient: { due: number; body: Body; ack: number }[] = [];
  let step = 0;
  const player = new LocalPlayer(map, spawn, (message) => toServer.push({ due: step + options.latencySteps, message }));
  const drawn: { x: number; y: number }[] = [];
  let corrections = 0;
  for (let frame = 0; step < options.steps + 4 * options.latencySteps + 10; frame++) {
    const time = frame * FRAME_MS;
    step = Math.floor(time / MOVEMENT.stepMs);
    while (toServer[0] && toServer[0].due <= step) {
      const { message } = toServer.shift() ?? { message: undefined };
      if (!message) break;
      if (!options.drop?.(message.seq)) server = stepMovement(server, message, map);
      toClient.push({ due: step + options.latencySteps, body: server, ack: message.seq });
    }
    while (toClient[0] && toClient[0].due <= step) {
      const update = toClient.shift();
      if (!update) break;
      const before = player.body;
      player.reconcile(update.body, update.ack);
      if (before.x !== player.body.x || before.y !== player.body.y) corrections++;
    }
    player.update(FRAME_MS, step < options.steps ? options.inputs(step) : { dx: 0, dy: 0, run: false });
    drawn.push(player.renderPosition());
  }
  return { player, server, drawn, corrections };
}

describe('LocalPlayer', () => {
  it('never corrects itself when the server applies every input, at 150 ms of round trip', () => {
    const path = (step: number): MoveInput =>
      step < 20
        ? { dx: 1, dy: 0, run: false }
        : step < 40
          ? { dx: 0, dy: -1, run: true }
          : { dx: -1, dy: 1, run: false };
    const { player, server, drawn, corrections } = simulate({ latencySteps: 2, steps: 60, inputs: path }); // 2 steps each way: 200 ms
    expect(corrections).toBe(0);
    expect(player.body).toEqual(server);
    expect(player.pendingCount).toBe(0);
    // Drawn smoothly: never more than one step's distance between two frames.
    const runStep = (MOVEMENT.runSpeed * MOVEMENT.stepMs) / 1000;
    for (let i = 1; i < drawn.length; i++) {
      const [a, b] = [drawn[i - 1], drawn[i]];
      if (a && b) expect(Math.abs(b.x - a.x) + Math.abs(b.y - a.y)).toBeLessThanOrEqual(runStep + 1e-9);
    }
  });

  it('eases back to the server when it refuses an input, without a jump', () => {
    const { player, server, drawn, corrections } = simulate({
      latencySteps: 2,
      steps: 30,
      drop: (seq) => seq === 10,
      inputs: () => ({ dx: 1, dy: 0, run: false }),
    });
    expect(corrections).toBeGreaterThan(0);
    expect(player.body).toEqual(server);
    const last = drawn.at(-1);
    expect(last?.x).toBeCloseTo(server.x / SUBPIXELS, 1); // the visible correction has faded out
    const walkStep = (MOVEMENT.walkSpeed * MOVEMENT.stepMs) / 1000;
    for (let i = 1; i < drawn.length; i++) {
      const [a, b] = [drawn[i - 1], drawn[i]];
      if (a && b) expect(Math.abs(b.x - a.x)).toBeLessThanOrEqual(walkStep + 0.5); // no pop larger than half a pixel extra
    }
  });

  it('sends nothing while standing still, and one stop after moving', () => {
    const sent: MoveMessage[] = [];
    const player = new LocalPlayer(map, spawn, (m) => sent.push(m));
    player.update(500, { dx: 0, dy: 0, run: false });
    expect(sent).toHaveLength(0);
    player.update(MOVEMENT.stepMs * 3, { dx: 0, dy: 1, run: false });
    player.update(MOVEMENT.stepMs * 5, { dx: 0, dy: 0, run: false });
    expect(sent.map((m) => [m.seq, m.dy])).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 0],
    ]);
  });
});

describe('RemotePlayer', () => {
  const pose = (x: number) => ({ x: x * SUBPIXELS, y: 0, facing: 'right' as const, motion: 'walk' as const });

  it('shows the character in the recent past, between the two states around that moment', () => {
    const remote = new RemotePlayer();
    for (let i = 0; i <= 10; i++) remote.push(1000 + i * PATCH_MS, pose(i * 3));
    const at = remote.sample(1000 + 5 * PATCH_MS + INTERPOLATION_MS + PATCH_MS / 2);
    expect(at?.x).toBeCloseTo(5 * 3 + 1.5, 6);
    expect(remote.sample(5000)?.x).toBe(30); // no extrapolation: it waits where it was last seen
  });

  it('starts moving again from where it stopped, not by gliding from the time it stopped', () => {
    const remote = new RemotePlayer();
    remote.push(0, pose(0));
    remote.push(10_000, pose(3)); // after a long pause
    expect(remote.sample(10_000 + INTERPOLATION_MS - PATCH_MS)?.x).toBe(0);
    expect(remote.sample(10_000 + INTERPOLATION_MS - PATCH_MS / 2)?.x).toBeCloseTo(1.5, 6);
  });

  it('spaces states that the network delivered together', () => {
    const remote = new RemotePlayer();
    remote.push(0, pose(0));
    remote.push(50, pose(3));
    for (const x of [6, 9, 12]) remote.push(260, pose(x)); // held back, then delivered in one burst
    const samples = [0, 20, 40, 60].map((d) => remote.sample(260 + INTERPOLATION_MS + d)?.x ?? NaN);
    for (let i = 1; i < samples.length; i++) expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1] ?? 0);
    expect(new Set(samples).size).toBeGreaterThan(2); // moving through them, not jumping to the last
  });
});

describe('DelayLine', () => {
  it('delivers in order with latency, holding back what follows a lost packet', async () => {
    const received: number[] = [];
    const times: number[] = [];
    const t0 = performance.now();
    const line = new DelayLine<number>({ rttMs: 40, lossPercent: 30 }, (v) => {
      received.push(v);
      times.push(performance.now() - t0);
    });
    for (let i = 0; i < 20; i++) line.push(i);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(received).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(Math.min(...times)).toBeGreaterThanOrEqual(15);
  });
});
