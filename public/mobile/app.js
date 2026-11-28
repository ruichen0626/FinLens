import { startFinLens } from '../shared/application.js';
import { renderShell, renderHome, renderCompanyCard } from './views.js';
import { assetURL } from '../paths.js';

export const application = startFinLens({ renderShell, renderHome, renderCompanyCard, clientName: '手機版', serviceWorker: assetURL('mobile/sw.js') });
