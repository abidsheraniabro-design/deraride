/** Pure geometry helpers for draggable per-request driver bubbles. */

export const REQUEST_BUBBLE_SIZE = 58;
/** Clearance above the floating bottom tab dock plus its active bubble overhang. */
export const REQUEST_BUBBLE_DOCK_CLEARANCE = 104;
export const REQUEST_BUBBLE_EDGE_MARGIN = 10;
export const REQUEST_BUBBLE_TOP_MIN = 54;

export type BubbleBounds = {
  x: number;
  y: number;
  screenWidth: number;
  screenHeight: number;
  safeTop?: number;
  safeBottom?: number;
  bubbleSize?: number;
  dockClearance?: number;
};

export type BubblePosition = { x: number; y: number };

/**
 * Clamp a bubble anywhere on screen except the bottom dock/tab bar area.
 * Left/right edges allow the bubble to sit close to the screen edge but keep
 * its touch target reachable; the bottom limit is always raised above the
 * floating dock and the system safe-area inset.
 */
export function clampBubblePosition({
  x,
  y,
  screenWidth,
  screenHeight,
  safeTop = 0,
  safeBottom = 0,
  bubbleSize = REQUEST_BUBBLE_SIZE,
  dockClearance = REQUEST_BUBBLE_DOCK_CLEARANCE,
}: BubbleBounds): BubblePosition {
  const margin = REQUEST_BUBBLE_EDGE_MARGIN;
  const minX = margin;
  const maxX = Math.max(minX, screenWidth - bubbleSize - margin);
  const minY = Math.max(REQUEST_BUBBLE_TOP_MIN, safeTop + 8);
  const dockBottom = Math.max(safeBottom, 12) + dockClearance;
  const maxY = Math.max(minY, screenHeight - bubbleSize - dockBottom);
  return {
    x: Math.min(maxX, Math.max(minX, x)),
    y: Math.min(maxY, Math.max(minY, y)),
  };
}

/**
 * Default starting slots for multiple separate request bubbles. They sit in a
 * grid just above the bottom dock (never beneath it) and spread left-to-right
 * so separate requests never overlap each other.
 */
export function defaultBubblePosition(
  index: number,
  bounds: Omit<BubbleBounds, 'x' | 'y'>,
): BubblePosition {
  const bubbleSize = bounds.bubbleSize ?? REQUEST_BUBBLE_SIZE;
  const margin = REQUEST_BUBBLE_EDGE_MARGIN;
  const gap = 12;
  const columns = 4;
  const screenHeight = bounds.screenHeight;
  const maxY = clampBubblePosition({ ...bounds, x: margin, y: screenHeight }).y;
  const column = index % columns;
  const row = Math.floor(index / columns);
  return clampBubblePosition({
    ...bounds,
    x: margin + column * (bubbleSize + gap),
    y: maxY - row * (bubbleSize + gap),
  });
}
