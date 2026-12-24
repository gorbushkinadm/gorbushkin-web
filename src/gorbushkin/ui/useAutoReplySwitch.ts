import { useMemo, useState } from '../../lib/teact/teact';

import type { GbClientSettings, GbSettingsField } from '../types';
import type { ConsentOption } from './ConsentDialog';

import { FOLDER_CONSENT_HINT, FOLDER_CONSENT_LABEL } from './labels';

import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

// The switch of the auto-reply, wherever it is shown: the window of the module and the bar over the page.
// Turning the answers off is saved at once. Turning them on is asked about every time, with
// `AutoReplyConsent`: the seller lets the client write on their behalf.
export default function useAutoReplySwitch(
  settings: GbClientSettings | undefined,
  // Answers with what went wrong, in the seller's words, or with nothing
  onSave: (settings: GbClientSettings, fields: GbSettingsField[]) => Promise<string | undefined>,
) {
  const [isConsentOpen, openConsent, closeConsent] = useFlag();
  const [error, setError] = useState<string | undefined>();
  const [isFolderWanted, setIsFolderWanted] = useState(true);

  // The folder is offered with the consent until the seller has said yes or no to it once. After that the
  // switch of the folder is the only place to change the answer, and this one does not touch it.
  const shouldAskAboutFolder = settings?.folder_enabled === 'unasked';

  const folderOption = useMemo((): ConsentOption | undefined => (shouldAskAboutFolder ? {
    label: FOLDER_CONSENT_LABEL,
    hint: FOLDER_CONSENT_HINT,
    isChecked: isFolderWanted,
    onCheck: setIsFolderWanted,
  } : undefined), [shouldAskAboutFolder, isFolderWanted]);

  const save = useLastCallback(async (isEnabled: boolean) => {
    if (!settings) return;

    setError(undefined);
    // Declined here, the folder is not offered again: a "no" is kept as well as a "yes"
    const isFolderAnswered = isEnabled && shouldAskAboutFolder;
    setError(await onSave({
      ...settings,
      autoreply_enabled: isEnabled,
      folder_enabled: isFolderAnswered ? isFolderWanted : settings.folder_enabled,
    }, isFolderAnswered ? ['autoreply_enabled', 'folder_enabled'] : ['autoreply_enabled']));
  });

  const clearError = useLastCallback(() => setError(undefined));

  const switchAutoReply = useLastCallback((isEnabled: boolean) => {
    // What the last press came to is said no more once the seller presses again
    setError(undefined);
    if (isEnabled) {
      openConsent();
    } else {
      void save(false);
    }
  });

  const handleConsent = useLastCallback(() => {
    closeConsent();
    void save(true);
  });

  return {
    error, clearError, switchAutoReply, isConsentOpen, folderOption, handleConsent, closeConsent,
  };
}
