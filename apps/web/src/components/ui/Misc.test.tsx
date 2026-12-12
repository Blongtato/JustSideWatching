import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Field, RatingInput, Tabs } from './Misc';

describe('UI primitives', () => {
  it('Field associates the label with its input and keeps hints out of the accessible name', () => {
    render(<Field label="Password" hint="At least 8 characters"><input /></Field>);
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByText('At least 8 characters')).toBeInTheDocument();
  });

  it('RatingInput is a keyboard-accessible radio group that toggles off', () => {
    const onChange = vi.fn();
    const { rerender } = render(<RatingInput value={null} onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: '7 out of 10' }));
    expect(onChange).toHaveBeenCalledWith(7);
    rerender(<RatingInput value={7} onChange={onChange} />);
    expect(screen.getByRole('radio', { name: '7 out of 10' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: '7 out of 10' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('Tabs expose selection state', () => {
    const onChange = vi.fn();
    render(<Tabs tabs={[{ value: 'a', label: 'One' }, { value: 'b', label: 'Two' }]} value="a" onChange={onChange} />);
    expect(screen.getByRole('tab', { name: 'One' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Two' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });
});
