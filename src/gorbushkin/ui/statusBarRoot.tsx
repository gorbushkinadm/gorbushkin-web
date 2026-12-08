import TeactDOM from '../../lib/teact/teact-dom';

import GorbushkinStatusBar from './GorbushkinStatusBar';

const ROOT_ID = 'gb-status-bar';

// The bar is rendered into an element of its own, next to the app and not inside it. That is what keeps
// the files of the app free of it: an update of the app has no line of the bar to carry over.
export function mountStatusBar() {
  if (document.getElementById(ROOT_ID)) return;

  const root = document.createElement('div');
  root.id = ROOT_ID;
  document.body.appendChild(root);

  TeactDOM.render(<GorbushkinStatusBar />, root);
}
