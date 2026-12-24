import { memo } from '../../lib/teact/teact';

import { IS_GB_CONFIGURED } from '../config';
import {
  BINDING_ERROR_LABELS, INGEST_NOTICE, INGEST_TITLE, NO_SETTINGS_HINT,
} from './labels';
import useServerSettings from './useServerSettings';
import useServiceStatus from './useServiceStatus';

import AnswerModeSection from './AnswerModeSection';
import BindingSection from './BindingSection';
import FolderSection from './FolderSection';
import GorbushkinNotice from './GorbushkinNotice';
import PasscodeSection from './PasscodeSection';

import styles from './GorbushkinModal.module.scss';

// The settings: the folder of the answers, what an answer is made of for the sellers who may choose, and
// what the seller is told about the forwarding. An account that is not bound to the bot is bound here
// first. A seller who keeps a passcode in the app reads first what a lock does to the answers: it stops
// them, and nothing else on the page says so. Mounted while the window is open, so nothing is listened to
// behind a closed one.
const GorbushkinPanel = () => {
  const serviceStatus = useServiceStatus();
  const {
    config, settings, isBound, isSaving, save, refreshServerSnapshot,
  } = useServerSettings();

  if (!IS_GB_CONFIGURED) {
    return (
      <>
        <p className={styles.hint}>{BINDING_ERROR_LABELS.notConfigured}</p>
        <div className={styles.notice}>
          <GorbushkinNotice />
        </div>
      </>
    );
  }

  return (
    <>
      {!isBound && <BindingSection serviceStatus={serviceStatus} onBindingEnd={refreshServerSnapshot} />}
      {isBound && !settings && (
        <div className={styles.section}>
          <p className={styles.hint}>{NO_SETTINGS_HINT}</p>
        </div>
      )}
      {isBound && <PasscodeSection />}
      {/* A server that knows no folders says nothing about the switch, and there is nothing to offer */}
      {isBound && settings && settings.folder_enabled !== undefined && (
        <FolderSection
          settings={settings}
          serviceStatus={serviceStatus}
          isSaving={isSaving}
          onSave={save}
        />
      )}
      {/* The server lists who may choose, and a server that knows no such choice keeps no mode */}
      {isBound && settings && settings.autoreply_mode !== undefined && config?.autoreply.one_text_allowed && (
        <AnswerModeSection settings={settings} isSaving={isSaving} onSave={save} />
      )}
      <div className={styles.section}>
        <h4 className={styles.title}>{INGEST_TITLE}</h4>
        <p className={styles.hint}>{INGEST_NOTICE}</p>
      </div>
      <div className={styles.notice}>
        <GorbushkinNotice />
      </div>
    </>
  );
};

export default memo(GorbushkinPanel);
