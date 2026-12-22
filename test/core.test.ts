import { describe, expect, it } from 'vitest';
import { adfToText, findSuspects, mentionsKey, normaliseKey } from '../src/core/mentions';
import { closeGate, transition, viewState } from '../src/core/recall';
import { evidenceText, trace } from '../src/core/trace';
import type { Edge, Graph } from '../src/core/types';

const id = (key: string) => key.replace(/\D/g, '');
const link = (to: string, phrase = 'blocks', name = 'Blocks'): Edge => ({
  kind: 'link',
  phrase,
  to: { id: id(to), key: to },
  linkType: { name, inward: `is ${phrase} by`, outward: phrase },
});
const sub = (to: string): Edge => ({ kind: 'subtask', phrase: 'has sub-task', to: { id: id(to), key: to } });
const graph = (edges: Record<string, Edge[]>, unreadable: string[] = []): Graph => ({
  issues: new Map(Object.entries(edges).map(([key, list]) => [key, { id: id(key), key, edges: list }])),
  unreadable: new Set(unreadable),
});
const keys = (list: Array<{ key: string }>) => list.map((t) => t.key);

describe('trace', () => {
  it('walks breadth-first and records depth and evidence', () => {
    const g = graph({ 'SHOP-3': [link('SHOP-7', 'is implemented by', 'Implements')], 'SHOP-7': [sub('SHOP-9')], 'SHOP-9': [] });
    const r = trace('SHOP-3', g);
    expect(r.tagged.map((t) => [t.key, t.depth])).toEqual([['SHOP-7', 1], ['SHOP-9', 2]]);
    expect(evidenceText('SHOP-3', r.tagged[1]!.path)).toBe('SHOP-3 is implemented by SHOP-7, which has sub-task SHOP-9');
    expect(r.needs).toEqual([]);
  });

  it('survives cycles, self links and double links, and never tags the source', () => {
    const g = graph({ 'A-1': [link('A-2'), link('A-1'), link('A-2')], 'A-2': [link('A-3'), link('A-1')], 'A-3': [link('A-1'), link('A-2')] });
    expect(keys(trace('A-1', g).tagged)).toEqual(['A-2', 'A-3']);
  });

  it('keeps the shortest path when there are several', () => {
    const g = graph({ 'A-1': [link('A-2'), link('A-3')], 'A-2': [link('A-4')], 'A-3': [link('A-2'), link('A-4')], 'A-4': [] });
    expect(trace('A-1', g).tagged.find((t) => t.key === 'A-4')?.path.map((s) => s.key)).toEqual(['A-2', 'A-4']);
  });

  it('does not follow duplicates or clones, even when renamed', () => {
    const g = graph({
      'A-1': [link('A-2', 'duplicates', 'Duplicate'), link('A-3', 'clones', 'Cloners'), { ...link('A-4'), linkType: { name: 'Copy', inward: 'is cloned by', outward: 'clones' } }, link('A-5', 'relates to', 'Relates')],
      'A-5': [],
    });
    expect(keys(trace('A-1', g).tagged)).toEqual(['A-5']);
  });

  it('stops at depth 4 and says so', () => {
    const chain = graph(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`A-${n}`, [link(`A-${n + 1}`)]])));
    const r = trace('A-1', chain);
    expect(keys(r.tagged)).toEqual(['A-2', 'A-3', 'A-4', 'A-5']);
    expect(r.truncated.depth).toBe(true);
  });

  it('does not claim a depth cut when the last level only links back', () => {
    const g = graph({ 'A-1': [link('A-2')], 'A-2': [link('A-3')], 'A-3': [link('A-4')], 'A-4': [link('A-5'), link('A-6')], 'A-5': [link('A-6'), link('A-4')], 'A-6': [] });
    expect(trace('A-1', g).truncated.depth).toBe(false);
  });

  it('stops at 200 tickets and says so', () => {
    const many = Array.from({ length: 201 }, (_, i) => `A-${i + 2}`);
    const g = graph({ 'A-1': many.map((k) => link(k)), ...Object.fromEntries(many.map((k) => [k, []])) });
    const r = trace('A-1', g);
    expect(r.tagged).toHaveLength(200);
    expect(r.truncated.issues).toBe(true);
    const exact = trace('A-1', graph({ 'A-1': many.slice(1).map((k) => link(k)), ...Object.fromEntries(many.map((k) => [k, []])) }));
    expect([exact.tagged.length, exact.truncated.issues]).toEqual([200, false]);
  });

  it('separates unreadable issues and does not walk through them', () => {
    const r = trace('A-1', graph({ 'A-1': [link('A-2'), link('A-3')], 'A-3': [] }, ['A-2']));
    expect([keys(r.tagged), keys(r.unknown), r.needs]).toEqual([['A-3'], ['A-2'], []]);
  });

  it('asks for what it has not seen yet', () => {
    expect(trace('A-1', graph({})).needs).toEqual(['A-1']);
    expect(trace('A-1', graph({ 'A-1': [link('A-2')] })).needs).toEqual(['A-2']);
  });
});

describe('mentions', () => {
  it.each([
    ['see SHOP-1.', true],
    ['(SHOP-1)', true],
    ['https://x.atlassian.net/browse/SHOP-1?focus=2', true],
    ['shop-1 in a branch name', true],
    ['SHOP-12', false],
    ['SHOP-10 and SHOP-11', false],
    ['XSHOP-1', false],
    ['SHOP-1A', false],
    ['SHOP-1é', false],
    ['', false],
  ])('SHOP-1 in %j is %s', (text, expected) => expect(mentionsKey(text, 'SHOP-1')).toBe(expected));

  it('reads text, link targets and smart links out of a document', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'ends SHOP-1' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '2 more' }, { type: 'inlineCard', attrs: { url: 'https://x/browse/SHOP-5' } }, { type: 'text', text: 'here', marks: [{ attrs: { href: 'https://x/browse/SHOP-6' } }] }] },
      ],
    };
    const text = adfToText(doc);
    expect([mentionsKey(text, 'SHOP-1'), mentionsKey(text, 'SHOP-12'), mentionsKey(text, 'SHOP-5'), mentionsKey(text, 'SHOP-6')]).toEqual([true, false, true, true]);
  });

  it('explains a suspect by the closest key and skips known tickets', () => {
    const anchors = [
      { id: '1', key: 'A-1', depth: 0, path: [] },
      { id: '2', key: 'A-2', depth: 1, path: [{ id: '2', key: 'A-2', phrase: 'blocks' }] },
    ];
    const part = (text: string) => [{ where: 'description' as const, text }];
    const found = findSuspects(anchors, [
      { id: '3', key: 'A-3', parts: part('after A-2') },
      { id: '4', key: 'A-4', parts: part('only A-20') },
      { id: '2', key: 'A-2', parts: part('A-1') },
      { id: '5', key: 'A-5', parts: part('A-1') },
    ], new Set(['A-5']));
    expect(keys(found)).toEqual(['A-3']);
    expect(evidenceText('A-1', found[0]!.path)).toBe('A-1 blocks A-2, which is mentioned in the description of A-3');
  });

  it('accepts only real issue keys', () => {
    expect(['shop-3 ', 'SHOP-0', 'SHOP', 'A-1" OR 1=1', '../A-1', 7].map(normaliseKey)).toEqual(['SHOP-3', null, null, null, null, null]);
  });
});

describe('states', () => {
  it('computes ESCAPED live from Done plus no answer', () => {
    expect([viewState('held', true), viewState('held', false), viewState('cleared', true), viewState('suspect', true)]).toEqual(['ESCAPED', 'HELD', 'CLEARED', 'SUSPECT']);
  });

  it.each(['HELD', 'ESCAPED', 'SUSPECT'] as const)('refuses to close while a ticket is %s', (view) => {
    expect(closeGate([{ view, readable: true }, { view: 'CLEARED', readable: true }]).ok).toBe(false);
  });

  it('closes when everything has an answer, and counts what the viewer cannot see', () => {
    expect(closeGate((['CLEARED', 'REWORKED', 'DISMISSED', 'DELETED'] as const).map((view) => ({ view, readable: true }))).ok).toBe(true);
    const gate = closeGate([{ view: 'HELD', readable: false }]);
    expect([gate.ok, gate.hidden]).toEqual([false, 1]);
    expect(gate.message).toBe('This recall cannot close yet: 1 ticket is still held. You cannot see 1 of them; ask someone with access.');
  });

  it('requires a reason to clear and a change to mark reworked', () => {
    expect(transition('held', 'clear', '')).toMatchObject({ ok: false, code: 'note_required' });
    expect(transition('held', 'rework', '')).toMatchObject({ ok: false, code: 'note_required' });
    expect(transition('held', 'clear', 'x'.repeat(1001))).toMatchObject({ ok: false, code: 'note_too_long' });
    expect(transition('held', 'clear', 'CSS only')).toEqual({ ok: true, state: 'cleared' });
    expect(transition('suspect', 'confirm', '')).toEqual({ ok: true, state: 'held' });
    expect(transition('suspect', 'clear', 'why')).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(transition('cleared', 'rework', 'why')).toMatchObject({ ok: false, code: 'already_answered' });
  });
});
