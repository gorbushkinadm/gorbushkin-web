import { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';
import { SOURCE_CODE_LABEL, SOURCE_CODE_URL, UNOFFICIAL_NOTICE } from '../branding';

import styles from './GorbushkinNotice.module.scss';

type OwnProps = {
  isOnAuthScreen?: boolean;
};

const GorbushkinNotice = ({ isOnAuthScreen }: OwnProps) => {
  return (
    <p className={buildClassName(styles.root, isOnAuthScreen && styles.onAuthScreen)}>
      {UNOFFICIAL_NOTICE}
      {' · '}
      <a className={styles.link} href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer">
        {SOURCE_CODE_LABEL}
      </a>
    </p>
  );
};

export default memo(GorbushkinNotice);
