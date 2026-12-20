import { Component } from 'react';
import { ErrorState } from './States.jsx';

/**
 * Catches a crash in one page so the shell (navigation, sign-out) keeps working. The shell keys it
 * by path, so navigating elsewhere clears the error.
 */
export class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <ErrorState
          title="This page failed to display"
          error={{
            message:
              'Reload the page or go to another page. If it keeps happening, contact support.',
          }}
          onRetry={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}
