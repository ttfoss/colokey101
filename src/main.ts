import './ui/styles.css';
import { mountOkeyApp } from './ui/gameApp';

const appRoot = document.getElementById('app');
if (appRoot) {
  mountOkeyApp(appRoot);
}
