import '../../web/client/shell.css';
import '../../web/client/scm/scm.css';
import '../../web/client/views/views.css';
import '../../web/client/views/keyboard.css';
import '../../web/client/theme.css';
import { LAYOUT_THEME } from '../../shared/web-theme-core.js';
import { setIconThemeSource } from '../../web/client/icons.js';

setIconThemeSource(() => 'plain');

export default {
  parameters: {
    layout: 'fullscreen',
    backgrounds: { disable: true },
    viewport: { options: {
      narrow: { name: 'Narrow', styles: { width: '320px', height: '640px' } },
      phone: { name: 'Phone', styles: { width: '390px', height: '844px' } },
      tablet: { name: 'Tablet', styles: { width: '768px', height: '1024px' } },
      desktop: { name: 'Desktop', styles: { width: '1440px', height: '900px' } },
    } },
  },
  globalTypes: {
    theme: { toolbar: { title: 'Theme', dynamicTitle: true, items: Object.keys(LAYOUT_THEME) } },
    direction: { toolbar: { title: 'Direction', dynamicTitle: true, items: ['ltr', 'rtl'] } },
  },
  initialGlobals: { theme: 'dark', direction: 'ltr' },
  decorators: [(story, { globals }) => {
    document.documentElement.dataset.theme = LAYOUT_THEME[globals.theme];
    document.documentElement.dir = globals.direction;
    return story();
  }],
};
