import { describe, expect, it } from 'vitest';
import { moveInArray } from '../../web/src/list-order';

describe('moveInArray', () => {
  const list = ['a', 'b', 'c'];

  it('上移与下移只交换相邻两项', () => {
    expect(moveInArray(list, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveInArray(list, 1, 1)).toEqual(['a', 'c', 'b']);
  });

  it('越界返回 null', () => {
    expect(moveInArray(list, 0, -1)).toBeNull();
    expect(moveInArray(list, 2, 1)).toBeNull();
    expect(moveInArray(list, 3, -1)).toBeNull();
    expect(moveInArray(list, -1, 1)).toBeNull();
  });

  it('原地不动返回 null 且不改动入参', () => {
    expect(moveInArray(list, 1, 0)).toBeNull();
    expect(moveInArray([], 0, 1)).toBeNull();
    expect(list).toEqual(['a', 'b', 'c']);
  });
});
