import Clutter from "gi://Clutter";
import type St from "gi://St";

type BoxLayout = InstanceType<typeof St.BoxLayout>;

/**
 * `St.BoxLayout` gained the `orientation` property in GNOME Shell 48, where
 * the older `vertical` property was deprecated. `vertical` was then removed in
 * GNOME Shell 51. Prefer the orientation API when present and fall back to
 * `vertical` on GNOME Shell 45-47.
 */
export function setBoxLayoutOrientation(box: BoxLayout, orientation: Clutter.Orientation): void {
  if (typeof box.set_orientation === "function") {
    box.set_orientation(orientation);
  } else {
    box.vertical = orientation === Clutter.Orientation.VERTICAL;
  }
}

export function getBoxLayoutOrientation(box: BoxLayout): Clutter.Orientation {
  if (typeof box.get_orientation === "function") {
    return box.get_orientation();
  }
  return box.vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
}
