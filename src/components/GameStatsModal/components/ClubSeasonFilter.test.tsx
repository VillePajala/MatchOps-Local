import { fireEvent, render, screen } from '@testing-library/react';
import { ClubSeasonFilter } from './ClubSeasonFilter';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }) }));

describe('ClubSeasonFilter', () => {
  it('can be used at once, before the coach has set a season start', () => {
    const onChange = jest.fn();
    render(<ClubSeasonFilter id="f" selectedSeason="all" onChange={onChange} seasons={['26/27', '25/26']} isLoading={false} onOpenSettings={jest.fn()} />);
    const select = screen.getByRole('combobox');
    expect(select).toBeEnabled();
    fireEvent.change(select, { target: { value: '25/26' } });
    expect(onChange).toHaveBeenCalledWith('25/26');
  });
});
