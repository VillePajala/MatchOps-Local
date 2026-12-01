import { downloadBlob, BLOB_URL_REVOKE_DELAY_MS } from './downloadBlob';

/**
 * iOS Safari reads a download's blob after the click - sometimes only once its
 * prompt is answered. Revoking the URL straight away failed those downloads
 * with "WebKitBlobResource error 1".
 * @critical
 */
describe('downloadBlob', () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let clickSpy: jest.SpyInstance;
  const clicked: { href: string; download: string; attached: boolean }[] = [];

  beforeEach(() => {
    jest.useFakeTimers();
    clicked.length = 0;
    URL.createObjectURL = jest.fn(() => 'blob:mock/1');
    URL.revokeObjectURL = jest.fn();
    clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicked.push({ href: this.href, download: this.download, attached: document.body.contains(this) });
      });
  });

  afterEach(() => {
    jest.useRealTimers();
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    clickSpy.mockRestore();
  });

  it('clicks an attached link with the file name, then removes it', () => {
    const blob = new Blob(['{}'], { type: 'application/json' });
    downloadBlob(blob, 'backup.json');

    expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([{ href: 'blob:mock/1', download: 'backup.json', attached: true }]);
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('keeps the object URL alive after the click and revokes it later', () => {
    downloadBlob(new Blob(['x']), 'a.txt');

    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    jest.advanceTimersByTime(BLOB_URL_REVOKE_DELAY_MS - 1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock/1');
  });

  it('still cleans up when the click throws', () => {
    clickSpy.mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => downloadBlob(new Blob(['x']), 'a.txt')).toThrow('blocked');
    expect(document.querySelector('a[download]')).toBeNull();
    jest.advanceTimersByTime(BLOB_URL_REVOKE_DELAY_MS);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock/1');
  });
});
