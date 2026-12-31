import { Component } from 'react';
import { t } from '../i18n/index.js';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message ? String(error.message).slice(0, 240) : '',
    };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info?.componentStack || '');
  }

  handleReload = () => {
    this.setState({ hasError: false, errorMessage: '' });
    if (typeof window !== 'undefined') window.location.reload();
  };

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="empty error-boundary" role="alert" data-testid="error-boundary">
        <h2>{t('app.crash_title')}</h2>
        <p>{t('app.crash_desc')}</p>
        {this.state.errorMessage && (
          <p className="meta" style={{ fontFamily: 'var(--font-mono)', marginBottom: 12 }}>
            {this.state.errorMessage}
          </p>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={this.handleReload}>
            {t('app.crash_reload')}
          </button>
          <button type="button" className="btn btn-secondary" onClick={this.handleReset}>
            {t('app.crash_retry')}
          </button>
        </div>
      </div>
    );
  }
}
