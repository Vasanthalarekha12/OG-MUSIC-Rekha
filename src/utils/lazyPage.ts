import { lazy, type ComponentType } from 'react';

const RELOADED_KEY = 'og_music_page_reloaded';

/**
 * React.lazy for route pages. After a new deploy (or a dropped mobile connection) a page file
 * can fail to download; one fresh reload picks up the current version instead of showing
 * the "Something went wrong" screen. A second failure in a row is passed on.
 */
export const lazyPage = <T extends ComponentType<object>>(load: () => Promise<{ default: T }>) =>
  lazy(async () => {
    try {
      const page = await load();
      sessionStorage.removeItem(RELOADED_KEY);
      return page;
    } catch (err) {
      if (sessionStorage.getItem(RELOADED_KEY)) throw err;
      sessionStorage.setItem(RELOADED_KEY, '1');
      window.location.reload();
      return new Promise<{ default: T }>(() => {});
    }
  });
