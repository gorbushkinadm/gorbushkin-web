import { memo } from '../../lib/teact/teact';

import { GB_SITE_URL } from '../config';

type OwnProps = {
  className?: string;
};

const MANUAL_REPLY_LABEL = 'Отвечать вручную';

// The way to the main site, where the seller answers by hand. It opens a new browser tab on purpose:
// the client answers only while its page stays open, and a link that replaced the page would stop the answers.
const ManualReplyLink = ({ className }: OwnProps) => {
  if (!GB_SITE_URL) return undefined;

  return (
    <a className={className} href={GB_SITE_URL} target="_blank" rel="noopener">
      {MANUAL_REPLY_LABEL}
    </a>
  );
};

export default memo(ManualReplyLink);
