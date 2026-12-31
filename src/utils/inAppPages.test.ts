/**
 * r28 O1: the app's own text pages open in the same view; their back bar steps back into the app
 * when it opened them, else goes to the app's start (a link from the Play Store or the website).
 * @critical in the installed app the old new-window pages had no way back at all.
 */
import { IN_APP_PAGE_KEY, IN_APP_PAGE_MAX_AGE_MS, cameFromApp, inAppPageNav, leaveInAppPage, noteInAppPageOpen } from './inAppPages';

describe('inAppPages', () => {
  let back: jest.SpyInstance;
  let home: jest.SpyInstance;
  beforeEach(() => {
    sessionStorage.clear();
    back = jest.spyOn(inAppPageNav, 'back').mockImplementation(() => {});
    home = jest.spyOn(inAppPageNav, 'home').mockImplementation(() => {});
    // Something to go back to (jsdom starts with one entry).
    window.history.pushState({}, '');
  });
  afterEach(() => {
    back.mockRestore();
    home.mockRestore();
    sessionStorage.clear();
  });

  it('opened from the app (the mark): back steps back', () => {
    noteInAppPageOpen();
    expect(cameFromApp()).toBe(true);
    leaveInAppPage();
    expect(back).toHaveBeenCalledTimes(1);
    expect(home).not.toHaveBeenCalled();
  });

  it('opened from outside (no mark, no same-origin referrer): back goes to the app\'s start', () => {
    expect(cameFromApp()).toBe(false);
    leaveInAppPage();
    expect(home).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
  });

  it('an old mark no longer counts', () => {
    sessionStorage.setItem(IN_APP_PAGE_KEY, String(Date.now() - IN_APP_PAGE_MAX_AGE_MS - 1000));
    expect(cameFromApp()).toBe(false);
  });

  it('a same-origin referrer counts without the mark (a full page load from the app)', () => {
    const spy = jest.spyOn(document, 'referrer', 'get').mockReturnValue(`${window.location.origin}/`);
    expect(cameFromApp()).toBe(true);
    spy.mockReturnValue('https://play.google.com/store/apps/details?id=com.matchops.local');
    expect(cameFromApp()).toBe(false);
    spy.mockRestore();
  });
});
