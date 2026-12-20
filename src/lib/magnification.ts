import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import type St from "gi://St";
import { SignalManager } from "./signalManager.js";
import { getBoxLayoutOrientation } from "./stCompat.js";

type IconActor = InstanceType<typeof St.BoxLayout>;

const MIN_SCALE = 1.0;
const LERP_FACTOR = 0.25; // smoothing factor per tick

export class Magnification {
  private _signals: SignalManager;
  private _container: InstanceType<typeof St.BoxLayout>;
  private _enabled: boolean;
  private _maxScale: number;
  private _falloffDistance: number;
  private _framerate: number;
  private _pollId: number | null = null;
  private _currentScales: number[] = [];
  private _pivotX = 0.5;
  private _pivotY = 1.0;
  private _paused = false;

  constructor(
    container: InstanceType<typeof St.BoxLayout>,
    enabled: boolean,
    maxScale: number,
    falloffDistance: number = 100,
    framerate: number = 60,
  ) {
    this._signals = new SignalManager();
    this._container = container;
    this._enabled = enabled;
    this._maxScale = maxScale;
    this._falloffDistance = falloffDistance;
    this._framerate = framerate;
  }

  setEnabled(enabled: boolean): void {
    this._enabled = enabled;
    if (!enabled) this._resetAll();
  }

  setMaxScale(scale: number): void {
    this._maxScale = scale;
  }

  setFalloffDistance(distance: number): void {
    this._falloffDistance = distance;
  }

  setFramerate(fps: number): void {
    this._framerate = fps;
    this._restartPoll();
  }

  setPivotPoint(x: number, y: number): void {
    this._pivotX = x;
    this._pivotY = y;
  }

  /**
   * Freeze magnification and snap all icons back to scale 1.0. Used while a
   * drag-reorder is in progress so icon geometry stays stable for drop-index
   * math. The poll keeps running but returns early while paused.
   */
  pause(): void {
    if (this._paused) return;
    this._paused = true;
    this._snapAllToMin();
  }

  resume(): void {
    if (!this._paused) return;
    this._paused = false;
    // Icons may have been reordered while paused; drop stale per-index scales.
    this._currentScales = [];
  }

  start(): void {
    this._signals.connect(this._container, "leave-event", () => {
      this._resetAll();
    });
    this._startPoll();
  }

  stop(): void {
    this._signals.disconnectAll();
    this._stopPoll();
    this._paused = false;
    this._resetAll();
  }

  private _startPoll(): void {
    this._stopPoll();
    const interval = Math.round(1000 / this._framerate);
    this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, interval, () => {
      this._update();
      return GLib.SOURCE_CONTINUE;
    });
  }

  private _stopPoll(): void {
    if (this._pollId !== null) {
      GLib.source_remove(this._pollId);
      this._pollId = null;
    }
  }

  private _restartPoll(): void {
    if (this._pollId !== null) {
      this._startPoll();
    }
  }

  private _update(): void {
    if (!this._enabled) return;
    if (this._paused) return;
    if (!this._container.visible) return;

    const [px, py] = global.get_pointer();
    const [dx, dy] = this._container.get_position();
    const [dw, dh] = this._container.get_size();

    // Icons are laid out along the vertical axis on a left or right dock.
    const vertical = getBoxLayoutOrientation(this._container) === Clutter.Orientation.VERTICAL;
    const localX = px - dx;
    const localY = py - dy;
    // Pointer position along the icon row, and its distance from the dock on the other axis.
    const along = vertical ? localY : localX;
    const across = vertical ? localX : localY;
    const acrossSize = vertical ? dw : dh;
    const acrossMarginEnd = vertical ? 40 : 20;

    if (across < -40 || across > acrossSize + acrossMarginEnd) {
      this._resetAll();
      return;
    }

    const children = this._container.get_children() as IconActor[];
    if (children.length === 0) return;

    // Ensure pivot-point and currentScales array are sized.
    for (const child of children) {
      if (
        child.get_pivot_point()[0] !== this._pivotX ||
        child.get_pivot_point()[1] !== this._pivotY
      ) {
        child.set_pivot_point(this._pivotX, this._pivotY);
      }
    }
    while (this._currentScales.length < children.length) {
      this._currentScales.push(MIN_SCALE);
    }

    // Find closest icon to pointer.
    let focalIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < children.length; i++) {
      const d = Math.abs(along - this._centerAlong(children[i], vertical));
      if (d < bestDist) {
        bestDist = d;
        focalIdx = i;
      }
    }

    if (bestDist > this._falloffDistance * 1.5) {
      this._resetAll();
      return;
    }

    // Compute target scales and interpolate.
    const focalCenter = this._centerAlong(children[focalIdx], vertical);

    for (let i = 0; i < children.length; i++) {
      const dist = Math.abs(this._centerAlong(children[i], vertical) - focalCenter);

      const t = Math.max(0, 1 - dist / this._falloffDistance);
      const smooth = t * t * (3 - 2 * t);
      const target = MIN_SCALE + (this._maxScale - MIN_SCALE) * smooth;

      // Lerp towards target.
      const prev = this._currentScales[i] ?? MIN_SCALE;
      const next = prev + (target - prev) * LERP_FACTOR;
      this._currentScales[i] = next;

      children[i].scale_x = next;
      children[i].scale_y = next;
    }
  }

  /** Center of an icon along the dock's main axis, in container coordinates. */
  private _centerAlong(icon: IconActor, vertical: boolean): number {
    const [x, y] = icon.get_position();
    const [w, h] = icon.get_size();
    return vertical ? y + h / 2 : x + w / 2;
  }

  private _resetAll(): void {
    if (this._paused) return;
    const children = this._container.get_children() as IconActor[];
    for (let i = 0; i < children.length; i++) {
      const prev = this._currentScales[i] ?? MIN_SCALE;
      if (Math.abs(prev - MIN_SCALE) < 0.001) continue;
      const next = prev + (MIN_SCALE - prev) * LERP_FACTOR;
      this._currentScales[i] = next;
      children[i].scale_x = next;
      children[i].scale_y = next;
    }
  }

  /**
   * Immediately set every icon back to scale 1.0 (no interpolation) and
   * forget the cached per-index scales.
   */
  private _snapAllToMin(): void {
    const children = this._container.get_children() as IconActor[];
    for (const child of children) {
      child.scale_x = MIN_SCALE;
      child.scale_y = MIN_SCALE;
    }
    this._currentScales = [];
  }
}
