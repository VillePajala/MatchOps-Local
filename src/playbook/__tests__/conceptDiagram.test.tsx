import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import DrillDiagramBoard, { type BoardTeaching } from '@/training/DrillDiagramBoard';
import { FUTSAL_COURT_DEFAULT, courtSizeOf, normalizeDrillDiagram } from '@/training/types';
import { trainingFieldConfig } from '@/training/trainingPitch';
import ConceptBoard from '../ConceptBoard';
import {
  FUTSAL_CONCEPT_COURT,
  PITCH_ASPECT,
  conceptAspect,
  conceptBoard,
  conceptDiscRadius,
  conceptThumb,
  motionTrack,
  stepPlaces,
  stepZones,
} from '../conceptDiagram';
import { BUILT_IN_COLLECTIONS, MATCHOPS_FUTSAL } from '../builtInPlaybooks';
import { planMotion, pointOnPath } from '../motion';
import { resolveStep } from '../resolveStep';
import { OPP_DISC_SCALE, PITCH_LENGTH, PITCH_WIDTH, type Concept, type Point } from '../types';

/** a carries the ball past x; b and a make a pair (link), a, b and gk a triangle (poly). */
const concept = (): Concept => ({
  id: 'conv',
  title: 'Converter',
  phase: 'Hyökkääminen',
  format: '5v5',
  version: 1,
  players: [
    { id: 'gk', side: 'us', role: 'gk', start: [34, 95] },
    { id: 'a', side: 'us', start: [20, 70] },
    { id: 'b', side: 'us', start: [48, 70] },
    { id: 'x', side: 'opp', start: [26, 55] },
    { id: 'xg', side: 'opp', role: 'gk', start: [34, 5] },
  ],
  steps: [
    {
      title: 'One',
      text: '',
      ball: 'a',
      highlights: ['a'],
      arrows: [
        { kind: 'drib', from: 'a', to: [20, 45] },
        { kind: 'long', from: 'gk', to: 'b', label: '1' },
        { kind: 'press', from: 'x', to: 'a' },
      ],
      zones: [
        { kind: 'poly', ids: ['gk', 'a', 'b'], label: 'Kolmio' },
        { kind: 'link', ids: ['a', 'b'] },
        { kind: 'band', y: 50 },
      ],
    },
    { title: 'Two', text: '', positions: { a: [20, 45] }, ball: [30, 30], arrows: [{ kind: 'shot', from: [30, 30], to: [34, 2] }] },
  ],
});

describe('conceptBoard (a concept step as a drill diagram)', () => {
  /** @critical the concept's coordinates draw on the full pitch with no transform */
  it('puts every player on the full pitch at its place: us = team A, them = team B, keepers magenta', () => {
    const c = concept();
    const { diagram } = conceptBoard(c, resolveStep(c, 0));
    expect(diagram.area).toBe('full');
    expect(diagram.arrows).toEqual([]);
    expect(diagram.zones).toEqual([]);
    const byId = new Map(diagram.players.map((p) => [p.id, p]));
    expect(byId.get('a')).toEqual({ id: 'a', x: 20, y: 70, side: 'A' });
    expect(byId.get('gk')).toEqual({ id: 'gk', x: 34, y: 95, side: 'A', gk: true });
    expect(byId.get('x')).toEqual({ id: 'x', x: 26, y: 55, side: 'B' });
    expect(byId.get('xg')?.gk).toBe(true);
    // A valid drill diagram as it stands.
    expect(normalizeDrillDiagram(diagram)?.players).toHaveLength(5);
  });

  it('draws opponents first, ours over them, a highlighted disc on top', () => {
    const c = concept();
    const { diagram } = conceptBoard(c, resolveStep(c, 0));
    expect(diagram.players.map((p) => p.id)).toEqual(['x', 'xg', 'gk', 'b', 'a']);
  });

  it('keeps the arrows with their kinds, bends, labels and player ends', () => {
    const c = concept();
    const { teaching } = conceptBoard(c, resolveStep(c, 0));
    expect(teaching.arrows).toEqual([
      { kind: 'drib', from: [20, 70], to: [20, 45], fromPlayer: 'a' },
      // A long ball curves by default (resolveStep).
      { kind: 'long', from: [34, 95], to: [48, 70], bend: 0.18, fromPlayer: 'gk', toPlayer: 'b', label: '1' },
      { kind: 'press', from: [26, 55], to: [20, 70], fromPlayer: 'x', toPlayer: 'a' },
    ]);
    expect(teaching.highlights).toEqual(['a']);
    expect(teaching.ball).toEqual({ at: [20, 70], holder: 'a' });
    expect(teaching.oppScale).toBe(OPP_DISC_SCALE);
  });

  it('resolves a poly and a link through the players where they are drawn (they follow a move)', () => {
    const c = concept();
    const resolved = resolveStep(c, 0);
    const still = conceptBoard(c, resolved).teaching.zones;
    expect(still?.[0]).toEqual({ kind: 'poly', points: [[34, 95], [20, 70], [48, 70]], label: 'Kolmio' });
    expect(still?.[1]).toEqual({ kind: 'link', points: [[20, 70], [48, 70]] });
    expect(still?.[2]).toEqual({ kind: 'band', y: 50 });
    const moving = conceptBoard(c, resolved, { positions: { ...resolved.positions, a: [20, 60] }, ball: null });
    expect(moving.teaching.zones?.[1]).toEqual({ kind: 'link', points: [[20, 60], [48, 70]] });
    expect(moving.diagram.players.find((p) => p.id === 'a')).toMatchObject({ x: 20, y: 60 });
    expect(stepZones(c.steps[1], resolved.positions)).toEqual([]);
  });

  it('a ball at a point has no holder; the thumbnail draws at the lint disc size', () => {
    const c = concept();
    expect(stepPlaces(resolveStep(c, 1)).ball).toEqual({ at: [30, 30] });
    const thumb = conceptThumb(c);
    expect(thumb.teaching.discRadius?.(200)).toBeCloseTo(conceptDiscRadius(200, { still: true }), 10);
  });

  /** @critical every built-in concept draws through the converter */
  it('converts every step of every built-in collection into a valid full-pitch diagram', () => {
    for (const c of BUILT_IN_COLLECTIONS.flatMap((b) => b.concepts)) {
      c.steps.forEach((_, i) => {
        const { diagram, teaching } = conceptBoard(c, resolveStep(c, i));
        expect(normalizeDrillDiagram(diagram)?.players).toHaveLength(c.players.length);
        for (const p of diagram.players) {
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x).toBeLessThanOrEqual(PITCH_WIDTH);
          expect(p.y).toBeGreaterThanOrEqual(0);
          expect(p.y).toBeLessThanOrEqual(PITCH_LENGTH);
        }
        expect(teaching.arrows).toHaveLength(c.steps[i].arrows?.length ?? 0);
      });
    }
  });
});

/**
 * A futsal concept (sport 'futsal', stamped from its collection) is drawn on the futsal court: the same
 * court a new Treenit futsal drawing gets by default (owner 2026-12-23: 25 x 38 m, FUTSAL_COURT_DEFAULT),
 * so its board is 38 / 25 as long as wide.
 * @critical
 */
describe('the court a concept is drawn on', () => {
  it('a football concept is on grass with football lines; a futsal one on the drill editor default 25 x 38 m court', () => {
    const football = conceptBoard(concept(), resolveStep(concept(), 0)).diagram;
    expect(football.court).toBeUndefined();
    expect(trainingFieldConfig(football).gameType).toBe('soccer');
    expect(conceptAspect(concept())).toBe(PITCH_ASPECT);

    const futsal = { ...concept(), sport: 'futsal' as const };
    const diagram = conceptBoard(futsal, resolveStep(futsal, 0)).diagram;
    expect(diagram).toMatchObject({ area: 'full', court: 'futsal', courtSize: FUTSAL_CONCEPT_COURT });
    expect(FUTSAL_CONCEPT_COURT).toEqual(FUTSAL_COURT_DEFAULT);
    expect(FUTSAL_CONCEPT_COURT).toEqual({ w: 25, h: 38 });
    // The drill board's own reading keeps the court and reads the editor default size.
    expect(normalizeDrillDiagram(diagram)?.court).toBe('futsal');
    expect(courtSizeOf(normalizeDrillDiagram(diagram))).toEqual({ w: 25, h: 38 });
    const lines = trainingFieldConfig(diagram);
    expect(lines.gameType).toBe('futsal');
    expect(lines.penaltyArea.type).toBe('arc');
    expect(lines.secondPenaltySpot?.enabled).toBe(true);
    expect(conceptAspect(futsal)).toBeCloseTo(25 / 38);
    expect(conceptThumb(futsal).diagram.court).toBe('futsal');
  });

  it('every concept of the futsal collection carries the futsal sport; the others none', () => {
    expect(MATCHOPS_FUTSAL.sport).toBe('futsal');
    expect(MATCHOPS_FUTSAL.concepts.every((c) => c.sport === 'futsal')).toBe(true);
    for (const b of BUILT_IN_COLLECTIONS.filter((x) => x !== MATCHOPS_FUTSAL)) {
      expect(b.concepts.every((c) => c.sport === undefined)).toBe(true);
    }
  });

  it('the board is the court\'s shape: a futsal board 38 / 25 as long as wide', () => {
    const futsal = MATCHOPS_FUTSAL.concepts[0];
    const { rerender } = render(<ConceptBoard concept={futsal} index={0} width={300} />);
    expect(screen.getByTestId('drill-diagram-board').style.height).toBe(`${(300 * 38) / 25}px`);
    rerender(<ConceptBoard concept={concept()} index={0} width={340} />);
    expect(screen.getByTestId('drill-diagram-board').style.height).toBe('500px');
  });
});

describe('motionTrack (the Pelikirja motion on the drill board)', () => {
  const near = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;

  it('a player follows its planned path; the ball moves its holder offset along with it', () => {
    const c = concept();
    const motion = planMotion(c, 0, 1);
    const start = stepPlaces(resolveStep(c, 0));
    const end = stepPlaces(resolveStep(c, 1));
    const track = motionTrack(motion, start, end);
    expect(near(track(0.5).positions.a, pointOnPath(motion.players.a, 0.5))).toBe(true);
    expect(near(track(1).positions.a, [20, 45])).toBe(true);
    const ball = track(0.25).ball;
    expect(ball?.holder).toBe('a');
    expect(ball?.blend).toEqual({ holder: undefined, t: 0.25 });
  });

  it('a disc caught mid-move goes straight from where it is drawn', () => {
    const c = concept();
    const motion = planMotion(c, 0, 1);
    const start = stepPlaces(resolveStep(c, 0));
    const mid = { ...start, positions: { ...start.positions, a: [10, 60] as Point } };
    const track = motionTrack(motion, mid, stepPlaces(resolveStep(c, 1)));
    expect(near(track(0.5).positions.a, [15, 52.5])).toBe(true);
  });
});

describe('DrillDiagramBoard teaching marks (Pelikirja only)', () => {
  const W = 340;
  const render1 = (teaching: BoardTeaching) => {
    const c = concept();
    const board = conceptBoard(c, resolveStep(c, 0));
    return render(<DrillDiagramBoard diagram={board.diagram} width={W} teaching={{ ...board.teaching, ...teaching }} />);
  };

  it('draws the highlight ring, the names on our discs, the arrows and the zones', () => {
    render1({ names: { a: 'Eeli', gk: 'Onni', x: 'Vast' } });
    const a = document.querySelector('[data-player="a"]') as Element;
    expect(a).toHaveAttribute('data-highlighted', 'true');
    expect(a.querySelector('[data-testid="diagram-highlight"]')).toBeInTheDocument();
    expect(screen.getAllByTestId('diagram-player-name').map((n) => n.textContent).sort()).toEqual(['Eeli', 'Onni', 'Vast']);
    expect(screen.getAllByTestId('diagram-teach-arrow').map((g) => g.getAttribute('data-arrow-kind'))).toEqual(['drib', 'long', 'press']);
    expect(screen.getAllByTestId('diagram-teach-zone').map((g) => g.getAttribute('data-zone-kind'))).toEqual(['poly', 'link', 'band']);
    expect(screen.getByText('Kolmio')).toBeInTheDocument();
    expect(screen.getByTestId('diagram-teach-arrow-label')).toHaveTextContent('1');
  });

  it('cuts a long name on a disc to 7 characters, without an ellipsis (crowded steps)', () => {
    render1({ names: { a: 'Fredrikus', gk: 'Onni' } });
    expect(screen.getAllByTestId('diagram-player-name').map((n) => n.textContent).sort()).toEqual(['Fredrik', 'Onni']);
  });

  it('every arrow is white; a press has a bar across its tip', () => {
    render1({});
    for (const shaft of screen.getAllByTestId('diagram-teach-shaft')) expect(shaft).toHaveAttribute('stroke', '#ffffff');
    expect(screen.getAllByTestId('diagram-press-bar')).toHaveLength(1);
  });

  it('the ball sits beside its holder, off the disc', () => {
    render1({ discRadius: () => 20 });
    const ball = screen.getByTestId('diagram-teach-ball');
    expect(ball).toHaveAttribute('data-holder', 'a');
    const [x, y] = (ball.getAttribute('transform') ?? '').match(/-?[\d.]+/g)!.map(Number);
    const ax = (20 / PITCH_WIDTH) * W;
    const ay = (70 / PITCH_LENGTH) * Math.round(W / (PITCH_WIDTH / PITCH_LENGTH));
    expect(x - ax).toBeCloseTo(14.4, 1);
    expect(ay - y).toBeCloseTo(14.4, 1);
  });

  it('team B draws smaller by oppScale; the disc radius can be set', () => {
    render1({ discRadius: () => 20 });
    expect(document.querySelector('[data-player="a"]')).toHaveAttribute('data-r', '20.0');
    expect(document.querySelector('[data-player="x"]')).toHaveAttribute('data-r', (20 * OPP_DISC_SCALE).toFixed(1));
  });

  it('a tap on our disc calls back with its id (keyboard too); theirs are not buttons', () => {
    const onPlayerTap = jest.fn();
    render1({ onPlayerTap, playerTapLabel: (id) => `Pick ${id}` });
    fireEvent.click(screen.getByRole('button', { name: 'Pick a' }));
    expect(onPlayerTap).toHaveBeenCalledWith('a');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Pick b' }), { key: 'Enter' });
    expect(onPlayerTap).toHaveBeenLastCalledWith('b');
    expect(document.querySelector('[data-player="x"]')).not.toHaveAttribute('role');
  });

  it('marks fade with marksOpacity', () => {
    render1({ marksOpacity: 0.4 });
    expect(screen.getByTestId('diagram-teach-arrows')).toHaveAttribute('opacity', '0.4');
    expect(screen.getByTestId('diagram-teach-zones')).toHaveAttribute('opacity', '0.4');
  });

  /** @critical a drill (no `teaching`) draws none of it */
  it('without teaching: no teaching marks, no player ids or buttons', () => {
    const c = concept();
    const { diagram } = conceptBoard(c, resolveStep(c, 0));
    const { container } = render(<DrillDiagramBoard diagram={diagram} width={W} />);
    expect(container.querySelector('[data-testid^="diagram-teach"]')).toBeNull();
    expect(container.querySelector('[data-player]')).toBeNull();
    expect(container.querySelector('[role="button"]')).toBeNull();
    expect(container.querySelector('svg')).toHaveAttribute('role', 'img');
  });
});
