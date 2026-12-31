import { useContext } from 'react';
import { NavigationHistoryContext } from './navigation-history-context.js';

export function useBackNavigation() {
  return useContext(NavigationHistoryContext);
}
