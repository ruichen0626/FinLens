import { startFinLens } from '../shared/application.js';
import { renderShell } from './shell.js';
import { renderHome } from './home.js';

export const application = startFinLens({ renderShell, renderHome, clientName: '網頁版' });
