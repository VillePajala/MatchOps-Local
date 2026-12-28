/**
 * @jest-environment jsdom
 * @critical - on a phone the keyboard covers the lower half of the form. The
 * address suggestions hung under it, so the coach never saw that there was
 * anything to pick.
 *
 * jsdom has no layout, so the form's geometry is laid out by hand here: a
 * scrolling form from y = 100 to 800 with the field 500 px down in it.
 */
import React from 'react';
import { render, screen, act, waitFor, fireEvent } from '@testing-library/react';
import VenueInput from '@/components/VenueInput';
import { searchVenues } from '@/utils/venueSearch';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_k: string, d?: string) => d ?? _k }),
}));
jest.mock('@/utils/venueSearch', () => ({
  ...jest.requireActual('@/utils/venueSearch'),
  searchVenues: jest.fn(),
}));

const FORM = { top: 100, bottom: 800 };
const FIELD_TOP = 500;
const FIELD_HEIGHT = 80;
const ROW = 44;
/** How far the form can scroll without help; the spacer adds to it. */
let scrollRoom = 1000;
let scrollTop = 0;

const rect = (top: number, bottom: number) =>
  ({ top, bottom, left: 0, right: 360, width: 360, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
const spacer = () => document.querySelector<HTMLElement>('div[aria-hidden="true"][style*="height"]');
const maxScroll = () => scrollRoom + (parseFloat(spacer()?.style.height ?? '0') || 0);

class FakeViewport extends EventTarget {
  height = 800;
  offsetTop = 0;
  keyboard(height: number) {
    this.height = 800 - height;
    this.dispatchEvent(new Event('resize'));
  }
}
let viewport: FakeViewport;

const suggestions = Array.from({ length: 5 }, (_, i) => ({
  key: `s${i}`, name: `Koulukatu ${i + 1}`, context: '', town: 'Kirkonkylä', address: `Koulukatu ${i + 1}`, latitude: 61, longitude: 28,
}));
const knownVenues = Array.from({ length: 5 }, (_, i) => ({ name: `Kenttä ${i + 1}`, address: `Kenttäkatu ${i + 1}`, timesUsed: 1, lastUsed: '2026-06-01' }));

type Selection = Parameters<React.ComponentProps<typeof VenueInput>['onChange']>[0];
const Host = () => {
  const [v, setV] = React.useState<Selection>({ name: '' });
  return (
    <div data-testid="form" style={{ overflowY: 'auto' }}>
      <VenueInput id="loc" value={v.name} address={v.address} latitude={v.latitude} longitude={v.longitude} hasCoordinates={v.latitude !== undefined} knownVenues={knownVenues} onChange={setV} />
    </div>
  );
};

/** The list's place on the screen, as the coach sees it. */
const listTop = () => FIELD_TOP + FIELD_HEIGHT - scrollTop;
const listBottom = () => listTop() + Math.min(5 * ROW, parseFloat(screen.getByRole('listbox').style.maxHeight));

beforeEach(() => {
  scrollRoom = 1000;
  scrollTop = 0;
  viewport = new FakeViewport();
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  (searchVenues as jest.Mock).mockReset().mockResolvedValue(suggestions);
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box(this: HTMLElement) {
    if (this.dataset.testid === 'form') return rect(FORM.top, FORM.bottom);
    if (this.getAttribute('role') === 'listbox') return rect(listTop(), listBottom());
    return rect(FIELD_TOP - scrollTop, FIELD_TOP + FIELD_HEIGHT - scrollTop);
  });
  jest.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(5 * ROW);
  jest.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(() => scrollTop);
  jest.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation((value: number) => {
    scrollTop = Math.max(0, Math.min(value, maxScroll()));
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(window, 'visualViewport');
});

const openAddressList = async () => {
  fireEvent.focus(screen.getByLabelText(/Street address/));
  fireEvent.change(screen.getByLabelText(/Street address/), { target: { value: 'Koulukatu' } });
  await waitFor(() => expect(screen.getByRole('listbox')).toBeInTheDocument(), { timeout: 3000 });
};

describe('VenueInput above the keyboard', () => {
  it('leaves the form alone when the list fits', async () => {
    viewport.height = 1000;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 });
    FORM.bottom = 1000;
    render(<Host />);
    await openAddressList();
    expect(scrollTop).toBe(0);
    expect(spacer()).toBeNull();
    FORM.bottom = 800;
  });

  it('scrolls the address field up so the whole list shows above the keyboard', async () => {
    render(<Host />);
    act(() => viewport.keyboard(350));
    await openAddressList();
    expect(scrollTop).toBeGreaterThan(0);
    expect(listBottom()).toBeLessThanOrEqual(450);
    // The field itself is still in view.
    expect(FIELD_TOP - scrollTop).toBeGreaterThanOrEqual(FORM.top);
  });

  it('brings a field that was partly above the view back down', () => {
    scrollTop = 440; // the field starts 40 px above the form's visible top
    render(<Host />);
    fireEvent.focus(screen.getByLabelText(/Venue name/));
    expect(FIELD_TOP - scrollTop).toBeGreaterThanOrEqual(FORM.top);
  });

  it('does the same when the keyboard comes up after the list', async () => {
    render(<Host />);
    await openAddressList();
    act(() => viewport.keyboard(350));
    expect(listBottom()).toBeLessThanOrEqual(450);
  });

  it('caps the list to what is visible when there is too little room for all of it', async () => {
    render(<Host />);
    act(() => viewport.keyboard(500));
    await openAddressList();
    const cap = parseFloat(screen.getByRole('listbox').style.maxHeight);
    expect(cap).toBeLessThan(5 * ROW);
    expect(cap).toBeGreaterThanOrEqual(2 * ROW);
    expect(listTop() + cap).toBeLessThanOrEqual(300);
    expect(screen.getByRole('listbox')).toHaveClass('overflow-y-auto');
  });

  it('makes room to scroll when the field is at the end of the form, and only while the list is open', async () => {
    scrollRoom = 40;
    render(<Host />);
    act(() => viewport.keyboard(350));
    await openAddressList();
    expect(spacer()).not.toBeNull();
    expect(listBottom()).toBeLessThanOrEqual(450);
    fireEvent.mouseDown(screen.getByRole('button', { name: /Koulukatu 1/ }));
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(spacer()).toBeNull();
  });

  it('keeps "your venues" above the keyboard too', () => {
    render(<Host />);
    act(() => viewport.keyboard(350));
    fireEvent.focus(screen.getByLabelText(/Venue name/));
    expect(screen.getByRole('listbox')).toHaveTextContent('Your venues');
    expect(listBottom()).toBeLessThanOrEqual(450);
  });
});
