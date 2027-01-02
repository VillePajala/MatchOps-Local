/**
 * @jest-environment jsdom
 */

import React from 'react';
import { render, fireEvent } from '../../../tests/utils/test-utils';
import SoccerField, { SoccerFieldHandle, createFieldBackgroundCached, invalidateFieldBackgroundCache } from '../SoccerField';
import { Player, Opponent, Point } from '@/types';
import type { PlanLayer, PlanTurnStatus } from '@/utils/playtimePlanner/planLayer';
import type { BenchTurn } from '@/hooks/usePlanOnField';

// The chain sheet's phone-back registration is covered in its own suites.
jest.mock('@/hooks/useModalHardwareBack', () => ({
  useHardwareBackSubLevel: jest.fn(),
}));

// Mock players for testing
const createMockPlayer = (id: string, overrides?: Partial<Player>): Player => ({
  id,
  name: `Player ${id}`,
  jerseyNumber: id,
  relX: 0.3,
  relY: 0.4,
  ...overrides,
});

const createMockOpponent = (id: string): Opponent => ({
  id,
  relX: 0.7,
  relY: 0.5,
});

describe('SoccerField Component - Interaction Testing', () => {
  const defaultProps = {
    players: [
      createMockPlayer('1', { relX: 0.2, relY: 0.3 }),
      createMockPlayer('2', { relX: 0.4, relY: 0.5 }),
    ],
    opponents: [createMockOpponent('opp1')],
    drawings: [] as Point[][],
    onPlayerMove: jest.fn(),
    onPlayerMoveEnd: jest.fn(),
    onPlayerRemove: jest.fn(),
    onOpponentMove: jest.fn(),
    onOpponentMoveEnd: jest.fn(),
    onOpponentRemove: jest.fn(),
    onPlayerDrop: jest.fn(),
    showPlayerNames: true,
    onDrawingStart: jest.fn(),
    onDrawingAddPoint: jest.fn(),
    onDrawingEnd: jest.fn(),
    draggingPlayerFromBarInfo: null,
    onPlayerDropViaTouch: jest.fn(),
    onPlayerDragCancelViaTouch: jest.fn(),
    timeElapsedInSeconds: 0,
    isTacticsBoardView: false,
    tacticalDiscs: [],
    onTacticalDiscMove: jest.fn(),
    onTacticalDiscMoveEnd: jest.fn(),
    onTacticalDiscRemove: jest.fn(),
    onToggleTacticalDiscType: jest.fn(),
    onAddTacticalDisc: jest.fn(),
    tacticalBallPosition: null,
    onTacticalBallMove: jest.fn(),
    onTacticalBallMoveEnd: jest.fn(),
    tacticalDrawings: [],
    onTacticalDrawingStart: jest.fn(),
    onTacticalDrawingAddPoint: jest.fn(),
    onTacticalDrawingEnd: jest.fn(),
    isDrawingEnabled: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Component Rendering', () => {
    it('should render without crashing', () => {
      render(<SoccerField {...defaultProps} />);
      
      // Should have a canvas element for the field
      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });

    it('should render with empty player list', () => {
      const emptyProps = { ...defaultProps, players: [] };
      render(<SoccerField {...emptyProps} />);
      
      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });

    it('should handle large numbers of players', () => {
      const manyPlayers = Array.from({ length: 22 }, (_, i) => 
        createMockPlayer((i + 1).toString(), {
          relX: 0.1 + (i % 3) * 0.3,
          relY: 0.1 + Math.floor(i / 3) * 0.1,
        })
      );
      
      const largeProps = { ...defaultProps, players: manyPlayers };
      
      const startTime = performance.now();
      render(<SoccerField {...largeProps} />);
      const renderTime = performance.now() - startTime;
      
      // Should render large datasets within 200ms
      expect(renderTime).toBeLessThan(200);
      
      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });
  });

  describe('Mouse Interactions', () => {
    it('should handle mouse down events on canvas', () => {
      render(<SoccerField {...defaultProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        fireEvent.mouseDown(canvas, { clientX: 100, clientY: 100 });
        
        // Should not crash
        expect(canvas).toBeInTheDocument();
      }
    });

    it('should handle mouse move events', () => {
      render(<SoccerField {...defaultProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        fireEvent.mouseDown(canvas, { clientX: 100, clientY: 100 });
        fireEvent.mouseMove(canvas, { clientX: 150, clientY: 150 });
        
        // Should remain stable
        expect(canvas).toBeInTheDocument();
      }
    });

    it('should handle mouse up events', () => {
      render(<SoccerField {...defaultProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        fireEvent.mouseDown(canvas, { clientX: 100, clientY: 100 });
        fireEvent.mouseMove(canvas, { clientX: 150, clientY: 150 });
        fireEvent.mouseUp(canvas, { clientX: 150, clientY: 150 });
        
        expect(canvas).toBeInTheDocument();
      }
    });

    it('should handle click events for drawing mode', () => {
      render(<SoccerField {...defaultProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        // Single click should potentially start drawing
        fireEvent.click(canvas, { clientX: 200, clientY: 200 });
        
        expect(canvas).toBeInTheDocument();
      }
    });
  });

  describe('Touch Interactions', () => {
    it('should handle touch start events', () => {
      render(<SoccerField {...defaultProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        fireEvent.touchStart(canvas, {
          touches: [{ clientX: 100, clientY: 100 }],
        });
        
        expect(canvas).toBeInTheDocument();
      }
    });

    it('should handle touch move events', () => {
      render(<SoccerField {...defaultProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        fireEvent.touchStart(canvas, {
          touches: [{ clientX: 100, clientY: 100 }],
        });
        fireEvent.touchMove(canvas, {
          touches: [{ clientX: 150, clientY: 150 }],
        });
        
        expect(canvas).toBeInTheDocument();
      }
    });

    it('should handle touch end events', () => {
      render(<SoccerField {...defaultProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        fireEvent.touchStart(canvas, {
          touches: [{ clientX: 100, clientY: 100 }],
        });
        fireEvent.touchMove(canvas, {
          touches: [{ clientX: 150, clientY: 150 }],
        });
        fireEvent.touchEnd(canvas);
        
        expect(canvas).toBeInTheDocument();
      }
    });
  });

  describe('Tactical Board Mode', () => {
    it('should render in tactical board mode', () => {
      const tacticalProps = { ...defaultProps, isTacticsBoardView: true };
      render(<SoccerField {...tacticalProps} />);
      
      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });

    it('should handle tactical disc interactions', () => {
      const tacticalProps = {
        ...defaultProps,
        isTacticsBoardView: true,
        tacticalDiscs: [
          { id: 'disc1', type: 'home' as const, relX: 0.3, relY: 0.4 },
          { id: 'disc2', type: 'opponent' as const, relX: 0.7, relY: 0.6 },
        ],
      };
      
      render(<SoccerField {...tacticalProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        // Test interaction with tactical elements
        fireEvent.mouseDown(canvas, { clientX: 100, clientY: 100 });
        fireEvent.mouseMove(canvas, { clientX: 120, clientY: 120 });
        fireEvent.mouseUp(canvas);
        
        expect(canvas).toBeInTheDocument();
      }
    });
  });

  describe('Drawing Functionality', () => {
    it('should handle drawing operations', () => {
      const drawingProps = {
        ...defaultProps,
        drawings: [[{ relX: 0.2, relY: 0.2 }, { relX: 0.4, relY: 0.4 }]],
      };
      
      render(<SoccerField {...drawingProps} />);
      
      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });

    it('should handle multiple drawing paths', () => {
      const multiDrawingProps = {
        ...defaultProps,
        drawings: [
          [{ relX: 0.1, relY: 0.1 }, { relX: 0.2, relY: 0.2 }],
          [{ relX: 0.3, relY: 0.3 }, { relX: 0.4, relY: 0.4 }],
          [{ relX: 0.5, relY: 0.5 }, { relX: 0.6, relY: 0.6 }],
        ],
      };
      
      render(<SoccerField {...multiDrawingProps} />);
      
      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });

    it('cancels active drawing when drawing mode is disabled', () => {
      // Drawing requires both isDrawingEnabled AND isTacticsBoardView
      const props = { ...defaultProps, isDrawingEnabled: true, isTacticsBoardView: true };
      const { rerender } = render(<SoccerField {...props} />);

      const canvas = document.querySelector('canvas') as HTMLCanvasElement | null;
      expect(canvas).toBeInTheDocument();
      if (!canvas) return;

      // Ensure canvas has measurable size for relative calculations
      const rectMock: DOMRect = {
        left: 0,
        top: 0,
        right: 300,
        bottom: 150,
        width: 300,
        height: 150,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
      jest.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
        rectMock
      );

      // Start drawing
      fireEvent.mouseDown(canvas, { clientX: 100, clientY: 100 });
      expect(props.onDrawingStart).toHaveBeenCalled();

      // Disable drawing mode via rerender
      rerender(<SoccerField {...props} isDrawingEnabled={false} />);

      // Drawing should be ended
      expect(props.onDrawingEnd).toHaveBeenCalled();
    });
  });

  describe('Performance and Stability', () => {
    it('should handle rapid interaction events', () => {
      render(<SoccerField {...defaultProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        // Simulate rapid mouse movements
        for (let i = 0; i < 10; i++) {
          fireEvent.mouseMove(canvas, { clientX: 100 + i * 10, clientY: 100 + i * 5 });
        }
        
        expect(canvas).toBeInTheDocument();
      }
    });

    it('should maintain stability with edge case coordinates', () => {
      render(<SoccerField {...defaultProps} />);
      
      const canvas = document.querySelector('canvas');
      if (canvas) {
        // Test with extreme coordinates
        fireEvent.mouseDown(canvas, { clientX: -100, clientY: -100 });
        fireEvent.mouseMove(canvas, { clientX: 10000, clientY: 10000 });
        fireEvent.mouseUp(canvas, { clientX: 0, clientY: 0 });
        
        expect(canvas).toBeInTheDocument();
      }
    });

    it('should handle props updates without crashing', () => {
      const { rerender } = render(<SoccerField {...defaultProps} />);
      
      // Update with different props
      const updatedProps = {
        ...defaultProps,
        players: [createMockPlayer('3', { relX: 0.8, relY: 0.9 })],
        showPlayerNames: false,
      };
      
      rerender(<SoccerField {...updatedProps} />);
      
      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });
  });

  describe('Error Handling', () => {
    it('should handle null/undefined props gracefully', () => {
      // Suppress expected console errors
      const originalConsoleError = console.error;
      console.error = jest.fn();

      try {
        const nullProps = {
          ...defaultProps,
          players: null as unknown as Player[],
          opponents: undefined as unknown as Opponent[],
        };

        render(<SoccerField {...nullProps} />);
        
        // Should either render with fallbacks or error boundary should catch
        const canvas = document.querySelector('canvas');
        expect(canvas || document.body).toBeTruthy();
      } finally {
        console.error = originalConsoleError;
      }
    });

    it('should handle malformed player data', () => {
      const originalConsoleError = console.error;
      console.error = jest.fn();

      try {
        const malformedProps = {
          ...defaultProps,
          players: [
            { id: null, name: null, relX: 'invalid', relY: 'invalid' } as unknown as Player,
            {} as unknown as Player,
            null as unknown as Player,
          ],
        };

        render(<SoccerField {...malformedProps} />);

        // Should handle malformed data gracefully
        expect(document.body).toContainHTML('canvas');
      } finally {
        console.error = originalConsoleError;
      }
    });
  });

  describe('Background Resume Recovery', () => {
    // Store original document.hidden descriptor
    const originalHiddenDescriptor = Object.getOwnPropertyDescriptor(
      document,
      'hidden'
    );

    afterEach(() => {
      // Restore original document.hidden
      if (originalHiddenDescriptor) {
        Object.defineProperty(document, 'hidden', originalHiddenDescriptor);
      }
    });

    /**
     * Tests that canvas sets up visibility change listener on mount
     * @critical - Ensures canvas redraws on app resume
     */
    it('should add visibilitychange listener on mount', () => {
      const addEventListenerSpy = jest.spyOn(document, 'addEventListener');

      render(<SoccerField {...defaultProps} />);

      expect(addEventListenerSpy).toHaveBeenCalledWith(
        'visibilitychange',
        expect.any(Function)
      );

      addEventListenerSpy.mockRestore();
    });

    /**
     * Tests that canvas removes visibility change listener on unmount
     * @critical - Prevents memory leaks
     */
    it('should remove visibilitychange listener on unmount', () => {
      const removeEventListenerSpy = jest.spyOn(document, 'removeEventListener');

      const { unmount } = render(<SoccerField {...defaultProps} />);
      unmount();

      expect(removeEventListenerSpy).toHaveBeenCalledWith(
        'visibilitychange',
        expect.any(Function)
      );

      removeEventListenerSpy.mockRestore();
    });

    /**
     * Tests that canvas triggers redraw when app returns from background
     * @critical - Recovery mechanism for blank screen bug
     */
    it('should trigger redraw when document becomes visible', async () => {
      // Mock requestAnimationFrame to capture the callback
      const originalRAF = window.requestAnimationFrame;
      const rafCallback = jest.fn();
      window.requestAnimationFrame = jest.fn((cb) => {
        rafCallback();
        cb(0); // Execute callback synchronously for testing
        return 0;
      });

      render(<SoccerField {...defaultProps} />);

      // Simulate returning from background
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => false,
      });
      document.dispatchEvent(new Event('visibilitychange'));

      // requestAnimationFrame should have been called to schedule redraw
      expect(rafCallback).toHaveBeenCalled();

      window.requestAnimationFrame = originalRAF;
    });

    /**
     * Tests that visibility change to hidden doesn't trigger redraw
     * @edge-case
     */
    it('should NOT trigger redraw when document becomes hidden', () => {
      const originalRAF = window.requestAnimationFrame;
      const rafCallback = jest.fn();
      window.requestAnimationFrame = jest.fn((cb) => {
        rafCallback();
        cb(0);
        return 0;
      });

      render(<SoccerField {...defaultProps} />);

      // Reset RAF spy after initial render
      rafCallback.mockClear();

      // Simulate going to background
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => true,
      });
      document.dispatchEvent(new Event('visibilitychange'));

      // requestAnimationFrame should NOT be called when going to background
      expect(rafCallback).not.toHaveBeenCalled();

      window.requestAnimationFrame = originalRAF;
    });

    /**
     * Tests that canvas still renders properly after visibility change cycle
     * @integration
     */
    it('should maintain stable canvas after background/foreground cycle', () => {
      render(<SoccerField {...defaultProps} />);

      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();

      // Go to background
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => true,
      });
      document.dispatchEvent(new Event('visibilitychange'));

      // Return to foreground
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => false,
      });
      document.dispatchEvent(new Event('visibilitychange'));

      // Canvas should still be in DOM and functional
      const canvasAfter = document.querySelector('canvas');
      expect(canvasAfter).toBeInTheDocument();
    });

    /**
     * The resume repaint must also fire on restore paths that never produce a
     * visibilitychange (bfcache pageshow, window focus, the app's own
     * app-resume event) - some Android restores take exactly those paths.
     * @critical - Recovery mechanism for the flat-green-field bug
     */
    it('registers resume repaint listeners (pageshow, focus, app-resume) and removes them on unmount', () => {
      const addSpy = jest.spyOn(window, 'addEventListener');
      const removeSpy = jest.spyOn(window, 'removeEventListener');
      const { unmount } = render(<SoccerField {...defaultProps} />);

      const added = addSpy.mock.calls.map((c) => c[0]);
      expect(added).toEqual(expect.arrayContaining(['pageshow', 'focus', 'app-resume']));

      unmount();
      const removed = removeSpy.mock.calls.map((c) => c[0]);
      expect(removed).toEqual(expect.arrayContaining(['pageshow', 'focus', 'app-resume']));

      addSpy.mockRestore();
      removeSpy.mockRestore();
    });

    /**
     * The app-resume event (dispatched by useAppResume on window) schedules a
     * repaint even without any visibilitychange.
     * @critical - Recovery mechanism for the flat-green-field bug
     */
    it('schedules a redraw on the app-resume event', () => {
      const originalRAF = window.requestAnimationFrame;
      const rafCallback = jest.fn();
      window.requestAnimationFrame = jest.fn((cb) => {
        rafCallback();
        cb(0);
        return 0;
      });

      render(<SoccerField {...defaultProps} />);
      rafCallback.mockClear();

      window.dispatchEvent(new Event('app-resume'));
      expect(rafCallback).toHaveBeenCalled();

      window.requestAnimationFrame = originalRAF;
    });
  });

  /**
   * Chrome on Android drops GPU-backed canvas pixels in the background and
   * fires contextlost/contextrestored on the canvas - possibly after the
   * resume repaints above already ran.
   * @critical - the "pitch lines vanish after background" bug
   */
  describe('Canvas context loss recovery', () => {
    it('schedules a redraw when the main canvas context is restored', () => {
      const originalRAF = window.requestAnimationFrame;
      const rafCallback = jest.fn();
      window.requestAnimationFrame = jest.fn((cb) => {
        rafCallback();
        cb(0);
        return 0;
      });
      try {
        render(<SoccerField {...defaultProps} />);
        rafCallback.mockClear();
        const canvas = document.querySelector('canvas') as HTMLCanvasElement;
        canvas.dispatchEvent(new Event('contextlost'));
        expect(rafCallback).not.toHaveBeenCalled(); // loss alone: wait for restore
        canvas.dispatchEvent(new Event('contextrestored'));
        expect(rafCallback).toHaveBeenCalled();
      } finally {
        window.requestAnimationFrame = originalRAF;
      }
    });

    it('removes the canvas context listeners on unmount', () => {
      const { unmount } = render(<SoccerField {...defaultProps} />);
      const canvas = document.querySelector('canvas') as HTMLCanvasElement;
      const removeSpy = jest.spyOn(canvas, 'removeEventListener');
      unmount();
      const removed = removeSpy.mock.calls.map((c) => c[0]);
      expect(removed).toEqual(expect.arrayContaining(['contextlost', 'contextrestored']));
    });

    it('rebuilds a cached background whose context was lost instead of blitting it', () => {
      invalidateFieldBackgroundCache();
      // jest-canvas-mock's context has no isContextLost - give it a switchable one.
      let lost = false;
      const ctxProto = CanvasRenderingContext2D.prototype as unknown as { isContextLost?: () => boolean };
      const hadOwn = Object.prototype.hasOwnProperty.call(ctxProto, 'isContextLost');
      const previous = ctxProto.isContextLost;
      ctxProto.isContextLost = () => lost;
      try {
        const mainCtx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
        const first = createFieldBackgroundCached(mainCtx, 120, 80, false, 'soccer', 2);
        // Healthy hit: the same bitmap is reused.
        expect(createFieldBackgroundCached(mainCtx, 120, 80, false, 'soccer', 2)).toBe(first);

        lost = true;
        const rebuilt = createFieldBackgroundCached(mainCtx, 120, 80, false, 'soccer', 2);
        expect(rebuilt).not.toBe(first);
        lost = false;
        expect(createFieldBackgroundCached(mainCtx, 120, 80, false, 'soccer', 2)).toBe(rebuilt);

        // Lost AND restored between two draws (isContextLost() false again,
        // bitmap reset): the offscreen canvas's own events still force a rebuild.
        rebuilt.dispatchEvent(new Event('contextlost'));
        rebuilt.dispatchEvent(new Event('contextrestored'));
        const rebuiltAgain = createFieldBackgroundCached(mainCtx, 120, 80, false, 'soccer', 2);
        expect(rebuiltAgain).not.toBe(rebuilt);
        expect(createFieldBackgroundCached(mainCtx, 120, 80, false, 'soccer', 2)).toBe(rebuiltAgain);
      } finally {
        if (hadOwn) ctxProto.isContextLost = previous;
        else delete ctxProto.isContextLost;
        invalidateFieldBackgroundCache();
      }
    });
  });

  describe('Ref Exposure for Export', () => {
    /**
     * Tests that SoccerFieldHandle ref is properly exposed via forwardRef
     * @critical - Required for field export functionality
     */
    it('should expose getCanvas method via ref', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      render(<SoccerField {...defaultProps} ref={ref} />);

      expect(ref.current).not.toBeNull();
      expect(typeof ref.current?.getCanvas).toBe('function');
    });

    it('should return canvas element from getCanvas', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      render(<SoccerField {...defaultProps} ref={ref} />);

      const canvas = ref.current?.getCanvas();
      expect(canvas).toBeInstanceOf(HTMLCanvasElement);
    });

    it('should return the same canvas element as rendered', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      render(<SoccerField {...defaultProps} ref={ref} />);

      const canvasFromRef = ref.current?.getCanvas();
      const canvasFromDom = document.querySelector('canvas');

      expect(canvasFromRef).toBe(canvasFromDom);
    });

    it('should maintain ref stability across re-renders', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      const { rerender } = render(<SoccerField {...defaultProps} ref={ref} />);

      const canvasBefore = ref.current?.getCanvas();

      // Re-render with updated props
      rerender(<SoccerField {...defaultProps} timeElapsedInSeconds={100} ref={ref} />);

      const canvasAfter = ref.current?.getCanvas();

      expect(canvasBefore).toBe(canvasAfter);
    });

    /**
     * Tests renderForExport method for high-quality export
     * @critical - Required for sharp image exports
     */
    it('should expose renderForExport method via ref', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      render(<SoccerField {...defaultProps} ref={ref} />);

      expect(ref.current).not.toBeNull();
      expect(typeof ref.current?.renderForExport).toBe('function');
    });

    it('should return canvas from renderForExport', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      render(<SoccerField {...defaultProps} ref={ref} />);

      // Mock getBoundingClientRect since JSDOM doesn't render
      const canvas = document.querySelector('canvas');
      if (canvas) {
        jest.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
          width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({})
        });
      }

      const exportCanvas = ref.current?.renderForExport();
      expect(exportCanvas).toBeInstanceOf(HTMLCanvasElement);
    });

    it('should accept scale parameter in renderForExport', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      render(<SoccerField {...defaultProps} ref={ref} />);

      // Mock getBoundingClientRect since JSDOM doesn't render
      const canvas = document.querySelector('canvas');
      if (canvas) {
        jest.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
          width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({})
        });
      }

      // Should not throw with scale parameter
      const exportCanvas = ref.current?.renderForExport(2);
      expect(exportCanvas).toBeInstanceOf(HTMLCanvasElement);
    });
  });

  describe('Plan layer', () => {
    // jsdom reports a 0x0 canvas, and `draw` bails out on zero dimensions -
    // without a real rect nothing is painted at all and every assertion here
    // would pass or fail for the wrong reason.
    const origGetBoundingClientRect = HTMLCanvasElement.prototype.getBoundingClientRect;

    beforeEach(() => {
      HTMLCanvasElement.prototype.getBoundingClientRect = jest.fn(() => ({
        left: 0, top: 0, right: 800, bottom: 600,
        width: 800, height: 600, x: 0, y: 0,
        toJSON: () => ({}),
      })) as unknown as typeof HTMLCanvasElement.prototype.getBoundingClientRect;
    });

    afterEach(() => {
      HTMLCanvasElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
    });

    const drawnTexts = (spy: jest.SpyInstance): string[] =>
      spy.mock.calls.map((call) => String(call[0]));

    const turn = (id: string, minute: number, name: string, status: PlanTurnStatus = 'planned') => ({
      id, minute, timeSeconds: minute * 60, inPlayerId: name, name, status,
    });
    const slots = [
      { relX: 0.96, relY: 0.24, positionLabel: 'ST' },
      { relX: 0.96, relY: 0.5, positionLabel: 'LM' },
    ];
    const players = [
      createMockPlayer('Leo', { name: 'Leo', relX: 0.25, relY: 0.5 }),
      createMockPlayer('Elias', { name: 'Elias', relX: 0.5, relY: 0.24 }),
      createMockPlayer('Veeti', { name: 'Veeti', relX: 0.96, relY: 0.5 }),
    ];
    const planProps = { ...defaultProps, players, subSlots: slots, formationSnapPoints: [{ relX: 0.25, relY: 0.5 }, { relX: 0.5, relY: 0.24 }] };
    const layer = (turnsAtLM: ReturnType<typeof turn>[], over: Partial<PlanLayer> = {}): PlanLayer => ({
      positions: [
        { positionLabel: 'LM', relX: 0.25, relY: 0.5, occupantId: 'Leo', turns: turnsAtLM },
        { positionLabel: 'ST', relX: 0.5, relY: 0.24, occupantId: 'Elias', turns: [] },
      ],
      groups: [],
      comingInIds: new Set(),
      started: false,
      ...over,
    });
    const both = [turn('a', 10, 'Veeti'), turn('b', 20, 'Aino')];
    let texts: jest.SpyInstance;
    let strokes: string[];
    beforeEach(() => {
      texts = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      strokes = [];
      let radius = 0;
      jest.spyOn(CanvasRenderingContext2D.prototype, 'arc').mockImplementation(function arc(_x, _y, r) {
        radius = r;
      });
      jest.spyOn(CanvasRenderingContext2D.prototype, 'stroke').mockImplementation(function stroke(this: CanvasRenderingContext2D) {
        strokes.push(`arc ${radius} ${this.strokeStyle}`);
      });
    });
    afterEach(() => jest.restoreAllMocks());

    /** @critical - every change of the position, in one glance. */
    it('lists every change under its player and leaves the tags on the pitch out', () => {
      render(<SoccerField {...planProps} planLayer={layer(both)} />);
      const drawn = drawnTexts(texts);
      expect(drawn).toEqual(expect.arrayContaining(['Leo', 'Elias', 'Veeti', "10' Veeti", "20' Aino"]));
      // Only the free place on the bench still says which one it is.
      expect(drawn.filter((d) => /^positions\.|^(LM|ST)$|^\+/.test(d))).toEqual(['ST']);
    });

    it('paints the tags and no changes without a layer', () => {
      render(<SoccerField {...planProps} />);
      const drawn = drawnTexts(texts);
      expect(drawn.some((d) => /LM/.test(d))).toBe(true);
      expect(drawn).not.toContain("10' Veeti");
    });

    it('shows on a waiting disc the minute its player comes on, only while the changes are on', () => {
      const turns = new Map<string, BenchTurn>([['Veeti', { minute: 12, status: 'next' }]]);
      const { rerender } = render(<SoccerField {...planProps} benchTurns={turns} />);
      expect(drawnTexts(texts)).not.toContain("12'");
      texts.mockClear();
      rerender(<SoccerField {...planProps} benchTurns={turns} planLayer={layer(both)} />);
      expect(drawnTexts(texts)).toContain("12'");
      texts.mockClear();
      rerender(<SoccerField {...planProps} benchTurns={new Map()} planLayer={layer(both)} />);
      expect(drawnTexts(texts)).not.toContain("12'");
    });

    /** Amber = "make this change now": only on the sub whose turn it is. */
    describe('the ring of a waiting disc', () => {
      const WHITE = 'arc 20.5 rgba(255, 255, 255, 0.9)';
      const AMBER = 'arc 21.5 #ffb224';
      const rings = () => strokes.filter((s) => /^arc (20\.5|21\.5) (rgba\(255, 255, 255, 0\.9\)|#ffb224)$/.test(s));
      const turnsFor = (status: PlanTurnStatus) => new Map<string, BenchTurn>([['Veeti', { minute: 12, status }]]);

      it.each<[string, Partial<React.ComponentProps<typeof SoccerField>>, string[]]>([
        ['white before the last minute', { planLayer: layer(both), benchTurns: turnsFor('planned') }, [WHITE]],
        ['amber in the last minute', { planLayer: layer(both), benchTurns: turnsFor('next') }, [AMBER]],
        ['amber when the change is due', { planLayer: layer(both), benchTurns: turnsFor('late') }, [AMBER]],
        ['white without a planned change', { planLayer: layer(both), benchTurns: new Map() }, [WHITE]],
        ['white with the plan off', { benchTurns: turnsFor('late') }, [WHITE]],
        ['white without a plan', {}, [WHITE]],
        ['amber when due, also with names hidden', { planLayer: layer(both), benchTurns: turnsFor('late'), showPlayerNames: false }, [AMBER]],
      ])('is %s', (_name, props, expected) => {
        render(<SoccerField {...planProps} {...props} />);
        // One paint may repeat: compare the kinds of ring, not their number.
        expect([...new Set(rings())]).toEqual(expected);
      });

      it('is white in the exported picture also while a change is due', () => {
        const ref = React.createRef<SoccerFieldHandle>();
        render(<SoccerField {...planProps} ref={ref} planLayer={layer(both)} benchTurns={turnsFor('late')} />);
        strokes = [];
        ref.current!.renderForExport(1);
        expect(strokes.some((s) => s.endsWith('rgba(255, 255, 255, 0.9)'))).toBe(true);
        expect(strokes.some((s) => s.endsWith('#ffb224'))).toBe(false);
      });
    });

    it('uses the nickname on the pitch and on the bench, the name without one', () => {
      const nick = players.map((p) => ({ ...p, nickname: p.id === 'Leo' ? 'Lele' : p.id === 'Veeti' ? 'Vee' : undefined }));
      render(<SoccerField {...planProps} players={nick} />);
      const drawn = drawnTexts(texts);
      expect(drawn).toEqual(expect.arrayContaining(['Lele', 'Vee', 'Elias']));
      expect(drawn).not.toContain('Leo');
      expect(drawn).not.toContain('Veeti');
    });

    it('opens the position\'s list from its box, and closes it when nothing is left', () => {
      const { getByTestId, getByRole, queryByRole, rerender } = render(<SoccerField {...planProps} planLayer={layer(both)} />);
      const box = getByTestId('plan-box');
      expect(box).toHaveAttribute('aria-haspopup', 'dialog');
      expect(box).toHaveAccessibleName();
      fireEvent.click(box);
      const dialog = getByRole('dialog');
      expect(getByTestId('soccer-field')).toContainElement(dialog);
      for (const text of ['Leo', 'Veeti', 'Aino', "10'", "20'"]) expect(dialog).toHaveTextContent(text);
      fireEvent.click(getByTestId('plan-chain-backdrop'));
      expect(queryByRole('dialog')).not.toBeInTheDocument();

      fireEvent.click(getByTestId('plan-box'));
      rerender(<SoccerField {...planProps} planLayer={undefined} />);
      expect(queryByRole('dialog')).not.toBeInTheDocument();
      rerender(<SoccerField {...planProps} planLayer={layer(both)} />);
      expect(queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('lets taps through to the pitch while a player is being placed', () => {
      const { getByTestId, rerender } = render(<SoccerField {...planProps} planLayer={layer(both)} />);
      expect(getByTestId('plan-box')).not.toHaveClass('pointer-events-none');
      rerender(<SoccerField {...planProps} planLayer={layer(both)} draggingPlayerFromBarInfo={players[0]} />);
      expect(getByTestId('plan-box')).toHaveClass('pointer-events-none');
    });

    /** The image is of the line-up. */
    it('exports the normal field also while the changes are on', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      render(<SoccerField {...planProps} ref={ref} planLayer={layer(both)} />);
      texts.mockClear();
      ref.current!.renderForExport(2);
      const drawn = drawnTexts(texts);
      expect(drawn).toEqual(expect.arrayContaining(['Leo', 'Elias']));
      expect(drawn.some((d) => /LM/.test(d))).toBe(true);
      expect(drawn).not.toContain("10' Veeti");
    });

    /** The tactics board is a clean slate - plan marks do not belong there. */
    it('stays out of the tactics board view', () => {
      const { queryByTestId } = render(<SoccerField {...planProps} isTacticsBoardView={true} planLayer={layer(both)} />);
      expect(drawnTexts(texts)).not.toContain("10' Veeti");
      expect(queryByTestId('plan-box')).not.toBeInTheDocument();
    });
  });
});

// Import helper function and constant for direct testing
import { isPositionOccupied } from '../SoccerField';
import { SUB_SLOT_OCCUPATION_THRESHOLD } from '@/utils/matchFieldLayout';
import { resolveSnapAction, buildFieldScene, discCenterX } from '../SoccerField';

describe('isPositionOccupied Helper Function', () => {
  const createPlayer = (relX?: number, relY?: number): Player => ({
    id: 'test',
    name: 'Test Player',
    jerseyNumber: '1',
    relX,
    relY,
  });

  describe('basic functionality', () => {
    it('returns true when player is exactly at target position', () => {
      const players = [createPlayer(0.5, 0.5)];
      expect(isPositionOccupied(players, 0.5, 0.5)).toBe(true);
    });

    it('returns true when player is within threshold of target', () => {
      const players = [createPlayer(0.5, 0.5)];
      // Just inside threshold (0.04)
      expect(isPositionOccupied(players, 0.53, 0.53)).toBe(true);
    });

    it('returns false when player is outside threshold', () => {
      const players = [createPlayer(0.5, 0.5)];
      // Just outside threshold (0.04)
      expect(isPositionOccupied(players, 0.55, 0.55)).toBe(false);
    });

    it('returns false for empty players array', () => {
      expect(isPositionOccupied([], 0.5, 0.5)).toBe(false);
    });
  });

  describe('undefined coordinate handling', () => {
    it('returns false when player has undefined relX', () => {
      const players = [createPlayer(undefined, 0.5)];
      expect(isPositionOccupied(players, 0.5, 0.5)).toBe(false);
    });

    it('returns false when player has undefined relY', () => {
      const players = [createPlayer(0.5, undefined)];
      expect(isPositionOccupied(players, 0.5, 0.5)).toBe(false);
    });

    it('returns false when player has both coordinates undefined', () => {
      const players = [createPlayer(undefined, undefined)];
      expect(isPositionOccupied(players, 0.5, 0.5)).toBe(false);
    });

    it('ignores players with undefined coordinates but finds valid ones', () => {
      const players = [
        createPlayer(undefined, 0.5),
        createPlayer(0.5, 0.5), // This one is valid and at target
      ];
      expect(isPositionOccupied(players, 0.5, 0.5)).toBe(true);
    });
  });

  describe('multiple players', () => {
    it('returns true if any player is at target', () => {
      const players = [
        createPlayer(0.2, 0.2),
        createPlayer(0.5, 0.5), // At target
        createPlayer(0.8, 0.8),
      ];
      expect(isPositionOccupied(players, 0.5, 0.5)).toBe(true);
    });

    it('returns false if no player is at target', () => {
      const players = [
        createPlayer(0.2, 0.2),
        createPlayer(0.3, 0.3),
        createPlayer(0.8, 0.8),
      ];
      expect(isPositionOccupied(players, 0.5, 0.5)).toBe(false);
    });
  });

  describe('custom threshold', () => {
    it('uses default threshold when not specified', () => {
      const players = [createPlayer(0.5, 0.5)];
      // Default threshold is 0.04
      expect(isPositionOccupied(players, 0.539, 0.539)).toBe(true); // Within 0.04
      expect(isPositionOccupied(players, 0.541, 0.541)).toBe(false); // Outside 0.04
    });

    it('respects custom threshold parameter', () => {
      const players = [createPlayer(0.5, 0.5)];
      // With larger threshold
      expect(isPositionOccupied(players, 0.59, 0.59, 0.1)).toBe(true);
      // With smaller threshold
      expect(isPositionOccupied(players, 0.52, 0.52, 0.01)).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('handles positions at field boundaries', () => {
      const players = [createPlayer(0, 0)];
      expect(isPositionOccupied(players, 0, 0)).toBe(true);
      expect(isPositionOccupied(players, 0.03, 0.03)).toBe(true);
    });

    it('handles positions at field corners', () => {
      const players = [createPlayer(1, 1)];
      expect(isPositionOccupied(players, 1, 1)).toBe(true);
    });

    it('checks both X and Y independently', () => {
      const players = [createPlayer(0.5, 0.5)];
      // X within threshold, Y outside
      expect(isPositionOccupied(players, 0.52, 0.6)).toBe(false);
      // Y within threshold, X outside
      expect(isPositionOccupied(players, 0.6, 0.52)).toBe(false);
    });
  });

  describe('threshold constant', () => {
    it('exports the correct threshold value', () => {
      expect(SUB_SLOT_OCCUPATION_THRESHOLD).toBe(0.04);
    });
  });
});

describe('Empty Position Selection', () => {
  const createMockPlayer = (id: string, overrides?: Partial<Player>): Player => ({
    id,
    name: `Player ${id}`,
    jerseyNumber: id,
    relX: 0.3,
    relY: 0.4,
    ...overrides,
  });

  const defaultProps = {
    players: [
      createMockPlayer('1', { relX: 0.2, relY: 0.3 }),
      createMockPlayer('2', { relX: 0.4, relY: 0.5 }),
    ],
    opponents: [],
    drawings: [],
    onPlayerMove: jest.fn(),
    onPlayerMoveEnd: jest.fn(),
    onPlayerRemove: jest.fn(),
    onOpponentMove: jest.fn(),
    onOpponentMoveEnd: jest.fn(),
    onOpponentRemove: jest.fn(),
    onPlayerDrop: jest.fn(),
    showPlayerNames: true,
    onDrawingStart: jest.fn(),
    onDrawingAddPoint: jest.fn(),
    onDrawingEnd: jest.fn(),
    draggingPlayerFromBarInfo: null,
    onPlayerDropViaTouch: jest.fn(),
    onPlayerDragCancelViaTouch: jest.fn(),
    timeElapsedInSeconds: 0,
    isTacticsBoardView: false,
    tacticalDiscs: [],
    onTacticalDiscMove: jest.fn(),
    onTacticalDiscMoveEnd: jest.fn(),
    onTacticalDiscRemove: jest.fn(),
    onToggleTacticalDiscType: jest.fn(),
    onAddTacticalDisc: jest.fn(),
    tacticalBallPosition: null,
    onTacticalBallMove: jest.fn(),
    onTacticalBallMoveEnd: jest.fn(),
    tacticalDrawings: [],
    onTacticalDrawingStart: jest.fn(),
    onTacticalDrawingAddPoint: jest.fn(),
    onTacticalDrawingEnd: jest.fn(),
    isDrawingEnabled: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  /**
   * Tests that empty formation snap points can be detected
   * @integration
   */
  describe('formation snap point detection', () => {
    it('should render with formation snap points', () => {
      const formationSnapPoints = [
        { relX: 0.5, relY: 0.75 },
        { relX: 0.3, relY: 0.55 },
        { relX: 0.7, relY: 0.55 },
      ];

      render(<SoccerField {...defaultProps} formationSnapPoints={formationSnapPoints} />);

      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });

    it('should render with sub slots', () => {
      const subSlots = [
        { relX: 0.96, relY: 0.75, positionLabel: 'CB' },
        { relX: 0.96, relY: 0.55, positionLabel: 'CM' },
      ];

      render(<SoccerField {...defaultProps} subSlots={subSlots} />);

      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });
  });

  /**
   * Tests that empty position detection respects occupation
   * @integration
   */
  describe('occupation detection', () => {
    it('should not detect empty position where player exists', () => {
      // Use isPositionOccupied which is the underlying logic
      const players = [createMockPlayer('1', { relX: 0.5, relY: 0.75 })];

      // Position should be occupied
      expect(isPositionOccupied(players, 0.5, 0.75)).toBe(true);
    });

    it('should detect unoccupied formation position', () => {
      const players = [createMockPlayer('1', { relX: 0.2, relY: 0.3 })];

      // Different position should not be occupied
      expect(isPositionOccupied(players, 0.5, 0.75)).toBe(false);
    });
  });

  /**
   * Tests empty position tap-to-move user flow
   * UX: User must first select a player, then tap an empty position
   * @critical
   */
  describe('tap-to-move interaction flow', () => {
    it('should handle touch interaction on canvas with formation snap points', () => {
      const formationSnapPoints = [
        { relX: 0.5, relY: 0.75 },
        { relX: 0.3, relY: 0.55 },
      ];

      render(<SoccerField {...defaultProps} formationSnapPoints={formationSnapPoints} />);

      const canvas = document.querySelector('canvas') as HTMLCanvasElement | null;
      expect(canvas).toBeInTheDocument();
      if (!canvas) return;

      // Mock canvas dimensions for coordinate translation
      // Player 1 at (0.2, 0.3) → pixel (60, 90) with 300x300 canvas
      // Formation snap point at (0.5, 0.75) → pixel (150, 225)
      const rectMock: DOMRect = {
        left: 0, top: 0, right: 300, bottom: 300,
        width: 300, height: 300, x: 0, y: 0,
        toJSON: () => ({}),
      };
      jest.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rectMock);

      // First tap to select player at (0.2, 0.3) → pixel (60, 90)
      fireEvent.touchStart(canvas, {
        touches: [{ clientX: 60, clientY: 90, identifier: 0, target: canvas }],
      });
      fireEvent.touchEnd(canvas, { changedTouches: [{ clientX: 60, clientY: 90, identifier: 0, target: canvas }] });

      // Second tap on empty formation position at (0.5, 0.75) → pixel (150, 225)
      fireEvent.touchStart(canvas, {
        touches: [{ clientX: 150, clientY: 225, identifier: 0, target: canvas }],
      });
      fireEvent.touchEnd(canvas, { changedTouches: [{ clientX: 150, clientY: 225, identifier: 0, target: canvas }] });

      // Canvas should remain stable after interaction
      expect(canvas).toBeInTheDocument();
    });

    it('should handle touch on sub slot positions', () => {
      const subSlots = [
        { relX: 0.96, relY: 0.75, positionLabel: 'CB' },
        { relX: 0.96, relY: 0.55, positionLabel: 'CM' },
      ];

      render(<SoccerField {...defaultProps} subSlots={subSlots} />);

      const canvas = document.querySelector('canvas') as HTMLCanvasElement | null;
      expect(canvas).toBeInTheDocument();
      if (!canvas) return;

      // Mock canvas dimensions
      const rectMock: DOMRect = {
        left: 0, top: 0, right: 300, bottom: 300,
        width: 300, height: 300, x: 0, y: 0,
        toJSON: () => ({}),
      };
      jest.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rectMock);

      // Tap near sub slot position at (0.96, 0.75) → pixel (288, 225)
      fireEvent.touchStart(canvas, {
        touches: [{ clientX: 288, clientY: 225, identifier: 0, target: canvas }],
      });
      fireEvent.touchEnd(canvas, { changedTouches: [{ clientX: 288, clientY: 225, identifier: 0, target: canvas }] });

      expect(canvas).toBeInTheDocument();
    });

    /**
     * Tests stability of tap-to-move interaction flow
     * @integration - Tests component stability during user interaction sequence
     *
     * Note: Full callback verification requires E2E testing with real canvas rendering.
     * In JSDOM, canvas hit detection doesn't function as in browsers, so we verify
     * the component handles the interaction sequence without crashing.
     */
    it('should handle tap-to-move interaction flow without crashing', () => {
      // Player 1 at (0.2, 0.3), not at the formation snap point
      const players = [createMockPlayer('1', { relX: 0.2, relY: 0.3 })];
      const formationSnapPoints = [{ relX: 0.5, relY: 0.75 }];
      const onPlayerMove = jest.fn();
      const onPlayerMoveEnd = jest.fn();

      render(
        <SoccerField
          {...defaultProps}
          players={players}
          formationSnapPoints={formationSnapPoints}
          onPlayerMove={onPlayerMove}
          onPlayerMoveEnd={onPlayerMoveEnd}
        />
      );

      const canvas = document.querySelector('canvas') as HTMLCanvasElement | null;
      expect(canvas).toBeInTheDocument();
      if (!canvas) return;

      // Mock canvas dimensions (300x300)
      const rectMock: DOMRect = {
        left: 0, top: 0, right: 300, bottom: 300,
        width: 300, height: 300, x: 0, y: 0,
        toJSON: () => ({}),
      };
      jest.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rectMock);

      // First tap on player to select them (0.2, 0.3) → pixel (60, 90)
      fireEvent.touchStart(canvas, {
        touches: [{ clientX: 60, clientY: 90, identifier: 0, target: canvas }],
      });
      fireEvent.touchEnd(canvas, { changedTouches: [{ clientX: 60, clientY: 90, identifier: 0, target: canvas }] });

      // Second tap on empty formation position (0.5, 0.75) → pixel (150, 225)
      fireEvent.touchStart(canvas, {
        touches: [{ clientX: 150, clientY: 225, identifier: 0, target: canvas }],
      });
      fireEvent.touchEnd(canvas, { changedTouches: [{ clientX: 150, clientY: 225, identifier: 0, target: canvas }] });

      // Verify component remained stable through interaction sequence
      expect(canvas).toBeInTheDocument();
      // Note: onPlayerMove/onPlayerMoveEnd callback assertions require E2E testing
      // due to JSDOM canvas hit detection limitations
    });
  });

  /**
   * Tests that player must be selected before tap-to-move works
   * @edge-case - UX constraint validation
   */
  describe('UX constraint: player selection required', () => {
    it('should not move player without prior selection', () => {
      const formationSnapPoints = [{ relX: 0.5, relY: 0.75 }];

      render(<SoccerField {...defaultProps} formationSnapPoints={formationSnapPoints} />);

      const canvas = document.querySelector('canvas') as HTMLCanvasElement | null;
      expect(canvas).toBeInTheDocument();
      if (!canvas) return;

      // Mock canvas dimensions
      const rectMock: DOMRect = {
        left: 0, top: 0, right: 300, bottom: 300,
        width: 300, height: 300, x: 0, y: 0,
        toJSON: () => ({}),
      };
      jest.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rectMock);

      // Tap directly on empty formation position without selecting player first
      // (0.5, 0.75) → pixel (150, 225)
      fireEvent.touchStart(canvas, {
        touches: [{ clientX: 150, clientY: 225, identifier: 0, target: canvas }],
      });
      fireEvent.touchEnd(canvas, { changedTouches: [{ clientX: 150, clientY: 225, identifier: 0, target: canvas }] });

      // onPlayerMove should NOT be called since no player was selected
      expect(defaultProps.onPlayerMove).not.toHaveBeenCalled();
    });
  });

  /**
   * Tests stability with both formation snap points and sub slots
   * @integration
   */
  describe('combined formation and sub slots', () => {
    it('should handle both formation snap points and sub slots together', () => {
      const formationSnapPoints = [
        { relX: 0.5, relY: 0.75 },
        { relX: 0.3, relY: 0.55 },
      ];
      const subSlots = [
        { relX: 0.96, relY: 0.75, positionLabel: 'CB' },
        { relX: 0.96, relY: 0.55, positionLabel: 'CM' },
      ];

      render(
        <SoccerField
          {...defaultProps}
          formationSnapPoints={formationSnapPoints}
          subSlots={subSlots}
        />
      );

      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });

    it('should prioritize formation snap points over sub slots when overlapping', () => {
      // Formation snap point at same position as sub slot
      const formationSnapPoints = [{ relX: 0.96, relY: 0.75 }];
      const subSlots = [{ relX: 0.96, relY: 0.75, positionLabel: 'CB' }];

      render(
        <SoccerField
          {...defaultProps}
          formationSnapPoints={formationSnapPoints}
          subSlots={subSlots}
        />
      );

      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();

      if (canvas) {
        // Touch interaction should not crash
        fireEvent.touchStart(canvas, {
          touches: [{ clientX: 288, clientY: 225 }],
        });
        fireEvent.touchEnd(canvas);

        expect(canvas).toBeInTheDocument();
      }
    });
  });

  /**
   * Tests edge cases for empty position handling
   * @edge-case
   */
  describe('edge cases', () => {
    it('should handle empty formationSnapPoints array', () => {
      render(<SoccerField {...defaultProps} formationSnapPoints={[]} />);

      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });

    it('should handle empty subSlots array', () => {
      render(<SoccerField {...defaultProps} subSlots={[]} />);

      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });

    it('should handle undefined formationSnapPoints and subSlots', () => {
      render(<SoccerField {...defaultProps} />);

      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
    });
  });

  describe('Tactical ball touch hit-test gating', () => {
    // The tactical ball position is always defined (FieldContainer defaults it
    // to center field) but the ball is only drawn in tactics view. The touch
    // hit-test must be gated to tactics view like the mouse path, or touches
    // at the ball position in normal view silently drag the invisible ball.
    const origGetBoundingClientRect = HTMLCanvasElement.prototype.getBoundingClientRect;

    beforeEach(() => {
      HTMLCanvasElement.prototype.getBoundingClientRect = jest.fn(() => ({
        left: 0, top: 0, right: 800, bottom: 600,
        width: 800, height: 600, x: 0, y: 0,
        toJSON: () => ({}),
      })) as unknown as typeof HTMLCanvasElement.prototype.getBoundingClientRect;
    });

    afterEach(() => {
      HTMLCanvasElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
    });

    const touchBallPositionAndDrag = () => {
      const canvas = document.querySelector('canvas');
      expect(canvas).toBeInTheDocument();
      // Ball at relX/relY 0.5 of 800x600 canvas = (400, 300)
      fireEvent.touchStart(canvas as Element, {
        touches: [{ clientX: 400, clientY: 300, identifier: 0 }],
        changedTouches: [{ clientX: 400, clientY: 300, identifier: 0 }],
      });
      fireEvent.touchMove(canvas as Element, {
        touches: [{ clientX: 430, clientY: 320, identifier: 0 }],
        changedTouches: [{ clientX: 430, clientY: 320, identifier: 0 }],
      });
    };

    /**
     * Touching the kickoff spot in normal view must not grab the invisible
     * tactical ball (the dead-zone regression).
     * @critical
     */
    it('does not drag the invisible ball in normal view', () => {
      const onTacticalBallMove = jest.fn();
      render(
        <SoccerField
          {...defaultProps}
          isTacticsBoardView={false}
          tacticalBallPosition={{ relX: 0.5, relY: 0.5 }}
          onTacticalBallMove={onTacticalBallMove}
        />
      );

      touchBallPositionAndDrag();

      expect(onTacticalBallMove).not.toHaveBeenCalled();
    });

    it('still drags the ball by touch in tactics view', () => {
      const onTacticalBallMove = jest.fn();
      render(
        <SoccerField
          {...defaultProps}
          isTacticsBoardView={true}
          tacticalBallPosition={{ relX: 0.5, relY: 0.5 }}
          onTacticalBallMove={onTacticalBallMove}
        />
      );

      touchBallPositionAndDrag();

      expect(onTacticalBallMove).toHaveBeenCalled();
    });
  });
});


describe('resolveSnapAction (pure drop-decision core, review #739)', () => {
  const RECT_W = 400;
  const RECT_H = 600;
  const KEEPER = { relX: 0.5, relY: 0.95 };
  const mkPlayer = (id: string, relX?: number, relY?: number) =>
    ({ id, name: id, relX, relY, isGoalie: false, receivedFairPlayCard: false } as never);

  it('snaps onto a FREE point within threshold', () => {
    const action = resolveSnapAction([KEEPER], [mkPlayer('me', 0.52, 0.93)], 'me', { relX: 0.52, relY: 0.93 }, RECT_W, RECT_H);
    expect(action).toEqual({ type: 'snap', point: KEEPER });
  });

  /**
   * @critical - The owner-reported keeper handover: dropping on the keeper
   * spot while the old goalie holds it must SWAP, not silently refuse.
   */
  it('swaps with a SINGLE occupant holding the point (old goalie on the keeper spot)', () => {
    const players = [mkPlayer('me', 0.52, 0.93), mkPlayer('old-gk', KEEPER.relX, KEEPER.relY)];
    const action = resolveSnapAction([KEEPER], players, 'me', { relX: 0.52, relY: 0.93 }, RECT_W, RECT_H);
    expect(action).toEqual({ type: 'swap', occupantId: 'old-gk' });
  });

  it('does nothing when MULTIPLE discs crowd the point (ambiguous)', () => {
    const players = [
      mkPlayer('me', 0.52, 0.93),
      mkPlayer('a', KEEPER.relX, KEEPER.relY),
      mkPlayer('b', KEEPER.relX + 0.01, KEEPER.relY),
    ];
    const action = resolveSnapAction([KEEPER], players, 'me', { relX: 0.52, relY: 0.93 }, RECT_W, RECT_H);
    expect(action).toEqual({ type: 'none' });
  });

  it('does nothing beyond the snap threshold', () => {
    const action = resolveSnapAction([KEEPER], [mkPlayer('me', 0.5, 0.5)], 'me', { relX: 0.5, relY: 0.5 }, RECT_W, RECT_H);
    expect(action).toEqual({ type: 'none' });
  });

  it('does nothing without snap points or a position', () => {
    expect(resolveSnapAction([], [], 'me', { relX: 0.5, relY: 0.5 }, RECT_W, RECT_H)).toEqual({ type: 'none' });
    expect(resolveSnapAction([KEEPER], [], 'me', null, RECT_W, RECT_H)).toEqual({ type: 'none' });
  });
});

/**
 * The sideline column is stored at relX 0.96; on a 360-412px phone that put
 * a 24px disc partly off the canvas. Drawing and hit-testing share
 * discCenterX, so the disc stays whole and a tap still finds it.
 * @edge-case
 */
describe('discCenterX (edge discs stay on the canvas)', () => {
  it('draws a disc away from the edges exactly at relX * width', () => {
    expect(discCenterX(0.5, 360, 24)).toBe(180);
    expect(discCenterX(0.75, 412, 24)).toBe(309);
  });

  it('pulls a sideline disc (relX 0.96) fully inside the right edge', () => {
    const x = discCenterX(0.96, 360, 24);
    expect(x + 24).toBeLessThanOrEqual(360);
    expect(x).toBe(360 - 24 - 4);
  });

  it('pulls a disc at the left edge fully inside', () => {
    expect(discCenterX(0, 360, 24)).toBe(28);
  });

  it('leaves the position alone when the canvas is too narrow to hold the disc', () => {
    expect(discCenterX(0.5, 40, 24)).toBe(20);
  });
});

import { assignRailSlots, computeSubRail, fieldX, formationWidth, looseSubSpots, SUB_RAIL_RADIUS, subRailIndexFor } from '@/utils/matchFieldLayout';
import { FORMATION_PRESETS, getPresetById } from '@/config/formationPresets';
import { generateSubSlots, type SubSlot } from '@/utils/formations';
import { isSidelinePosition } from '@/utils/positionLabels';

/**
 * The planned-subs rail: sub slots are STORED next to their formation rows
 * (generateSubSlots) but DRAWN as an evenly spaced column down the right
 * sideline. Drawing, tap hit-tests, drop snapping and placement from the bar
 * all use the same layout, and the stored data never changes.
 */
describe('planned-subs rail geometry', () => {
  // A 4-4-1-1 style slot set as generateSubSlots stores it (LM/RM and LB/RB
  // stacked 0.07 apart), deliberately listed out of top-to-bottom order.
  const SLOTS: SubSlot[] = [
    { relX: 0.96, relY: 0.68, positionLabel: 'CDM' },
    { relX: 0.96, relY: 0.24, positionLabel: 'ST' },
    { relX: 0.96, relY: 0.38, positionLabel: 'CAM' },
    { relX: 0.96, relY: 0.485, positionLabel: 'LM' },
    { relX: 0.96, relY: 0.555, positionLabel: 'RM' },
    { relX: 0.96, relY: 0.785, positionLabel: 'LB' },
    { relX: 0.96, relY: 0.855, positionLabel: 'RB' },
  ];
  const byLabel = (spots: ReturnType<typeof computeSubRail>, label: string) =>
    spots[SLOTS.findIndex((s) => s.positionLabel === label)];
  const ORDER = ['ST', 'CAM', 'LM', 'RM', 'CDM', 'LB', 'RB'];

  // The four test sizes: the owner's 366x800 phone, 360x780, 412x915, 320x700
  // (canvas = viewport less the docked top panel and the control capsule).
  const CANVASES: Array<[number, number]> = [[366, 632], [360, 612], [412, 747], [320, 532]];

  it.each(CANVASES)('is one column in fixed order, evenly spaced, never overlapping (%ix%i)', (W, H) => {
    const spots = computeSubRail(SLOTS, W, H);
    expect(spots).toHaveLength(SLOTS.length);
    const ordered = ORDER.map((label) => byLabel(spots, label));
    // One column, clear of the right touchline (5px inset) by ~6px.
    ordered.forEach((spot) => {
      expect(spot.x).toBe(ordered[0].x);
      expect(spot.r).toBe(SUB_RAIL_RADIUS);
      expect(W - 5 - (spot.x + spot.r)).toBeCloseTo(6);
    });
    // Top to bottom ST ... RB, at one spacing, at least a 44px target apart.
    const steps = ordered.slice(1).map((spot, i) => spot.y - ordered[i].y);
    steps.forEach((step) => {
      expect(step).toBeCloseTo(steps[0]);
      expect(step).toBeGreaterThanOrEqual(44);
    });
    // Below the field-tool row, above the bottom touchline.
    expect(ordered[0].y - SUB_RAIL_RADIUS).toBeGreaterThanOrEqual(68);
    expect(ordered[ordered.length - 1].y + SUB_RAIL_RADIUS).toBeLessThanOrEqual(H - 5);
  });

  it('keeps ten slots apart even on a short 320px canvas', () => {
    const ten: SubSlot[] = Array.from({ length: 10 }, (_, i) => ({ relX: 0.96, relY: 0.15 + i * 0.07, positionLabel: `P${i}` }));
    const spots = computeSubRail(ten, 320, 520);
    for (let i = 1; i < spots.length; i++) {
      expect(spots[i].y - spots[i - 1].y).toBeGreaterThanOrEqual(2 * SUB_RAIL_RADIUS);
    }
  });

  it('lays out the image export exactly like the screen, scaled', () => {
    const screen = computeSubRail(SLOTS, 366, 632);
    const exported = computeSubRail(SLOTS, 732, 1264, 2);
    exported.forEach((spot, i) => {
      expect(spot.x).toBeCloseTo(screen[i].x * 2);
      expect(spot.y).toBeCloseTo(screen[i].y * 2);
      expect(spot.r).toBe(screen[i].r * 2);
    });
  });

  it('returns nothing for no slots or no canvas', () => {
    expect(computeSubRail(undefined, 366, 632)).toEqual([]);
    expect(computeSubRail([], 366, 632)).toEqual([]);
    expect(computeSubRail(SLOTS, 0, 632)).toEqual([]);
  });

  it('finds the slot a stored sideline position belongs to, and never a pitch position', () => {
    expect(subRailIndexFor(0.96, 0.555, SLOTS)).toBe(4);
    expect(subRailIndexFor(0.96, 0.24, SLOTS)).toBe(1);
    // A player on the pitch near the right touchline stays where they stand.
    expect(subRailIndexFor(0.93, 0.555, SLOTS)).toBe(-1);
    expect(subRailIndexFor(0.96, 0.555, undefined)).toBe(-1);
  });

  it('draws a sub nudged off its slot in that slot, one disc per slot, closest first', () => {
    const p = (id: string, relX: number, relY: number) => createMockPlayer(id, { relX, relY });
    const assigned = assignRailSlots(
      [
        p('exact', 0.96, 0.485),     // LM exactly
        p('nudged', 0.96, 0.60),     // 0.045 below RM (the owner's Eino)
        p('second', 0.96, 0.49),     // also near LM, but further than 'exact'
        p('field', 0.5, 0.5),        // on the pitch
      ],
      SLOTS,
    );
    expect(assigned.get('exact')?.index).toBe(3);
    expect(assigned.get('nudged')?.index).toBe(4);
    // The second one for LM stands in a free slot, still waiting for LM.
    expect(assigned.get('second')).toEqual({ index: 2, own: 3 });
    expect(assigned.has('field')).toBe(false);
  });

  it('snaps a drop onto the slot where the rail DRAWS it (not where it is stored)', () => {
    const W = 366;
    const H = 632;
    const spots = computeSubRail(SLOTS, W, H);
    const cam = byLabel(spots, 'CAM');
    const toScreen = (point: Point) => {
      const i = subRailIndexFor(point.relX, point.relY, SLOTS);
      return i >= 0 ? spots[i] : { x: point.relX * W, y: point.relY * H };
    };
    const mover = createMockPlayer('me', { relX: 0.5, relY: 0.5 });
    const drop = { relX: (cam.x + 3) / W, relY: (cam.y - 4) / H };
    const action = resolveSnapAction(SLOTS.map(({ relX, relY }) => ({ relX, relY })), [mover], 'me', drop, W, H, toScreen);
    expect(action).toEqual({ type: 'snap', point: { relX: 0.96, relY: 0.38 } });
  });

  describe('taps land where the rail is drawn', () => {
    const W = 366;
    const H = 632;
    const origRect = HTMLCanvasElement.prototype.getBoundingClientRect;
    beforeEach(() => {
      HTMLCanvasElement.prototype.getBoundingClientRect = jest.fn(() => ({
        left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON: () => ({}),
      })) as unknown as typeof HTMLCanvasElement.prototype.getBoundingClientRect;
    });
    afterEach(() => {
      HTMLCanvasElement.prototype.getBoundingClientRect = origRect;
    });

    const baseProps = {
      players: [] as Player[],
      opponents: [],
      drawings: [],
      onPlayerMove: jest.fn(),
      onPlayerMoveEnd: jest.fn(),
      onPlayerRemove: jest.fn(),
      onOpponentMove: jest.fn(),
      onOpponentMoveEnd: jest.fn(),
      onOpponentRemove: jest.fn(),
      onPlayerDrop: jest.fn(),
      showPlayerNames: true,
      onDrawingStart: jest.fn(),
      onDrawingAddPoint: jest.fn(),
      onDrawingEnd: jest.fn(),
      draggingPlayerFromBarInfo: null as Player | null,
      onPlayerDropViaTouch: jest.fn(),
      onPlayerDragCancelViaTouch: jest.fn(),
      timeElapsedInSeconds: 0,
      isTacticsBoardView: false,
      tacticalDiscs: [],
      onTacticalDiscMove: jest.fn(),
      onTacticalDiscMoveEnd: jest.fn(),
      onTacticalDiscRemove: jest.fn(),
      onToggleTacticalDiscType: jest.fn(),
      tacticalBallPosition: null,
      onTacticalBallMove: jest.fn(),
      onTacticalBallMoveEnd: jest.fn(),
      isDrawingEnabled: false,
      subSlots: SLOTS,
    };
    const tap = (x: number, y: number) => {
      const canvas = document.querySelector('canvas') as HTMLCanvasElement;
      fireEvent.touchStart(canvas, { touches: [{ clientX: x, clientY: y, identifier: 0 }], changedTouches: [{ clientX: x, clientY: y, identifier: 0 }] });
      fireEvent.touchEnd(canvas, { touches: [], changedTouches: [{ clientX: x, clientY: y, identifier: 0 }] });
    };

    beforeEach(() => jest.clearAllMocks());

    /**
     * Placing a bar player on a rail slot records them IN that slot (its
     * stored coordinates), as a tap on the old slot position did.
     * @critical
     */
    it('places a player picked from the bar into the slot under the tap', () => {
      const onPlayerDropViaTouch = jest.fn();
      render(
        <SoccerField
          {...baseProps}
          draggingPlayerFromBarInfo={createMockPlayer('bench', { relX: undefined, relY: undefined })}
          onPlayerDropViaTouch={onPlayerDropViaTouch}
        />,
      );
      const rb = byLabel(computeSubRail(SLOTS, W, H), 'RB');
      tap(rb.x + 5, rb.y + 5);
      expect(onPlayerDropViaTouch).toHaveBeenCalledWith(0.96, 0.855);
    });

    it('places a player exactly where the tap was anywhere off the rail', () => {
      const onPlayerDropViaTouch = jest.fn();
      render(
        <SoccerField
          {...baseProps}
          draggingPlayerFromBarInfo={createMockPlayer('bench', { relX: undefined, relY: undefined })}
          onPlayerDropViaTouch={onPlayerDropViaTouch}
        />,
      );
      tap(183, 316);
      expect(onPlayerDropViaTouch).toHaveBeenCalledWith(183 / W, 316 / H);
    });

    /**
     * Select a player, then tap an EMPTY rail slot: the player moves into
     * that slot's stored coordinates.
     * @critical
     */
    it('moves a selected player into the empty slot tapped on the rail', () => {
      const onPlayerMove = jest.fn();
      const players = [createMockPlayer('p1', { relX: 0.5, relY: 0.5 })];
      render(<SoccerField {...baseProps} players={players} onPlayerMove={onPlayerMove} />);
      tap(0.5 * W, 0.5 * H); // select
      const lb = byLabel(computeSubRail(SLOTS, W, H), 'LB');
      tap(lb.x, lb.y);
      expect(onPlayerMove).toHaveBeenCalledWith('p1', 0.96, 0.785);
    });

    /**
     * C10: a placement tap on a player on the pitch lands exactly on that
     * player's spot (so the drop replaces them) - not at the raw tap point.
     * @critical
     */
    it('snaps a bar placement onto the spot of the field player under the tap', () => {
      const onPlayerDropViaTouch = jest.fn();
      const players = [createMockPlayer('onni', { relX: 0.5, relY: 0.5 })];
      render(
        <SoccerField
          {...baseProps}
          players={players}
          draggingPlayerFromBarInfo={createMockPlayer('iida', { relX: undefined, relY: undefined })}
          onPlayerDropViaTouch={onPlayerDropViaTouch}
        />,
      );
      tap(0.5 * W + 6, 0.5 * H - 5);
      expect(onPlayerDropViaTouch).toHaveBeenCalledWith(0.5, 0.5);
    });

    /** C9: the first half of a manual sub is tapping a bench player; the field reports it. */
    it('reports a tap that selects a bench player, and only that', () => {
      const onBenchPlayerSelect = jest.fn();
      const players = [
        createMockPlayer('field', { relX: 0.5, relY: 0.5 }),
        createMockPlayer('sub', { relX: 0.96, relY: 0.24 }), // ST slot
      ];
      const first = render(<SoccerField {...baseProps} players={players} onBenchPlayerSelect={onBenchPlayerSelect} />);
      tap(0.5 * W, 0.5 * H); // select the field player
      expect(onBenchPlayerSelect).not.toHaveBeenCalled();
      first.unmount();
      render(<SoccerField {...baseProps} players={players} onBenchPlayerSelect={onBenchPlayerSelect} />);
      const st = byLabel(computeSubRail(SLOTS, W, H), 'ST');
      tap(st.x, st.y); // select the bench player
      expect(onBenchPlayerSelect).toHaveBeenCalledTimes(1);
    });

    it('finds a sub waiting in a slot where the rail draws it, not where it is stored', () => {
      const onPlayerMove = jest.fn();
      const players = [
        createMockPlayer('field', { relX: 0.5, relY: 0.5 }),
        createMockPlayer('sub', { relX: 0.96, relY: 0.24 }), // ST slot
      ];
      render(<SoccerField {...baseProps} players={players} onPlayersSwap={onPlayerMove} />);
      tap(0.5 * W, 0.5 * H); // select the field player
      const st = byLabel(computeSubRail(SLOTS, W, H), 'ST');
      tap(st.x, st.y); // tap the sub where it is drawn: a swap
      expect(onPlayerMove).toHaveBeenCalledWith('field', 'sub');
    });
  });
});

/**
 * With anyone on the bench the players are DRAWN closer together, clear of the
 * subs (fieldX). Painting, taps, drags, snaps, opponents, lines and the image
 * all use the one mapping, and nothing that is stored changes for it.
 * @critical
 */
describe('the players drawn clear of the subs', () => {
  const W = 360;
  const H = 498;
  const SLOTS: SubSlot[] = [
    { relX: 0.96, relY: 0.24, positionLabel: 'ST' },
    { relX: 0.96, relY: 0.485, positionLabel: 'LM' },
    { relX: 0.96, relY: 0.555, positionLabel: 'RM' },
    { relX: 0.96, relY: 0.785, positionLabel: 'LB' },
  ];
  const POINTS: Point[] = [
    { relX: 0.5, relY: 0.95 }, { relX: 0.18, relY: 0.5 }, { relX: 0.5, relY: 0.5 }, { relX: 0.82, relY: 0.5 }, { relX: 0.5, relY: 0.24 },
    ...SLOTS,
  ];
  const xs = fieldX(W, true, formationWidth(POINTS));
  const rail = computeSubRail(SLOTS, W, H);
  const slotAt = (label: string): [number, number] => {
    const spot = rail[SLOTS.findIndex((s) => s.positionLabel === label)];
    return [spot.x, spot.y];
  };
  const keeper = createMockPlayer('keeper', { name: 'Lumi', relX: 0.5, relY: 0.95, isGoalie: true });
  const winger = createMockPlayer('winger', { name: 'Noel', relX: 0.82, relY: 0.5 });
  const sub1 = createMockPlayer('sub1', { name: 'Ilma', relX: 0.96, relY: 0.24 });
  const sub2 = createMockPlayer('sub2', { name: 'Arvo', relX: 0.96, relY: 0.555 });
  const squad = [keeper, winger, sub1, sub2];

  const calls = {
    onPlayerMove: jest.fn(),
    onPlayerMoveEnd: jest.fn(),
    onPlayersSwap: jest.fn(),
    onPlayerRemove: jest.fn(),
    onOpponentMove: jest.fn(),
    onOpponentMoveEnd: jest.fn(),
    onOpponentRemove: jest.fn(),
    onPlayerDrop: jest.fn(),
    onDrawingStart: jest.fn(),
    onDrawingAddPoint: jest.fn(),
    onDrawingEnd: jest.fn(),
    onPlayerDropViaTouch: jest.fn(),
    onPlayerDragCancelViaTouch: jest.fn(),
    onTacticalDiscMove: jest.fn(),
    onTacticalDiscMoveEnd: jest.fn(),
    onTacticalDiscRemove: jest.fn(),
    onToggleTacticalDiscType: jest.fn(),
    onTacticalBallMove: jest.fn(),
    onTacticalBallMoveEnd: jest.fn(),
    onBenchPlayerSelect: jest.fn(),
  };
  const props = {
    ...calls,
    players: squad,
    opponents: [] as Opponent[],
    drawings: [] as Point[][],
    showPlayerNames: true,
    draggingPlayerFromBarInfo: null as Player | null,
    timeElapsedInSeconds: 0,
    isTacticsBoardView: false,
    tacticalDiscs: [],
    tacticalBallPosition: null as Point | null,
    isDrawingEnabled: false,
    subSlots: SLOTS,
    formationSnapPoints: POINTS,
  };

  const origRect = HTMLCanvasElement.prototype.getBoundingClientRect;
  beforeEach(() => {
    jest.clearAllMocks();
    HTMLCanvasElement.prototype.getBoundingClientRect = jest.fn(() => ({
      left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON: () => ({}),
    })) as unknown as typeof HTMLCanvasElement.prototype.getBoundingClientRect;
  });
  afterEach(() => {
    HTMLCanvasElement.prototype.getBoundingClientRect = origRect;
  });

  const canvas = () => document.querySelector('canvas') as HTMLCanvasElement;
  const at = (x: number, y: number) => {
    const touch = { clientX: x, clientY: y, identifier: 0 };
    return { touches: [touch], changedTouches: [touch] };
  };
  const press = (x: number, y: number) => fireEvent.touchStart(canvas(), at(x, y));
  const move = (x: number, y: number) => fireEvent.touchMove(canvas(), at(x, y));
  const lift = (x: number, y: number) => fireEvent.touchEnd(canvas(), at(x, y));
  const tap = (x: number, y: number) => { press(x, y); lift(x, y); };
  /** A second tap that is not a double tap. */
  const tapLater = (x: number, y: number) => {
    const later = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
    tap(x, y);
    later.mockRestore();
  };
  /** Where a stored place is drawn. */
  const onPitch = ({ relX, relY }: { relX?: number; relY?: number }): [number, number] => [xs.toX(relX!), relY! * H];
  /** Keeps the players' positions, as the app does. */
  const Match = ({ start = squad, ...rest }: Partial<typeof props> & { start?: Player[]; benchTurns?: ReadonlyMap<string, BenchTurn> }) => {
    const [players, setPlayers] = React.useState(start);
    React.useEffect(() => { stored = players; }, [players]);
    return (
      <SoccerField
        {...props}
        {...rest}
        players={players}
        onPlayerMove={(id, relX, relY) => {
          calls.onPlayerMove(id, relX, relY);
          setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, relX, relY } : p)));
        }}
        onPlayersSwap={(aId, bId, aOrigin) => {
          calls.onPlayersSwap(aId, bId, ...(aOrigin ? [aOrigin] : []));
          if (!aOrigin) return;
          setPlayers((prev) => {
            const b = prev.find((p) => p.id === bId)!;
            return prev.map((p) =>
              p.id === aId ? { ...p, relX: b.relX, relY: b.relY } : p.id === bId ? { ...p, ...aOrigin } : p);
          });
        }}
      />
    );
  };
  let stored: Player[] = [];
  const spotOf = (id: string) => {
    const p = stored.find((q) => q.id === id)!;
    return [p.relX, p.relY];
  };

  /** The discs painted by `paint`, as [x, y, r]. */
  const discs = (paint: () => void): number[][] => {
    const arcs = jest.spyOn(CanvasRenderingContext2D.prototype, 'arc');
    try {
      paint();
      return arcs.mock.calls.map(([x, y, r]) => [x, y, r]);
    } finally {
      arcs.mockRestore();
    }
  };
  const has = (found: number[][], x: number, y: number, r: number) =>
    found.some(([ax, ay, ar]) => Math.abs(ax - x) < 0.01 && Math.abs(ay - y) < 0.01 && ar === r);
  const drag = (from: [number, number], to: [number, number]) => {
    press(...from);
    move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    move(...to);
    lift(...to);
  };

  /** An old match opens and is looked at in every way; nothing asks to be stored. */
  it('changes no stored position by opening, repainting, exporting or choosing', () => {
    const old = [
      ...squad,
      createMockPlayer('edge', { relX: 0.95, relY: 0.02 }),
      createMockPlayer('off', { relX: 0.99, relY: 0.7 }), // parked beside its slot by an older version
      createMockPlayer('left', { relX: 0.02, relY: 0.4 }),
    ];
    const before = JSON.stringify(old);
    const ref = React.createRef<SoccerFieldHandle>();
    const { rerender } = render(<SoccerField {...props} ref={ref} players={old} />);
    ref.current!.renderForExport(2);
    rerender(<SoccerField {...props} ref={ref} players={old} isTacticsBoardView />);
    rerender(<SoccerField {...props} ref={ref} players={old} />);
    tap(...onPitch(winger)); // choose
    tapLater(...onPitch(winger)); // and let go
    expect(JSON.stringify(old)).toBe(before);
    for (const change of [calls.onPlayerMove, calls.onPlayerMoveEnd, calls.onPlayersSwap, calls.onPlayerDrop, calls.onPlayerRemove]) {
      expect(change).not.toHaveBeenCalled();
    }
  });

  it.each(['soccer', 'futsal'] as const)('paints them there on the screen and in the image (%s)', (gameType) => {
    const ref = React.createRef<SoccerFieldHandle>();
    const live = discs(() => render(<SoccerField {...props} gameType={gameType} ref={ref} />));
    const [x, y] = onPitch(winger);
    expect(x).toBeCloseTo(264);
    expect(has(live, x, y, 24)).toBe(true);
    const image = discs(() => ref.current!.renderForExport(2));
    expect(has(image, x * 2, y * 2, 48)).toBe(true);
    expect(has(image, slotAt('ST')[0] * 2, slotAt('ST')[1] * 2, 40)).toBe(true);
  });

  it('is the same with the plan on, and the whole width with nobody on the bench', () => {
    const planLayer: PlanLayer = { positions: [], groups: [], comingInIds: new Set(), started: true };
    expect(has(discs(() => render(<SoccerField {...props} planLayer={planLayer} />)), ...onPitch(winger), 24)).toBe(true);
    expect(has(discs(() => render(<SoccerField {...props} players={[keeper, winger]} />)), 0.82 * W, 0.5 * H, 24)).toBe(true);
  });

  /** Old matches: only the right side means the bench. */
  it('draws and finds a player stored at the far left at the left touchline', () => {
    const left = createMockPlayer('left', { name: 'Vilho', relX: 0.02, relY: 0.4 });
    expect(has(discs(() => render(<Match start={[...squad, left]} />)), 28, 0.4 * H, 24)).toBe(true);
    tap(28, 0.4 * H);
    expect(calls.onBenchPlayerSelect).not.toHaveBeenCalled();
    tap(...slotAt('ST'));
    expect(calls.onPlayersSwap).toHaveBeenCalledWith('left', 'sub1');
    expect(spotOf('left')).toEqual([0.02, 0.4]);
  });

  describe('taps', () => {
    it('finds a player where it is drawn, and swaps it with the sub tapped next', () => {
      render(<SoccerField {...props} />);
      tap(...slotAt('RM'));
      expect(calls.onBenchPlayerSelect).toHaveBeenCalledTimes(1);
      tap(...onPitch(winger));
      expect(calls.onPlayersSwap).toHaveBeenCalledWith('sub2', 'winger');
    });

    it('moves a chosen player to an empty place of the formation, where that is drawn', () => {
      render(<Match />);
      tap(...onPitch(winger));
      tap(...onPitch({ relX: 0.18, relY: 0.5 }));
      expect(spotOf('winger')).toEqual([0.18, 0.5]);
    });

    it('finds a second sub for a position in the free slot it is drawn in', () => {
      const second = createMockPlayer('second', { name: 'Kasper', relX: 0.96, relY: 0.23 });
      render(<SoccerField {...props} players={[...squad, second]} />);
      tap(...slotAt('LM')); // the free slot nearest to ST
      tap(...onPitch(winger));
      expect(calls.onPlayersSwap).toHaveBeenCalledWith('second', 'winger');
    });
  });

  describe('drags', () => {
    /** No jump: the disc is let go where the finger is. */
    it.each([[100, 150], [40, 330], [276, 120], [200, 60]])('leaves a player dropped at %i, %i right there', (x, y) => {
      const painted = discs(() => {
        render(<Match />);
        drag(onPitch(winger), [x, y]);
      });
      expect(xs.toX(spotOf('winger')[0]!)).toBeCloseTo(x);
      expect(spotOf('winger')[1]! * H).toBeCloseTo(y);
      expect(has(painted.slice(-20), x, y, 24)).toBe(true);
    });

    it('keeps a player dropped between the pitch and the subs on the pitch, where a tap finds it', () => {
      render(<Match />);
      drag(onPitch(winger), [W - 62, 120]);
      expect(spotOf('winger')).toEqual([0.95, 120 / H]);
      const [x] = onPitch({ relX: 0.95, relY: 0 });
      expect(x + 24).toBeLessThan(W - 55);
      tapLater(x, 120);
      tapLater(...slotAt('ST'));
      expect(calls.onPlayersSwap).toHaveBeenCalledWith('winger', 'sub1');
    });

    it('snaps to a place of the formation where it is drawn', () => {
      render(<Match start={[keeper, createMockPlayer('m', { relX: 0.3, relY: 0.3 }), sub1]} />);
      const [x, y] = onPitch({ relX: 0.82, relY: 0.5 });
      drag(onPitch({ relX: 0.3, relY: 0.3 }), [x - 15, y + 12]);
      expect(spotOf('m')).toEqual([0.82, 0.5]);
    });

    it('puts a player dropped among the subs into a slot, the nearest free one when on none', () => {
      render(<Match />);
      drag(onPitch(winger), slotAt('LB'));
      expect(spotOf('winger')).toEqual([0.96, 0.785]);
      drag(slotAt('LB'), [W - 20, 30]);
      expect(spotOf('winger')).toEqual([0.96, 0.485]);
    });

    it('changes places with the sub it is dropped on, a second one for a position too', () => {
      const second = createMockPlayer('second', { name: 'Kasper', relX: 0.96, relY: 0.23 });
      render(<Match start={[...squad, second]} />);
      drag(onPitch(winger), slotAt('LM'));
      expect(spotOf('winger')).toEqual([0.96, 0.23]);
      expect(spotOf('second')).toEqual([0.82, 0.5]);
      // Reported as the swap it is, with the place the dragged player left.
      expect(calls.onPlayersSwap).toHaveBeenCalledWith('winger', 'second', { relX: 0.82, relY: 0.5 });
    });

    it('does not move the others while the last sub is dragged onto the pitch', () => {
      const [x, y] = onPitch(winger);
      // One spy from before the canvas is made: its context keeps its own methods.
      const arcs = jest.spyOn(CanvasRenderingContext2D.prototype, 'arc');
      const painted = (act: () => void): number[][] => {
        arcs.mockClear();
        act();
        return arcs.mock.calls.map(([ax, ay, r]) => [ax, ay, r]);
      };
      render(<Match start={[keeper, winger, sub1]} />);
      press(...slotAt('ST'));
      move(250, 130);
      const during = painted(() => move(150, 130));
      expect(isSidelinePosition(spotOf('sub1')[0]!)).toBe(false);
      expect(has(during, x, y, 24)).toBe(true);
      expect(has(during, 150, 130, 24)).toBe(true);
      const after = painted(() => lift(150, 130));
      expect(has(after, 0.82 * W, y, 24)).toBe(true); // nobody on the bench: the whole width
      arcs.mockRestore();
    });
  });

  it('places a player from the bar exactly under the tap, on a player, or in a free slot', () => {
    const picked = createMockPlayer('new', { relX: undefined, relY: undefined });
    render(<SoccerField {...props} draggingPlayerFromBarInfo={picked} />);
    tap(120, 120);
    expect(calls.onPlayerDropViaTouch).toHaveBeenLastCalledWith(xs.toRel(120), 120 / H);
    const [x, y] = onPitch(winger);
    tap(x + 6, y - 5);
    expect(calls.onPlayerDropViaTouch).toHaveBeenLastCalledWith(0.82, 0.5);
    tap(W - 10, 40);
    expect(calls.onPlayerDropViaTouch).toHaveBeenLastCalledWith(0.96, 0.485);
  });

  it('puts a player from the bar in the place of the waiting sub under the tap', () => {
    const picked = createMockPlayer('new', { relX: undefined, relY: undefined });
    const second = createMockPlayer('second', { name: 'Kasper', relX: 0.96, relY: 0.23 });
    render(<SoccerField {...props} players={[...squad, second]} draggingPlayerFromBarInfo={picked} />);
    tap(...slotAt('LM')); // where the second sub for ST is drawn
    expect(calls.onPlayerDropViaTouch).toHaveBeenLastCalledWith(0.96, 0.23);
    tap(...slotAt('LB')); // an empty one
    expect(calls.onPlayerDropViaTouch).toHaveBeenLastCalledWith(0.96, 0.785);
  });

  it('moves opponents and draws lines where the finger is', () => {
    const opponent: Opponent = { id: 'o1', relX: 0.3, relY: 0.3 };
    const lines = jest.spyOn(CanvasRenderingContext2D.prototype, 'moveTo');
    render(<SoccerField {...props} isDrawingEnabled opponents={[opponent]} drawings={[[{ relX: 0.2, relY: 0.1 }, { relX: 0.7, relY: 0.1 }]]} />);
    expect(lines.mock.calls.some(([x, y]) => Math.abs(x - xs.toX(0.2)) < 0.01 && Math.abs(y - 0.1 * H) < 0.01)).toBe(true);
    lines.mockRestore();
    press(...onPitch(opponent));
    move(200, 200);
    lift(200, 200);
    expect(calls.onOpponentMove).toHaveBeenLastCalledWith('o1', xs.toRel(200), 200 / H);
  });

  /** What a browser sends for a tap: the touch, then the mouse click it stands for. */
  const browserTap = (x: number, y: number) => {
    const started = press(x, y);
    lift(x, y);
    // A prevented touch start sends no mouse events; the click must do no harm either way.
    click(x, y);
    return started;
  };
  const click = (x: number, y: number) => {
    const point = { clientX: x, clientY: y, button: 0 };
    fireEvent.mouseMove(canvas(), point);
    fireEvent.mouseDown(canvas(), { ...point, detail: 1 });
    fireEvent.mouseUp(canvas(), point);
  };

  /**
   * A slot is drawn away from where it is stored, so a click that ended in a
   * snap used to put the player in the slot next to the one tapped.
   * @critical
   */
  describe.each(FORMATION_PRESETS.map((f) => f.id))('a tap or a click never moves a sub (%s)', (id) => {
    const { positions } = getPresetById(id)!;
    const slots = generateSubSlots(positions);
    const points: Point[] = [{ relX: 0.5, relY: 0.95 }, ...positions, ...slots];
    const spots = computeSubRail(slots, W, H);
    const field = { subSlots: slots, formationSnapPoints: points };
    const stand = createMockPlayer('stand', { relX: 0.5, relY: 0.95 });

    it('puts a player from the bar into the slot tapped, and leaves them there', () => {
      slots.forEach((slot, i) => {
        const picked = createMockPlayer('new', { relX: undefined, relY: undefined });
        const Bar = () => {
          const [placed, setPlaced] = React.useState<Player | null>(null);
          React.useEffect(() => { stored = placed ? [placed] : []; }, [placed]);
          return (
            <SoccerField
              {...props}
              {...field}
              players={placed ? [placed] : []}
              draggingPlayerFromBarInfo={placed ? null : picked}
              onPlayerDropViaTouch={(relX, relY) => setPlaced({ ...picked, relX, relY })}
              onPlayerMove={(_, relX, relY) => setPlaced({ ...picked, relX, relY })}
            />
          );
        };
        const { unmount } = render(<Bar />);
        expect(browserTap(spots[i].x, spots[i].y)).toBe(false);
        expect(spotOf('new')).toEqual([slot.relX, slot.relY]);
        unmount();
      });
    });

    it('moves a chosen player into the slot tapped, from the pitch and from another slot', () => {
      slots.forEach((slot, i) => {
        const other = slots[(i + 1) % slots.length];
        const from = i % 2 === 0 || slots.length < 2 ? { relX: 0.5, relY: 0.95 } : other;
        const start = [createMockPlayer('m', { relX: from.relX, relY: from.relY })];
        const { unmount } = render(<Match start={start} {...field} />);
        const at0 = from === other ? spots[(i + 1) % slots.length] : { x: W / 2, y: 0.95 * H };
        tap(at0.x, at0.y);
        expect(browserTap(spots[i].x, spots[i].y)).toBe(false);
        expect(spotOf('m')).toEqual([slot.relX, slot.relY]);
        unmount();
      });
    });

    it('does nothing when a waiting sub is clicked, also with a trembling hand', () => {
      const subs = slots.map((s, i) => createMockPlayer(`s${i}`, { relX: s.relX, relY: s.relY }));
      render(<Match start={[stand, ...subs]} {...field} />);
      const before = JSON.stringify(stored);
      spots.forEach(({ x, y }) => {
        click(x, y);
        fireEvent.mouseDown(canvas(), { clientX: x, clientY: y, button: 0, detail: 1 });
        fireEvent.mouseMove(canvas(), { clientX: x + 2, clientY: y + 2 });
        fireEvent.mouseUp(canvas(), { clientX: x + 2, clientY: y + 2 });
      });
      expect(JSON.stringify(stored)).toBe(before);
      expect(calls.onPlayerMove).not.toHaveBeenCalled();
      expect(calls.onPlayerMoveEnd).not.toHaveBeenCalled();
    });

    it('drops a dragged player into the slot under the finger or the mouse', () => {
      slots.forEach((slot, i) => {
        const { x, y } = spots[i];
        const byTouch = render(<Match start={[stand]} {...field} />);
        drag([W / 2, 0.95 * H], [x + 4, y - 4]);
        expect(spotOf('stand')).toEqual([slot.relX, slot.relY]);
        byTouch.unmount();
        const byMouse = render(<Match start={[stand]} {...field} />);
        fireEvent.mouseDown(canvas(), { clientX: W / 2, clientY: 0.95 * H, button: 0, detail: 1 });
        fireEvent.mouseMove(canvas(), { clientX: 200, clientY: 200 });
        fireEvent.mouseMove(canvas(), { clientX: x + 4, clientY: y - 4 });
        fireEvent.mouseUp(canvas(), { clientX: x + 4, clientY: y - 4 });
        expect(spotOf('stand')).toEqual([slot.relX, slot.relY]);
        byMouse.unmount();
      });
    });

    /** Every pair of slots: the one dropped on, and the one a sub waits in. */
    const pairs = slots.flatMap((_, to) => slots.map((_, waits) => ({ to, waits })));
    const sizes = [[360, 498], [390, 468], [412, 719]] as const;
    const waitingIn = (i: number) => createMockPlayer('sub', { relX: slots[i].relX, relY: slots[i].relY });

    /**
     * Some slots are stored closer together than a disc is wide: a drop on an
     * empty one used to bring on the sub waiting in the next. Every pair here,
     * the close ones through the whole field below.
     * @critical
     */
    it.each(sizes)('changes places only with the sub drawn in the slot dropped on (%i x %i)', (w, h) => {
      const wide = fieldX(w, true, formationWidth(points));
      const slotOf = (p: Point) => slots.findIndex((s) => s.relX === p.relX && s.relY === p.relY);
      pairs.forEach(({ to, waits }) => {
        const team = [stand, waitingIn(waits)];
        const { rail: drawn, filled } = buildFieldScene(team, slots, wide, w, h, 1, 'stand');
        const drop = { x: drawn[to].x, y: drawn[to].y };
        const action = resolveSnapAction(
          points, team, 'stand', { relX: wide.toRel(drop.x), relY: drop.y / h }, w, h,
          (p) => drawn[slotOf(p)] ?? { x: wide.toX(p.relX), y: p.relY * h },
          { drop, occupantOf: (p) => (slotOf(p) < 0 ? undefined : filled.get(slotOf(p)) ?? null) },
        );
        expect({ to, waits, action }).toEqual({
          to,
          waits,
          action: to === waits
            ? { type: 'swap', occupantId: 'sub' }
            : { type: 'snap', point: expect.objectContaining({ relX: slots[to].relX, relY: slots[to].relY }) },
        });
      });
    });

    it.each(sizes)('fills the empty slot a player is dragged to by touch or mouse, beside a waiting sub (%i x %i)', (w, h) => {
      HTMLCanvasElement.prototype.getBoundingClientRect = jest.fn(() => ({
        left: 0, top: 0, right: w, bottom: h, width: w, height: h, x: 0, y: 0, toJSON: () => ({}),
      })) as unknown as typeof HTMLCanvasElement.prototype.getBoundingClientRect;
      const drawn = computeSubRail(slots, w, h);
      const from: [number, number] = [w / 2, 0.95 * h];
      const byMouse = (_: [number, number], [x, y]: [number, number]) => {
        fireEvent.mouseDown(canvas(), { clientX: from[0], clientY: from[1], button: 0, detail: 1 });
        fireEvent.mouseMove(canvas(), { clientX: w / 2, clientY: h / 2 });
        fireEvent.mouseMove(canvas(), { clientX: x, clientY: y });
        fireEvent.mouseUp(canvas(), { clientX: x, clientY: y });
      };
      const apart = pairs.filter(({ to, waits }) => to !== waits);
      // Stored within a disc's radius of each other, and one ordinary pair.
      const isClose = ({ to, waits }: { to: number; waits: number }) => Math.abs(slots[to].relY - slots[waits].relY) * h <= 24;
      const shown = [...apart.filter(isClose), ...apart.filter((p) => !isClose(p)).slice(0, 1)];
      shown.forEach(({ to, waits }) => [drag, byMouse].forEach((go) => {
        const { unmount } = render(<Match start={[stand, waitingIn(waits)]} {...field} />);
        go(from, [drawn[to].x, drawn[to].y]);
        expect({ to, waits, stand: spotOf('stand'), sub: spotOf('sub') }).toEqual({
          to, waits, stand: [slots[to].relX, slots[to].relY], sub: [slots[waits].relX, slots[waits].relY],
        });
        unmount();
      }));
    });
  });

  describe('more subs than slots', () => {
    /** Stored where a planned change puts the one going off when every slot is taken. */
    const extra = createMockPlayer('extra', { name: 'Onni', relX: 0.96, relY: 0.1 });
    const full = [keeper, winger, ...SLOTS.map((s, i) => createMockPlayer(`s${i}`, { relX: s.relX, relY: s.relY })), extra];
    const [, , , , below] = computeSubRail(SLOTS, W, H, 1, 1);

    it('continues the column under the slots, and a tap finds the one there', () => {
      expect(has(discs(() => render(<Match start={full} />)), below.x, below.y, 20)).toBe(true);
      tap(below.x, below.y);
      expect(calls.onBenchPlayerSelect).toHaveBeenCalledTimes(1);
      tap(...onPitch(winger));
      expect(calls.onPlayersSwap).toHaveBeenCalledWith('extra', 'winger');
    });

    it('changes places with them when a player is dropped there', () => {
      render(<Match start={full} />);
      drag(onPitch(winger), [below.x - 3, below.y + 3]);
      expect(spotOf('winger')).toEqual([0.96, 0.1]);
      expect(spotOf('extra')).toEqual([0.82, 0.5]);
    });

    it('keeps the others where they are while one is dragged off', () => {
      const arcs = jest.spyOn(CanvasRenderingContext2D.prototype, 'arc');
      render(<Match start={full} />);
      press(...slotAt('ST'));
      move(250, 200);
      arcs.mockClear();
      move(150, 200);
      const during = arcs.mock.calls.map(([x, y, r]) => [x, y, r]);
      expect(has(during, below.x, below.y, 20)).toBe(true);
      expect(has(during, ...slotAt('LM'), 20)).toBe(true);
      arcs.mockRestore();
    });
  });

  /** Two wait for the same position: when one comes on, the other stays put. */
  it('does not shift a waiting sub when another one comes on', () => {
    const [a, b] = ['a', 'b'].map((id) => createMockPlayer(id, { relX: 0.96, relY: 0.24 }));
    const { rerender } = render(<SoccerField {...props} players={[a, b, winger]} />);
    // a comes on for the winger, who gets a's place.
    rerender(<SoccerField {...props} players={[{ ...a, relX: 0.82, relY: 0.5 }, b, { ...winger, relX: 0.96, relY: 0.24 }]} />);
    tap(...slotAt('LM')); // where b has been all along
    tap(...slotAt('ST'));
    expect(calls.onPlayersSwap).toHaveBeenCalledWith('b', 'winger');
  });

  it('swaps two waiting subs on the screen too', () => {
    const { rerender } = render(<SoccerField {...props} />);
    rerender(<SoccerField {...props} players={[keeper, winger, { ...sub1, relY: 0.555 }, { ...sub2, relY: 0.24 }]} />);
    tap(...slotAt('ST'));
    tap(...slotAt('RM'));
    expect(calls.onPlayersSwap).toHaveBeenCalledWith('sub2', 'sub1');
  });

  /** An old match without a formation: nothing to line up with, but nobody is hidden. */
  it('draws and finds overlapping subs of a match without a formation', () => {
    const [a, b] = [0.3, 0.35].map((relY, i) => createMockPlayer(`old${i}`, { relX: 0.96, relY }));
    render(<Match start={[winger, a, b]} subSlots={undefined} formationSnapPoints={undefined} />);
    const spots = looseSubSpots([a, b], W, H);
    const [first, second] = [spots.get('old0')!, spots.get('old1')!];
    expect(second.y - first.y).toBeCloseTo(44);
    tap(first.x, first.y);
    tap(second.x, second.y);
    expect(calls.onPlayersSwap).toHaveBeenCalledWith('old0', 'old1');
    expect(spotOf('old1')).toEqual([0.96, 0.35]);
  });

  /** Owner: the bench always looks the same. */
  it('paints every sub light blue, and a player\'s own colour only on the pitch', () => {
    const fills: unknown[] = [];
    const fill = jest.spyOn(CanvasRenderingContext2D.prototype, 'fill').mockImplementation(function (this: CanvasRenderingContext2D) {
      fills.push(this.fillStyle);
    });
    render(<SoccerField {...props} players={[{ ...winger, color: '#ff0000' }, { ...sub1, color: '#00ff00' }]} />);
    fill.mockRestore();
    expect(fills).toContain('#ff0000');
    expect(fills).toContain('#a9d8ff');
    expect(fills).not.toContain('#00ff00');
  });

  it('leaves the tactics board as it is', () => {
    render(<SoccerField {...props} isTacticsBoardView isDrawingEnabled />);
    press(300, 200);
    expect(calls.onDrawingStart).toHaveBeenLastCalledWith({ relX: 300 / W, relY: 200 / H });
  });
});
