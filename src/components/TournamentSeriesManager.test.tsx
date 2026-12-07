import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TournamentSeriesManager from './TournamentSeriesManager';
import { TournamentSeries } from '@/types';

// Mock i18next
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback: string) => fallback,
  }),
}));

// Mock crypto.randomUUID for deterministic tests
const mockRandomUUID = jest.fn(() => 'test-uuid-1234');
Object.defineProperty(global, 'crypto', {
  value: { randomUUID: mockRandomUUID },
});

describe('TournamentSeriesManager', () => {
  const mockOnSeriesChange = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockRandomUUID.mockReturnValue('test-uuid-1234');
  });

  it('renders empty state with add button', () => {
    render(
      <TournamentSeriesManager
        series={[]}
        onSeriesChange={mockOnSeriesChange}
      />
    );

    expect(screen.getByText('Competition levels')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add level/i })).toBeInTheDocument();
  });

  it('displays existing series as chips', () => {
    const series: TournamentSeries[] = [
      { id: 's1', level: 'Elite' },
      { id: 's2', level: 'Kilpa' },
    ];

    render(
      <TournamentSeriesManager
        series={series}
        onSeriesChange={mockOnSeriesChange}
      />
    );

    expect(screen.getByText('Elite')).toBeInTheDocument();
    expect(screen.getByText('Kilpa')).toBeInTheDocument();
  });

  it('allows removing a series', async () => {
    const series: TournamentSeries[] = [
      { id: 's1', level: 'Elite' },
      { id: 's2', level: 'Kilpa' },
    ];

    render(
      <TournamentSeriesManager
        series={series}
        onSeriesChange={mockOnSeriesChange}
      />
    );

    const removeButtons = screen.getAllByRole('button', { name: /remove level/i });
    fireEvent.click(removeButtons[0]);

    expect(mockOnSeriesChange).toHaveBeenCalledWith([{ id: 's2', level: 'Kilpa' }]);
  });

  /**
   * Review 7.15: removing a level that games or teams use left them pointing at an
   * id that no longer exists. It is refused with the counts, like deleting a
   * tournament in use.
   * @critical
   */
  it('refuses to remove a level in use and says where it is used', () => {
    const series: TournamentSeries[] = [{ id: 's1', level: 'Elite' }, { id: 's2', level: 'Kilpa' }];
    render(
      <TournamentSeriesManager
        series={series}
        onSeriesChange={mockOnSeriesChange}
        seriesUsage={{ s1: { games: 4, teams: 1 } }}
      />
    );
    fireEvent.click(screen.getAllByRole('button', { name: /remove level/i })[0]);
    expect(mockOnSeriesChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('series-in-use')).toBeInTheDocument();

    // An unused level still goes.
    fireEvent.click(screen.getAllByRole('button', { name: /remove level/i })[1]);
    expect(mockOnSeriesChange).toHaveBeenCalledWith([{ id: 's1', level: 'Elite' }]);
  });

  it('a level removed and added back in the same edit keeps its id', async () => {
    const { rerender } = render(
      <TournamentSeriesManager series={[{ id: 's1', level: 'Elite' }]} onSeriesChange={mockOnSeriesChange} />
    );
    fireEvent.click(screen.getByRole('button', { name: /remove level/i }));
    expect(mockOnSeriesChange).toHaveBeenLastCalledWith([]);
    rerender(<TournamentSeriesManager series={[]} onSeriesChange={mockOnSeriesChange} />);

    fireEvent.click(screen.getByRole('button', { name: /add level/i }));
    fireEvent.change(screen.getByRole('combobox', { name: /select the new level/i }), { target: { value: 'Elite' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm add level/i }));
    await waitFor(() => expect(mockOnSeriesChange).toHaveBeenLastCalledWith([{ id: 's1', level: 'Elite' }]));
  });

  it('a level removed and added back in the same edit keeps its team list', async () => {
    const { rerender } = render(
      <TournamentSeriesManager series={[{ id: 's1', level: 'Elite', opponents: ['HJK'] }]} onSeriesChange={mockOnSeriesChange} />
    );
    fireEvent.click(screen.getByRole('button', { name: /remove level/i }));
    rerender(<TournamentSeriesManager series={[]} onSeriesChange={mockOnSeriesChange} />);

    fireEvent.click(screen.getByRole('button', { name: /add level/i }));
    fireEvent.change(screen.getByRole('combobox', { name: /select the new level/i }), { target: { value: 'Elite' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm add level/i }));
    await waitFor(() =>
      expect(mockOnSeriesChange).toHaveBeenLastCalledWith([{ id: 's1', level: 'Elite', opponents: ['HJK'] }]),
    );
  });

  it('shows add series UI when clicking add button', async () => {
    render(
      <TournamentSeriesManager
        series={[]}
        onSeriesChange={mockOnSeriesChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /add level/i }));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /select the new level/i })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /confirm add level/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
  });

  it('allows adding a new series', async () => {
    render(
      <TournamentSeriesManager
        series={[]}
        onSeriesChange={mockOnSeriesChange}
      />
    );

    // Click add button
    fireEvent.click(screen.getByRole('button', { name: /add level/i }));

    // Select a level
    const select = screen.getByRole('combobox', { name: /select the new level/i });
    fireEvent.change(select, { target: { value: 'Elite' } });

    // Confirm add
    fireEvent.click(screen.getByRole('button', { name: /confirm add level/i }));

    await waitFor(() => {
      expect(mockOnSeriesChange).toHaveBeenCalled();
    });

    const call = mockOnSeriesChange.mock.calls[0][0];
    expect(call).toHaveLength(1);
    expect(call[0].level).toBe('Elite');
    expect(call[0].id).toContain('series_');
  });

  it('cancels adding series when cancel is clicked', async () => {
    render(
      <TournamentSeriesManager
        series={[]}
        onSeriesChange={mockOnSeriesChange}
      />
    );

    // Click add button
    fireEvent.click(screen.getByRole('button', { name: /add level/i }));

    // Click cancel
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /add level/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(mockOnSeriesChange).not.toHaveBeenCalled();
  });

  it('disables add button when all levels are used', () => {
    // All 4 levels used (Elite, Kilpa, Haaste, Harraste)
    const series: TournamentSeries[] = [
      { id: 's1', level: 'Elite' },
      { id: 's2', level: 'Kilpa' },
      { id: 's3', level: 'Haaste' },
      { id: 's4', level: 'Harraste' },
    ];

    render(
      <TournamentSeriesManager
        series={series}
        onSeriesChange={mockOnSeriesChange}
      />
    );

    expect(screen.getByRole('button', { name: /add level/i })).toBeDisabled();
  });

  it('disables already-used levels in dropdown', async () => {
    const series: TournamentSeries[] = [
      { id: 's1', level: 'Elite' },
    ];

    render(
      <TournamentSeriesManager
        series={series}
        onSeriesChange={mockOnSeriesChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /add level/i }));

    const select = screen.getByRole('combobox', { name: /select the new level/i });
    const eliteOption = select.querySelector('option[value="Elite"]') as HTMLOptionElement;

    expect(eliteOption).toBeDisabled();
  });

  it('disables confirm button when no level selected', async () => {
    render(
      <TournamentSeriesManager
        series={[]}
        onSeriesChange={mockOnSeriesChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /add level/i }));

    expect(screen.getByRole('button', { name: /confirm add level/i })).toBeDisabled();
  });
});
