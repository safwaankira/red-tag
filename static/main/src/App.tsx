import { view } from '@forge/bridge';
import { useEffect, useState } from 'react';
import { IssuePanel } from './IssuePanel';
import { ProjectPage } from './ProjectPage';
import { Problem, SiteContext, Skeleton } from './parts';

interface Where {
  surface: 'page' | 'panel';
  siteUrl: string;
  locale: string;
}

export function App() {
  const [where, setWhere] = useState<Where>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Theming is a nicety. If the host refuses, the fallback colours still read well.
    void Promise.resolve(view.theme.enable()).catch(() => undefined);
    view
      .getContext()
      .then((c) => setWhere({ surface: c.extension.type === 'jira:issueContext' ? 'panel' : 'page', siteUrl: c.siteUrl ?? '', locale: (c.locale ?? 'en').replace('_', '-') }))
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <Problem message="Red Tag could not find out where it is open. Reload the page." />;
  if (!where) return <Skeleton lines={3} label="Loading Red Tag" />;
  return <SiteContext.Provider value={where}>{where.surface === 'panel' ? <IssuePanel /> : <ProjectPage />}</SiteContext.Provider>;
}
