/**
 * The restore summary ("Varmuuskopion palautus valmis"): r28 O4 adds Treenit's own drills and
 * practices, 8 tiles in an even grid.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import BackupRestoreResultsModal, { type BackupRestoreResult } from './BackupRestoreResultsModal';

const result = (stats: Partial<BackupRestoreResult['statistics']> = {}): BackupRestoreResult => ({
  success: true,
  statistics: {
    gamesImported: 7,
    playersImported: 14,
    teamsImported: 1,
    seasonsImported: 1,
    tournamentsImported: 0,
    personnelImported: 0,
    drillsImported: 2,
    trainingSessionsImported: 3,
    ...stats,
  },
  warnings: [],
});

const renderModal = (r: BackupRestoreResult) =>
  render(
    <I18nextProvider i18n={i18n}>
      <BackupRestoreResultsModal isOpen onClose={jest.fn()} result={r} />
    </I18nextProvider>,
  );

describe('BackupRestoreResultsModal', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  /** @critical the coach sees that Treenit came back too. */
  it('shows 8 tiles in 2 columns: the six before, then own drills and practices', () => {
    renderModal(result());
    const grid = screen.getByTestId('restore-stat-grid');
    expect(grid.children).toHaveLength(8);
    expect(grid.className).toContain('grid-cols-2');
    expect(grid.className).toContain('md:grid-cols-4');
    expect(screen.getByTestId('restore-stat-drills')).toHaveTextContent('2Drills');
    expect(screen.getByTestId('restore-stat-sessions')).toHaveTextContent('3Practices');
  });

  it('Finnish: the partitive after a number, the nominative for one (like the other tiles)', async () => {
    await i18n.changeLanguage('fi');
    const { unmount } = renderModal(result());
    expect(screen.getByTestId('restore-stat-drills')).toHaveTextContent('2Harjoitetta');
    expect(screen.getByTestId('restore-stat-sessions')).toHaveTextContent('3Treeniä');
    expect(within(screen.getByTestId('restore-stat-grid')).getByText('Ottelua')).toBeInTheDocument();
    unmount();
    renderModal(result({ drillsImported: 1, trainingSessionsImported: 1 }));
    expect(screen.getByTestId('restore-stat-drills')).toHaveTextContent('1Harjoite');
    expect(screen.getByTestId('restore-stat-sessions')).toHaveTextContent('1Treeni');
  });

  it('a schema 1 backup (no Treenit): the tiles say 0', () => {
    renderModal(result({ drillsImported: 0, trainingSessionsImported: 0 }));
    expect(screen.getByTestId('restore-stat-drills')).toHaveTextContent('0Drills');
    expect(screen.getByTestId('restore-stat-sessions')).toHaveTextContent('0Practices');
  });

  /** r33 T17 (owner 2026-12-18): the active-time count is one short line, "Active time: N measurements". */
  it('active time: one line with the count, singular and plural, in both languages', async () => {
    const { unmount } = renderModal(result({ activeTimeRecordsImported: 4 }));
    expect(screen.getByText('Active time: 4 measurements')).toBeInTheDocument();
    unmount();
    const one = renderModal(result({ activeTimeRecordsImported: 1 }));
    expect(screen.getByText('Active time: 1 measurement')).toBeInTheDocument();
    one.unmount();
    await i18n.changeLanguage('fi');
    const fi = renderModal(result({ activeTimeRecordsImported: 4 }));
    expect(screen.getByText('Aktiivinen aika: 4 mittausta')).toBeInTheDocument();
    fi.unmount();
    renderModal(result({ activeTimeRecordsImported: 1 }));
    expect(screen.getByText('Aktiivinen aika: 1 mittaus')).toBeInTheDocument();
  });

  it('no measurements: no active-time line', () => {
    renderModal(result());
    expect(screen.queryByText(/Active time/)).not.toBeInTheDocument();
  });
});
