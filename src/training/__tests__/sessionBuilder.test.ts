import { drill, session } from '../../../tests/fixtures/training';
import {
  activityFromDrill,
  addPartDrill,
  applyPracticeSave,
  attendingPlayerIds,
  blocksTotalMinutes,
  drillForEditing,
  effectiveGroups,
  fitGroups,
  freeBlock,
  groupPool,
  groupSizeRange,
  levelGroups,
  localDate,
  mixedGroups,
  moveBlock,
  moveBlockTo,
  movePlayerToGroup,
  newGroupsBlock,
  newTrainingSession,
  partDrillStarts,
  removePartDrill,
  rotationSchedule,
  saveChoicesFor,
  setGroupCount,
  setGroupModel,
  setPartDrillCopy,
  setPisteCount,
  setRotationMinutes,
  splitIntoGroups,
  splitBlocksEvenly,
  canSplitEvenly,
  splitEvenly,
  splitSessions,
  warmupBlockFromPlan,
  withGroupPlayers,
} from '../sessionBuilder';
import { normalizeTrainingSession, type ActivityBlock, type GroupsBlock, type TrainingBlock, type TrainingGroup } from '../types';

const groupsOf = (lists: string[][]): TrainingGroup[] => lists.map((playerIds, i) => ({ id: `g${i}`, playerIds, coachIds: [] }));

describe('new sessions and harjoitteet', () => {
  it('a new session is for the whole age group (no team), dated, planned, with no harjoitteet', () => {
    const s = newTrainingSession(null, '2026-12-10', '2026-12-04T10:00:00.000Z');
    expect(s).toMatchObject({ date: '2026-12-10', startTime: '', status: 'planned', blocks: [], attendance: [] });
    expect(s).not.toHaveProperty('teamId');
    expect(s.id).toMatch(/^ts_/);
    expect(s.durationMinutes).toBe(75);
    // What the editor builds survives the storage normalizer unchanged.
    expect(normalizeTrainingSession(s)).toEqual(s);
    expect(newTrainingSession('team_1', '2026-12-10').teamId).toBe('team_1');
  });

  it('localDate is the device-local YYYY-MM-DD', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });

  /** @critical a harjoite keeps a COPY of the drill, so a later drill edit never changes the session. */
  it('a drill harjoite copies the name, diagram, minutes, instructions and coaching points', () => {
    const d = drill();
    const b = activityFromDrill(d);
    expect(b).toMatchObject({ type: 'activity', drillId: 'drill_1', title: 'Rondo 4v1', minutes: 12, phase: 'main', description: 'Keep the ball in the square.' });
    expect(b.diagram).toEqual(d.diagram);
    d.coachingPoints.push('changed later');
    expect(b.coachingPoints).toEqual(['Open body shape', 'Pass to the far foot']);
    expect(activityFromDrill(drill({ category: 'warmup', durationMinutes: 0 }))).toMatchObject({ phase: 'warmup', minutes: 15 });
  });

  it('a free harjoite has a title and no drill', () => {
    expect(freeBlock('Pelit', 20)).toMatchObject({ type: 'activity', drillId: null, title: 'Pelit', minutes: 20 });
    expect(freeBlock()).not.toHaveProperty('title');
  });

  /** @critical #7: the warm-up is an ordinary harjoite; its sections become the instructions. */
  it('the warm-up plan becomes an ordinary harjoite', () => {
    const b = warmupBlockFromPlan([{ title: 'Jog', content: 'Two laps' }, { title: '', content: '' }, { title: 'Ball', content: '• Pairs' }], 12);
    expect(b).toMatchObject({ type: 'activity', phase: 'warmup', minutes: 12, drillId: null, description: 'Jog\nTwo laps\n\nBall\n• Pairs' });
    expect(normalizeTrainingSession(session({ blocks: [b] }))?.blocks[0]).toEqual(b);
  });
});

describe('groups parts (Ryhmissä)', () => {
  it('a new part: B / C one group per piste, minutes = pistes x rotation; A one harjoite and n groups', () => {
    const b = newGroupsBlock('rotate', 3, 8);
    expect(b).toMatchObject({ type: 'groups', model: 'rotate', rotationMinutes: 8, minutes: 24 });
    expect(b.drills).toHaveLength(3);
    expect(b.groups).toHaveLength(3);
    expect(newGroupsBlock('rotate', 9).drills).toHaveLength(6);
    expect(newGroupsBlock('coachMoves', 1).drills).toHaveLength(2);
    const a = newGroupsBlock('same', 4);
    expect(a.drills).toHaveLength(1);
    expect(a.groups).toHaveLength(4);
    expect(a.minutes).toBe(15);
    // What the editor builds survives the storage normalizer unchanged.
    expect(normalizeTrainingSession(session({ blocks: [b, a] }))?.blocks).toEqual([b, a]);
  });

  it('a new part reuses the previous part groups (names, coaches, players): groups made once per practice', () => {
    const previous = groupsOf([['p1'], ['p2']]).map((g, i) => ({ ...g, name: `Team ${i}`, coachIds: ['c1'] }));
    const b = newGroupsBlock('same', 3, 8, previous);
    expect(b.groups.map((g) => [g.name, g.playerIds, g.coachIds])).toEqual([
      ['Team 0', ['p1'], ['c1']],
      ['Team 1', ['p2'], ['c1']],
    ]);
    expect(b.groups[0].id).not.toBe(previous[0].id);
  });

  it('piste count 2-6 (B / C): pistes added / dropped, groups and minutes follow', () => {
    const b: GroupsBlock = { ...newGroupsBlock('rotate', 3, 10), groups: groupsOf([['p1', 'p2'], ['p3'], ['p4', 'p5']]) };
    const two = setPisteCount(b, 2);
    expect(two.drills).toHaveLength(2);
    expect(two.minutes).toBe(20);
    // The dropped group's players join the smallest remaining group(s).
    expect(two.groups.map((g) => g.playerIds)).toEqual([['p1', 'p2', 'p5'], ['p3', 'p4']]);
    const four = setPisteCount(b, 4);
    expect(four.groups.map((g) => g.playerIds)).toEqual([['p1', 'p2'], ['p3'], ['p4', 'p5'], []]);
    expect(setPisteCount(b, 9).drills).toHaveLength(6);
  });

  it('A: the group count is free (2-8) and the harjoitteet stay', () => {
    const a = newGroupsBlock('same', 3);
    expect(setGroupCount(a, 5).groups).toHaveLength(5);
    expect(setGroupCount(a, 1).groups).toHaveLength(2);
    expect(setGroupCount(a, 5).drills).toEqual(a.drills);
  });

  it('switching the model: to B / C one piste per group, nothing cut; to A each harjoite keeps a length', () => {
    let a = newGroupsBlock('same', 4);
    a = addPartDrill(addPartDrill(a, drill()), null);
    expect(a.drills.map((d) => d.minutes)).toEqual([15, 12, 15]);
    expect(a.minutes).toBe(42);
    const b = setGroupModel(a, 'rotate');
    // Four groups, three harjoitteet: a fourth (empty) piste; every group kept.
    expect(b.groups.map((g) => g.id)).toEqual(a.groups.map((g) => g.id));
    expect(b.drills.slice(0, 3)).toEqual(a.drills);
    expect(b.drills).toHaveLength(4);
    expect(b.minutes).toBe(4 * 8);
    // Fewer groups than harjoitteet: a group per piste.
    expect(setGroupModel(setGroupCount(a, 2), 'coachMoves').groups).toHaveLength(3);
    const back = setGroupModel({ ...b, rotationMinutes: 6 }, 'same');
    expect(back.model).toBe('same');
    // The three harjoitteet keep their lengths; the added piste keeps its 8.
    expect(back.drills.map((d) => d.minutes)).toEqual([15, 12, 15, 8]);
    expect(back.minutes).toBe(50);
  });

  it('rotation minutes set the part length', () => {
    expect(setRotationMinutes(newGroupsBlock('rotate', 4, 5), 7)).toMatchObject({ rotationMinutes: 7, minutes: 28 });
    expect(setRotationMinutes(newGroupsBlock('rotate', 2), 0).rotationMinutes).toBe(1);
  });

  it('add / remove harjoitteet: B / C keep at least two pistes; A at least none', () => {
    const b = newGroupsBlock('rotate', 2);
    expect(removePartDrill(b, b.drills[0].id)).toBe(b);
    const three = addPartDrill(b, drill());
    expect(three.drills[2]).toMatchObject({ drillId: 'drill_1', title: 'Rondo 4v1', minutes: 8 });
    expect(three.groups).toHaveLength(3);
    expect(removePartDrill(three, three.drills[0].id).groups).toHaveLength(2);
  });

  it('a harjoite / piste takes a drill copy, and can be cleared back to free (level variants stay)', () => {
    const item = { ...newGroupsBlock('rotate', 2).drills[0], coachIds: ['c1'], levelVariants: [{ levelId: 'k', text: '6v6' }] };
    const withDrill = setPartDrillCopy(item, drill());
    expect(withDrill).toMatchObject({ drillId: 'drill_1', title: 'Rondo 4v1', coachIds: ['c1'], levelVariants: [{ levelId: 'k', text: '6v6' }] });
    const cleared = setPartDrillCopy(withDrill, null);
    expect(cleared).toEqual({ id: item.id, minutes: item.minutes, coachIds: ['c1'], levelVariants: [{ levelId: 'k', text: '6v6' }], drillId: null });
  });

  it('A: each harjoite starts when the previous ends', () => {
    const a = { drills: [{ minutes: 10 }, { minutes: 15 }, { minutes: 5 }] } as GroupsBlock;
    expect(partDrillStarts(a)).toEqual([0, 10, 25]);
  });

  it('rotation schedule: every group visits every piste once, moving one on per turn', () => {
    const schedule = rotationSchedule(newGroupsBlock('rotate', 3, 8));
    expect(schedule.map((r) => r.startMinute)).toEqual([0, 8, 16]);
    expect(schedule.map((r) => r.stationOfGroup)).toEqual([
      [0, 1, 2],
      [1, 2, 0],
      [2, 0, 1],
    ]);
  });
});

describe('groups', () => {
  it('splits players evenly (sizes differ by one at most)', () => {
    const groups = splitIntoGroups(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 3);
    expect(groups).toEqual([['a', 'd', 'g'], ['b', 'e'], ['c', 'f']]);
    expect(splitIntoGroups([], 2)).toEqual([[], []]);
  });

  it('moves a player from one group to another (select-and-place)', () => {
    expect(movePlayerToGroup([['a', 'b'], ['c']], 'a', 1)).toEqual([['b'], ['c', 'a']]);
    expect(movePlayerToGroup([['a'], ['c']], 'a', 5)).toEqual([['a'], ['c']]);
  });

  /** @critical groups follow attendance when it is on (plan Q6), everyone when it is off (#3 / #12). */
  it('groups as shown leave out absent players (attendance on) and place newcomers in the smallest group', () => {
    const roster = ['p1', 'p2', 'p3', 'p4', 'p5'];
    const attendance = [
      { playerId: 'p2', status: 'absent' as const },
      { playerId: 'p3', status: 'late' as const },
      { playerId: 'p4', status: 'excused' as const },
    ];
    const attending = attendingPlayerIds(roster, attendance);
    expect(attending).toEqual(['p1', 'p3', 'p5']);
    expect(groupPool(roster, attendance, true)).toEqual(attending);
    expect(groupPool(roster, attendance, false)).toEqual(roster);
    expect(effectiveGroups({ groups: groupsOf([['p1', 'p2', 'gone'], ['p3', 'p4']]) }, attending)).toEqual([['p1', 'p5'], ['p3']]);
    // Not split yet: an even split of who takes part.
    expect(effectiveGroups({ groups: groupsOf([[], []]) }, attending)).toEqual([['p1', 'p5'], ['p3']]);
  });

  it('fitGroups keeps names / coaches and moves the players of dropped groups', () => {
    const named = groupsOf([['a'], ['b', 'c'], ['d']]).map((g, i) => ({ ...g, name: `N${i}` }));
    const two = fitGroups(named, 2);
    expect(two.map((g) => [g.name, g.playerIds])).toEqual([
      ['N0', ['a', 'd']],
      ['N1', ['b', 'c']],
    ]);
  });

  it('group sizing: "30 players, 4 groups -> 7-8"', () => {
    expect(groupSizeRange(30, 4)).toEqual({ min: 7, max: 8 });
    expect(groupSizeRange(24, 3)).toEqual({ min: 8, max: 8 });
    expect(groupSizeRange(0, 3)).toBeNull();
  });

  describe('levels (#13)', () => {
    const levels = [
      { id: 'k', name: 'Kilpa' },
      { id: 'h', name: 'Harraste' },
    ];
    const playerLevels = { p1: 'k', p2: 'k', p3: 'k', p4: 'k', p5: 'h', p6: 'h' };
    const pool = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];

    it('mixed: every level spread evenly over the groups', () => {
      const groups = mixedGroups(pool, 2, levels, playerLevels);
      const count = (g: string[], level: string) => g.filter((id) => playerLevels[id as keyof typeof playerLevels] === level).length;
      expect(groups.map((g) => count(g, 'k'))).toEqual([2, 2]);
      expect(groups.map((g) => count(g, 'h'))).toEqual([1, 1]);
      expect(groups.flat().sort()).toEqual([...pool].sort());
    });

    it('by level: each level gets groups by its share; players without a level are their own group', () => {
      const made = levelGroups(pool, 4, levels, playerLevels);
      expect(made.levelIds).toEqual(['k', 'k', 'h', undefined]);
      expect(made.groups).toEqual([['p1', 'p3'], ['p2', 'p4'], ['p5', 'p6'], ['p7']]);
    });

    it('by level with fewer groups than levels: the last group takes the rest (no level)', () => {
      const made = levelGroups(pool, 2, levels, playerLevels);
      expect(made.levelIds).toEqual(['k', undefined]);
      expect(made.groups).toEqual([['p1', 'p2', 'p3', 'p4'], ['p5', 'p6', 'p7']]);
    });

    it('withGroupPlayers keeps names and coaches, sets the levels when given', () => {
      const part = { ...newGroupsBlock('same', 2), groups: groupsOf([[], []]).map((g) => ({ ...g, name: 'X', coachIds: ['c'], levelId: 'old' })) };
      const next = withGroupPlayers(part, [['a'], ['b']], ['k', undefined]);
      expect(next.groups.map((g) => [g.name, g.coachIds, g.playerIds, g.levelId])).toEqual([
        ['X', ['c'], ['a'], 'k'],
        ['X', ['c'], ['b'], undefined],
      ]);
      expect(withGroupPlayers(part, [['a'], ['b']]).groups[0].levelId).toBe('old');
    });
  });
});

/** #16: designing and editing a harjoite inside a practice. */
describe('edit inside a practice', () => {
  const own = drill({ id: 'drill_1', name: 'Rondo 4v1' });
  const starter = drill({ id: 'starter_x', source: 'starter', name: 'Starter rondo' });

  it('offers "update the library" only for one of the coach\'s own library drills', () => {
    expect(saveChoicesFor({ drillId: 'drill_1' }, [own])).toEqual(['library', 'version', 'only']);
    expect(saveChoicesFor({ drillId: 'starter_x' }, [own, starter])).toEqual(['version', 'only']);
    expect(saveChoicesFor({ drillId: null }, [own])).toEqual(['version', 'only']);
    expect(saveChoicesFor({ drillId: 'deleted' }, [own])).toEqual(['version', 'only']);
  });

  it('opens the library drill with the practice copy on top', () => {
    const item = { drillId: 'drill_1', title: 'Rondo (kids)', minutes: 20, description: 'Short version', coachingPoints: ['Talk'] };
    const d = drillForEditing(item, [own]);
    expect(d).toMatchObject({ id: 'drill_1', name: 'Rondo (kids)', durationMinutes: 20, description: 'Short version', coachingPoints: ['Talk'], category: 'rondo' });
    const free = drillForEditing({ drillId: null, title: 'Pelit', minutes: 15 }, [own]);
    expect(free).toMatchObject({ name: 'Pelit', durationMinutes: 15, source: 'own' });
    expect(free.id).not.toBe('drill_1');
  });

  /** O10: Tekninen / Taktinen sisältö travel with the drill into the practice and back into the editor. */
  it('the technical and tactical lists: copied with the drill, the copy\'s own when it carries its lists', () => {
    const rich = { ...own, technicalPoints: ['Inside of the foot'], tacticalPoints: ['Find the third man'] };
    expect(activityFromDrill(rich)).toMatchObject({ technicalPoints: ['Inside of the foot'], tacticalPoints: ['Find the third man'] });
    expect(activityFromDrill(own)).not.toHaveProperty('technicalPoints');
    expect(activityFromDrill(own)).not.toHaveProperty('tacticalPoints');
    // A copy that carries none of the lists: the library's.
    expect(drillForEditing({ drillId: 'drill_1', minutes: 10 }, [rich])).toMatchObject({ technicalPoints: ['Inside of the foot'] });
    // A copy with lists of its own keeps exactly those (here no Taktinen): never the library's.
    const edited = drillForEditing({ drillId: 'drill_1', minutes: 10, coachingPoints: ['x'], technicalPoints: ['Laces'] }, [rich]);
    expect(edited.technicalPoints).toEqual(['Laces']);
    expect(edited).not.toHaveProperty('tacticalPoints');
    // "Only this practice" with an emptied list drops it from the copy.
    const { item } = applyPracticeSave({ ...activityFromDrill(rich) }, { ...rich, tacticalPoints: undefined }, 'only');
    expect(item).toMatchObject({ technicalPoints: ['Inside of the foot'] });
    expect(item).not.toHaveProperty('tacticalPoints');
  });

  /** #31: Helpota / Vaikeuta travel with the drill into the practice and back into the editor. */
  it("Helpota / Vaikeuta: copied with the drill, the copy's own first, cleared on \"only this practice\"", () => {
    const adapted = { ...own, easier: 'Isompi alue', harder: 'Kaksi kosketusta' };
    expect(activityFromDrill(adapted)).toMatchObject({ easier: 'Isompi alue', harder: 'Kaksi kosketusta' });
    expect(activityFromDrill(own)).not.toHaveProperty('easier');
    // A copy made before #31 has none: the library's show in the editor.
    expect(drillForEditing({ drillId: 'drill_1', minutes: 10 }, [adapted])).toMatchObject({ easier: 'Isompi alue', harder: 'Kaksi kosketusta' });
    expect(drillForEditing({ drillId: 'drill_1', minutes: 10, easier: 'Kävellen' }, [adapted]).easier).toBe('Kävellen');
    // "Only this practice" without the notes: the copy drops them.
    const { item } = applyPracticeSave({ ...activityFromDrill(adapted) }, { ...adapted, easier: undefined, harder: 'Yksi kosketus' }, 'only');
    expect(item).not.toHaveProperty('easier');
    expect(item.harder).toBe('Yksi kosketus');
  });

  it('"update the library": the library drill gets the edit and the copy follows', () => {
    const item = { ...activityFromDrill(own), levelVariants: [{ levelId: 'k', text: '6v6' }] };
    const edited = { ...own, name: 'Rondo 5v2', durationMinutes: 18 };
    const { libraryDrill, item: next } = applyPracticeSave(item, edited, 'library', '2026-12-06T10:00:00.000Z');
    expect(libraryDrill).toMatchObject({ id: 'drill_1', name: 'Rondo 5v2', source: 'own' });
    expect(next).toMatchObject({ id: item.id, drillId: 'drill_1', title: 'Rondo 5v2', minutes: 18, levelVariants: [{ levelId: 'k', text: '6v6' }] });
  });

  it('"new version": a new own drill in the library; the copy points at it; the original is untouched', () => {
    const item = activityFromDrill(starter);
    const { libraryDrill, item: next } = applyPracticeSave(item, { ...starter, name: 'My rondo' }, 'version');
    expect(libraryDrill?.id).not.toBe('starter_x');
    expect(libraryDrill).toMatchObject({ name: 'My rondo', source: 'own', isFavorite: false });
    expect(next.drillId).toBe(libraryDrill?.id);
  });

  it('"only this practice": nothing to the library; the copy changes and keeps its drill link', () => {
    const item = activityFromDrill(own);
    const { libraryDrill, item: next } = applyPracticeSave(item, { ...own, name: 'Today only', description: '' }, 'only');
    expect(libraryDrill).toBeNull();
    expect(next).toMatchObject({ drillId: 'drill_1', title: 'Today only' });
    expect(next).not.toHaveProperty('description');
  });
});

describe('order and totals', () => {
  it('moves a harjoite up and down; out of range is a no-op', () => {
    expect(moveBlock(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveBlock(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveBlock(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveBlock(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });

  /** P: a drag takes a row out and puts it at its new place (the others keep their order). */
  it('moveBlockTo: from one place to another; out of range or the same place is a no-op', () => {
    expect(moveBlockTo(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveBlockTo(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveBlockTo(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
    expect(moveBlockTo(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
    expect(moveBlockTo(['a', 'b'], -1, 0)).toEqual(['a', 'b']);
  });

  it('total minutes count a B part as pistes x rotation', () => {
    expect(blocksTotalMinutes(session().blocks)).toBe(10 + 15 + 24);
  });
});

describe('"Jaa aika tasan" (#29b)', () => {
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  /** @critical The owner's examples; whole 5-minute steps; the sum is always the length. */
  it('splits in whole 5-minute steps, the leftover to the longest (on a tie the later ones)', () => {
    expect(splitEvenly(80, 4)).toEqual([20, 20, 20, 20]);
    expect(splitEvenly(80, 5)).toEqual([15, 15, 15, 15, 20]);
    expect(splitEvenly(80, 6)).toEqual([10, 10, 15, 15, 15, 15]);
    expect(splitEvenly(75, 4)).toEqual([15, 20, 20, 20]);
    // The longest before the split gets the leftover first.
    expect(splitEvenly(80, 5, [20, 10, 10, 10, 10])).toEqual([20, 15, 15, 15, 15]);
    expect(splitEvenly(80, 6, [5, 30, 5, 5, 20, 5])).toEqual([10, 15, 10, 15, 15, 15]);
  });

  it('edge cases: one harjoite, a length not in fives, a length under 5 per harjoite, nothing to split', () => {
    expect(splitEvenly(80, 1)).toEqual([80]);
    expect(splitEvenly(77, 1)).toEqual([77]);
    expect(splitEvenly(77, 4)).toEqual([15, 20, 20, 22]);
    expect(splitEvenly(12, 4)).toEqual([3, 3, 3, 3]);
    expect(splitEvenly(14, 4)).toEqual([3, 3, 4, 4]);
    expect(splitEvenly(3, 4)).toEqual([0, 1, 1, 1]);
    expect(splitEvenly(0, 3)).toEqual([0, 0, 0]);
    expect(splitEvenly(60, 0)).toEqual([]);
  });

  /** @critical The sum invariant over a sweep of lengths and counts. */
  it('always sums to the length, in fives when the length allows', () => {
    for (let n = 1; n <= 12; n++) {
      for (let total = 0; total <= 180; total++) {
        const out = splitEvenly(total, n);
        expect(out).toHaveLength(n);
        expect(sum(out)).toBe(total);
        expect(out.every((m) => m >= 0 && Number.isInteger(m))).toBe(true);
        if (total >= 5 * n && total % 5 === 0) expect(out.every((m) => m % 5 === 0 && m >= 5)).toBe(true);
        expect(Math.max(...out) - Math.min(...out)).toBeLessThanOrEqual(total >= 5 * n ? 9 : 1);
      }
    }
  });

  it('a practice: only its single harjoitteet change; an old groups part keeps its minutes', () => {
    const blocks = session().blocks; // 10 + 15 + a groups part of 24
    const out = splitBlocksEvenly(blocks, 74);
    expect(blocksTotalMinutes(out)).toBe(74);
    expect(out[2]).toBe(blocks[2]);
    expect(out.slice(0, 2).map((b) => b.minutes)).toEqual([25, 25]);
    // The input is not changed (the library and the practice before Undo keep their minutes).
    expect(blocks.slice(0, 2).map((b) => b.minutes)).toEqual([10, 15]);
  });

  const row = (id: string, minutes: number, extra: Partial<ActivityBlock> = {}): ActivityBlock => ({ id, type: 'activity', phase: 'main', minutes, drillId: null, title: id, ...extra });

  /** @critical r35 rule 7 (verifier): a set is ONE unit of its rounds; every rasti alike; the total still matches. */
  it('with a set: every row and every round the same share; the set stays equal', () => {
    const blocks: TrainingBlock[] = [
      row('a', 10),
      row('b', 10),
      row('c', 10, { rasti: { section: 's', groups: 3 } }),
      row('d', 10, { rasti: { section: 's', groups: 3 } }),
      row('e', 30, { rasti: { section: 's', groups: 3 } }),
    ];
    const out = splitBlocksEvenly(blocks, 80);
    expect(out.map((b) => b.minutes)).toEqual([16, 16, 16, 16, 16]);
  });

  /** @critical The verifier's plan: 60 min "10 | 3×8 | 3 | 2×6 | 11" came out "10 | 3×5 | 3 | 2×5 | 22". */
  it('60 min "10 | 3×8 | 3 | 2×6 | 11": balanced, the sets equal, the leftover on the ordinary drills', () => {
    const brk: ActivityBlock = { id: 'br', type: 'activity', phase: 'break', minutes: 3, drillId: null };
    const a = { rasti: { section: 'A', groups: 3 } };
    const b = { rasti: { section: 'B', groups: 2 } };
    const blocks: TrainingBlock[] = [row('warm', 10), row('a1', 8, a), row('a2', 8, a), row('a3', 8, a), brk, row('b1', 6, b), row('b2', 6, b), row('game', 11)];
    const out = splitBlocksEvenly(blocks, 60);
    expect(blocksTotalMinutes(out)).toBe(60);
    // 57 min over 7 shares (2 drills + 3 + 2 rounds): 8 each, the 1 left over to the longer drill (the game).
    expect(out.map((x) => x.minutes)).toEqual([8, 8, 8, 8, 3, 8, 8, 9]);
    // A leftover of several minutes spreads over the ordinary drills, one each, not all on one.
    const out2 = splitBlocksEvenly(blocks, 62);
    expect(out2.map((x) => x.minutes)).toEqual([9, 8, 8, 8, 3, 8, 8, 10]);
  });

  it('Q2: breaks keep their own minutes; with only a set the leftover goes to it only when every round can take one', () => {
    const brk: ActivityBlock = { id: 'br', type: 'activity', phase: 'break', minutes: 5, drillId: null };
    const out = splitBlocksEvenly([row('a', 10), brk, row('b', 10)], 65);
    expect(out.map((b) => b.minutes)).toEqual([30, 5, 30]);
    const set = { rasti: { section: 's', groups: 3 } };
    const onlySet = splitBlocksEvenly([row('c', 1, set), row('d', 1, set), row('e', 30, set)], 40);
    expect(onlySet.map((b) => b.minutes)).toEqual([13, 13, 13]);
    expect(blocksTotalMinutes(onlySet)).toBe(39);
    const twoSets = splitBlocksEvenly([row('c', 5, set), row('d', 5, set), row('f', 5, { rasti: { section: 't', groups: 2 } }), row('g', 5, { rasti: { section: 't', groups: 2 } })], 22);
    // 22 over 4 rounds: 5 each, 2 left: the set of two takes one more a round; the set of three cannot.
    expect(twoSets.map((b) => b.minutes)).toEqual([5, 5, 6, 6]);
  });

  it('rule 10: offered only with 2+ rows and at least 1 minute each (breaks off the total first)', () => {
    const brk: ActivityBlock = { id: 'br', type: 'activity', phase: 'break', minutes: 5, drillId: null };
    expect(canSplitEvenly([row('a', 1), row('b', 1)], 2)).toBe(true);
    expect(canSplitEvenly([row('a', 1), row('b', 1)], 1)).toBe(false);
    expect(canSplitEvenly([row('a', 1), brk, row('b', 1)], 6)).toBe(false);
    expect(canSplitEvenly([row('a', 1), brk], 60)).toBe(false);
    expect(canSplitEvenly([row('a', 1), row('b', 1)], undefined)).toBe(false);
    for (let total = 2; total <= 40; total++) {
      const out = splitBlocksEvenly([row('a', 3), row('b', 9)], total);
      expect(out.every((b) => b.minutes >= 1)).toBe(true);
    }
  });
});

describe('splitSessions', () => {
  const list = [
    session({ id: 'a', date: '2026-12-01' }),
    session({ id: 'b', date: '2026-12-04', startTime: '18:00' }),
    session({ id: 'c', date: '2026-12-04', startTime: '17:00' }),
    session({ id: 'd', date: '2026-12-09', teamId: 'team_2' }),
    session({ id: 'e', date: '2026-11-20' }),
  ];
  it('upcoming from today soonest first, past newest first; every team (#2: the whole age group)', () => {
    const { upcoming, past } = splitSessions(list, '2026-12-04');
    expect(upcoming.map((s) => s.id)).toEqual(['c', 'b', 'd']);
    expect(past.map((s) => s.id)).toEqual(['a', 'e']);
  });
});
