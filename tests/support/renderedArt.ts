/**
 * Walks a rendered subtree by element, so the stitch step diagrams can be
 * inspected by the props they actually render (`d`, `stroke`, `fill`,
 * `strokeWidth`) rather than by adding testIDs to the artwork purely for tests.
 *
 * Shared by the component and the screen suite so both read the diagrams the
 * same way.
 */

export interface RenderedNode {
  readonly props: Record<string, unknown>;
  readonly children: readonly (RenderedNode | string)[];
}

/** The element itself and every element beneath it, text nodes excluded. */
export function renderedNodes(root: RenderedNode): readonly RenderedNode[] {
  const found: RenderedNode[] = [root];

  for (const child of root.children) {
    if (typeof child !== 'string') {
      found.push(...renderedNodes(child));
    }
  }

  return found;
}
