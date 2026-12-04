import { useState } from '../../lib/teact/teact';

import { hasEnteredClient, markClientEntered } from '../landingGate';

import useLastCallback from '../../hooks/useLastCallback';

// Whether the visitor has gone past the page that introduces the client, and the step that takes them past it
export default function useLandingGate() {
  const [hasEntered, setHasEntered] = useState(hasEnteredClient);

  const enter = useLastCallback(() => {
    markClientEntered();
    setHasEntered(true);
  });

  return [hasEntered, enter] as const;
}
