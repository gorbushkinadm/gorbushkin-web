import { memo } from '../../lib/teact/teact';

import ListItem from '../../components/ui/ListItem';
import Switcher from '../../components/ui/Switcher';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  label: string;
  isChecked: boolean;
  isDisabled?: boolean;
  onClick: NoneToVoidFunction;
};

// The switch itself takes no clicks: the row asks first and the switch only shows what has been saved.
// A checkbox that turned by itself would stay on after a consent that was declined.
const SwitchRow = ({
  label, isChecked, isDisabled, onClick,
}: OwnProps) => {
  return (
    <ListItem className={styles.switchRow} narrow ripple disabled={isDisabled} onClick={onClick}>
      <span className={styles.switchLabel}>{label}</span>
      <Switcher label={label} checked={isChecked} inactive />
    </ListItem>
  );
};

export default memo(SwitchRow);
