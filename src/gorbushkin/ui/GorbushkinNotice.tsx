import { memo } from '../../lib/teact/teact';

import { GB_SITE_URL } from '../config';
import buildClassName from '../../util/buildClassName';
import { SOURCE_CODE_LABEL, SOURCE_CODE_URL, UNOFFICIAL_NOTICE } from '../branding';

import ManualReplyLink from './ManualReplyLink';

import styles from './GorbushkinNotice.module.scss';

type OwnProps = {
  isOnAuthScreen?: boolean;
};

const GorbushkinNotice = ({ isOnAuthScreen }: OwnProps) => {
  // Whoever does not want to sign in to Telegram here has a way back to the site.
  // After the login the tabs of the left column lead there.
  const hasSiteLink = Boolean(isOnAuthScreen && GB_SITE_URL);

  return (
    <p className={buildClassName(styles.root, isOnAuthScreen && styles.onAuthScreen)}>
      {hasSiteLink && <ManualReplyLink className={buildClassName(styles.link, styles.siteLink)} />}
      {hasSiteLink && ' · '}
      {UNOFFICIAL_NOTICE}
      {' · '}
      <a className={styles.link} href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer">
        {SOURCE_CODE_LABEL}
      </a>
    </p>
  );
};

export default memo(GorbushkinNotice);
