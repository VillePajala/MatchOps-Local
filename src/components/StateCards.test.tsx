import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { HiOutlineUsers } from 'react-icons/hi2';
import { EmptyCard, FailedCard } from './StateCards';

describe('StateCards', () => {
  it('EmptyCard: title, line and the next action', () => {
    const onClick = jest.fn();
    render(<EmptyCard icon={HiOutlineUsers} title="No players yet" body="Add them here." action={{ label: 'Add', onClick }} testId="empty" />);
    expect(screen.getByRole('heading', { name: 'No players yet' })).toBeInTheDocument();
    expect(screen.getByText('Add them here.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('quiet EmptyCard: one line and a small button, announced politely', () => {
    const onClick = jest.fn();
    render(<EmptyCard quiet title="Nothing matches" action={{ label: 'Clear search', onClick }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Nothing matches');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('FailedCard is an alert, and needs no action', () => {
    render(<FailedCard title="Could not load the games" body="Try again in a moment." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the gamesTry again in a moment.');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('plain leaves the card surface to the container', () => {
    render(<><EmptyCard title="A" testId="card" /><EmptyCard plain title="B" testId="plain" /></>);
    expect(screen.getByTestId('card')).toHaveClass('s1-list');
    expect(screen.getByTestId('plain')).not.toHaveClass('s1-list');
  });
});
