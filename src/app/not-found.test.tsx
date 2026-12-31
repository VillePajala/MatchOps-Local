import { render, screen } from '@testing-library/react';
import NotFound from './not-found';
import { navigateToAppRoot } from '@/utils/reloadApp';

jest.mock('@/utils/reloadApp', () => ({ navigateToAppRoot: jest.fn() }));

/** @edge-case an old or mistyped address */
it('an unknown address opens Home, without a "404" message', () => {
  render(<NotFound />);
  expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('heading')).toHaveTextContent('Ladataan...');
  expect(document.body).not.toHaveTextContent(/404|ei löytynyt|not found/i);
});
