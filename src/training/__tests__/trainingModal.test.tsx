/**
 * U17: while a Treenit surface is open, the app behind it is inert, so Tab
 * does not walk into the calendar and screen readers do not read it.
 */
import React from 'react';
import { render } from '@testing-library/react';
import { focusTrapManager } from '@/hooks/useFocusTrap';
import BodyLayer from '../BodyLayer';
import TrainingModal from '../TrainingModal';

const Surface = ({ testId = 'surface' }: { testId?: string }) => (
  <TrainingModal title="Harjoitus" onClose={jest.fn()} closeLabel="Close" zClass="z-[60]" testId={testId}>
    <button type="button">Inside</button>
  </TrainingModal>
);

describe('TrainingModal and the app behind it (U17)', () => {
  let appRoot: HTMLElement;
  beforeEach(() => {
    focusTrapManager.reset();
    appRoot = document.createElement('div');
    appRoot.id = 'app-root';
    document.body.append(appRoot);
  });
  afterEach(() => {
    focusTrapManager.reset();
    appRoot.remove();
  });

  it('a surface portalled to <body> makes the app inert until the last one closes', () => {
    const home = appRoot.appendChild(document.createElement('div'));
    const other = appRoot.appendChild(document.createElement('div'));
    const first = render(<BodyLayer><Surface /></BodyLayer>, { container: home });
    expect(appRoot.hasAttribute('inert')).toBe(true);
    const second = render(<BodyLayer><Surface testId="second" /></BodyLayer>, { container: other });
    first.unmount();
    // Another surface is still open.
    expect(appRoot.hasAttribute('inert')).toBe(true);
    second.unmount();
    expect(appRoot.hasAttribute('inert')).toBe(false);
  });

  it('a surface inside the app never makes the app (and itself) inert', () => {
    const { unmount } = render(<Surface />, { container: appRoot });
    expect(appRoot.hasAttribute('inert')).toBe(false);
    unmount();
    expect(focusTrapManager.getRefCount()).toBe(0);
  });
});
