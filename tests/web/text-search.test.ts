import { describe, expect, it } from 'vitest';
import {
  countLines, findMatchRanges, highlightLines, highlightSegments, wrapMatchIndex,
} from '../../web/src/text-search.ts';

describe('文本内搜索匹配', () => {
  it('大小写不敏感，返回全部非重叠匹配的起止下标', () => {
    expect(findMatchRanges('Dns dns DNS', 'dns')).toEqual([
      { start: 0, end: 3 }, { start: 4, end: 7 }, { start: 8, end: 11 },
    ]);
    // 非重叠：aaa 里搜 aa 只命中前两个字符，不再从第二个字符起算
    expect(findMatchRanges('aaa', 'aa')).toEqual([{ start: 0, end: 2 }]);
  });

  it('空查询、空文本与无命中都没有匹配', () => {
    expect(findMatchRanges('abc', '')).toEqual([]);
    expect(findMatchRanges('', 'abc')).toEqual([]);
    expect(findMatchRanges('abc', 'xyz')).toEqual([]);
  });
});

describe('命中导航绕回', () => {
  it('到头绕到第一处，到尾绕到最后一处', () => {
    expect(wrapMatchIndex(2, 3, 1)).toBe(0);
    expect(wrapMatchIndex(0, 3, -1)).toBe(2);
    expect(wrapMatchIndex(0, 3, 1)).toBe(1);
    expect(wrapMatchIndex(-1, 3, 1)).toBe(0);
  });

  it('无匹配返回 -1', () => {
    expect(wrapMatchIndex(-1, 0, 1)).toBe(-1);
    expect(wrapMatchIndex(0, 0, -1)).toBe(-1);
  });
});

describe('逻辑行数', () => {
  it('按换行计数，空文本 1 行，末尾换行多算一行空行', () => {
    expect(countLines('')).toBe(1);
    expect(countLines('a')).toBe(1);
    expect(countLines('a\nb\nc')).toBe(3);
    expect(countLines('a\n')).toBe(2);
  });
});

describe('逐行高亮（预览 / 编辑行号共用）', () => {
  it('命中序号跨行连续，空行无分片但占一行', () => {
    const lines = highlightLines('dns\n\nDns dns', 'dns');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toEqual([]);
    expect(lines.flat().filter((s) => s.matchIndex !== undefined).map((s) => s.matchIndex)).toEqual([0, 1, 2]);
    expect(lines.map((segs) => segs.map((s) => s.text).join(''))).toEqual(['dns', '', 'Dns dns']);
  });

  it('CRLF 的行尾 \\r 被剥掉，不产生尾部分片', () => {
    const lines = highlightLines('a\r\nb', 'b');
    expect(lines.map((segs) => segs.map((s) => s.text).join(''))).toEqual(['a', 'b']);
  });
});

describe('高亮分片', () => {
  it('普通与命中分片交替，拼接还原原文且命中带顺序序号', () => {
    const segments = highlightSegments('xDnsx dns', 'dns');
    expect(segments.map((s) => s.text).join('')).toBe('xDnsx dns');
    expect(segments.filter((s) => s.matchIndex !== undefined).map((s) => s.matchIndex)).toEqual([0, 1]);
    expect(segments.filter((s) => s.matchIndex !== undefined).map((s) => s.text)).toEqual(['Dns', 'dns']);
  });

  it('无匹配时整段为单个普通分片，空文本为空分片', () => {
    expect(highlightSegments('abc', 'xyz')).toEqual([{ text: 'abc' }]);
    expect(highlightSegments('', 'abc')).toEqual([]);
  });
});
