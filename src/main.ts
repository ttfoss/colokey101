import './ui/styles.css';
import { mountOkeyApp } from './ui/gameApp';

const appRoot = document.getElementById('app');
if (appRoot) {
  mountOkeyApp(appRoot);
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => {
      // Kısıtlı ortamda veya geliştirme modunda sessizce yoksay
    });
  });
}
