import { memo } from '../../lib/teact/teact';

import type { GbAutoreplyMode } from '../types';

import { getConsentText } from './labels';

import ConsentDialog, { type ConsentOption } from './ConsentDialog';

type OwnProps = {
  isOpen: boolean;
  // What the seller's answers are made of: the window tells whom the client will write to
  mode?: GbAutoreplyMode;
  // The folder of the answers, while the seller has not been asked about it
  option?: ConsentOption;
  onConfirm: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
};

const CONSENT_TITLE = 'Включить автоответ?';

// What the seller agrees to when the answers are turned on, the same wherever the switch is
const AutoReplyConsent = ({
  isOpen, mode, option, onConfirm, onClose,
}: OwnProps) => {
  return (
    <ConsentDialog
      isOpen={isOpen}
      title={CONSENT_TITLE}
      text={getConsentText(mode)}
      option={option}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
};

export default memo(AutoReplyConsent);
