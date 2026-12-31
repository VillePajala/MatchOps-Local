/**
 * The one bottom sheet (visual step 11): how it closes (X, tap outside, Escape,
 * the phone's back), where the focus goes, and the owner's choice of the X.
 * @critical
 */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import BottomSheet, { SHEET_CLOSE_BUTTON, sheetShowsClose, type BottomSheetProps } from '../BottomSheet';
import { AndroidBackHistory } from '../../../tests/utils/androidBackHistory';
import { __resetModalHardwareBackForTests, useModalHardwareBack } from '@/hooks/useModalHardwareBack';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, fallback: string) => fallback, i18n: { language: 'fi' } }) }));

let h: AndroidBackHistory;
beforeEach(() => {
  __resetModalHardwareBackForTests();
  h = new AndroidBackHistory().install();
});
afterEach(() => {
  cleanup();
  h.uninstall();
  __resetModalHardwareBackForTests();
});

const sheet = (props: Partial<BottomSheetProps> = {}) => {
  const onClose = jest.fn();
  const ui = (more: Partial<BottomSheetProps> = {}) => (
    <BottomSheet title="Filters" onClose={onClose} layer="modal" phoneBack="modal" testId="sheet" {...props} {...more}>
      <button type="button">Row</button>
    </BottomSheet>
  );
  const view = render(ui());
  return { onClose, rerender: (more: Partial<BottomSheetProps>) => view.rerender(ui(more)) };
};
const closeButton = () => screen.queryByRole('button', { name: 'Close' });

describe('BottomSheet: how it looks', () => {
  it('a named dialog on its rung, without a blur, with the footer outside the scrolling body', () => {
    sheet({ layer: 'takeover', bodyTestId: 'body', footer: <button type="button">Done</button>, subtitle: <p>For U12</p> });
    expect(screen.getByRole('dialog', { name: 'Filters' })).toHaveClass('s1-sheet', 'rounded-t-[24px]');
    expect(screen.getByTestId('sheet')).toHaveClass('z-[80]');
    expect(screen.getByTestId('sheet').className).not.toMatch(/blur/);
    expect(screen.getByTestId('body')).toHaveClass('overflow-y-auto');
    expect(screen.getByTestId('body')).toContainElement(screen.getByRole('button', { name: 'Row' }));
    expect(screen.getByTestId('body')).not.toContainElement(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByTestId('body')).not.toContainElement(screen.getByText('For U12'));
  });
});

describe('BottomSheet: a long title', () => {
  it('a very long word gets places to break, and the name stays plain; a shorter one stays whole', () => {
    sheet({ title: 'Lisää harjoitustapahtumaan' });
    expect(screen.getByRole('dialog', { name: 'Lisää harjoitustapahtumaan' }).querySelector('h2')!.textContent).toContain('\u00AD');
    cleanup();
    sheet({ title: 'Mihin muutos tallennetaan?' });
    expect(screen.getByRole('dialog').querySelector('h2')!.textContent).toBe('Mihin muutos tallennetaan?');
  });
});

describe("BottomSheet: the owner's choice of the X", () => {
  it('"always" gives every sheet an X; "asToday" only the sheets that had one', () => {
    expect(sheetShowsClose('always', false)).toBe(true);
    expect(sheetShowsClose('always', true)).toBe(true);
    expect(sheetShowsClose('asToday', false)).toBe(true);
    expect(sheetShowsClose('asToday', true)).toBe(false);
  });

  it.each([
    ['always', true, true],
    ['always', false, true],
    ['asToday', true, false],
    ['asToday', false, true],
  ] as const)('rendered: %s, no X today = %s: X = %s', (closeButtonRule, noCloseToday, shown) => {
    sheet({ closeButtonRule, noCloseToday });
    expect(!!closeButton()).toBe(shown);
  });

  it('without the prop a sheet follows the constant', () => {
    sheet({ noCloseToday: true });
    expect(!!closeButton()).toBe(sheetShowsClose(SHEET_CLOSE_BUTTON, true));
  });

  it('a sheet without an X still closes with back and Escape, and takes the focus itself', async () => {
    const { onClose } = sheet({ closeButtonRule: 'asToday', noCloseToday: true, initialFocus: 'close' });
    expect(screen.getByRole('dialog')).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    await h.userBack();
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('BottomSheet: closing', () => {
  it('the X, a tap outside and Escape close it; a tap inside does not', () => {
    const { onClose } = sheet();
    fireEvent.click(screen.getByRole('dialog'));
    fireEvent.click(screen.getByRole('button', { name: 'Row' }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(closeButton()!);
    fireEvent.click(screen.getByTestId('sheet'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('closeOnTapOutside and closeOnEscape switched off: neither closes it', () => {
    const { onClose } = sheet({ closeOnTapOutside: false, closeOnEscape: false });
    fireEvent.click(screen.getByTestId('sheet'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('busy: the X is disabled and the dialog says so', () => {
    const { rerender } = sheet({ busy: true });
    expect(closeButton()).toBeDisabled();
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-busy', 'true');
    rerender({ busy: false });
    expect(closeButton()).toBeEnabled();
    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-busy');
  });
});

describe("BottomSheet: the phone's back", () => {
  /** A page that is a surface of its own, with the sheet over it. */
  function Host({ onPageClose, phoneBack }: { onPageClose: () => void; phoneBack: BottomSheetProps['phoneBack'] }) {
    const [open, setOpen] = React.useState(false);
    useModalHardwareBack(true, onPageClose);
    useModalHardwareBack(open && phoneBack === 'host', () => setOpen(false));
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        {open && (
          <BottomSheet title="Filters" onClose={() => setOpen(false)} layer="modal" phoneBack={phoneBack}>
            <span />
          </BottomSheet>
        )}
      </>
    );
  }

  it.each(['modal', 'subLevel', 'host'] as const)('%s: back closes the sheet only, the next back the page under it', async (phoneBack) => {
    const onPageClose = jest.fn();
    render(<Host onPageClose={onPageClose} phoneBack={phoneBack} />);
    await h.tap(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await h.userBack();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onPageClose).not.toHaveBeenCalled();
    await h.userBack();
    expect(onPageClose).toHaveBeenCalledTimes(1);
    expect(h.exited).toBe(false);
  });

  it("'host' registers nothing itself", async () => {
    const { onClose } = sheet({ phoneBack: 'host' });
    await h.userBack();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('BottomSheet: focus', () => {
  function Opener(props: Partial<BottomSheetProps>) {
    const [open, setOpen] = React.useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        {open && (
          <BottomSheet title="Filters" onClose={() => setOpen(false)} layer="modal" phoneBack="modal" {...props}>
            <button type="button">Row</button>
          </BottomSheet>
        )}
      </>
    );
  }
  const openIt = (props: Partial<BottomSheetProps>) => {
    render(<Opener {...props} />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    return opener;
  };

  it('by default it is left where it was', () => {
    const opener = openIt({});
    expect(opener).toHaveFocus();
  });

  it("initialFocus: the X or the sheet; returnFocus gives it back", () => {
    const opener = openIt({ initialFocus: 'sheet', returnFocus: true });
    expect(screen.getByRole('dialog')).toHaveFocus();
    fireEvent.click(closeButton()!);
    expect(opener).toHaveFocus();
    cleanup();
    openIt({ initialFocus: 'close' });
    expect(closeButton()).toHaveFocus();
  });

  it('trapFocus: Tab goes round inside the sheet', () => {
    openIt({ initialFocus: 'close', trapFocus: true });
    screen.getByRole('button', { name: 'Row' }).focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(closeButton()).toHaveFocus();
  });
});
