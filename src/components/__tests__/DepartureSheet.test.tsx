/**
 * @jest-environment jsdom
 * @critical - the departure time is acted on: the sheet's saves must match the
 * old panel's exactly (a blank never saves; opening and closing never turns the
 * estimate into a "measured" drive that then stands for every match there).
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DepartureSheet from '@/components/DepartureSheet';
import type { TravelPlan } from '@/utils/travelPlan';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

const t = ((k: string, d?: string) => d ?? k) as unknown as React.ComponentProps<typeof DepartureSheet>['t'];

const travel = (over: Partial<TravelPlan> = {}): TravelPlan => ({
  departure: '07:39', arriveBy: '08:15', travelMinutes: 41, arrivalBufferMinutes: 45,
  isEstimate: true, distanceKm: 39, departsPreviousDay: false, ...over,
});

const renderSheet = (over: Partial<TravelPlan> = {}) => {
  const onAdjust = jest.fn();
  const onClose = jest.fn();
  render(<DepartureSheet travel={travel(over)} onAdjust={onAdjust} onClose={onClose} t={t} />);
  return { onAdjust, onClose, field: screen.getByLabelText('Drive time') as HTMLInputElement };
};

beforeEach(() => {
  jest.clearAllMocks();
  __resetModalHardwareBackForTests();
});

describe('DepartureSheet', () => {
  it('is a titled dialog with the buffer chips, the drive field and Done', () => {
    const { field } = renderSheet();

    expect(screen.getByRole('dialog', { name: 'Departure' })).toBeInTheDocument();
    expect(screen.getByText('At the ground before kick-off')).toBeInTheDocument();
    for (const m of [30, 45, 60]) expect(screen.getByRole('button', { name: `${m} min` })).toBeInTheDocument();
    expect(field.value).toBe('41');
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('marks the buffer in force and saves a new one on tap', async () => {
    const { onAdjust, onClose } = renderSheet();

    expect(screen.getByRole('button', { name: '45 min' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '30 min' })).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(screen.getByRole('button', { name: '60 min' }));

    expect(onAdjust).toHaveBeenCalledWith({ arrivalBufferMinutes: 60 });
    expect(onClose).not.toHaveBeenCalled();
  });

  describe('the estimate hint', () => {
    it('shows while the drive is an estimate', () => {
      renderSheet({ isEstimate: true });
      expect(screen.getByTestId('departure-sheet-estimate-hint')).toHaveTextContent(/An estimate/);
    });

    it('is gone once the drive is measured', () => {
      renderSheet({ isEstimate: false });
      expect(screen.queryByTestId('departure-sheet-estimate-hint')).toBeNull();
    });
  });

  describe('the drive time', () => {
    it('saves a measured time when the field is left', async () => {
      const { onAdjust, field } = renderSheet();

      await userEvent.clear(field);
      await userEvent.type(field, '36');
      await userEvent.tab();

      expect(onAdjust).toHaveBeenCalledTimes(1);
      expect(onAdjust).toHaveBeenCalledWith({ travelMinutes: 36 });
    });

    it('saves a typed time when Done is tapped, once', async () => {
      const { onAdjust, onClose, field } = renderSheet();

      await userEvent.clear(field);
      await userEvent.type(field, '36');
      await userEvent.click(screen.getByRole('button', { name: 'Done' }));

      expect(onAdjust).toHaveBeenCalledTimes(1);
      expect(onAdjust).toHaveBeenCalledWith({ travelMinutes: 36 });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('saves a typed time when closed with Escape', async () => {
      const { onAdjust, onClose, field } = renderSheet();

      await userEvent.clear(field);
      await userEvent.type(field, '36');
      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });

      expect(onAdjust).toHaveBeenCalledWith({ travelMinutes: 36 });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('changes nothing when the field is left blank', async () => {
      const { onAdjust, onClose, field } = renderSheet();

      await userEvent.clear(field);
      await userEvent.tab();
      await userEvent.click(screen.getByRole('button', { name: 'Done' }));

      expect(onAdjust).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does not save zero or nonsense', async () => {
      const { onAdjust, field } = renderSheet();

      await userEvent.clear(field);
      await userEvent.type(field, '0');
      await userEvent.tab();

      expect(onAdjust).not.toHaveBeenCalled();
    });

    it('does not save a drive past ten hours (a typo)', async () => {
      const { onAdjust, field } = renderSheet();

      await userEvent.clear(field);
      await userEvent.type(field, '5000');
      await userEvent.tab();

      expect(onAdjust).not.toHaveBeenCalled();
    });

    it('saves and closes on Enter', async () => {
      const { onAdjust, onClose, field } = renderSheet();

      await userEvent.clear(field);
      await userEvent.type(field, '36{Enter}');

      expect(onAdjust).toHaveBeenCalledWith({ travelMinutes: 36 });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    /** Opening and closing must not turn the estimate into a measured drive. */
    it('does not confirm the estimate when nothing was typed', async () => {
      const { onAdjust, field } = renderSheet();

      await userEvent.click(field);
      await userEvent.tab();
      await userEvent.click(screen.getByRole('button', { name: 'Done' }));

      expect(onAdjust).not.toHaveBeenCalled();
    });
  });

  describe('closing', () => {
    it('closes on Done', async () => {
      const { onClose } = renderSheet();
      await userEvent.click(screen.getByTestId('departure-sheet-done'));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes on Escape', async () => {
      const { onClose } = renderSheet();
      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes on a backdrop tap, but not on a tap inside the sheet', async () => {
      const { onClose } = renderSheet();

      await userEvent.click(screen.getByText('At the ground before kick-off'));
      expect(onClose).not.toHaveBeenCalled();

      await userEvent.click(screen.getByTestId('departure-sheet-backdrop'));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
