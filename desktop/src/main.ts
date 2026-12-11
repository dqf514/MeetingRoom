import { startOverlay } from './overlay';
import { startToolbar } from './toolbar';
import './style.css';
import { startNativeI18n } from './i18n';

startNativeI18n();
const windowKind = new URLSearchParams(window.location.search).get('window');
if (windowKind === 'overlay') startOverlay();
else startToolbar();
