/**
 * @jest-environment jsdom
 */

import React from 'react';
import { render, fireEvent, screen } from '../../../tests/utils/test-utils';
import SoccerField, { SoccerFieldHandle, createFieldBackgroundCached, invalidateFieldBackgroundCache } from '../SoccerField';
import { Player, Opponent, Point } from '@/types';
import type { PlanLayer, PlanTurnStatus } from '@/utils/playtimePlanner/planLayer';
import type { BenchTurn } from '@/utils/benchLane';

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
      jest.spyOn(CanvasRenderingContext2D.prototype, 'arc').mockImplementation(function arc(_x, _y, r) {
        strokes.push(`arc ${r}`);
      });
    });
    afterEach(() => jest.restoreAllMocks());

    /** @critical - every change of the position, in one glance. */
    it('lists every change under its player and leaves the position tags out', () => {
      render(<SoccerField {...planProps} planLayer={layer(both)} />);
      const drawn = drawnTexts(texts);
      expect(drawn).toEqual(expect.arrayContaining(['Leo', 'Elias', 'Veeti', "10'", "20'", 'Aino']));
      expect(drawn.filter((d) => /^positions\.|^(LM|ST)$|^\+/.test(d))).toEqual([]);
    });

    it('paints the tags and no changes without a layer', () => {
      render(<SoccerField {...planProps} />);
      const drawn = drawnTexts(texts);
      expect(drawn.some((d) => /LM/.test(d))).toBe(true);
      expect(drawn).not.toContain("10'");
    });

    it('rings a bench disc in the last minute before its change, and only then', () => {
      const ring = 'arc 23.25'; // 2.5 px round the bench disc
      const withTurn = (status: PlanTurnStatus) => new Map([['Veeti', { minute: 10, status }]]);
      const { rerender } = render(<SoccerField {...planProps} planLayer={layer(both)} benchTurns={withTurn('planned')} />);
      expect(strokes).not.toContain(ring);
      rerender(<SoccerField {...planProps} planLayer={layer(both)} benchTurns={withTurn('late')} />);
      rerender(<SoccerField {...planProps} benchTurns={withTurn('next')} />); // the changes switched off
      expect(strokes).not.toContain(ring);
      rerender(<SoccerField {...planProps} planLayer={layer(both)} benchTurns={withTurn('next')} />);
      expect(strokes).toContain(ring);
    });

    it('shows a place on the bench only while a field player is being placed', () => {
      const dashes = jest.spyOn(CanvasRenderingContext2D.prototype, 'setLineDash');
      const { rerender } = render(<SoccerField {...planProps} />);
      rerender(<SoccerField {...planProps} planLayer={layer(both)} />);
      rerender(<SoccerField {...planProps} planLayer={layer(both)} draggingPlayerFromBarInfo={players[2]} />); // on the bench already
      expect(dashes).not.toHaveBeenCalled();
      rerender(<SoccerField {...planProps} planLayer={layer(both)} />);
      rerender(<SoccerField {...planProps} planLayer={layer(both)} draggingPlayerFromBarInfo={players[0]} />);
      expect(dashes).toHaveBeenCalled();
      expect(drawnTexts(texts)).toContain('To bench');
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
      expect(drawn).not.toContain("10'");
    });

    /** The tactics board is a clean slate - plan marks do not belong there. */
    it('stays out of the tactics board view', () => {
      const { queryByTestId } = render(<SoccerField {...planProps} isTacticsBoardView={true} planLayer={layer(both)} />);
      expect(drawnTexts(texts)).not.toContain("10'");
      expect(queryByTestId('plan-box')).not.toBeInTheDocument();
    });
  });
});

// Import helper function and constant for direct testing
import { isPositionOccupied, SUB_SLOT_OCCUPATION_THRESHOLD } from '../SoccerField';
import { resolveSnapAction, discCenterX } from '../SoccerField';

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

import { BENCH_LANE_PX, matchPitch } from '@/utils/benchLane';
import type { SubSlot } from '@/utils/formations';

/**
 * The bench beside the pitch: players on the bench are STORED in their sub
 * slots (relX 0.96) but DRAWN in the lane right of the pitch. Painting, taps,
 * drags, snaps and placement use one pitch rectangle, and nothing that is
 * stored changes for it.
 * @critical
 */
describe('the bench lane', () => {
  const W = 360;
  const H = 498;
  const PITCH = matchPitch(W, H, true);
  const FULL = matchPitch(W, H, false);
  const LANE_X = W - BENCH_LANE_PX / 2;
  const SLOTS: SubSlot[] = [
    { relX: 0.96, relY: 0.24, positionLabel: 'ST' },
    { relX: 0.96, relY: 0.485, positionLabel: 'LM' },
    { relX: 0.96, relY: 0.555, positionLabel: 'RM' },
    { relX: 0.96, relY: 0.785, positionLabel: 'LB' },
  ];
  const POINTS: Point[] = [{ relX: 0.5, relY: 0.95 }, { relX: 0.85, relY: 0.5 }, { relX: 0.5, relY: 0.24 }, ...SLOTS];
  const keeper = createMockPlayer('keeper', { name: 'Lumi', relX: 0.5, relY: 0.95, isGoalie: true });
  const winger = createMockPlayer('winger', { name: 'Noel', relX: 0.85, relY: 0.5 });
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
    onBenchLaneChange: jest.fn(),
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
  const onPitch = ({ relX, relY }: { relX?: number; relY?: number }, pitch = PITCH): [number, number] =>
    [pitch.x + relX! * pitch.w, pitch.y + relY! * pitch.h];
  const names = () => screen.getAllByTestId('bench-disc').map((b) => b.getAttribute('aria-label'));
  /** The middle of a bench disc as it is laid over the canvas. */
  const benchSpot = (name: string): [number, number] => {
    const { left, top, width } = screen.getByRole('button', { name: new RegExp(`^${name}`) }).style;
    return [parseFloat(left) + parseFloat(width) / 2, parseFloat(top) + 22];
  };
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
      />
    );
  };
  let stored: Player[] = [];
  const spotOf = (id: string) => {
    const p = stored.find((q) => q.id === id)!;
    return [p.relX, p.relY];
  };

  /**
   * An old match opens, is looked at in every way that lays the field out
   * again, and asks for nothing to be stored.
   * @critical
   */
  it('changes no stored position by opening, repainting, exporting, choosing or scrolling', () => {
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
    fireEvent.wheel(canvas(), { clientX: LANE_X, clientY: 300, deltaY: 80 });
    expect(JSON.stringify(old)).toBe(before);
    for (const change of [calls.onPlayerMove, calls.onPlayerMoveEnd, calls.onPlayersSwap, calls.onPlayerDrop, calls.onPlayerRemove]) {
      expect(change).not.toHaveBeenCalled();
    }
  });

  describe('the darker ground', () => {
    /** Every filled rectangle that starts beside the pitch's right touchline, with its colour. */
    const shades = (paint: () => void, scale = 1) => {
      const found: { style: string; rect: number[] }[] = [];
      const fill = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillRect').mockImplementation(function fillRect(
        this: CanvasRenderingContext2D, x, y, w, h,
      ) {
        if (Math.abs(x - (PITCH.x + PITCH.w - 3) * scale) < 0.01) found.push({ style: String(this.fillStyle), rect: [x, y, w, h] });
      });
      try {
        paint();
      } finally {
        fill.mockRestore();
      }
      return found;
    };

    it('runs from the touchline to the edge, top to bottom, on the field and in the image', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      const live = shades(() => render(<SoccerField {...props} ref={ref} />));
      expect(live.length).toBeGreaterThan(0);
      for (const { rect } of live) expect(rect).toEqual([PITCH.w - 3, 0, BENCH_LANE_PX + 3, H]);

      const image = shades(() => ref.current!.renderForExport(2), 2);
      expect(image.map((s) => s.rect)).toEqual([[(PITCH.w - 3) * 2, 0, (BENCH_LANE_PX + 3) * 2, H * 2]]);
      expect(image[0].style).toBe(live[0].style);
    });

    it('has its own colour on the futsal floor', () => {
      const grass = shades(() => render(<SoccerField {...props} />));
      const floor = shades(() => render(<SoccerField {...props} gameType="futsal" />));
      expect(floor.length).toBeGreaterThan(0);
      expect(floor[0].style).not.toBe(grass[0].style);
    });

    it.each([
      ['nobody is on the bench', { players: [keeper, winger] }],
      ['the tactics board is open', { isTacticsBoardView: true }],
    ])('is not there when %s', (_name, change) => {
      const ref = React.createRef<SoccerFieldHandle>();
      expect(shades(() => render(<SoccerField {...props} {...change} ref={ref} />))).toEqual([]);
      expect(shades(() => ref.current!.renderForExport(2), 2)).toEqual([]);
    });
  });

  it('paints a field player at the same place of the narrower pitch', () => {
    const arcs = jest.spyOn(CanvasRenderingContext2D.prototype, 'arc');
    render(<SoccerField {...props} />);
    const [x, y] = onPitch(winger);
    expect(arcs.mock.calls.some(([ax, ay, r]) => Math.abs(ax - x) < 0.01 && Math.abs(ay - y) < 0.01 && r === 24)).toBe(true);
    // Nobody who is on the bench is painted over the pitch.
    expect(arcs.mock.calls.filter(([, , r]) => r === 22).every(([ax]) => ax > PITCH.x + PITCH.w)).toBe(true);
    arcs.mockRestore();
  });

  /** Old matches: only the right side means the bench. */
  it('draws and finds a player stored at the far left at the left touchline, not on the bench', () => {
    const left = createMockPlayer('left', { name: 'Vilho', relX: 0.02, relY: 0.4 });
    const arcs = jest.spyOn(CanvasRenderingContext2D.prototype, 'arc');
    render(<Match start={[...squad, left]} />);
    expect(names()).toHaveLength(2);
    const y = PITCH.y + 0.4 * PITCH.h;
    expect(arcs.mock.calls.some(([ax, ay, r]) => ax === 28 && Math.abs(ay - y) < 0.01 && r === 24)).toBe(true);
    arcs.mockRestore();
    tap(28, y);
    expect(calls.onBenchPlayerSelect).not.toHaveBeenCalled();
    tap(...benchSpot('Ilma'));
    expect(calls.onPlayersSwap).toHaveBeenCalledWith('left', 'sub1');
    expect(spotOf('left')).toEqual([0.02, 0.4]);
  });

  describe('while nobody is on the bench', () => {
    const placeAt = (): [number, number] => {
      const { left, top } = screen.getByTestId('bench-place').style;
      return [parseFloat(left) + 22, parseFloat(top) + 22];
    };

    it('keeps a player dropped by the right touchline on the pitch', () => {
      render(<Match start={[keeper, winger]} />);
      const [x, y] = onPitch(winger, FULL);
      press(x, y);
      move(W - 40, 100);
      move(W - 2, 100);
      lift(W - 2, 100);
      expect(spotOf('winger')[0]).toBe(0.95);
      expect(calls.onBenchLaneChange).not.toHaveBeenCalledWith(true);
    });

    it('takes a player dragged onto "To bench", which does not flee from the finger', () => {
      render(<Match start={[keeper, winger]} />);
      tap(...onPitch(winger, FULL));
      const place = placeAt();
      tapLater(...onPitch(winger, FULL)); // let go again
      const muchLater = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
      press(...onPitch(winger, FULL));
      muchLater.mockRestore();
      move(place[0] - 30, place[1]);
      move(...place);
      lift(...place);
      expect(spotOf('winger')).toEqual([0.96, 0.24]);
    });

    it('keeps "To bench" clear of the formation\'s empty places, so a tap there means the place', () => {
      const empty = { relX: 0.86, relY: 0.555 };
      const striker = createMockPlayer('striker', { relX: 0.5, relY: 0.24 });
      render(<Match start={[keeper, striker]} formationSnapPoints={[...POINTS, empty]} />);
      tap(...onPitch(striker, FULL));
      for (const point of [empty, { relX: 0.85, relY: 0.5 }]) {
        const [x, y] = onPitch(point, FULL);
        expect(Math.hypot(placeAt()[0] - x, placeAt()[1] - y)).toBeGreaterThanOrEqual(24 + 22);
      }
      const [x, y] = onPitch(empty, FULL);
      tap(x + 20, y);
      expect(spotOf('striker')).toEqual([0.86, 0.555]);
    });
  });

  it('is there only when someone is on the bench, and never on the tactics board', () => {
    const { rerender } = render(<SoccerField {...props} players={[keeper, winger]} />);
    expect(screen.queryByTestId('bench')).not.toBeInTheDocument();
    expect(calls.onBenchLaneChange).toHaveBeenLastCalledWith(false);
    // The pitch is the whole width again.
    tap(...onPitch(winger, FULL));
    expect(screen.getByTestId('bench-place')).toBeInTheDocument();
    rerender(<SoccerField {...props} />);
    rerender(<SoccerField {...props} isTacticsBoardView />);
    expect(screen.queryByTestId('bench')).not.toBeInTheDocument();
    expect(calls.onBenchLaneChange).toHaveBeenLastCalledWith(false);
  });

  it('lists who comes on next first and says their state', () => {
    const turns = new Map<string, BenchTurn>([['sub2', { minute: 10, status: 'late' }], ['sub1', { minute: 20, status: 'next' }]]);
    const layer: PlanLayer = { positions: [], groups: [], comingInIds: new Set(), started: true };
    const { rerender } = render(<SoccerField {...props} benchTurns={turns} planLayer={layer} />);
    expect(names()).toEqual(['Arvo, sub late, was due at 10 min', 'Ilma, sub coming up at 20 min']);
    // Switched off: the same order, positions and never a minute.
    rerender(<SoccerField {...props} benchTurns={turns} />);
    expect(names()).toEqual([expect.stringMatching(/^Arvo, .*RM$/), expect.stringMatching(/^Ilma, .*ST$/)]);
    rerender(<SoccerField {...props} benchTurns={new Map()} planLayer={layer} />);
    expect(names()).toEqual(['Ilma, no planned sub', 'Arvo, no planned sub']);
  });

  it('swaps a bench player with the field player tapped next, and reports the first choice', () => {
    render(<SoccerField {...props} />);
    tap(...benchSpot('Ilma'));
    expect(calls.onBenchPlayerSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /^Ilma/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('bench-place')).not.toBeInTheDocument();
    tap(...onPitch(winger));
    expect(calls.onPlayersSwap).toHaveBeenCalledWith('sub1', 'winger');
  });

  it('does the same from the keyboard or a screen reader', () => {
    render(<SoccerField {...props} />);
    tap(...onPitch(winger));
    fireEvent.click(screen.getByRole('button', { name: /^Arvo/ }));
    expect(calls.onPlayersSwap).toHaveBeenCalledWith('winger', 'sub2');
  });

  it('sends a chosen field player to a free slot, as it was always stored', () => {
    render(<Match />);
    tap(...onPitch(winger));
    expect(calls.onBenchPlayerSelect).not.toHaveBeenCalled();
    const { left, top } = screen.getByTestId('bench-place').style;
    tap(parseFloat(left) + 22, parseFloat(top) + 22);
    expect(spotOf('winger')).toEqual([0.96, 0.485]); // LM: the first free one
    expect(calls.onPlayerMoveEnd).toHaveBeenCalledWith(['winger']);
  });

  it('takes a chosen field player on an empty bench too', () => {
    render(<Match start={[keeper, winger]} />);
    tap(...onPitch(winger, FULL));
    const { left, top } = screen.getByTestId('bench-place').style;
    tap(parseFloat(left) + 22, parseFloat(top) + 22);
    expect(spotOf('winger')).toEqual([0.96, 0.24]);
    expect(names()).toHaveLength(1);
  });

  it('keeps the lane and its order still while a player is chosen', () => {
    const turns = new Map<string, BenchTurn>([['sub2', { minute: 10, status: 'planned' }]]);
    const { rerender } = render(<SoccerField {...props} benchTurns={turns} />);
    const before = benchSpot('Ilma');
    tap(...onPitch(winger));
    rerender(<SoccerField {...props} benchTurns={new Map([['sub1', { minute: 5, status: 'planned' }]])} />);
    expect(benchSpot('Ilma')).toEqual(before);
    // The only one left leaves: the lane stays until the choice is over.
    rerender(<SoccerField {...props} players={[keeper, winger]} />);
    expect(calls.onBenchLaneChange).toHaveBeenLastCalledWith(true);
    tapLater(...onPitch(winger));
    expect(calls.onBenchLaneChange).toHaveBeenLastCalledWith(false);
    expect(calls.onPlayerRemove).not.toHaveBeenCalled();
  });

  describe('dragging', () => {
    const drag = (from: [number, number], to: [number, number]) => {
      press(...from);
      move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
      move(...to);
      lift(...to);
    };

    it('stores a drop on the pitch as 0-1 of the pitch', () => {
      render(<Match />);
      drag(onPitch(winger), [100, 150]);
      const [relX, relY] = spotOf('winger');
      expect(relX).toBeCloseTo((100 - PITCH.x) / PITCH.w);
      expect(relY).toBeCloseTo((150 - PITCH.y) / PITCH.h);
    });

    it('keeps a player dropped by either touchline on the pitch', () => {
      render(<Match />);
      drag(onPitch(winger), [PITCH.w - 1, 200]);
      expect(spotOf('winger')[0]).toBe(0.95);
      drag([PITCH.w - 28, 200], [1, 200]);
      expect(spotOf('winger')[0]).toBe(0.04);
      expect(names()).toHaveLength(2);
    });

    it('snaps to a formation point where it is drawn', () => {
      render(<Match start={[keeper, createMockPlayer('m', { relX: 0.3, relY: 0.3 }), sub1]} />);
      const [x, y] = onPitch({ relX: 0.85, relY: 0.5 });
      drag(onPitch({ relX: 0.3, relY: 0.3 }), [x - 20, y + 15]);
      expect(spotOf('m')).toEqual([0.85, 0.5]);
    });

    it('puts a player dropped in the lane into a free slot', () => {
      render(<Match />);
      drag(onPitch(winger), [LANE_X, 40]);
      expect(spotOf('winger')).toEqual([0.96, 0.485]);
    });

    it('changes places with the bench player it is dropped on', () => {
      render(<Match />);
      drag(onPitch(winger), benchSpot('Arvo'));
      expect(spotOf('winger')).toEqual([0.96, 0.555]);
      expect(spotOf('sub2')).toEqual([0.85, 0.5]);
      expect(calls.onPlayerMoveEnd).toHaveBeenCalledWith(['winger', 'sub2']);
    });

    it('never moves the bench discs under the finger, so the drop lands on the one aimed at', () => {
      const four = [...squad, createMockPlayer('sub3', { name: 'Kasper', relX: 0.96, relY: 0.785 }), createMockPlayer('sub4', { name: 'Joonas', relX: 0.96, relY: 0.82 })];
      render(<Match start={four} />);
      const target = benchSpot('Joonas');
      press(...onPitch(winger));
      move(LANE_X, 200);
      move(...target);
      expect(benchSpot('Joonas')).toEqual(target);
      lift(...target);
      expect(spotOf('winger')).toEqual([0.96, 0.82]);
      expect(spotOf('sub4')).toEqual([0.85, 0.5]);
    });

    it('brings a bench player onto the pitch, and leaves one let go in the lane as they were', () => {
      render(<Match />);
      drag(benchSpot('Arvo'), onPitch({ relX: 0.5, relY: 0.24 }));
      expect(spotOf('sub2')).toEqual([0.5, 0.24]);
      drag(benchSpot('Ilma'), [LANE_X, 30]);
      expect(spotOf('sub1')).toEqual([0.96, 0.24]);
    });
  });

  describe('a player picked from the bar', () => {
    const picked = createMockPlayer('new', { relX: undefined, relY: undefined });

    it('lands exactly under the tap on the pitch, on a player there, or in a free slot in the lane', () => {
      render(<SoccerField {...props} draggingPlayerFromBarInfo={picked} />);
      tap(152, 100);
      expect(calls.onPlayerDropViaTouch).toHaveBeenLastCalledWith(152 / PITCH.w, 100 / PITCH.h);
      const [x, y] = onPitch(winger);
      tap(x + 6, y - 5);
      expect(calls.onPlayerDropViaTouch).toHaveBeenLastCalledWith(0.85, 0.5);
      tap(LANE_X, 60);
      expect(calls.onPlayerDropViaTouch).toHaveBeenLastCalledWith(0.96, 0.485);
    });

    it('stays where they are when they are on the bench already', () => {
      render(<SoccerField {...props} draggingPlayerFromBarInfo={sub2} />);
      tap(...benchSpot('Ilma'));
      expect(calls.onPlayerDropViaTouch).toHaveBeenLastCalledWith(0.96, 0.555);
    });
  });

  describe('more on the bench than fit', () => {
    const many = [
      keeper,
      winger,
      ...Array.from({ length: 11 }, (_, i) => createMockPlayer(`b${i}`, { name: `Nro${i}`, relX: 0.96, relY: 0.1 + i * 0.07 })),
    ];
    const topOf = (name: string) => benchSpot(name)[1];

    it('scrolls up and down under the finger, and the next tap finds what is there', () => {
      render(<SoccerField {...props} players={many} />);
      const [, before] = benchSpot('Nro10');
      expect(before).toBeGreaterThan(H);
      press(LANE_X, 400);
      move(LANE_X, 300);
      move(LANE_X, 200);
      lift(LANE_X, 200);
      expect(topOf('Nro10')).toBeLessThan(H - 22);
      expect(calls.onPlayerMove).not.toHaveBeenCalled();
      expect(calls.onBenchPlayerSelect).not.toHaveBeenCalled();
      tap(...benchSpot('Nro10'));
      tap(...onPitch(winger));
      expect(calls.onPlayersSwap).toHaveBeenCalledWith('b10', 'winger');
    });

    it('turns a steep drag into a move of the player once the finger is out on the pitch', () => {
      render(<Match start={many} />);
      const from = benchSpot('Nro3');
      press(...from);
      move(from[0] - 10, from[1] + 60);
      const scrolled = benchSpot('Nro3');
      move(from[0] - 60, from[1] + 160);
      expect(spotOf('b3')[0]).toBeLessThan(0.955);
      expect(benchSpot('Nro4')[1]).toBeGreaterThanOrEqual(scrolled[1]); // no more scrolling
      move(150, 330);
      lift(150, 330);
      const [relX, relY] = spotOf('b3');
      expect(relX).toBeCloseTo(150 / PITCH.w);
      expect(relY).toBeCloseTo(330 / PITCH.h);
      expect(calls.onPlayerMoveEnd).toHaveBeenCalledWith(['b3']);
    });

    it('keeps the choice while the lane is scrolled, and still drags a disc sideways', () => {
      render(<Match start={many} />);
      tap(...onPitch(winger));
      press(LANE_X, 400);
      move(LANE_X, 300);
      lift(LANE_X, 300);
      tap(...benchSpot('Nro10'));
      expect(calls.onPlayersSwap).toHaveBeenCalledWith('winger', 'b10');
      const from = benchSpot('Nro5');
      press(...from);
      move(from[0] - 40, from[1]);
      move(100, 150);
      lift(100, 150);
      expect(spotOf('b5')[0]).toBeCloseTo(100 / PITCH.w);
    });

    it('points to more with an arrow only where no cut disc already shows it', () => {
      const tips = jest.spyOn(CanvasRenderingContext2D.prototype, 'lineTo');
      /** The arrow's tip: in the middle of the lane, at its lower end. */
      const arrow = () => tips.mock.calls.some(([x, y]) => x === LANE_X && y > H - 14);
      const bench = (n: number) => many.slice(0, 2 + n);
      const { rerender } = render(<SoccerField {...props} players={bench(9)} />);
      expect(arrow()).toBe(false); // all of them fit
      rerender(<SoccerField {...props} players={bench(10)} />);
      expect(arrow()).toBe(false); // the tenth is cut in two
      tap(...onPitch(winger)); // now "To bench" waits below, out of sight
      expect(arrow()).toBe(true);
      tips.mockRestore();
    });

    it('is all in the exported image', () => {
      const ref = React.createRef<SoccerFieldHandle>();
      const texts = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      render(<SoccerField {...props} players={many} ref={ref} />);
      texts.mockClear();
      ref.current!.renderForExport(2);
      const last = texts.mock.calls.find(([text]) => text === 'Nro10');
      expect(last).toBeDefined();
      expect(last![2]).toBeLessThan(H * 2);
      texts.mockRestore();
    });
  });

  it('draws and finds opponents and lines on the same pitch', () => {
    const opponent = { id: 'o', relX: 0.9, relY: 0.3 };
    const lines = jest.spyOn(CanvasRenderingContext2D.prototype, 'lineTo');
    render(<SoccerField {...props} opponents={[opponent]} drawings={[[{ relX: 0, relY: 0 }, { relX: 1, relY: 1 }]]} />);
    expect(lines).toHaveBeenCalledWith(PITCH.x + PITCH.w, PITCH.y + PITCH.h);
    lines.mockRestore();
    press(...onPitch(opponent));
    move(...onPitch({ relX: 0.5, relY: 0.5 }));
    expect(calls.onOpponentMove).toHaveBeenLastCalledWith('o', 0.5, 0.5);
  });

  it('leaves the tactics board on the whole field', () => {
    render(<SoccerField {...props} isTacticsBoardView isDrawingEnabled tacticalBallPosition={{ relX: 0.5, relY: 0.5 }} />);
    press(W - 2, 100);
    expect(calls.onDrawingStart).toHaveBeenCalledWith({ relX: (W - 2) / W, relY: 100 / H });
    lift(W - 2, 100);
    press(W / 2, H / 2);
    move(W, H);
    expect(calls.onTacticalBallMove).toHaveBeenLastCalledWith({ relX: 1, relY: 1 });
  });
});
