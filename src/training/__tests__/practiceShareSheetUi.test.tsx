/**
 * "Jaa" on the Practice Card: one tap makes the files and saves them (polish #6); then share or save again.
 * The rendering itself (canvas, PDF) is mocked: this pins the sheet's flow.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { drill, session } from '../../../tests/fixtures/training';
import PracticeShareSheet from '../PracticeShareSheet';
import type { ShareModel } from '../shareModel';
import type { ShareFiles, ShareKind } from '../sharePractice';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
      const vars = (typeof fallback === 'object' ? fallback : options) ?? {};
      const text = typeof fallback === 'string' ? fallback : key;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
    },
    i18n: { language: 'en' },
  }),
}));
/** The coach's own library: the practice's "Rondo 4v1" was copied from it. */
jest.mock('../useDrills', () => ({
  useCoachSports: () => ({ futsal: false, main: 'soccer' }),
  useDrills: () => ({ drills: [drill({ equipment: [{ type: 'cones', quantity: 6 }, { type: 'bibs', quantity: 4 }] })], isLoading: false, isError: false }),
}));
jest.mock('@/hooks/useModalHardwareBack', () => ({ useModalHardwareBack: jest.fn(), useHardwareBackSubLevel: jest.fn(), useHardwareBackReserve: jest.fn() }));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const file = (name: string) => new File(['x'], name, { type: 'image/png' });
const mockMake = jest.fn<Promise<ShareFiles>, [unknown, ShareKind]>();
const mockDownload = jest.fn();
const mockCanShare = jest.fn(() => false);
const mockShare = jest.fn<Promise<'shared' | 'cancelled'>, [File[], string]>();
jest.mock('../sharePractice', () => ({
  makeShareFiles: (model: unknown, kind: ShareKind) => mockMake(model, kind),
  canShareFiles: () => mockCanShare(),
  shareFiles: (files: File[], title: string) => mockShare(files, title),
  downloadFiles: (files: File[]) => mockDownload(files),
}));

const renderSheet = () =>
  render(
    <PracticeShareSheet
      session={session({ theme: 'Syötöt' })}
      playerName={() => '?'}
      coachName={() => undefined}
      poolIds={[]}
      onClose={jest.fn()}
    />,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockCanShare.mockReturnValue(false);
});

describe('PracticeShareSheet', () => {
  /** @critical Polish #6: one tap on a format makes AND saves the files; "Save again" saves once more. */
  it('one tap makes the images and saves them; Save again downloads again; several images say the browser may ask (T17)', async () => {
    const files = [file('practice-1.png'), file('practice-2.png')];
    mockMake.mockResolvedValue({ kind: 'images', files, bytes: 4096, pages: 2 });
    renderSheet();
    expect(screen.getByTestId('share-hint')).toHaveTextContent('made and saved');
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-make-images'));
    });
    expect(mockMake).toHaveBeenCalledWith(expect.anything(), 'images');
    // Saved with no second tap.
    expect(mockDownload).toHaveBeenCalledTimes(1);
    expect(mockDownload).toHaveBeenCalledWith(files);
    expect(screen.getByTestId('share-ready')).toHaveTextContent('Images saved on this device: 2, 4 kB');
    // No share sheet on this device.
    expect(screen.queryByTestId('share-send')).not.toBeInTheDocument();
    expect(screen.getByTestId('share-save-several')).toHaveTextContent('The PDF is one file.');
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-save'));
    });
    expect(mockDownload).toHaveBeenCalledTimes(2);
  });

  it("the kit list and each harjoite's equipment come from the library drill it was copied from", async () => {
    mockMake.mockResolvedValue({ kind: 'pdf', files: [file('practice.pdf')], bytes: 4096, pages: 3 });
    renderSheet();
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-make-pdf'));
    });
    const model = mockMake.mock.calls[0][0] as ShareModel;
    expect(model.equipment).toEqual(['6 cones', '4 bibs']);
    const rondo = model.sections.flatMap((x) => (x.kind === 'item' ? [x.item] : x.items)).find((i) => i.title === 'Rondo 4v1');
    expect(rondo).toMatchObject({ equipment: ['6 cones', '4 bibs'], category: 'rondo' });
  });

  it('one image or a PDF: no note about several files', async () => {
    mockMake.mockResolvedValue({ kind: 'pdf', files: [file('practice.pdf')], bytes: 2048, pages: 3 });
    renderSheet();
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-make-pdf'));
    });
    expect(screen.getByTestId('share-ready')).toHaveTextContent('PDF saved on this device: 3 pages, 2 kB');
    expect(screen.queryByTestId('share-save-several')).not.toBeInTheDocument();
  });

  it('one image per drill goes to the share sheet; when sharing fails the files are saved instead', async () => {
    const files = [file('01-yleiskuva.png'), file('02-rondo-4v1.png'), file('03-syotot.png')];
    mockMake.mockResolvedValue({ kind: 'images', files, bytes: 9000, pages: 3 });
    mockCanShare.mockReturnValue(true);
    mockShare.mockResolvedValueOnce('shared').mockRejectedValueOnce(new Error('NotAllowedError'));
    renderSheet();
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-make-images'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-send'));
    });
    expect(mockShare).toHaveBeenCalledWith(files, 'Syötöt');
    // Only the save that came with the making.
    expect(mockDownload).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-send'));
    });
    expect(mockDownload).toHaveBeenCalledTimes(2);
    expect(mockDownload).toHaveBeenLastCalledWith(files);
  });

  it('a failure shows the translated message and the formats again', async () => {
    mockMake.mockRejectedValue(new Error('canvas'));
    renderSheet();
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-make-images'));
    });
    expect(screen.getByTestId('share-error')).toHaveTextContent('Could not make the files. Try again.');
    // Nothing was saved.
    expect(mockDownload).not.toHaveBeenCalled();
    expect(screen.getByTestId('share-make-pdf')).toBeEnabled();
  });
});
