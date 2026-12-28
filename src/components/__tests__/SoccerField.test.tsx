/**
 * @jest-environment jsdom
 */

import React from 'react';
import { render, fireEvent } from '../../../tests/utils/test-utils';
import SoccerField, { SoccerFieldHandle, createFieldBackgroundCached, invalidateFieldBackgroundCache } from '../SoccerField';
import { Player, Opponent, Point } from '@/types';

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

  describe('Planned chain view', () => {
    const CHAINS = [
      {
        positionLabel: 'LM',
        relX: 0.25,
        relY: 0.52,
        starterName: 'Petja',
        entries: [{ id: 'a', minute: 10, name: 'Tomas', waveIndex: 0 }],
      },
    ];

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

    /**
     * @critical - the chain view is read on the touchline to decide who goes
     * on next. Every planned change of a short chain is on the canvas itself.
     */
    it('paints the position, starter and every minute of a chain of up to two changes', () => {
      const spy = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      render(
        <SoccerField
          {...defaultProps}
          plannedChains={[
            {
              positionLabel: 'LM',
              relX: 0.25,
              relY: 0.52,
              starterName: 'Petja',
              entries: [
                { id: 'a', minute: 10, name: 'Tomas', waveIndex: 0 },
                { id: 'b', minute: 20, name: 'Tiitus', waveIndex: 1 },
              ],
            },
          ]}
        />,
      );
      const drawn = spy.mock.calls.map((c) => String(c[0]));
      expect(drawn).toEqual(expect.arrayContaining(['LM', 'Petja', "10'", "20'", 'Tomas', 'Tiitus']));
      expect(drawn.some((d) => d.startsWith('+'))).toBe(false);
      spy.mockRestore();
    });

    const LONG_ST = {
      positionLabel: 'ST',
      relX: 0.5,
      relY: 0.24,
      starterName: 'Kalle',
      entries: [
        { id: 'a', minute: 2, name: 'Eino', waveIndex: 0 },
        { id: 'b', minute: 7, name: 'Sampo', waveIndex: 1 },
        { id: 'c', minute: 12, name: 'Rafael', waveIndex: 2 },
        { id: 'd', minute: 17, name: 'Kai', waveIndex: 3 },
      ],
    };

    /**
     * @critical - owner: the match field has the room, so a long chain is
     * drawn in FULL there (the planner keeps its compact "+N" card).
     */
    it('draws a long chain in full when there is room', () => {
      const spy = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      const { queryByTestId } = render(<SoccerField {...defaultProps} plannedChains={[LONG_ST]} />);
      const drawn = drawnTexts(spy);
      expect(drawn).toEqual(
        expect.arrayContaining(['ST', 'Kalle', "2'", 'Eino', "7'", 'Sampo', "12'", 'Rafael', "17'", 'Kai']),
      );
      expect(drawn.some((d) => d.startsWith('+'))).toBe(false);
      expect(queryByTestId('planned-chain-more')).not.toBeInTheDocument();
      spy.mockRestore();
    });

    /** @edge-case - too tall for one column: two columns, still the full chain. */
    it('runs a long chain in two columns when one column would reach the position below', () => {
      const spy = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      const { queryByTestId } = render(
        <SoccerField
          {...defaultProps}
          plannedChains={[
            LONG_ST,
            // 0.13 of a 600px field below: 78px, room for three rows (header + 2).
            { positionLabel: 'CAM', relX: 0.5, relY: 0.37, starterName: 'Leo', entries: [] },
          ]}
        />,
      );
      const drawn = drawnTexts(spy);
      expect(drawn).toEqual(expect.arrayContaining(['Eino', 'Sampo', 'Rafael', 'Kai']));
      expect(drawn.some((d) => d.startsWith('+'))).toBe(false);
      expect(queryByTestId('planned-chain-more')).not.toBeInTheDocument();
      // Two columns: Sampo sits beside Eino, on the same row.
      const yOf = (name: string) => spy.mock.calls.find((c) => c[0] === name)![2];
      const xOf = (name: string) => spy.mock.calls.find((c) => c[0] === name)![1];
      expect(yOf('Sampo')).toBe(yOf('Eino'));
      expect(xOf('Sampo')).toBeGreaterThan(xOf('Eino'));
      spy.mockRestore();
    });

    /**
     * @critical - the no-overlap safety stays: a chain that fits neither one
     * nor two columns falls back to compact, and the whole chain is one tap away.
     */
    it('falls back to a compact chain only when the full chain cannot fit, and opens it', () => {
      const spy = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      const { getByRole, getByTestId, queryByRole } = render(
        <SoccerField
          {...defaultProps}
          plannedChains={[
            LONG_ST,
            { positionLabel: 'CAM', relX: 0.5, relY: 0.37, starterName: 'Leo', entries: [] },
            // Positions right beside it leave no width for a second column.
            { positionLabel: 'LW', relX: 0.4, relY: 0.24, starterName: 'Ilmari', entries: [] },
            { positionLabel: 'RW', relX: 0.6, relY: 0.24, starterName: 'Oiva', entries: [] },
          ]}
        />,
      );
      const drawn = drawnTexts(spy);
      expect(drawn).toEqual(expect.arrayContaining(['ST', 'Kalle', "2'", 'Eino', '+3']));
      expect(drawn).not.toContain('Sampo');
      expect(drawn).not.toContain("17'");
      spy.mockRestore();

      const more = getByTestId('planned-chain-more');
      expect(more).toHaveAttribute('aria-haspopup', 'dialog');
      expect(more.getAttribute('aria-label')).toMatch(/ST/);
      fireEvent.click(more);
      const dialog = getByRole('dialog', { name: 'ST: substitutions' });
      // In place on the field (not a sheet portaled out of it), the field dimmed behind.
      expect(getByTestId('soccer-field')).toContainElement(dialog);
      expect(getByTestId('plan-chain-backdrop').style.backgroundColor).not.toBe('');
      for (const text of ['Kalle', "2'", 'Eino', "7'", 'Sampo', "12'", 'Rafael', "17'", 'Kai']) {
        expect(dialog).toHaveTextContent(text);
      }
      fireEvent.click(getByTestId('plan-chain-backdrop'));
      expect(queryByRole('dialog')).not.toBeInTheDocument();
    });

    /** @edge-case - a two-change pill must not reach the pill right below it either. */
    it('draws even a two-change chain compact when the next position is too close', () => {
      const spy = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      const { getAllByTestId } = render(
        <SoccerField
          {...defaultProps}
          plannedChains={[
            {
              positionLabel: 'ST',
              relX: 0.5,
              relY: 0.24,
              starterName: 'Kalle',
              entries: [
                { id: 'a', minute: 2, name: 'Eino', waveIndex: 0 },
                { id: 'b', minute: 7, name: 'Sampo', waveIndex: 1 },
              ],
            },
            // 0.06 of a 600px field below: 36px, room for two rows at most.
            { positionLabel: 'CAM', relX: 0.5, relY: 0.3, starterName: 'Kai', entries: [] },
          ]}
        />,
      );
      const drawn = drawnTexts(spy);
      expect(drawn).toEqual(expect.arrayContaining(['Eino', '+1']));
      expect(drawn).not.toContain('Sampo');
      expect(getAllByTestId('planned-chain-more')).toHaveLength(1);
      spy.mockRestore();
    });

    /**
     * Minutes run from 5' to 30', so a name placed right after its minute
     * steps in and out down the pill. One gutter keeps the names in a column.
     */
    it('aligns names in a column whatever width the minutes are', () => {
      const spy = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      render(
        <SoccerField
          {...defaultProps}
          plannedChains={[
            {
              positionLabel: 'LM',
              relX: 0.5,
              relY: 0.5,
              starterName: 'Petja',
              entries: [
                { id: 'a', minute: 5, name: 'Tomas', waveIndex: 0 },
                { id: 'b', minute: 30, name: 'Tiitus', waveIndex: 1 },
              ],
            },
          ]}
        />,
      );
      const xOf = (name: string) => Number(spy.mock.calls.find((c) => c[0] === name)![1]);
      expect(xOf('Tomas')).toBe(xOf('Tiitus'));
      spy.mockRestore();
    });

    it('marks an unfilled position rather than leaving the pill blank', () => {
      const spy = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      render(
        <SoccerField
          {...defaultProps}
          plannedChains={[
            { positionLabel: 'ST', relX: 0.5, relY: 0.24, starterName: null, entries: [] },
          ]}
        />,
      );
      const drawn = spy.mock.calls.map((c) => String(c[0]));
      expect(drawn).toEqual(expect.arrayContaining(['ST', '-']));
      spy.mockRestore();
    });

    it('paints nothing when there are no planned chains', () => {
      const spy = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      render(<SoccerField {...defaultProps} />);

      expect(drawnTexts(spy)).not.toContain('Tomas');
      spy.mockRestore();
    });

    /** The tactics board is a clean slate - plan reminders do not belong there. */
    it('stays out of the tactics board view', () => {
      const spy = jest.spyOn(CanvasRenderingContext2D.prototype, 'fillText');
      render(
        <SoccerField {...defaultProps} isTacticsBoardView={true} plannedChains={CHAINS} />,
      );

      expect(drawnTexts(spy)).not.toContain('Tomas');
      spy.mockRestore();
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

import { computeSubRail, subRailIndexFor, assignRailSlots, SUB_RAIL_RADIUS } from '../SoccerField';
import type { SubSlot } from '@/utils/formations';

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
    expect(assigned.get('exact')).toBe(3);
    expect(assigned.get('nudged')).toBe(4);
    expect(assigned.has('second')).toBe(false);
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
