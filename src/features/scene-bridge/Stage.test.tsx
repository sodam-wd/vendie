import { render, screen } from '@testing-library/react';
import { Stage } from './Stage';

describe('3D frame', () => {
  it('takes its size from className and lays the content over it', () => {
    render(
      <Stage label="미리보기" className="h-[360px] lg:flex-1">
        <canvas />
      </Stage>,
    );
    const frame = screen.getByRole('region', { name: '미리보기' });
    expect(frame).toHaveClass('relative', 'overflow-hidden', 'h-[360px]', 'lg:flex-1');
    // content sits in an absolutely positioned layer, so a canvas can never stretch the frame
    const layer = frame.firstElementChild as HTMLElement;
    expect(layer).toHaveClass('absolute', 'inset-0');
    expect(frame.children).toHaveLength(1);
  });
});
