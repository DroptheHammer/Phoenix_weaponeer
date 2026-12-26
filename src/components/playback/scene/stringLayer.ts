/**
 * The rest of a ripple: one jet's bombs other than the aimed one, which the jet
 * and impact layers draw. Each falls on its own path, flashes where it lands and
 * leaves a dot there, so the line of the explosions builds up bomb by bomb.
 * Sized on screen like the aimed bomb, and drawn over the ground (no depth test
 * on what lies on it). The flash is no weapon's size.
 */
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { Color, DoubleSide, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3, CircleGeometry, type Object3D } from 'three';
import { BOMB_LEN_M, BOMB_PX, BOMB_TRACE_COLOUR, BOMB_TRACE_DASH, BOMB_TRACE_PX, FLASH_CORE, FLASH_R_PX, IMPACT_LIFT_M, screenScale, worldPerPixel, type SceneSource, type SceneStringBomb } from '../../../lib/playbackScene';
import { LINE_STYLE } from '../../../lib/attackPicture';
import type { DisposeBag } from './disposeBag';
import { bombGeometry } from './jetGeometry';
import { capacityGeometry, finish, putSegment, wideLine } from './jetLayer';
import type { Layer } from './layer';

/** A flash lasts this many real seconds, and starts this share of the aimed bomb's size. */
const FLASH_S = 1;
const FLASH_SHARE = 0.6;
/** The dot left where a bomb landed, radius in CSS pixels. */
const DOT_PX = 3.5;

export function createStringLayer(o: { source: SceneSource; jet: number; parent: Object3D; bag: DisposeBag; capacity: number }): Layer {
  const { bag, jet, capacity } = o;
  let src = o.source;
  let drops: readonly SceneStringBomb[] = src.stringBombs(jet);
  const mesh = (geom: CircleGeometry | ReturnType<typeof bombGeometry>, color: string, overGround: boolean, order: number) => {
    const material = bag.add(new MeshBasicMaterial({ color: new Color(color), side: DoubleSide, fog: false, toneMapped: false, depthTest: !overGround, depthWrite: !overGround, transparent: overGround }));
    const m = new InstancedMesh(bag.add(geom), material, capacity);
    m.renderOrder = order;
    m.frustumCulled = false;
    m.count = 0;
    o.parent.add(m);
    return m;
  };
  const disc = () => new CircleGeometry(1, 20).rotateX(-Math.PI / 2);
  // Each falling bomb's line, the aimed bomb's look: from its release point down to it.
  const room = drops.reduce((n, d) => n + d.xyz.length / 3, 0) + drops.length;
  const trails = capacityGeometry(bag, Math.max(1, room), false, true);
  const trailMat = bag.add(wideLine(new Color(BOMB_TRACE_COLOUR), BOMB_TRACE_PX, { dash: BOMB_TRACE_DASH }));
  const trailLine = new LineSegments2(trails.geom, trailMat);
  trailLine.renderOrder = 69;
  trailLine.frustumCulled = false;
  o.parent.add(trailLine);
  const NO_RGB = new Float32Array(3);
  const bombs = mesh(bombGeometry(), LINE_STYLE.bomb.color, false, 70);
  const dots = mesh(disc(), LINE_STYLE.bomb.color, true, 81);
  const flashes = mesh(disc(), FLASH_CORE, true, 82);

  // Scratch, made once: no frame allocates.
  const m4 = new Matrix4(), q = new Quaternion(), pos = new Vector3(), dir = new Vector3(), size = new Vector3();
  const FWD = new Vector3(0, 0, -1), FLAT = new Quaternion();

  return {
    update() {},
    afterCamera(ctx) {
      let nb = 0, nd = 0, nf = 0;
      // As the jet layer: only a jet in the planner's colour code draws its bombs' lines.
      trailLine.visible = src.jetCount === 1 || ctx.attackColours === 'all' || ctx.watched === jet;
      trailMat.dashScale = ctx.focusPxPerM;
      trails.n = 0;
      for (let k = 0; k < drops.length && k < capacity; k++) {
        const d = drops[k];
        const t = ctx.t;
        if (t < d.release_s) continue;
        if (t < d.impact_s) {
          // The stored points are evenly spaced in time from the release, the last one the impact.
          const n = d.xyz.length / 3;
          const x = ((t - d.release_s) / (d.impact_s - d.release_s)) * (n - 1);
          const i = Math.min(Math.floor(x), n - 2), f = x - i, a = i * 3;
          pos.set(d.xyz[a] + (d.xyz[a + 3] - d.xyz[a]) * f, d.xyz[a + 1] + (d.xyz[a + 4] - d.xyz[a + 1]) * f, d.xyz[a + 2] + (d.xyz[a + 5] - d.xyz[a + 2]) * f);
          dir.set(d.xyz[a + 3] - d.xyz[a], d.xyz[a + 4] - d.xyz[a + 1], d.xyz[a + 5] - d.xyz[a + 2]);
          if (dir.lengthSq() > 1e-6) q.setFromUnitVectors(FWD, dir.normalize());
          const s = screenScale(worldPerPixel(ctx.camera.position.distanceTo(pos), ctx.camera.fov, ctx.viewH), BOMB_PX, BOMB_LEN_M);
          bombs.setMatrixAt(nb++, m4.compose(pos, q, size.setScalar(s)));
          let along = 0;
          for (let p = 0; p <= i; p++) {
            const u = p * 3;
            const x1 = p < i ? d.xyz[u + 3] : pos.x, y1 = p < i ? d.xyz[u + 4] : pos.y, z1 = p < i ? d.xyz[u + 5] : pos.z;
            const len = Math.hypot(x1 - d.xyz[u], y1 - d.xyz[u + 1], z1 - d.xyz[u + 2]);
            putSegment(trails, d.xyz[u], d.xyz[u + 1], d.xyz[u + 2], x1, y1, z1, NO_RGB, 0, along, along + len);
            along += len;
          }
          continue;
        }
        const end = d.xyz.length - 3;
        pos.set(d.xyz[end], Math.max(d.xyz[end + 1], ctx.heightAt(d.xyz[end], d.xyz[end + 2])) + IMPACT_LIFT_M, d.xyz[end + 2]);
        const wpp = worldPerPixel(ctx.camera.position.distanceTo(pos), ctx.camera.fov, ctx.viewH);
        dots.setMatrixAt(nd++, m4.compose(pos, FLAT, size.setScalar(DOT_PX * wpp)));
        // As long to the eye at any speed: the age in real seconds.
        const age = (t - d.impact_s) / Math.max(ctx.speed, 1);
        if (ctx.impact && age < FLASH_S) flashes.setMatrixAt(nf++, m4.compose(pos, FLAT, size.setScalar(FLASH_R_PX * FLASH_SHARE * (1 - age / FLASH_S) * wpp)));
      }
      finish(trails);
      for (const [m, n] of [[bombs, nb], [dots, nd], [flashes, nf]] as const) {
        m.count = n;
        m.instanceMatrix.needsUpdate = true;
      }
    },
    setSource(next) {
      src = next;
      drops = src.stringBombs(jet);
    },
    dispose() {
      o.parent.remove(bombs, dots, flashes, trailLine);
      for (const m of [bombs, dots, flashes]) m.dispose();
    },
  };
}
