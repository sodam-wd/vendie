import { createHistoryStore, setIn } from './history';

describe('history store (undo/redo)', () => {
  it('undoes and redoes edits, clearing redo on new edit', () => {
    const s = createHistoryStore<{ n: number }>();
    s.getState().reset({ n: 0 });
    s.getState().edit((d) => ({ n: d.n + 1 }));
    s.getState().edit((d) => ({ n: d.n + 1 }));
    expect(s.getState().present).toEqual({ n: 2 });
    s.getState().undo();
    expect(s.getState().present).toEqual({ n: 1 });
    s.getState().redo();
    expect(s.getState().present).toEqual({ n: 2 });
    s.getState().undo();
    s.getState().edit(() => ({ n: 9 }));
    expect(s.getState().canRedo()).toBe(false);
    s.getState().undo();
    expect(s.getState().present).toEqual({ n: 1 });
  });

  it('coalesces rapid edits with the same key into one step', () => {
    const s = createHistoryStore<{ v: number }>();
    s.getState().reset({ v: 0 });
    for (let i = 1; i <= 5; i++) s.getState().edit(() => ({ v: i / 10 }), 'slider');
    expect(s.getState().past).toHaveLength(1);
    s.getState().undo();
    expect(s.getState().present).toEqual({ v: 0 });
  });

  it('tracks saved revision for autosave', () => {
    const s = createHistoryStore<{ v: number }>();
    s.getState().reset({ v: 0 });
    s.getState().edit(() => ({ v: 1 }));
    expect(s.getState().revision).not.toBe(s.getState().savedRevision);
    s.getState().markSaved(s.getState().revision);
    expect(s.getState().revision).toBe(s.getState().savedRevision);
  });

  it('setIn updates nested paths immutably', () => {
    const a = { x: { y: [1, 2, 3] }, z: 1 };
    const b = setIn(a, ['x', 'y', 1], 9);
    expect(b.x.y).toEqual([1, 9, 3]);
    expect(a.x.y).toEqual([1, 2, 3]);
    expect(b.z).toBe(1);
  });
});
