import { startOverlay } from './overlay';
import { startToolbar } from './toolbar';
import './style.css';

const windowKind = new URLSearchParams(window.location.search).get('window');
if (windowKind === 'overlay') startOverlay();
else startToolbar();
