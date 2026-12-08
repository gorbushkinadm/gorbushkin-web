import { memo } from '../../lib/teact/teact';

import { PAGE_TITLE } from '../../config';
import { GB_SITE_URL } from '../config';
import { UNOFFICIAL_NOTICE } from '../branding';

import ManualReplyLink from './ManualReplyLink';

import styles from './GorbushkinLanding.module.scss';

type OwnProps = {
  onEnter: NoneToVoidFunction;
};

const LEAD = 'Неофициальный веб-клиент для Telegram от сервиса «Горбушка».';
const FEATURES = [
  'Когда бот присылает вам заявку покупателя, клиент сам отвечает ему в личные сообщения вашими ценами.',
  'Расписание ответов задаёте вы, а выключить их можно в любой момент.',
  'Новые сообщения из групп, одобренных сервисом, клиент может пересылать на сервер: бот находит в них '
  + 'объявления. Личные диалоги не пересылаются.',
  'Сессия Telegram хранится только в вашем браузере. Ответы уходят, пока эта страница открыта.',
];
const DISCLAIMER = 'Это не Telegram и не сайт Telegram. Клиент с ним не связан и работает через официальный '
  + 'Telegram API. Входите, только если пришли сюда с сайта сервиса.';
const ENTER_LABEL = 'Войти в аккаунт Telegram';
const LICENSE_LABEL = 'Лицензия';

// The first thing a visitor who is not signed in sees: what the site is, whose it is and what it does with
// the account, in the client's own words and look. The login screens come after the button (`landingGate.ts`).
const GorbushkinLanding = ({ onEnter }: OwnProps) => {
  const siteHost = getHost(GB_SITE_URL);

  return (
    <div className={styles.root}>
      <main className={styles.card}>
        <img className={styles.logo} src="./icon-192x192.png" alt="" width="96" height="96" />
        <h1 className={styles.title}>{PAGE_TITLE}</h1>
        <p className={styles.lead}>{LEAD}</p>

        <ul className={styles.features}>
          {FEATURES.map((feature) => <li key={feature} className={styles.feature}>{feature}</li>)}
        </ul>

        <p className={styles.disclaimer}>
          {DISCLAIMER}
          {siteHost && ` Сайт сервиса — ${siteHost}.`}
        </p>

        <button type="button" className={styles.enter} onClick={onEnter}>
          {ENTER_LABEL}
        </button>
      </main>

      <p className={styles.footer}>
        {GB_SITE_URL && <ManualReplyLink className={styles.link} />}
        {GB_SITE_URL && ' · '}
        {UNOFFICIAL_NOTICE}
        {' · '}
        <a className={styles.link} href="./license.txt" target="_blank" rel="noopener">{LICENSE_LABEL}</a>
      </p>
    </div>
  );
};

function getHost(url: string) {
  try {
    return url ? new URL(url).host : '';
  } catch {
    return '';
  }
}

export default memo(GorbushkinLanding);
