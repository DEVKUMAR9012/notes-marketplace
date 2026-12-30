import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ErrorBoundary from './ErrorBoundary';

function Boom() {
  throw new Error('Synthetic test failure');
}

describe('ErrorBoundary', () => {
  let container;
  let root;
  let consoleErrorSpy;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    consoleErrorSpy.mockRestore();
  });

  test('renders children when there is no error', () => {
    act(() => {
      root.render(
        <ErrorBoundary>
          <div>Healthy Content</div>
        </ErrorBoundary>
      );
    });
    expect(container.textContent).toContain('Healthy Content');
  });

  test('catches render error and shows fallback UI', () => {
    act(() => {
      root.render(
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>
      );
    });
    expect(container.textContent).toMatch(/Something went wrong/i);
  });
});
