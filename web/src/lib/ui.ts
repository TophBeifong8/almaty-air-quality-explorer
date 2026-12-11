import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

export type Tab = 'map' | 'findings' | 'data';

export const TAB_PATHS: Record<Tab, string> = { map: '/', findings: '/findings', data: '/data' };

function tabFromPath(path: string): Tab {
  const clean = path.replace(/\/+$/, '');
  if (clean === '/findings') return 'findings';
  if (clean === '/data') return 'data';
  return 'map';
}

/**
 * The open section comes from the address (/, /findings, /data). Old links with #findings or
 * #data from the first version of the site are moved to the new paths.
 */
export function useTab(): [Tab, (tab: Tab) => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const tab = tabFromPath(location.pathname);

  useEffect(() => {
    const old = location.hash.replace('#', '');
    if (old === 'findings' || old === 'data' || old === 'map') navigate(TAB_PATHS[old as Tab], { replace: true });
  }, [location.hash, navigate]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);

  const setTab = (next: Tab) => {
    if (next !== tab) navigate(TAB_PATHS[next]);
  };
  return [tab, setTab];
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    mq.addEventListener('change', update);
    update();
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return matches;
}
