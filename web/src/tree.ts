import type { StubLocation, TreeLocation } from '@stash/shared/model';

export type TreeNode = TreeLocation | StubLocation;

export const isStub = (l: TreeNode): l is StubLocation => 'stub' in l && l.stub === true;

/** Depth-first order of a flat location list, with each node's depth. */
export function treeOrder(list: TreeNode[]): Array<{ loc: TreeNode; depth: number }> {
  const ids = new Set(list.map((l) => l.id));
  const children = new Map<number | null, TreeNode[]>();
  for (const l of list) {
    const parent = l.parentId !== null && ids.has(l.parentId) ? l.parentId : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(l);
  }
  const out: Array<{ loc: TreeNode; depth: number }> = [];
  const walk = (parent: number | null, depth: number) => {
    for (const l of children.get(parent) ?? []) {
      out.push({ loc: l, depth });
      walk(l.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** A location name for a <select> option: one line, indented by its depth in the tree. */
export const optionLabel = (name: string, depth: number) => '\u00a0\u00a0\u00a0'.repeat(depth) + name.replace(/\n/g, ' ');

/** Ids of a location and all its descendants. */
export function subtreeIds(list: TreeNode[], rootId: number): number[] {
  const out = [rootId];
  for (let i = 0; i < out.length; i++) for (const l of list) if (l.parentId === out[i]) out.push(l.id);
  return out;
}
