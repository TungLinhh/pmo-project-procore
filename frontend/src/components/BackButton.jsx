import { ICON } from '../icons.jsx';
import { t, useLang } from '../i18n/index.js';
import { useBackNavigation } from './useBackNavigation.js';

/**
 * Contextual Back button usable in HqShell, FieldShell, detail pages, and drawers.
 * Falls back to `fallbackTo` when opened directly via deep-link so the user never
 * exits the application.
 */
export default function BackButton({
  fallbackTo,
  fallbackLabel,
  onClick,
  label,
  className = '',
  compact = false,
  alwaysShow = false,
  testId = 'back-button',
}) {
  useLang();
  const { canGoBack, previousEntry, activePanel, goBack } = useBackNavigation();
  if (!alwaysShow && !onClick && !canGoBack && !fallbackTo) return null;

  const targetText = activePanel?.label
    || previousEntry?.label
    || (previousEntry?.labelKey ? t(previousEntry.labelKey) : '')
    || fallbackLabel
    || '';

  const buttonLabel = label || t('nav.back');
  const titleText = targetText
    ? t('nav.back_to', { target: targetText })
    : buttonLabel;

  const handleClick = () => {
    if (onClick) {
      onClick();
      return;
    }
    goBack(fallbackTo);
  };

  return (
    <button
      type="button"
      className={`btn-back${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      data-testid={testId}
      onClick={handleClick}
      title={titleText}
      aria-label={titleText}
    >
      <ICON.back size={14} aria-hidden="true" />
      {!compact && <span className="btn-back-label">{buttonLabel}</span>}
    </button>
  );
}
